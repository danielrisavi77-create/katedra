// Cijeli rad u jednom razgovoru unutar agentnog runa (pipelineVersion 3). Razgovor traje dulje od leasea koraka, pa se dijeli na
// odsječke: svaki je jedno naplaćeno izvođenje s vlastitim ključem i sprema stanje nakon sebe. Nakon isteka leasea isti pokušaj
// vraća gotove odsječke pod istim ključevima bez nove naplate i nastavlja od zadnjega.
import { createHash } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

import { WHOLE_PAPER_LIMITS, type WholePaperV1 } from '../manuscript/whole-paper'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'
import type { WholePaperModel } from '../server/writing-agent/availability'
import type { WriterBrief } from '../server/writing-agent/prompts'
import { countPartWords } from '../server/writing-agent/paper-tools'
import type { SourceReader } from '../server/writing-agent/read-source'
import { interruptWriter, startWriter, stepWriter, WRITER_MAX_RETRIES, type WriterDeps, type WriterFailure, type WriterState } from '../server/writing-agent/run'
import { listedSources } from '../server/writing-agent/sources'
import { executeBilledOperation, type BillingDatabase } from './billed-provider-execution'
import { AgentBillingReconciliationError } from './billing-errors'
import type { UsageRecord } from './contracts'
import type { ProviderExecutionContext } from './provider-execution-recovery.server'
import { AgentStepBlockedError } from './step-errors'

/** Gornja granica troška cijelog rada u USD (probni radovi: oko 5, 8 i 13). */
export const WHOLE_PAPER_MAX_COST_USD: Readonly<Record<ManuscriptV1['workType'], number>> = { s: 8, z: 12, d: 16, p: 16, r: 16 }
/** Novi potez počinje samo kad u leaseu ostaje ovoliko vremena. */
export const WHOLE_PAPER_TURN_MIN_MS = 150_000
/** Najviše izlaza u jednom potezu. */
const TURN_OUTPUT_TOKENS = 32_000
/** Izlaz po kojem se rezervira odsječak od nekoliko poteza; rezervacija mora pokriti i ulaz koji nije u otisku. */
const CHUNK_OUTPUT_TOKENS = 64_000
/**
 * Odsječak koji počinje pripremom izvora ili provjerom prema njima piše malo, pa rezervira samo jedan pun potez: s rezervom za pisanje provjera
 * bi otpala i kad Pass pokriva njezin stvarni trošak. Ovisi samo o zapisanom stanju, pa je pri oporavku ista.
 */
const CHECK_CHUNK_OUTPUT_TOKENS = TURN_OUTPUT_TOKENS
/** Odgovor izvođenja smije imati 1.500.000 bajtova; odsječak se zatvara ranije, a potez koji bi prešao granicu odbacuje. */
const CHUNK_SOFT_CHARS = 600_000
const CHUNK_MAX_CHARS = 1_300_000
/** Zamjenski ključevi za izgubljen odsječak. */
const REPLACEMENTS = 2
/** Zabilježen odgovor čija pohrana nije potvrđena dobiva ovoliko vremena prije zamjene. */
export const WHOLE_PAPER_CUSTODY_WAIT_MS = 20 * 60_000

interface Chunk { base: string; data: string }

export interface WholePaperRun {
  db: BillingDatabase
  execution: ProviderExecutionContext
  userId: string
  projectId: string
  runId: string
  attempt: number
  /** Ključ naplate odsječka; zamjenski ključ ima nastavak. */
  requestId: (chunk: string) => string
  brief: WriterBrief
  writer: WholePaperModel & { read: SourceReader; turn?: WriterDeps['turn'] }
  maxCostUsd: number
  now: () => number
  /** Ostatak leasea umanjen za pričuvu za naplatu i pohranu. */
  remainingMs: () => number
  /**
   * Odluka o novom odsječku. AgentStepBlockedError zaustavlja pisanje i predaje što postoji; svaka druga greška prolazi do
   * radnika. `last` je trenutak zadnjeg gotovog odsječka, null prije prvoga.
   */
  authorize: (last: string | null) => Promise<void>
  /** Greška koja isti pokušaj nastavlja u sljedećem leaseu. */
  defer: () => Error
}

