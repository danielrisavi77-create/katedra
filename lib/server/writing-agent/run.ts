// Pisanje cijelog rada u jednom potezu: razgovor u kojem model traži, čita i piše (write), pa nov razgovor koji rad provjerava prema
// izvorima (check). Stanje je običan JSON i svaki potez ga vraća novim: posao od desetak minuta tako se dijeli na korake radnika, a
// prekid gubi najviše jedan potez. Nijedna ruta ovo još ne poziva, pa je za korisnike isključeno.
import { costUsd, type ModelSpec } from '../ai/model-registry'
import type { NormalizedUsage } from '../ai/providers'
import { WEB_SEARCH_BLOCKED_DOMAINS, WEB_SEARCH_FEE_USD, WEB_SEARCH_TOOL_TYPE } from '../sources/web-search'
import { applyFix, countWords, FIX_TOOL, joinParts, SUBMIT_PART_TOOL, submitPart, type PaperChange, type PaperPart } from './paper-tools'
import { runTurn, type Block, type TurnMessage, type TurnRequest, type TurnResult } from './model-turn'
import { buildCheckTask, buildWriterTask, WRITER_SYSTEM, type WriterBrief } from './prompts'
import { READ_SOURCE_TOOL, type ReadRequest, type SourceReader } from './read-source'

export type WriterFailure = 'model' | 'refused' | 'truncated' | 'too_short' | 'cost_limit' | 'turn_limit'
export interface CheckReport { promjene: PaperChange[]; neprovjereno: Array<{ mjesto: string; razlog: string }> }
export interface WriterState {
  version: 1
  phase: 'write' | 'check' | 'done' | 'failed'
  /** Razgovor tekuće faze; samo se dodaje. */
  messages: TurnMessage[]
  /** Dijelovi predani u fazi pisanja. */
  parts: PaperPart[]
  /** Pisac je već jednom upozoren da rad nije cijel. */
  reminded: boolean
  draft: string | null
  /** U fazi provjere nacrt s dosadašnjim ispravcima, na kraju gotov rad. */
  paper: string | null
  report: CheckReport | null
  /** Rad je napisan, ali provjera nije dovršena: rad se predaje i to se kaže studentu. */
  checkFailed: WriterFailure | null
  failure: WriterFailure | null
  turns: number
  retries: number
  searches: number
  usage: NormalizedUsage
  costUsd: number
}

export interface WriterDeps {
  model: ModelSpec
  apiKey: string
  read: SourceReader
  /** Gornja granica troška cijelog rada u USD; provjerava se prije svakog poteza. */
  maxCostUsd: number
  /** Trenutak (ms) nakon kojeg se novi potez ne počinje. */
  deadline?: number
  clock?: () => number
  signal?: AbortSignal
  fetchImpl?: TurnRequest['fetchImpl']
  turn?: (request: TurnRequest) => Promise<TurnResult>
}

export const WRITER_MAX_OUTPUT_TOKENS = 64_000
const WRITER_MAX_TURNS = 120
const WRITER_MAX_RETRIES = 4
const SEARCHES_PER_TURN = 10
/** Kraći tekst nije cijeli rad, a provjera koja ispusti više od petine teksta nije ispravak. */
const MIN_DRAFT_SHARE = 0.6
const MIN_CHECKED_SHARE = 0.8

const SOURCE_TOOLS = [
  { type: WEB_SEARCH_TOOL_TYPE, name: 'web_search', max_uses: SEARCHES_PER_TURN, blocked_domains: [...WEB_SEARCH_BLOCKED_DOMAINS], user_location: { type: 'approximate', country: 'HR', timezone: 'Europe/Zagreb' } },
  READ_SOURCE_TOOL,
]

const TOOLS = { write: [...SOURCE_TOOLS, SUBMIT_PART_TOOL], check: [...SOURCE_TOOLS, FIX_TOOL] }

const zero = (): NormalizedUsage => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 })

export function startWriter(brief: WriterBrief): WriterState {
  return { version: 1, phase: 'write', messages: [{ role: 'user', content: buildWriterTask(brief) }], parts: [], reminded: false, draft: null, paper: null, report: null, checkFailed: null, failure: null, turns: 0, retries: 0, searches: 0, usage: zero(), costUsd: 0 }
}

const answerText = (content: Block[]): string => content.flatMap((block) => (block.type === 'text' ? [String(block.text ?? '')] : [])).join('')

/** Mjesta koja provjera nije uspjela potvrditi; null kad odgovor nije čitljiv. */
function parseUnchecked(text: string): CheckReport['neprovjereno'] | null {
  try {
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { neprovjereno?: unknown }
    if (!Array.isArray(raw.neprovjereno)) return null
    return raw.neprovjereno.flatMap((item) => (item && typeof item === 'object' ? [{ mjesto: String(item.mjesto ?? ''), razlog: String(item.razlog ?? '') }] : []))
  } catch { return null }
}

/** Ulaz alata piše model: samo poznata polja, samo tekst. */
function readRequest(input: unknown): ReadRequest | null {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (typeof raw.url !== 'string' || !raw.url) return null
  const text = (key: string) => (typeof raw[key] === 'string' && raw[key] ? { [key]: String(raw[key]).slice(0, 400) } : {})
  return { url: raw.url, ...text('stranice'), ...text('trazi'), ...text('prva_stranica') }
}

