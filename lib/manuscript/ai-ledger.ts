import type { ManuscriptAiAction as EditorAiAction } from './context'

/** AI koraci izvan urednika: bilježe se da izjava o AI-ju ne prešuti plan, izvore, provjere ni obranu. */
export const AUX_AI_ACTIONS = ['plan', 'plan_revision', 'citation_check', 'final_review', 'ai_statement', 'source_concepts', 'source_screen', 'source_web_search', 'source_repair', 'mentor_photo', 'defense', 'workshop'] as const
export type AuxAiAction = typeof AUX_AI_ACTIONS[number]
/** Akcije urednika i prijedlog dijagrama, koji ne prolazi kroz prijedlog teksta. */
export type LedgerAction = EditorAiAction | 'diagram' | AuxAiAction
type ManuscriptAiAction = LedgerAction
/** Korak koji se ne odnosi na jedno poglavlje. */
export const WHOLE_WORK = 'rad'
export const MAX_AI_LEDGER_ROWS = 2_000
const MAX_RAW_CHARS = 4 * 1024 * 1024

type LocalStorage = Pick<Storage, 'getItem' | 'setItem'> | null
/** Minimal Web Locks surface (navigator.locks); injectable so tests can model two tabs. */
export type AiLedgerLockManager = {
  request(name: string, options: { mode?: 'exclusive'; signal?: AbortSignal }, callback: () => unknown): Promise<unknown>
}
type StorageChange = { key: string | null; newValue?: string | null }
type StorageEventSource = {
  addEventListener(type: 'storage', listener: (event: StorageChange) => void): void
  removeEventListener(type: 'storage', listener: (event: StorageChange) => void): void
}
export type AiLedgerAttemptOptions = {
  /** Cross-tab mutex. Defaults to navigator.locks in a browser; null forces the unlocked fallback. */
  locks?: AiLedgerLockManager | null
  /** Source of cross-tab storage events used to repair a lost row. Defaults to window in a browser. */
  events?: StorageEventSource | null
  lockTimeoutMs?: number
}
type Outcome = 'requested' | 'completed' | 'failed' | 'cancelled'
type Decision = 'none' | 'accepted' | 'rejected' | 'discarded'
type AttemptIdentity = { projectId: string; proposalId: string; sectionId: string; action: ManuscriptAiAction }
export type AiLedgerEntry = AttemptIdentity & {
  requestedAt: string; finishedAt?: string; decidedAt?: string; outcome: Outcome; decision: Decision
  model?: string; traceRequestId?: string
  userInitiated: true; mode: 'manual'; sourceBacked: 'unknown'; policy: 'unknown'; billing: 'unknown'
}
const ACTIONS = new Set(['question', 'draft', 'expand', 'shorten', 'improve', 'review', 'mentor', 'coach', 'next', 'diagram', ...AUX_AI_ACTIONS])
const OUTCOMES = new Set(['requested', 'completed', 'failed', 'cancelled'])
const DECISIONS = new Set(['none', 'accepted', 'rejected', 'discarded'])
const key = (projectId: string) => `katedra_ai_ledger_v1:${projectId}`
/** Trajni trag da neki zapis nije spremljen; mali je, pa obično stane i kad je pohrana puna. */
const gapKey = (projectId: string) => `katedra_ai_ledger_gap_v1:${projectId}`
const opaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(value)
const date = (value: unknown): value is string => typeof value === 'string' && value.length <= 30 && Number.isFinite(Date.parse(value))