const FAILURE_TEXT: Readonly<Record<WriterFailure, string>> = {
  model: 'AI model nije odgovorio ni nakon više pokušaja.',
  refused: 'AI model je odbio nastaviti ovaj rad.',
  truncated: 'AI odgovor je odrezan jer je dosegnuo najveću duljinu.',
  too_short: 'Napisani tekst je prekratak za cijeli rad.',
  cost_limit: 'Dosegnuta je granica troška za jedan rad.',
  turn_limit: 'Dosegnut je najveći broj koraka za jedan rad.',
  interrupted: 'Pisanje je prekinuto prije kraja.',
  unreadable: 'Popis mjesta koja provjera nije uspjela potvrditi nije čitljiv, pa provjera ne vrijedi kao dovršena.',
}

const isActive = (state: WriterState): boolean => state.phase !== 'done' && state.phase !== 'failed'
/** Razgovor se potpisuje zadnji: spremljeno stanje ima isti sadržaj, ali drukčiji red ključeva od onoga u memoriji. */
const digest = (state: WriterState | null): string => {
  if (!state) return 'start'
  const { messages, ...rest } = state
  return createHash('sha256').update(JSON.stringify([rest, messages])).digest('hex')
}

/**
 * Stanje bez razgovora i samo nove poruke. Zapis je neproziran niz: omotnica naplate slaže ključeve objekata po abecedi, a
 * poruke se provideru moraju vratiti točno onakve kakve su stigle.
 */
export function encodeChunk(previous: WriterState | null, next: WriterState): Chunk {
  let from = 0
  while (previous && from < previous.messages.length && previous.messages[from] === next.messages[from]) from += 1
  const { messages, ...state } = next
  return { base: digest(previous), data: gzipSync(JSON.stringify({ state, from, messages: messages.slice(from) })).toString('base64') }
}

export function decodeChunk(previous: WriterState | null, chunk: Chunk): WriterState {
  if (chunk.base !== digest(previous)) throw new AgentStepBlockedError('invalid_output', 'Spremljeni dijelovi rada ne nastavljaju se jedan na drugi.')
  const { state, from, messages } = JSON.parse(gunzipSync(Buffer.from(chunk.data, 'base64')).toString('utf8'))
  return { ...state, messages: [...(previous?.messages.slice(0, from) ?? []), ...messages] }
}

/** Potez koji nije stigao do kraja: razgovor ostaje na prethodnom, a poznata potrošnja se pamti. */
function lostTurn(before: WriterState, spent: WriterState = before): WriterState {
  const { usage, costUsd, searches } = spent
  const state = { ...before, usage, costUsd, searches, turns: before.turns + 1 }
  return before.retries < WRITER_MAX_RETRIES ? { ...state, retries: before.retries + 1 } : interruptWriter(state, 'interrupted')
}

/** Koliko se nakon prekida čeka da potez javi trošak poziva koji su bili u tijeku. */
const SETTLE_MS = 1_000

/** Prekid čeka i alate: čitanje izvora koje visi ne smije nadživjeti lease. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('rok')), { once: true })
    work.then(resolve, reject)
  })
}

/** Potezi dok u leaseu ima mjesta. Nikad ne baca: greška nakon početka ostavila bi plaćen odsječak nerazriješen. */
async function writeChunk(run: WholePaperRun, previous: WriterState | null): Promise<{ value: Chunk; usage: UsageRecord }> {
  const start = previous ?? startWriter(run.brief)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(1, run.remainingMs()))
  const deps: WriterDeps = { ...run.writer, maxCostUsd: run.maxCostUsd, maxOutputTokens: TURN_OUTPUT_TOKENS, signal: controller.signal }
  let current = start
  // Potrošnja poteza poznata je prije čitanja izvora; prekid u čitanju ne smije je izgubiti.
  let spentState = start
  deps.onSpent = (state) => { spentState = state }
  let value = encodeChunk(previous, current)
  try {
    do {
      const before = current
      spentState = before
      const step = stepWriter(before, run.brief, deps)
      const next = await untilAborted(step, controller.signal).catch(async () => {
        if (controller.signal.aborted) await Promise.race([step.catch(() => null), new Promise((resolve) => setTimeout(resolve, SETTLE_MS))])
        return lostTurn(before, spentState)
      })
      const encoded = encodeChunk(previous, next)
      current = encoded.data.length > CHUNK_MAX_CHARS ? lostTurn(before, next) : next
      value = current === next ? encoded : encodeChunk(previous, current)
      // Neuspio potez ponavlja se u sljedećem odsječku, a ne odmah: provider koji odbija zahtjeve treba vremena.
    } while (isActive(current) && !current.retries && value.data.length < CHUNK_SOFT_CHARS && run.remainingMs() >= WHOLE_PAPER_TURN_MIN_MS)
  } finally { clearTimeout(timer) }
  const spent = (key: keyof WriterState['usage']) => current.usage[key] - start.usage[key]
  const usage = { inputTokens: spent('inputTokens'), outputTokens: spent('outputTokens'), cachedInputTokens: spent('cachedInputTokens'), cacheWriteInputTokens: spent('cacheWriteInputTokens') }
  // Izvođenje bez potrošnje kanonski ostaje nerazriješeno zauvijek, a neuspio poziv zna ne javiti nijedan token.
  return { value, usage: usage.inputTokens + usage.outputTokens > 0 ? usage : { inputTokens: 1, outputTokens: 0 } }
}

