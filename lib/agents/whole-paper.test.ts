import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getModelSpec } from '../server/ai/model-registry'
import { specFromProfile } from '../server/writing-engine'
import type { Block, TurnRequest, TurnResult } from '../server/writing-agent/model-turn'
import type { WriterBrief } from '../server/writing-agent/prompts'
import { startWriter } from '../server/writing-agent/run'
import { isWholePaper } from '../manuscript/whole-paper'
import { AgentBillingReconciliationError } from './billing-errors'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import { AgentStepBlockedError } from './step-errors'
import { decodeChunk, encodeChunk, runWholePaper, WHOLE_PAPER_CUSTODY_WAIT_MS, WHOLE_PAPER_TURN_MIN_MS, type WholePaperRun } from './whole-paper'

const title = 'Uloga lokalnih medija u izbornoj kampanji'
const own = { id: 'src-1', title: 'Radio i izbori', authors: 'Anić, Ana', year: '2018', verified: true }
const brief: WriterBrief = {
  title, spec: specFromProfile({ profile: null, overlay: null, discipline: 'drustvene', workType: 's', topic: title }),
  sections: [{ id: 'u', title: '1. Uvod', number: '1' }, { id: 'm', title: '2. Mediji', number: '2' }], sources: [own], today: '2026-12-31',
}
const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 50, cacheWriteInputTokens: 0 }
const said = (content: Block[], stop: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn'): TurnResult => ({ ok: true, content, stop, usage, searches: 0 })
const thinking: Block = { type: 'thinking', thinking: '', signature: 'potpis' }
const hand = (id: string, naslov: string, tekst: string): Block => ({ type: 'tool_use', id, name: 'predaj_dio', input: { tekst, naslov } })
const text = (value: string): Block => ({ type: 'text', text: value })
const words = Array(brief.spec.totalWords.target).fill('riječ').join(' ')
const parts = () => said([thinking, hand('1', 'Uvod', 'Uvodni odlomak.'), hand('2', 'Mediji', words)], 'tool_use')
const finished = () => said([text('gotovo')])
const checked = () => said([text('{"neprovjereno":[{"mjesto":"m","razlog":"r"}]}')])
const T0 = Date.parse('2026-12-31T10:00:00.000Z')

/** Svaki poziv `lease` je novi radnik s novim leaseom nad istom bazom; jedan potez troši 100 s. */
function setup(results: Array<TurnResult | Error>, options: { turnMs?: number } = {}) {
  const fixture = executionRecoveryFixture()
  const requests: TurnRequest[] = []
  let clock = T0
  // Baza zapisuje trenutak pokretanja, pa mora teći isti sat.
  const advance = (ms: number) => { clock += ms; vi.setSystemTime(clock) }
  const deferred = new AgentBillingReconciliationError('odgoda', 'released')
  const lease = (over: Partial<WholePaperRun> = {}) => {
    // Odbijeno pokretanje ostavlja claim koji u bazi istječe za 60 s, prije sljedećeg leasea.
    for (const [key, execution] of fixture.executions) if (execution.status === 'claimed') fixture.executions.delete(key)
    const end = clock + 270_000
    const remainingMs = () => end - clock
    return runWholePaper({
      db: fixture.db as unknown as WholePaperRun['db'], execution: executionContextFixture, userId: 'user-1', projectId: 'p', runId: 'r', attempt: 1,
      requestId: (chunk) => `r:s:1:rad:${chunk}`, brief, maxCostUsd: 10, now: () => clock, remainingMs,
      writer: {
        model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '',
        turn: async (request) => {
          requests.push(structuredClone({ ...request, signal: undefined }))
          advance(options.turnMs ?? 100_000)
          const next = results.shift()
          if (!next || next instanceof Error) throw next ?? new Error('nema odgovora')
          return next
        },
      },
      authorize: async () => { if (remainingMs() < WHOLE_PAPER_TURN_MIN_MS) throw deferred },
      defer: () => deferred, ...over,
    })
  }
  return { fixture, requests, lease, deferred, wait: advance }
}

describe('odsječci cijelog rada', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }) })
  afterEach(() => { vi.useRealTimers() })

  it('nastavlja u novom leaseu bez ponovnog poziva i ponovne naplate, s nepromijenjenim razgovorom', async () => {
    const { fixture, requests, lease, deferred } = setup([parts(), finished(), checked()])
    await expect(lease()).rejects.toBe(deferred)
    expect(requests).toHaveLength(2)
    expect(fixture.debitCount()).toBe(1)
    const { paper, usage: total } = await lease()
    expect(requests).toHaveLength(3)
    expect(fixture.debitCount()).toBe(2)
    expect(total).toEqual({ inputTokens: 3000, outputTokens: 300, cachedInputTokens: 150, cacheWriteInputTokens: 0 })
    expect(paper).toMatchObject({ status: 'checked', provider: 'anthropic', texts: [{ sectionId: 'u' }, { sectionId: 'm' }], sourceIds: ['src-1'], sources: [], unchecked: [{ place: 'm', reason: 'r' }] })
    expect(isWholePaper(paper)).toBe(true)
  })

  it('poruke se nakon oporavka vraćaju bajt po bajt, s istim redom ključeva', () => {
    const start = startWriter(brief)
    const next = { ...start, messages: [...start.messages, { role: 'assistant' as const, content: [thinking, hand('1', 'Uvod', 'x')] }] }
    const first = encodeChunk(null, start)
    const second = encodeChunk(start, next)
    const restored = decodeChunk(decodeChunk(null, first), second)
    expect(restored).toEqual(next)
    expect(JSON.stringify(restored.messages)).toBe(JSON.stringify(next.messages))
    expect(() => decodeChunk(null, second)).toThrow(AgentStepBlockedError)
  })

  it('izgubljenu potvrdu naplate rješava istim ključem, bez drugog poziva modela', async () => {
    const { fixture, requests, lease } = setup([parts(), finished(), checked()], { turnMs: 1 })
    fixture.faults.add('settle_agent_provider_execution:after')
    await lease()
    expect(requests).toHaveLength(3)
    expect(fixture.executions.size).toBe(1)
    expect(fixture.debitCount()).toBe(1)
  })

  it('odsječak bez spremljenog odgovora piše se pod zamjenskim ključem', async () => {
    const { fixture, lease } = setup([parts(), finished(), checked(), parts(), finished(), checked()], { turnMs: 1 })
    fixture.faults.add('record_agent_provider_response:before')
    expect((await lease()).paper.status).toBe('checked')
    expect([...fixture.executions.keys()]).toEqual(['r:s:1:rad:1', 'r:s:1:rad:1:r1'])
    expect(fixture.debitCount()).toBe(1)
  })

  it('odgovor s nepotvrđenom pohranom čeka, pa tek onda dobiva zamjenu', async () => {
    const { fixture, lease, wait } = setup([parts(), finished(), checked(), parts(), finished(), checked()], { turnMs: 1 })
    fixture.faults.add('upload:after')
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    expect(fixture.executions.size).toBe(1)
    wait(WHOLE_PAPER_CUSTODY_WAIT_MS)
    expect((await lease()).paper.status).toBe('checked')
    expect(fixture.executions.size).toBe(2)
  })

  it('čekanje teče od pokretanja tog odsječka, a zamijenjen izvornik ne naplaćuje se ni kad se kasnije može vratiti', async () => {
    const { fixture, lease, deferred, wait } = setup([said([hand('1', 'Uvod', 'Izvornik.')], 'tool_use'), said([hand('1', 'Uvod', 'Zamjena.')], 'tool_use'), said([hand('2', 'Mediji', words)], 'tool_use'), finished(), checked()], { turnMs: 200_000 })
    fixture.faults.add('upload:after')
    // Run je pokrenut odavno (pauza), ali odsječak tek sada: zamjena još ne smije nastati.
    wait(WHOLE_PAPER_CUSTODY_WAIT_MS * 3)
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    expect(fixture.executions.size).toBe(1)
    wait(WHOLE_PAPER_CUSTODY_WAIT_MS)
    await expect(lease()).rejects.toBe(deferred)
    fixture.confirmUploads()
    for (let n = 0; n < 2; n += 1) await expect(lease()).rejects.toBe(deferred)
    const { paper } = await lease()
    expect(paper).toMatchObject({ status: 'checked', texts: [{ text: expect.stringContaining('Zamjena.') }, { sectionId: 'm' }] })
    expect(fixture.executions.get('r:s:1:rad:1')?.status).toBe('response_recorded')
    expect(fixture.debitCount()).toBe(fixture.executions.size - 1)
  })

  it('rok koji istekne usred oporavka ne stvara zamjenu uz naplaćen izvornik', async () => {
    const { fixture, lease, deferred, wait } = setup([said([hand('1', 'Uvod', 'Izvornik.')], 'tool_use'), said([hand('2', 'Mediji', words)], 'tool_use'), finished(), checked()], { turnMs: 200_000 })
    fixture.faults.add('upload:after')
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    fixture.confirmUploads()
    wait(WHOLE_PAPER_CUSTODY_WAIT_MS - 201_000)
    // Prvi oporavak pada prije objave, drugi naplati izvornik, ali potvrda se izgubi tek nakon isteka roka.
    const rpc = fixture.rpc.getMockImplementation()!
    let commits = 0
    let settles = 0
    fixture.rpc.mockImplementation(async (name, params) => {
      if (/commit|publish|record/.test(name) && (commits += 1) === 1) return { data: null, error: { message: 'prekid' } } as never
      const answer = await rpc(name, params)
      if (name !== 'settle_agent_provider_execution' || (settles += 1) > 1) return answer
      wait(WHOLE_PAPER_CUSTODY_WAIT_MS)
      return { data: null, error: { message: 'prekid' } } as never
    })
    await expect(lease()).rejects.toBeInstanceOf(Error)
    expect([...fixture.executions.keys()].filter((key) => key.includes(':r1'))).toEqual([])
    for (let n = 0; n < 3; n += 1) {
      const done = await lease().catch((error: unknown) => { expect(error).toBe(deferred); return null })
      if (done) expect(done.paper).toMatchObject({ status: 'checked', texts: [{ text: expect.stringContaining('Izvornik.') }, {}] })
    }
    expect(settles).toBeGreaterThan(0)
    expect(fixture.debitCount()).toBe(fixture.executions.size)
  })

  it('samo stanje Passa zaustavlja pisanje; prolazan kvar naplate čeka i nakon roka', async () => {
    const { fixture, lease, deferred, wait } = setup([said([hand('1', 'Uvod', 'Uvodni odlomak.')], 'tool_use'), said([hand('2', 'Mediji', words)], 'tool_use')], { turnMs: 200_000 })
    await expect(lease()).rejects.toBe(deferred)
    const settle = fixture.rpc.getMockImplementation()!
    let answer: unknown = { data: null, error: { message: 'prekid' } }
    fixture.rpc.mockImplementation(async (name, params) => name === 'settle_agent_provider_execution' && params.p_execution === fixture.executions.get('r:s:1:rad:2')?.executionId ? answer as never : settle(name, params))
    wait(300_000)
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    wait(WHOLE_PAPER_CUSTODY_WAIT_MS)
    await expect(lease()).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    answer = { data: { status: 'pending_reconciliation', reason: 'insufficient_balance' }, error: null }
    expect((await lease()).paper).toMatchObject({ status: 'incomplete', texts: [{ sectionId: 'u' }] })
  })

  it('potrošnja poteza ostaje zapisana i kad čitanje izvora visi do kraja leasea', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    const { fixture, lease, deferred } = setup([])
    const read: Block = { type: 'tool_use', id: '9', name: 'procitaj_izvor', input: { url: 'https://a.hr' } }
    const outcome = expect(lease({ writer: { model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: () => new Promise(() => {}), turn: async () => said([read], 'tool_use') } })).rejects.toBe(deferred)
    await vi.advanceTimersByTimeAsync(271_000)
    await outcome
    expect(fixture.executions.get('r:s:1:rad:1')).toMatchObject({ inputTokens: 1000, outputTokens: 100 })
  })

  it('trošak poziva koji je prekinut krajem leasea ulazi u obračun i kad stigne tek nakon prekida', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    const { fixture, lease, deferred } = setup([])
    const writer: WholePaperRun['writer'] = {
      model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '',
      turn: ({ signal }) => new Promise((resolve) => signal!.addEventListener('abort', () => setTimeout(() => resolve(said([text('kasno')])), 50))),
    }
    const outcome = expect(lease({ writer })).rejects.toBe(deferred)
    await vi.advanceTimersByTimeAsync(273_000)
    await outcome
    expect(fixture.executions.get('r:s:1:rad:1')).toMatchObject({ inputTokens: 1000, outputTokens: 100 })
  })

  it('nečitljiv odgovor provjere nije potvrda: rad se predaje kao neprovjeren', async () => {
    const { lease } = setup([parts(), finished(), said([text('Nisam stigao provjeriti stranice.')])], { turnMs: 1 })
    expect((await lease()).paper).toMatchObject({ status: 'unchecked', unchecked: [{ place: '', reason: expect.stringMatching(/nije čitljiv/) }] })
  })

  it('greška poteza ne ostavlja odsječak nerazriješen, nego se potez ponavlja kasnije', async () => {
    const { fixture, requests, lease, deferred } = setup([new Error('mreža'), parts(), finished(), checked()], { turnMs: 1 })
    await expect(lease()).rejects.toBe(deferred)
    expect(fixture.debitCount()).toBe(1)
    expect((await lease()).paper.status).toBe('checked')
    expect(requests[1].messages).toEqual(requests[0].messages)
  })

  it('predan samo početak zadnjeg poglavlja pri prekidu ne prolazi kao cijel rad', async () => {
    const { lease } = setup([parts()], { turnMs: 200_000 })
    const long = { ...brief, sections: brief.sections.map((section) => (section.id === 'm' ? { ...section, words: brief.spec.totalWords.target * 2 } : section)) }
    const { paper } = await lease({ brief: long, authorize: async (last) => { if (last) throw new AgentStepBlockedError('pass_budget_exhausted', 'Budžet je potrošen.') } })
    expect(paper.status).toBe('incomplete')
  })

  it('rad sa svim dijelovima ostaje cijel i kad za provjeru nema sredstava, a razlog je imenovan', async () => {
    const { lease, requests } = setup([parts()], { turnMs: 200_000 })
    const stop = new AgentStepBlockedError('pass_budget_exhausted', 'Budžet je potrošen.')
    const { paper } = await lease({ authorize: async (last) => { if (last) throw stop } })
    expect(requests).toHaveLength(1)
    expect(paper).toMatchObject({ status: 'unchecked', texts: [{ sectionId: 'u' }, { sectionId: 'm' }], unchecked: [{ place: '', reason: expect.stringMatching(/nema dovoljno sredstava/) }] })
  })

  // 45 s: odsječak pisanja stane usred provjere. 100 s: stane odmah nakon pisanja, prije pripreme izvora.
  it.each([45_000, 100_000])('provjera prema izvorima rezervira manje od pisanja, pa prolazi i kad Pass više ne pokriva rezervu za pisanje (potez %i ms)', async (turnMs) => {
    const reading = said([{ type: 'tool_use', id: '9', name: 'procitaj_izvor', input: { url: 'https://a.hr' } }], 'tool_use')
    const { fixture, lease, deferred } = setup([parts(), finished(), reading, checked()], { turnMs })
    const reserve = fixture.rpc.getMockImplementation()!
    const reserved: number[] = []
    fixture.rpc.mockImplementation(async (name, params) => {
      if (name !== 'katedra_reserve_request') return reserve(name, params)
      const estimate = Number(params.p_estimated_charge)
      if (reserved.length && estimate >= reserved[0]) return { data: { status: 'budget', scope: 'pass' }, error: null } as never
      reserved.push(estimate)
      return reserve(name, params)
    })
    await expect(lease()).rejects.toBe(deferred)
    expect((await lease()).paper.status).toBe('checked')
    expect(reserved).toHaveLength(2)
    expect(reserved[1]).toBeLessThan(reserved[0] * 0.6)
  })

  it('zaustavljen nakon predanih dijelova predaje što postoji, a prije njih blokira i nosi potrošnju', async () => {
    const stop = new AgentStepBlockedError('provider_capability_unavailable', 'Isključeno.')
    const partial = setup([said([hand('1', 'Uvod', 'Uvodni odlomak.')], 'tool_use'), said([text('tražim')], 'max_tokens')], { turnMs: 200_000 })
    const authorize = vi.fn(async (last: string | null) => { if (last) throw stop })
    const { paper } = await partial.lease({ authorize })
    expect(paper).toMatchObject({ status: 'incomplete', texts: [{ sectionId: 'u' }] })
    expect(paper.unchecked[0].reason).toMatch(/prekinuto/)

    const empty = setup([said([{ type: 'tool_use', id: '9', name: 'procitaj_izvor', input: { url: 'https://a.hr' } }], 'tool_use')], { turnMs: 200_000 })
    await expect(empty.lease({ authorize })).rejects.toBe(stop)
    expect(stop.billed).toMatchObject({ output: '', usage: { inputTokens: 1000, outputTokens: 100 }, billingState: 'settled' })
  })

  it('zaustavljen u provjeri predaje cijeli rad s oznakom', async () => {
    const { lease } = setup([parts(), finished()], { turnMs: 100_000 })
    const { paper } = await lease({ authorize: async (last) => { if (last) throw new AgentStepBlockedError('academic_policy_block', 'Pravila.') } })
    expect(paper).toMatchObject({ status: 'unchecked', texts: [{ sectionId: 'u' }, { sectionId: 'm' }] })
  })

  it('potez koji visi prekida se s krajem leasea', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    try {
      const { fixture, lease, deferred } = setup([])
      const run = lease({ writer: { model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '', turn: () => new Promise(() => {}) } })
      const outcome = expect(run).rejects.toBe(deferred)
      await vi.advanceTimersByTimeAsync(271_000)
      await outcome
      expect(fixture.debitCount()).toBe(1)
    } finally { vi.useRealTimers() }
  })
})