function projectEntry(value: unknown, projectId: string): AiLedgerEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.projectId !== projectId || !opaque(row.proposalId) || !opaque(row.sectionId)
    || typeof row.action !== 'string' || !ACTIONS.has(row.action) || !date(row.requestedAt)
    || typeof row.outcome !== 'string' || !OUTCOMES.has(row.outcome)
    || typeof row.decision !== 'string' || !DECISIONS.has(row.decision)) return null
  if (row.outcome !== 'requested' && !date(row.finishedAt)) return null
  if (row.decision !== 'none' && row.outcome !== 'completed') return null
  if (row.decision !== 'none' && !date(row.decidedAt)) return null
  // Explicit projection on every read/write/export; never spread stored rows.
  return {
    projectId, proposalId: row.proposalId, sectionId: row.sectionId, action: row.action as ManuscriptAiAction,
    requestedAt: row.requestedAt, outcome: row.outcome as Outcome, decision: row.decision as Decision,
    ...(date(row.finishedAt) ? { finishedAt: row.finishedAt } : {}),
    ...(date(row.decidedAt) ? { decidedAt: row.decidedAt } : {}),
    ...(opaque(row.model) ? { model: row.model } : {}),
    ...(opaque(row.traceRequestId) ? { traceRequestId: row.traceRequestId } : {}),
    userInitiated: true, mode: 'manual', sourceBacked: 'unknown', policy: 'unknown', billing: 'unknown',
  }
}

type LedgerStatus = 'available' | 'unavailable' | 'invalid'
/** Zašto evidencija nije potpuna. Ništa ne ispada tiho: izjava i izvoz to navode. */
export type AiLedgerGaps = {
  /** Stariji redci iznad granice ili oštećeni redci koji se nisu mogli pročitati. */
  lost: number
  /** Barem jedan zapis nije se uspio spremiti. */
  failedWrites: boolean
  /** Evidencija je započela prije nego što su se bilježili plan, izvori i provjere. */
  legacy: boolean
  /** Od kada se bilježe svi AI koraci. */
  fullSince?: string
}
export type AiLedgerSnapshot = { schemaVersion: 1; projectId: string; entries: AiLedgerEntry[]; status: LedgerStatus; gaps?: AiLedgerGaps }
type StoredLedger = { entries: AiLedgerEntry[]; status: LedgerStatus; revision: number; raw: string | null; lost: number; legacy: boolean; fullSince?: string }
const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : 0

/** Najviše zadnjih `MAX_AI_LEDGER_ROWS`; ono što ispadne se broji. */
function cap(entries: AiLedgerEntry[], lost: number): { entries: AiLedgerEntry[]; lost: number } {
  const overflow = Math.max(0, entries.length - MAX_AI_LEDGER_ROWS)
  return { entries: overflow ? entries.slice(overflow) : entries, lost: lost + overflow }
}

/** Novo tijelo evidencije. Prvi zapis pamti od kada se bilježe svi koraci i je li prije njega bilo starijih redaka. */
function ledgerBody(projectId: string, current: StoredLedger, next: { entries: AiLedgerEntry[]; lost: number }, at: string): string {
  return JSON.stringify({ schemaVersion: 1, projectId, revision: current.revision + 1, lost: next.lost, legacy: current.legacy, fullSince: current.fullSince ?? at, entries: next.entries })
}

function markGap(storage: LocalStorage, projectId: string) {
  try { if (opaque(projectId)) storage?.setItem(gapKey(projectId), '1') } catch { /* pohrana ne prima ništa; javlja se kroz `saved` */ }
}

function readStoredLedger(storage: LocalStorage, projectId: string): StoredLedger {
  const empty = { entries: [] as AiLedgerEntry[], revision: 0, raw: null, lost: 0, legacy: false }
  if (!storage || !opaque(projectId)) return { ...empty, status: 'unavailable' }
  try {
    const raw = storage.getItem(key(projectId))
    if (raw === null) return { ...empty, status: 'available' }
    if (raw.length > MAX_RAW_CHARS) return { ...empty, raw, status: 'invalid' }
    const body = JSON.parse(raw)
    if (body?.schemaVersion !== 1 || body.projectId !== projectId || !Array.isArray(body.entries)) return { ...empty, raw, status: 'invalid' }
    // Optional write counter: rows written by an older bundle have none.
    const revision = Number.isSafeInteger(body.revision) && body.revision > 0 ? body.revision : 0
    const seen = new Set<string>()
    const entries: AiLedgerEntry[] = []
    let unreadable = 0
    for (const value of body.entries) {
      const entry = projectEntry(value, projectId)
      if (!entry) unreadable += 1
      else if (!seen.has(entry.proposalId)) { seen.add(entry.proposalId); entries.push(entry) }
    }
    const capped = cap(entries, count(body.lost) + unreadable)
    const fullSince = date(body.fullSince) ? body.fullSince : undefined
    return { ...capped, revision, raw, status: 'available', legacy: body.legacy === true || !fullSince, ...(fullSince ? { fullSince } : {}) }
  } catch { return { ...empty, status: 'unavailable' } }
}