/** Odsječak pod svojim ključem, a kad je njegov odgovor dokazano izgubljen, pod zamjenskim. */
async function billedChunk(run: WholePaperRun, n: number, previous: WriterState | null, last: string | null) {
  let fresh = false
  const waited = (startedAt: number) => run.now() - startedAt >= WHOLE_PAPER_CUSTODY_WAIT_MS
  // Izvornik je izgubljen samo ako ga je ovaj poziv odbio oporaviti: sat koji istekne usred oporavka ne smije stvoriti zamjenu uz naplaćen izvornik.
  let refused = false
  const execute = (replacement: number) => { refused = false; return executeBilledOperation<Chunk>(run.db, {
    operation: 'provider', execution: run.execution, provider: run.writer.model.provider, model: run.writer.model.id, agent: 'writing',
    runId: run.runId, attempt: run.attempt, userId: run.userId, projectId: run.projectId,
    requestId: run.requestId(`${n}${replacement ? `:r${replacement}` : ''}`),
    // Ulaz je namjerno samo oznaka: sadržaj razgovora ovisi o odgovorima modela, a otisak mora biti isti pri oporavku.
    payload: { kind: 'whole_paper', version: 1, chunk: n, replacement }, maxOutputTokens: previous?.phase === 'prepare' || previous?.phase === 'check' ? CHECK_CHUNK_OUTPUT_TOKENS : CHUNK_OUTPUT_TOKENS,
    authorizeStart: () => run.authorize(last),
    recoverRecorded: (startedAt) => { refused = waited(startedAt); return !refused },
    execute: () => { fresh = true; return writeChunk(run, previous) },
  }) }
  /**
   * Korak drži jedan radnik, a poziv se prekida prije isteka leasea. Kad baza zato kaže da je izvođenje počelo i nema odgovora,
   * odgovor više ne može stići. Odgovor koji je zabilježen, a pohrana mu nije potvrđena, dobiva vrijeme da se potvrdi; nakon
   * toga se više ne oporavlja (`recoverRecorded`), pa svaki kasniji lease dolazi do iste zamjene i izvornik se ne naplaćuje.
   */
  const isLost = (error: AgentBillingReconciliationError): boolean =>
    error.executionStatus === 'unresolved' || (error.executionStatus === 'response_recorded' && refused)
  for (let replacement = 0; replacement <= REPLACEMENTS; replacement += 1) {
    try {
      // Izgubljena potvrda: drugi poziv istog ključa vraća izvorni odgovor bez novog poziva modela.
      const result = await execute(replacement).catch((error: unknown) => {
        if (error instanceof AgentBillingReconciliationError && error.billingState === 'pending_reconciliation') return execute(replacement)
        throw error
      })
      return { ...result, fresh }
    } catch (error) {
      if (!(error instanceof AgentBillingReconciliationError)) throw error
      // Odgovor je spremljen, a stanje Passa ga ni nakon čekanja ne pokriva: predaje se ono što je dotad plaćeno. Prolazan kvar nastavlja čekati.
      if (error.insufficientBalance && error.startedAt !== undefined && waited(error.startedAt)) throw new AgentStepBlockedError('pass_budget_exhausted', 'Zadnji dio pisanja nije bilo moguće naplatiti.')
      if (!isLost(error)) throw error
    }
  }
  throw new AgentStepBlockedError('billing_reconciliation_pending', 'Dio pisanja je više puta izgubljen prije spremanja.')
}

function addUsage(a: UsageRecord, b: UsageRecord): UsageRecord {
  const sum = (key: 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'cacheWriteInputTokens') => (a[key] ?? 0) + (b[key] ?? 0)
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cachedInputTokens: sum('cachedInputTokens'), cacheWriteInputTokens: sum('cacheWriteInputTokens') }
}

