// Pisanje cijelog rada u jednom potezu: razgovor u kojem model traži, čita i piše (write), pa nov razgovor koji rad provjerava prema
// izvorima (check). Stanje je običan JSON i svaki potez ga vraća novim: posao od desetak minuta tako se dijeli na korake radnika, a
// prekid gubi najviše jedan potez. Nijedna ruta ovo još ne poziva, pa je za korisnike isključeno.
import { costUsd, type ModelSpec } from '../ai/model-registry'
import type { NormalizedUsage } from '../ai/providers'
import { WEB_SEARCH_BLOCKED_DOMAINS, WEB_SEARCH_FEE_USD, WEB_SEARCH_TOOL_TYPE } from '../sources/web-search'
import { runTurn, type Block, type TurnMessage, type TurnRequest, type TurnResult } from './model-turn'
import { buildCheckTask, buildWriterTask, REPORT_MARK, WRITER_SYSTEM, type WriterBrief } from './prompts'
import { READ_SOURCE_TOOL, type ReadRequest, type SourceReader } from './read-source'

export type WriterFailure = 'model' | 'refused' | 'truncated' | 'too_short' | 'cost_limit' | 'turn_limit'
export interface CheckReport { promjene: Array<{ prije: string; poslije: string; zasto: string }>; neprovjereno: Array<{ mjesto: string; razlog: string }> }
export interface WriterState {
  version: 1
  phase: 'write' | 'check' | 'done' | 'failed'
  /** Razgovor tekuće faze; samo se dodaje. */
  messages: TurnMessage[]
  draft: string | null
  paper: string | null
  report: CheckReport | null
  /** Rad je napisan, ali provjera nije dala upotrebljiv ispravak: predaje se nacrt i to se kaže studentu. */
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
/** Kraći odgovor nije rad, a provjera koja ispusti više od petine teksta nije ispravak. */
const MIN_DRAFT_SHARE = 0.6
const MIN_CHECKED_SHARE = 0.8

const TOOLS = [
  { type: WEB_SEARCH_TOOL_TYPE, name: 'web_search', max_uses: SEARCHES_PER_TURN, blocked_domains: [...WEB_SEARCH_BLOCKED_DOMAINS], user_location: { type: 'approximate', country: 'HR', timezone: 'Europe/Zagreb' } },
  READ_SOURCE_TOOL,
]

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length
const zero = (): NormalizedUsage => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 })

export function startWriter(brief: WriterBrief): WriterState {
  return { version: 1, phase: 'write', messages: [{ role: 'user', content: buildWriterTask(brief) }], draft: null, paper: null, report: null, checkFailed: null, failure: null, turns: 0, retries: 0, searches: 0, usage: zero(), costUsd: 0 }
}

/** Tekst nakon zadnjeg poziva alata: ono prije njega su bilješke tijeka. Kreće od prvog naslova. */
function finalText(content: Block[]): string {
  const last = content.map((block) => block.type !== 'text' && block.type !== 'thinking').lastIndexOf(true)
  const text = content.slice(last + 1).flatMap((block) => (block.type === 'text' ? String(block.text ?? '') : [])).join('')
  const heading = text.search(/^#/m)
  return (heading > 0 ? text.slice(heading) : text).trim()
}

function parseReport(text: string): CheckReport {
  const list = (value: unknown, keys: string[]) => (Array.isArray(value) ? value : []).flatMap((item) => (item && typeof item === 'object' ? [Object.fromEntries(keys.map((key) => [key, String((item as Record<string, unknown>)[key] ?? '')]))] : []))
  try {
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
    return { promjene: list(raw.promjene, ['prije', 'poslije', 'zasto']) as CheckReport['promjene'], neprovjereno: list(raw.neprovjereno, ['mjesto', 'razlog']) as CheckReport['neprovjereno'] }
  } catch { return { promjene: [], neprovjereno: [] } }
}

/** Ulaz alata piše model: samo poznata polja, samo tekst. */
function readRequest(input: unknown): ReadRequest | null {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (typeof raw.url !== 'string' || !raw.url) return null
  const text = (key: string) => (typeof raw[key] === 'string' && raw[key] ? { [key]: String(raw[key]).slice(0, 400) } : {})
  return { url: raw.url, ...text('stranice'), ...text('trazi'), ...text('prva_stranica') }
}

async function toolResults(content: Block[], read: SourceReader): Promise<Block[]> {
  return Promise.all(content.filter((block) => block.type === 'tool_use').map(async (block): Promise<Block> => {
    const request = block.name === READ_SOURCE_TOOL.name ? readRequest(block.input) : null
    const base = { type: 'tool_result', tool_use_id: block.id }
    if (!request) return { ...base, is_error: true, content: 'Neispravan poziv alata: potrebno je polje url.' }
    try { return { ...base, content: await read(request) } } catch { return { ...base, is_error: true, content: 'Izvor se nije otvorio.' } }
  }))
}

/** Neuspjeh pisanja zaustavlja rad; neuspjeh provjere predaje nacrt uz oznaku. */
function stop(state: WriterState, code: WriterFailure): WriterState {
  return state.phase === 'check' ? { ...state, phase: 'done', messages: [], paper: state.draft, checkFailed: code } : { ...state, phase: 'failed', failure: code }
}

function finish(state: WriterState, brief: WriterBrief, text: string): WriterState {
  if (state.phase === 'write') {
    if (words(text) < brief.spec.totalWords.min * MIN_DRAFT_SHARE) return stop(state, 'too_short')
    return { ...state, phase: 'check', draft: text, messages: [{ role: 'user', content: buildCheckTask(brief, text) }] }
  }
  const at = text.lastIndexOf(REPORT_MARK)
  const paper = (at < 0 ? text : text.slice(0, at)).trim()
  if (words(paper) < words(state.draft ?? '') * MIN_CHECKED_SHARE) return stop(state, 'too_short')
  return { ...state, phase: 'done', messages: [], paper, report: at < 0 ? null : parseReport(text.slice(at + REPORT_MARK.length)) }
}

/** Jedan potez. Ulazno stanje se ne mijenja, pa ga pozivatelj smije ponoviti. */
export async function stepWriter(state: WriterState, brief: WriterBrief, deps: WriterDeps): Promise<WriterState> {
  if (state.phase === 'done' || state.phase === 'failed') return state
  if (state.costUsd >= deps.maxCostUsd) return stop(state, 'cost_limit')
  if (state.turns >= WRITER_MAX_TURNS) return stop(state, 'turn_limit')
  const result = await (deps.turn ?? runTurn)({
    model: deps.model, apiKey: deps.apiKey, system: WRITER_SYSTEM, messages: state.messages, tools: TOOLS, effort: 'medium',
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
  if (result.stop === 'tool_use') return { ...next, retries: 0, messages: [...messages, { role: 'user', content: await toolResults(result.content, deps.read) }] }
  return finish({ ...next, retries: 0 }, brief, finalText(result.content))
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