export function readAiLedger(storage: LocalStorage, projectId: string): AiLedgerSnapshot {
  const { entries, status, lost, legacy, fullSince } = readStoredLedger(storage, projectId)
  let failedWrites = false
  try { failedWrites = opaque(projectId) && storage?.getItem(gapKey(projectId)) === '1' } catch { failedWrites = true }
  return { schemaVersion: 1, projectId, entries, status, gaps: { lost, failedWrites, legacy, ...(fullSince ? { fullSince } : {}) } }
}

/** Lifecycle progress; a merge never moves a row backwards. */
const rank = (entry: AiLedgerEntry) => (entry.outcome === 'requested' ? 0 : 1) + (entry.decision === 'none' ? 0 : 1)
const MAX_WRITE_ATTEMPTS = 3

function defaultLocks(): AiLedgerLockManager | null {
  if (typeof window === 'undefined') return null
  const locks = (window.navigator as { locks?: AiLedgerLockManager } | undefined)?.locks
  return locks && typeof locks.request === 'function' ? locks : null
}

function defaultEvents(): StorageEventSource | null {
  return typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window as unknown as StorageEventSource : null
}

export function exportAiLedger(storage: LocalStorage, projectId: string): string {
  return JSON.stringify(readAiLedger(storage, projectId), null, 2)
}

/**
 * Local best-effort provenance, not billing authority or a synchronized audit trail.
 *
 * Cross-tab safety: every write re-reads the stored ledger and replaces only
 * this attempt's own row (never a stale snapshot of other rows). With Web
 * Locks the re-read and write run inside an exclusive per-project lock, so two
 * tabs cannot lose each other's rows; if the lock cannot be taken the attempt
 * reports `saved === false` and does not write unlocked. Without Web Locks the
 * fallback is detect-and-repair (re-read before write, read back after write,
 * bounded retries, re-merge on a cross-tab storage event); localStorage has no
 * real compare-and-swap, so that path narrows the race but is not atomic.
 */