/** Čitanja idu usporedno, a predaja i ispravci redom kojim ih je model poslao jer mijenjaju rad. */
async function runTools(state: WriterState, content: Block[], read: SourceReader): Promise<{ state: WriterState; results: Block[] }> {
  let next = state
  const change = (block: Block): { ok: boolean; message: string } => {
    if (block.name === SUBMIT_PART_TOOL.name && next.phase === 'write') {
      const outcome = submitPart(next.parts, block.input)
      if (outcome.ok) next = { ...next, parts: outcome.value }
      return outcome
    }
    if (block.name === FIX_TOOL.name && next.phase === 'check') {
      const outcome = applyFix(next.paper ?? '', block.input)
      if (outcome.ok) next = { ...next, paper: outcome.value.paper, report: { neprovjereno: [], promjene: [...(next.report?.promjene ?? []), outcome.value.change] } }
      return outcome
    }
    return { ok: false, message: 'Taj alat ovdje nije dostupan.' }
  }
  const pending = content.filter((block) => block.type === 'tool_use').map(async (block): Promise<Block> => {
    const result = (ok: boolean, text: string): Block => ({ type: 'tool_result', tool_use_id: block.id, ...(ok ? {} : { is_error: true }), content: text })
    if (block.name !== READ_SOURCE_TOOL.name) { const outcome = change(block); return result(outcome.ok, outcome.message) }
    const request = readRequest(block.input)
    if (!request) return result(false, 'Neispravan poziv alata: potrebno je polje url.')
    try { return result(true, await read(request)) } catch { return result(false, 'Izvor se nije otvorio.') }
  })
  const results = await Promise.all(pending)
  return { state: next, results }
}

/** Neuspjeh pisanja zaustavlja rad; prekinuta provjera predaje rad s dosadašnjim ispravcima uz oznaku. */
function stop(state: WriterState, code: WriterFailure): WriterState {
  return state.phase === 'check' ? { ...state, phase: 'done', messages: [], checkFailed: code } : { ...state, phase: 'failed', failure: code }
}

function finish(state: WriterState, brief: WriterBrief, content: Block[]): WriterState {
  if (state.phase === 'check') {
    if (countWords(state.paper ?? '') < countWords(state.draft ?? '') * MIN_CHECKED_SHARE) return { ...stop(state, 'too_short'), paper: state.draft, report: null }
    return { ...state, phase: 'done', messages: [], report: { promjene: state.report?.promjene ?? [], neprovjereno: parseUnchecked(answerText(content)) ?? [] } }
  }
  const draft = joinParts(state.parts)
  const { min } = brief.spec.totalWords
  if (countWords(draft) < min * MIN_DRAFT_SHARE) {
    if (state.reminded) return stop(state, 'too_short')
    return { ...state, reminded: true, messages: [...state.messages, { role: 'user', content: `Rad nije cijel: alatom predaj_dio predano je ${countWords(draft)} riječi, a najmanji opseg je ${min}. Predaj dijelove koji nedostaju.` }] }
  }
  return { ...state, phase: 'check', draft, paper: draft, messages: [{ role: 'user', content: buildCheckTask(brief, draft) }] }
}

/** Jedan potez. Ulazno stanje se ne mijenja, pa ga pozivatelj smije ponoviti. */
export async function stepWriter(state: WriterState, brief: WriterBrief, deps: WriterDeps): Promise<WriterState> {
  if (state.phase === 'done' || state.phase === 'failed') return state
  if (state.costUsd >= deps.maxCostUsd) return stop(state, 'cost_limit')
  if (state.turns >= WRITER_MAX_TURNS) return stop(state, 'turn_limit')
  const result = await (deps.turn ?? runTurn)({
    model: deps.model, apiKey: deps.apiKey, system: WRITER_SYSTEM, messages: state.messages, tools: TOOLS[state.phase], effort: 'medium',
    maxOutputTokens: Math.min(WRITER_MAX_OUTPUT_TOKENS, deps.model.maxOutputTokens), signal: deps.signal, fetchImpl: deps.fetchImpl,
  })
  const usage = result.usage ?? zero()
  const searches = result.ok ? result.searches : 0
  const next: WriterState = {
    ...state,
    turns: state.turns + 1,
    searches: state.searches + searches,
    usage: { inputTokens: state.usage.inputTokens + usage.inputTokens, outputTokens: state.usage.outputTokens + usage.outputTokens, cachedInputTokens: state.usage.cachedInputTokens + usage.cachedInputTokens, cacheWriteInputTokens: state.usage.cacheWriteInputTokens + usage.cacheWriteInputTokens },
    costUsd: state.costUsd + costUsd(deps.model, usage) + searches * WEB_SEARCH_FEE_USD,
  }
  if (result.ok === false) return result.retry && state.retries < WRITER_MAX_RETRIES ? { ...next, retries: state.retries + 1 } : stop(next, result.code === 'refused' ? 'refused' : 'model')
  if (result.stop === 'max_tokens') return stop(next, 'truncated')
  if (result.stop === 'other') return stop(next, 'model')
  const messages: TurnMessage[] = [...state.messages, { role: 'assistant', content: result.content }]
  if (result.stop === 'pause_turn') return { ...next, retries: 0, messages }
  if (result.stop === 'tool_use') {
    const done = await runTools({ ...next, retries: 0 }, result.content, deps.read)
    return { ...done.state, messages: [...messages, { role: 'user', content: done.results }] }
  }
  return finish({ ...next, retries: 0, messages }, brief, result.content)
}

/** Potezi do kraja rada ili do roka. `save` sprema stanje nakon svakog poteza. */
export async function advanceWriter(state: WriterState, brief: WriterBrief, deps: WriterDeps, save?: (state: WriterState) => Promise<void>): Promise<WriterState> {
  const clock = deps.clock ?? (() => Date.now())
  let current = state
  while (current.phase === 'write' || current.phase === 'check') {
    if (deps.signal?.aborted || (deps.deadline !== undefined && clock() >= deps.deadline)) return current
    current = await stepWriter(current, brief, deps)
    await save?.(current)
  }
  return current
}