const clip = (value: string, max: number = WHOLE_PAPER_LIMITS.field): string => (value.length <= max ? value : `${value.slice(0, max - 1)}…`)

/** Djelo koje je pisac upisao ili ispravio nema presudu ni potpis: studio ga dodaje tek nakon probira. */
const changedSources = (state: WriterState, own: readonly ManuscriptSourceV1[]): ManuscriptSourceV1[] => {
  const known = new Map(own.map((source) => [source.id, JSON.stringify(source)]))
  return listedSources(state.sources).filter((source) => known.get(source.id) !== JSON.stringify(source))
}

/** Zašto rad nije dovršen; potrošen Pass nije isto što i kvar. */
const stopText = (code: WriterFailure, stop: AgentStepBlockedError | null): string =>
  stop?.code === 'pass_budget_exhausted' ? 'Pass za ovaj rad nema dovoljno sredstava za nastavak.' : FAILURE_TEXT[code]

/** Najmanji udio planiranih riječi uz koji predano poglavlje pri prekidu pisanja vrijedi kao cijelo. */
const WHOLE_SECTION_SHARE = 0.8

/** Dugo poglavlje stiže u više predaja, pa predan početak još nije cijelo poglavlje ni kad je ukupan opseg dosegnut. */
const writtenOut = (state: WriterState, brief: WriterBrief): boolean =>
  countPartWords(state.parts) >= brief.spec.totalWords.min
  && brief.sections.every((section) => countPartWords(state.parts.filter((part) => part.id === section.id)) >= (section.words ?? 0) * WHOLE_SECTION_SHARE)

export function toWholePaper(state: WriterState, brief: WriterBrief, provider: string, stop: AgentStepBlockedError | null = null): WholePaperV1 {
  const texts = brief.sections.flatMap((section) => {
    const text = state.parts.find((part) => part.id === section.id)?.tekst
    return text ? [{ sectionId: section.id, text }] : []
  })
  const stopped = state.failure ?? state.checkFailed
  // Prekid nakon zadnjeg predanog dijela ne čini rad necijelim: nedostaje mu samo provjera prema izvorima.
  const whole = texts.length === brief.sections.length && (!state.failure || (state.failure !== 'too_short' && writtenOut(state, brief)))
  return {
    schemaVersion: 1,
    provider,
    status: !whole ? 'incomplete' : stopped ? 'unchecked' : 'checked',
    texts,
    sourceIds: listedSources(state.sources).map((source) => source.id),
    sources: changedSources(state, brief.sources ?? []),
    changes: (state.report?.promjene ?? []).slice(0, WHOLE_PAPER_LIMITS.changes).map((item) => ({ before: clip(item.prije), after: clip(item.poslije), why: clip(item.zasto) })),
    unchecked: [
      ...(stopped ? [{ place: '', reason: stopText(stopped, stop) }] : []),
      ...(state.report?.neprovjereno ?? []).map((item) => ({ place: clip(item.mjesto), reason: clip(item.razlog) })),
    ].slice(0, WHOLE_PAPER_LIMITS.unchecked),
  }
}

/** Piše ili nastavlja rad. Baca samo kad nema što predati ili kad se isti pokušaj mora nastaviti kasnije. */
export async function runWholePaper(run: WholePaperRun): Promise<{ paper: WholePaperV1; usage: UsageRecord }> {
  let state: WriterState | null = null
  let last: string | null = null
  let usage: UsageRecord = { inputTokens: 0, outputTokens: 0 }
  let stopped: AgentStepBlockedError | null = null
  for (let n = 1; !state || isActive(state); n += 1) {
    try {
      const chunk = await billedChunk(run, n, state, last)
      usage = addUsage(usage, chunk.usage)
      last = chunk.createdAt ?? last
      state = decodeChunk(state, chunk.value)
      if (chunk.fresh && state.retries && isActive(state)) throw run.defer()
    } catch (error) {
      if (!(error instanceof AgentStepBlockedError) || !state) throw error
      stopped = error
      state = interruptWriter(state, 'interrupted')
    }
  }
  if (state.parts.length) return { paper: toWholePaper(state, run.brief, run.writer.model.provider, stopped), usage }
  const blocked = stopped ?? new AgentStepBlockedError('invalid_output', FAILURE_TEXT[state.failure ?? 'interrupted'])
  blocked.billed = { output: '', citations: [], provider: run.writer.model.provider, usage, billingState: 'settled' }
  throw blocked
}