export function createAiLedgerAttempt(storage: LocalStorage, identity: AttemptIdentity, now = () => new Date().toISOString(), options: AiLedgerAttemptOptions = {}) {
  const locks = options.locks === undefined ? defaultLocks() : options.locks
  const events = options.events === undefined ? defaultEvents() : options.events
  const lockTimeoutMs = options.lockTimeoutMs ?? 5000
  const storageKey = key(identity.projectId)
  let saved = false
  let hadWriteFailure = false
  let local: AiLedgerEntry | null = null
  let queue: Promise<void> = Promise.resolve()
  const initial = projectEntry({ ...identity, requestedAt: now(), outcome: 'requested', decision: 'none' }, identity.projectId)
  const failWrite = () => { saved = false; hadWriteFailure = true; markGap(storage, identity.projectId); return false }

  // Fresh read-merge-write of this attempt's own row. Under Web Locks this is
  // the critical section; without them it detects interleaved writers.
  const writeMerged = (): boolean => {
    if (!storage || !local) return failWrite()
    for (let tries = 0; tries < MAX_WRITE_ATTEMPTS; tries++) {
      const current = readStoredLedger(storage, identity.projectId)
      if (current.status !== 'available') return failWrite()
      const stored = current.entries.find(entry => entry.proposalId === identity.proposalId)
      if (stored && (stored.sectionId !== identity.sectionId || stored.action !== identity.action)) return failWrite()
      // First terminal outcome wins across tabs, as it does within one attempt.
      const keepStored = stored && (rank(stored) > rank(local)
        || (stored.outcome !== 'requested' && (stored.outcome !== local.outcome || rank(stored) === rank(local))))
      const row = keepStored ? stored : local
      const next = stored ? { lost: current.lost, entries: current.entries.map(entry => entry.proposalId === identity.proposalId ? row : entry) } : cap([...current.entries, row], current.lost)
      const body = ledgerBody(identity.projectId, current, next, now())
      try {
        // Another writer landed between our read and now: merge again.
        if (storage.getItem(storageKey) !== current.raw) continue
        storage.setItem(storageKey, body)
        if (storage.getItem(storageKey) !== body) {
          const after = readStoredLedger(storage, identity.projectId).entries.find(entry => entry.proposalId === identity.proposalId)
          if (!after || rank(after) < rank(row)) continue
        }
      } catch { return failWrite() }
      saved = true
      return true
    }
    return failWrite()
  }

  const persist = (): boolean => {
    if (!locks) return writeMerged()
    // Writes coalesce: each locked section writes the latest local row.
    queue = queue.then(async () => {
      const signal = lockTimeoutMs > 0 && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(lockTimeoutMs) : undefined
      await locks.request(storageKey, signal ? { mode: 'exclusive', signal } : { mode: 'exclusive' }, () => { writeMerged() })
    }).catch(() => { failWrite() })
    return !hadWriteFailure
  }

  const mutate = (change: (previous: AiLedgerEntry) => AiLedgerEntry | null): boolean => {
    if (!initial) return failWrite()
    const current = readStoredLedger(storage, identity.projectId)
    const previous = current.entries.find(entry => entry.proposalId === identity.proposalId)
    if (previous && (previous.sectionId !== identity.sectionId || previous.action !== identity.action)) return false
    const updated = change(local || previous || initial)
    if (!updated) return false
    const projected = projectEntry(updated, identity.projectId)
    if (!projected) return false
    // Persistence can fail independently of the real request lifecycle. Keep
    // that lifecycle so a later finally/cancel cannot falsify the outcome.
    local = projected
    if (!storage || current.status !== 'available') return failWrite()
    return persist()
  }

  // Repair: a tab that does not take the lock (older bundle, no Web Locks)
  // may overwrite the ledger with a stale copy. Re-merge our row when that
  // happens, for a bounded lifetime.
  // Removals and clear() are deliberate deletions: never resurrect the ledger.
  const onStorage = (event: StorageChange) => {
    if (!local || event.key !== storageKey || typeof event.newValue !== 'string') return
    const current = readStoredLedger(storage, identity.projectId)
    if (current.status !== 'available') return
    const stored = current.entries.find(entry => entry.proposalId === identity.proposalId)
    if (stored ? rank(stored) < rank(local) : current.entries.length < MAX_AI_LEDGER_ROWS) persist()
  }
  let listening = false
  let stopTimer: ReturnType<typeof setTimeout> | null = null
  const dispose = () => {
    if (listening && events) events.removeEventListener('storage', onStorage)
    listening = false
    if (stopTimer !== null) clearTimeout(stopTimer)
    stopTimer = null
  }
  if (events && storage) {
    events.addEventListener('storage', onStorage)
    listening = true
    stopTimer = setTimeout(dispose, 15 * 60 * 1000)
  }

  const finish = (outcome: Exclude<Outcome, 'requested'>) => mutate(previous => previous.outcome === 'requested' ? { ...previous, outcome, finishedAt: now() } : null)
  mutate(previous => previous)
  return {
    projectId: identity.projectId, proposalId: identity.proposalId,
    /** False once any write failed or a lock could not be taken; queued locked writes count as pending, not failed. */
    get saved() { return saved || (!!locks && !!local) ? !hadWriteFailure : false },
    /** Resolves after queued locked writes finish, with the final saved state. */
    settled: async () => { await queue; return saved && !hadWriteFailure },
    dispose,
    setResponseIdentity: (model: string | null, traceRequestId: string | null) => mutate(previous => previous.outcome === 'requested' ? {
      ...previous, ...(opaque(model) ? { model } : {}), ...(opaque(traceRequestId) ? { traceRequestId } : {}),
    } : null),
    complete: () => finish('completed'), fail: () => finish('failed'), cancel: () => finish('cancelled'),
    decide: (decision: Exclude<Decision, 'none'>) => mutate(previous => previous.outcome === 'completed' && previous.decision === 'none' ? { ...previous, decision, decidedAt: now() } : null),
  }
}

