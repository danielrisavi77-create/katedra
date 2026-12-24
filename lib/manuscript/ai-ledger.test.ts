import { describe, expect, it } from 'vitest'
import { createAiLedgerAttempt, exportAiLedger, MAX_AI_LEDGER_ROWS, mergeAiLedger, readAiLedger, watchAiLedgerAttempt } from './ai-ledger'

function storage() {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
}
const input = { projectId: 'project-1', proposalId: 'proposal-1', sectionId: 'section-1', action: 'draft' as const }
const now = () => '2026-09-08T00:00:00.000Z'

describe('local AI provenance', () => {
  it('records one bounded request lifecycle and actual acceptance', () => {
    const store = storage()
    const attempt = createAiLedgerAttempt(store, input, now)
    expect(attempt.decide('accepted')).toBe(false)
    attempt.setResponseIdentity('claude-test', 'trace-1')
    attempt.complete()
    attempt.complete()
    attempt.decide('accepted')
    attempt.fail()
    const entries = readAiLedger(store, input.projectId).entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ outcome: 'completed', decision: 'accepted', model: 'claude-test', traceRequestId: 'trace-1', billing: 'unknown' })
  })

  it.each(['fail', 'cancel'] as const)('preserves %s against late success', (method) => {
    const store = storage()
    const attempt = createAiLedgerAttempt(store, input, now)
    attempt[method]()
    attempt.complete()
    expect(readAiLedger(store, input.projectId).entries[0].outcome).toBe(method === 'fail' ? 'failed' : 'cancelled')
  })

  it('exports a sanitized versioned projection without prompt, output or foreign-project rows', () => {
    const store = storage()
    createAiLedgerAttempt(store, input, now).complete()
    const [key, raw] = [...store.values][0]
    const payload = JSON.parse(raw)
    payload.prompt = 'PRIVATE_PROMPT'
    payload.entries[0].output = 'PRIVATE_OUTPUT'
    payload.entries.push({ ...payload.entries[0], projectId: 'foreign-project', proposalId: 'foreign-proposal' })
    store.setItem(key, JSON.stringify(payload))
    const exported = exportAiLedger(store, input.projectId)
    expect(exported).not.toMatch(/PRIVATE_|foreign-project|foreign-proposal/)
    expect(JSON.parse(exported)).toMatchObject({ schemaVersion: 1, projectId: 'project-1' })
    expect(JSON.parse(exported).entries).toHaveLength(1)
  })

  it('reports unavailable storage without throwing or claiming a saved record', () => {
    const store = { getItem() { throw new Error('unavailable') }, setItem() { throw new Error('quota') } }
    const attempt = createAiLedgerAttempt(store, input, now)
    expect(attempt.saved).toBe(false)
    expect(attempt.complete()).toBe(false)
    expect(readAiLedger(store, input.projectId).status).toBe('unavailable')
  })

  it('does not relabel a completed response as cancelled after a transient write failure', () => {
    const store = storage()
    let writes = 0
    const unreliable = { ...store, setItem(key: string, value: string) {
      if (++writes === 2) throw new Error('transient quota')
      store.setItem(key, value)
    } }
    const attempt = createAiLedgerAttempt(unreliable, input, now)
    expect(attempt.complete()).toBe(false)
    attempt.cancel()
    expect(readAiLedger(store, input.projectId).entries[0].outcome).not.toBe('cancelled')
    expect(attempt.saved).toBe(false)
    attempt.decide('accepted')
    expect(readAiLedger(store, input.projectId).entries[0]).toMatchObject({ outcome: 'completed', decision: 'accepted' })
    expect(attempt.saved).toBe(false)
  })

  it('counts what the cap drops and does not migrate accepted history into invented requests', () => {
    const store = storage()
    store.setItem('katedra_manuscript_log:project-1', JSON.stringify([{ action: 'old', txt: 'private' }]))
    const rows = Array.from({ length: MAX_AI_LEDGER_ROWS }, (_, i) => ({ ...input, proposalId: `proposal-${i}`, requestedAt: now(), outcome: 'requested', decision: 'none' }))
    store.setItem('katedra_ai_ledger_v1:project-1', JSON.stringify({ schemaVersion: 1, projectId: 'project-1', fullSince: now(), entries: rows }))
    // Negativna kontrola: puna, ali ne i prekoračena evidencija ne javlja gubitak.
    expect(readAiLedger(store, input.projectId).gaps).toMatchObject({ lost: 0, failedWrites: false, legacy: false })
    for (let i = 0; i < 5; i++) createAiLedgerAttempt(store, { ...input, proposalId: `new-${i}` }, now)
    const ledger = readAiLedger(store, input.projectId)
    expect(ledger.entries).toHaveLength(MAX_AI_LEDGER_ROWS)
    expect(ledger.entries[0].proposalId).toBe('proposal-5')
    expect(ledger.gaps?.lost).toBe(5)
    expect(exportAiLedger(store, input.projectId)).not.toContain('private')
  })
})