/**
 * Reports an attempt's saved state now and again once its queued locked
 * writes settle, so a UI can refresh history and surface a late failure
 * (lock timeout, quota) instead of trusting the optimistic first answer.
 */
export function watchAiLedgerAttempt(attempt: { readonly saved: boolean; settled(): Promise<boolean> }, onUpdate: (saved: boolean) => void): Promise<void> {
  onUpdate(attempt.saved)
  return attempt.settled().then(() => onUpdate(attempt.saved), () => onUpdate(false))
}

/**
 * Spaja redke iz sigurnosne kopije ili s poslužitelja u evidenciju ovog uređaja. Red s istim `proposalId` ne udvostručuje
 * se: ostaje onaj koji je dalje stigao. Neispravan red ne ulazi, ali se broji. Bez promjene ništa se ne zapisuje.
 */
export async function mergeAiLedger(storage: LocalStorage, projectId: string, incoming: { entries: readonly unknown[]; gaps?: Partial<AiLedgerGaps> }, options: Pick<AiLedgerAttemptOptions, 'locks' | 'lockTimeoutMs'> & { now?: () => string } = {}): Promise<boolean> {
  if (!storage || !opaque(projectId)) return false
  const now = options.now ?? (() => new Date().toISOString())
  const parsed = incoming.entries.map(value => projectEntry(value, projectId))
  const rows = parsed.filter((entry): entry is AiLedgerEntry => entry !== null)
  const lost = count(incoming.gaps?.lost) + parsed.length - rows.length
  let ok = false
  const write = () => {
    for (let tries = 0; tries < MAX_WRITE_ATTEMPTS && !ok; tries++) {
      const current = readStoredLedger(storage, projectId)
      if (current.status !== 'available') return
      const byId = new Map(current.entries.map(entry => [entry.proposalId, entry]))
      let changed = false
      for (const row of rows) {
        const known = byId.get(row.proposalId)
        if (known && rank(known) >= rank(row)) continue
        byId.set(row.proposalId, row)
        changed = true
      }
      const legacy = current.legacy || incoming.gaps?.legacy === true
      if (!changed && lost <= current.lost && legacy === current.legacy) { ok = true; return }
      const merged = [...byId.values()].sort((a, b) => Date.parse(a.requestedAt) - Date.parse(b.requestedAt))
      const since = current.fullSince ?? (date(incoming.gaps?.fullSince) ? incoming.gaps.fullSince : undefined)
      const body = ledgerBody(projectId, { ...current, legacy, ...(since ? { fullSince: since } : {}) }, cap(merged, Math.max(current.lost, lost)), now())
      try {
        if (storage.getItem(key(projectId)) !== current.raw) continue
        storage.setItem(key(projectId), body)
        ok = storage.getItem(key(projectId)) === body
      } catch { return }
    }
  }
  const locks = options.locks === undefined ? defaultLocks() : options.locks
  try {
    if (locks) await locks.request(key(projectId), { mode: 'exclusive', signal: AbortSignal.timeout(options.lockTimeoutMs ?? 5000) }, write)
    else write()
  } catch { /* brava nije dobivena */ }
  if (!ok || incoming.gaps?.failedWrites) markGap(storage, projectId)
  return ok
}