describe('cross-tab atomicity', () => {
  type Tab = ReturnType<typeof storage>
  const tabInput = (proposalId: string) => ({ ...input, proposalId })

  function fifoLocks() {
    const tails = new Map<string, Promise<unknown>>()
    let held = 0
    let maxHeld = 0
    return {
      get maxHeld() { return maxHeld },
      get held() { return held },
      request(name: string, _options: unknown, callback: () => unknown) {
        const run = (tails.get(name) || Promise.resolve()).then(async () => {
          held++; maxHeld = Math.max(maxHeld, held)
          await Promise.resolve()
          try { return await callback() } finally { held-- }
        })
        tails.set(name, run.catch(() => undefined))
        return run
      },
    }
  }

  it('does not lose a row when another tab writes between this tab read and write (no Web Locks)', () => {
    const shared: Tab = storage()
    let interleave: (() => void) | null = null
    // Tab A's storage view: the first read returns the pre-write value, then tab B writes.
    const tabA = { ...shared, getItem(k: string) {
      const value = shared.getItem(k)
      const run = interleave; interleave = null
      run?.()
      return value
    } }
    interleave = () => { createAiLedgerAttempt(shared, tabInput('tab-b'), now, { locks: null, events: null }).complete() }
    const a = createAiLedgerAttempt(tabA, tabInput('tab-a'), now, { locks: null, events: null })
    a.complete()
    const ids = readAiLedger(shared, input.projectId).entries.map(entry => entry.proposalId).sort()
    expect(ids).toEqual(['tab-a', 'tab-b'])
    expect(readAiLedger(shared, input.projectId).entries.find(entry => entry.proposalId === 'tab-b')?.outcome).toBe('completed')
    expect(a.saved).toBe(true)
  })

  it('serializes two concurrent tabs under Web Locks with no lost update and no double counting', async () => {
    const base: Tab = storage()
    const locks = fifoLocks()
    const shared = { ...base, setItem(k: string, v: string) { expect(locks.held).toBe(1); base.setItem(k, v) } }
    const opts = { locks, events: null }
    const tabA = Array.from({ length: 15 }, (_, i) => createAiLedgerAttempt(shared, tabInput(`a-${i}`), now, opts))
    const tabB = Array.from({ length: 15 }, (_, i) => createAiLedgerAttempt(shared, tabInput(`b-${i}`), now, opts))
    tabA.forEach((attempt, i) => { attempt.setResponseIdentity('m', `t-${i}`); attempt.complete(); attempt.decide('accepted') })
    tabB.forEach(attempt => { attempt.fail(); attempt.complete() })
    // Same proposal written from both tabs stays one entry.
    const dupA = createAiLedgerAttempt(shared, tabInput('dup'), now, opts)
    const dupB = createAiLedgerAttempt(shared, tabInput('dup'), now, opts)
    dupA.complete(); dupB.cancel()
    expect(tabA[0].saved).toBe(true)
    const results = await Promise.all([...tabA, ...tabB, dupA, dupB].map(attempt => attempt.settled()))
    expect(results.every(Boolean)).toBe(true)
    expect(locks.maxHeld).toBe(1)
    const entries = readAiLedger(shared, input.projectId).entries
    expect(entries).toHaveLength(31)
    expect(new Set(entries.map(entry => entry.proposalId)).size).toBe(31)
    expect(entries.filter(entry => entry.proposalId.startsWith('a-')).every(entry => entry.outcome === 'completed' && entry.decision === 'accepted')).toBe(true)
    expect(entries.filter(entry => entry.proposalId.startsWith('b-')).every(entry => entry.outcome === 'failed')).toBe(true)
    expect(entries.find(entry => entry.proposalId === 'dup')?.outcome).toBe('completed')
    expect(JSON.parse(exportAiLedger(shared, input.projectId))).not.toHaveProperty('revision')
  })

  it('keeps every row past the old 200-entry cap under contention', async () => {
    const shared: Tab = storage()
    const opts = { locks: fifoLocks(), events: null }
    const attempts = Array.from({ length: 210 }, (_, i) => createAiLedgerAttempt(shared, tabInput(`${i % 2 ? 'a' : 'b'}-${i}`), now, opts))
    await Promise.all(attempts.map(attempt => attempt.settled()))
    const entries = readAiLedger(shared, input.projectId).entries
    expect(entries).toHaveLength(210)
    expect(entries[0].proposalId).toBe('b-0')
  })

  it.each([
    ['rejects', { request: () => Promise.reject(new DOMException('denied', 'SecurityError')) }],
    ['throws', { request: () => { throw new Error('locks unavailable') } }],
    ['times out', { request: (_n: string, options: { signal?: AbortSignal }) => new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(options.signal?.reason))) }],
  ])('fails honestly and does not write unlocked when the lock %s', async (_label, locks) => {
    const shared: Tab = storage()
    const attempt = createAiLedgerAttempt(shared, input, now, { locks, events: null, lockTimeoutMs: 20 })
    attempt.complete()
    expect(await attempt.settled()).toBe(false)
    expect(attempt.saved).toBe(false)
    // Redak nije upisan mimo brave; ostaje samo trag da evidencija nije potpuna.
    expect(readAiLedger(shared, input.projectId)).toMatchObject({ entries: [], gaps: { failedWrites: true } })
    expect(shared.values.has('katedra_ai_ledger_v1:project-1')).toBe(false)
  })

  it('re-merges its row after a stale overwrite from a tab without locks', async () => {
    const shared: Tab = storage()
    let listener: ((event: { key: string | null; newValue?: string | null }) => void) | null = null
    const events = { addEventListener: (_t: 'storage', fn: (event: { key: string | null; newValue?: string | null }) => void) => { listener = fn }, removeEventListener: () => { listener = null } }
    const attempt = createAiLedgerAttempt(shared, input, now, { locks: fifoLocks(), events })
    attempt.complete()
    await attempt.settled()
    const [k] = [...shared.values.keys()]
    // An old bundle in another tab writes back its stale copy without our row.
    const stale = JSON.stringify({ schemaVersion: 1, projectId: input.projectId, entries: [] })
    shared.setItem(k, stale)
    listener!({ key: k, newValue: stale })
    await attempt.settled()
    expect(readAiLedger(shared, input.projectId).entries.map(entry => entry.outcome)).toEqual(['completed'])
    // A deliberate removal or clear() is not resurrected.
    shared.removeItem(k)
    listener!({ key: k, newValue: null })
    listener!({ key: null, newValue: null })
    await attempt.settled()
    expect(shared.values.size).toBe(0)
    attempt.dispose()
    expect(listener).toBeNull()
  })
})

describe('watchAiLedgerAttempt', () => {
  it('refreshes after locked writes settle and surfaces a late lock failure', async () => {
    // Every lock request stays pending until the test makes it time out.
    const pending: Array<() => void> = []
    const locks = { request: () => new Promise((_resolve, reject) => { pending.push(() => reject(new DOMException('timeout', 'TimeoutError'))) }) }
    const release = async () => { while (pending.length) { pending.shift()!(); await new Promise(resolve => setTimeout(resolve, 0)) } }
    const shared = storage()
    const attempt = createAiLedgerAttempt(shared, input, now, { locks, events: null })
    attempt.complete()
    const updates: boolean[] = []
    const done = watchAiLedgerAttempt(attempt, saved => updates.push(saved))
    expect(updates).toEqual([true])
    await new Promise(resolve => setTimeout(resolve, 0))
    await release()
    await done
    expect(updates).toEqual([true, false])
  })

  it('refreshes history once a queued locked write lands', async () => {
    const shared = storage()
    const locks = { request: async (_n: string, _o: unknown, callback: () => unknown) => { await new Promise(resolve => setTimeout(resolve, 5)); return callback() } }
    const attempt = createAiLedgerAttempt(shared, input, now, { locks, events: null })
    attempt.complete()
    const seen: string[] = []
    await watchAiLedgerAttempt(attempt, () => seen.push(readAiLedger(shared, input.projectId).entries[0]?.outcome ?? 'none'))
    expect(seen).toEqual(['none', 'completed'])
  })
})

describe('sigurnosna kopija i spajanje evidencije', () => {
  const row = (proposalId: string, more: object = {}) => ({ ...input, proposalId, requestedAt: now(), finishedAt: now(), outcome: 'completed', decision: 'none', ...more })

  it('merges without duplicates, keeps the row that got further and rewrites nothing on repeat', async () => {
    const store = storage()
    createAiLedgerAttempt(store, { ...input, proposalId: 'a' }, now, { locks: null, events: null })
    const incoming = { entries: [row('a', { decision: 'accepted', decidedAt: now() }), row('b')] }
    expect(await mergeAiLedger(store, 'project-1', incoming, { locks: null })).toBe(true)
    const once = store.getItem('katedra_ai_ledger_v1:project-1')
    expect(readAiLedger(store, 'project-1').entries.map((e) => [e.proposalId, e.decision])).toEqual([['a', 'accepted'], ['b', 'none']])
    await mergeAiLedger(store, 'project-1', { entries: [row('a'), ...incoming.entries] }, { locks: null })
    expect(store.getItem('katedra_ai_ledger_v1:project-1')).toBe(once)
  })

  it('counts malformed and foreign rows instead of dropping them silently', async () => {
    const store = storage()
    await mergeAiLedger(store, 'project-1', { entries: [row('a'), row('b', { action: 'izmisljeno' }), row('c', { projectId: 'tudi' })] }, { locks: null })
    expect(readAiLedger(store, 'project-1')).toMatchObject({ entries: [{ proposalId: 'a' }], gaps: { lost: 2 } })
  })
})
