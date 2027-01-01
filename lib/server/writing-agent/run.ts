// Pisanje cijelog rada u jednom potezu: razgovor u kojem model traži, čita i piše (write), pa nov razgovor koji rad provjerava prema
// izvorima (check). Stanje je običan JSON i svaki potez ga vraća novim: posao od desetak minuta tako se dijeli na naplaćene odsječke
// (lib/agents/whole-paper.ts), a prekid gubi najviše jedan potez. Uključuje ga samo KATEDRA_WHOLE_PAPER (availability.ts).
import { costUsd, priceTierAt, type ModelSpec } from '../ai/model-registry'
import type { NormalizedUsage } from '../ai/providers'
import { WEB_SEARCH_BLOCKED_DOMAINS, WEB_SEARCH_FEE_USD, WEB_SEARCH_TOOL_TYPE } from '../sources/web-search'
import { applyFix, countPartWords, FIX_TOOL, paperText, SUBMIT_PART_TOOL, submitPart, type PaperChange, type PaperPart } from './paper-tools'
import { runTurn, type Block, type TurnMessage, type TurnRequest, type TurnResult } from './model-turn'
import { buildCheckTask, buildWriterTask, checkNote, readingNote, WRITER_SYSTEM, type WriterBrief } from './prompts'
import { buildDossier } from './dossier'
import { createPassagePicker, type PassagePicker } from './passages'
import { countWholePages, READ_SOURCE_TOOL, type ReadRequest, type SourceReader } from './read-source'
import { citationsWithoutSource, SUBMIT_SOURCES_TOOL, submitSources, type SourceSlots } from './sources'

export type WriterFailure = 'model' | 'refused' | 'truncated' | 'too_short' | 'cost_limit' | 'turn_limit' | 'interrupted' | 'unreadable'
export interface CheckReport { promjene: PaperChange[]; neprovjereno: Array<{ mjesto: string; razlog: string }> }
export interface WriterState {
  version: 1
  /** prepare skuplja građu za provjeru, bez poziva glavnom modelu. */
  phase: 'write' | 'prepare' | 'check' | 'done' | 'failed'
  /** Razgovor tekuće faze; samo se dodaje. */
  messages: TurnMessage[]
  /** Tekst rada po poglavljima; provjera ga mijenja na mjestu. */
  parts: PaperPart[]
  /** Literatura rada; mjesto u polju je broj djela. */
  sources: SourceSlots
  /** Adresa kopije koju je pisac čitao, po oznaci djela; ne ulazi u rad. */
  copies?: Record<string, string>
  /** Pisac je već jednom upozoren da rad nije cijel. */
  reminded: boolean
  /** Rad prije provjere, za slučaj da provjera tekst izbriše. */
  draft: { parts: PaperPart[]; sources: SourceSlots } | null
  report: CheckReport | null
  /** Rad je napisan, ali provjera nije dovršena: rad se predaje i to se kaže studentu. */
  checkFailed: WriterFailure | null
  failure: WriterFailure | null
  /** Čitanja cijelih stranica po dokumentu u ovom razgovoru. */
  wholePages?: Record<string, number>
  /** Otvaranja izvora tijekom pisanja. */
  reads?: number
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
  /** Najviše izlaza u jednom potezu; bez polja WRITER_MAX_OUTPUT_TOKENS. */
  maxOutputTokens?: number
  /** Trenutak (ms) nakon kojeg se novi potez ne počinje. */
  deadline?: number
  clock?: () => number
  signal?: AbortSignal
  /** Stanje s pribrojenom potrošnjom čim model odgovori, prije alata. */
  onSpent?: (state: WriterState) => void
  fetchImpl?: TurnRequest['fetchImpl']
  turn?: (request: TurnRequest) => Promise<TurnResult>
  /** Jeftino nalaženje mjesta u izvoru; bez polja mali model s istim ključem. */
  pick?: PassagePicker
}

export const WRITER_MAX_OUTPUT_TOKENS = 64_000
const WRITER_MAX_TURNS = 120
export const WRITER_MAX_RETRIES = 4
/** Pretrage unutar poteza izvodi provider; više od ovoga potez ne bi stao u odsječak radnika. */
const SEARCHES_PER_TURN = 5
/** Kraći tekst nije cijeli rad, a provjera koja ispusti više od petine teksta nije ispravak. */
const MIN_DRAFT_SHARE = 0.6
const MIN_CHECKED_SHARE = 0.8

const SOURCE_TOOLS = [
  { type: WEB_SEARCH_TOOL_TYPE, name: 'web_search', max_uses: SEARCHES_PER_TURN, blocked_domains: [...WEB_SEARCH_BLOCKED_DOMAINS], user_location: { type: 'approximate', country: 'HR', timezone: 'Europe/Zagreb' } },
  READ_SOURCE_TOOL,
]

const TOOLS = { write: [...SOURCE_TOOLS, SUBMIT_SOURCES_TOOL, SUBMIT_PART_TOOL, FIX_TOOL], check: [...SOURCE_TOOLS, SUBMIT_SOURCES_TOOL, FIX_TOOL] }

const zero = (): NormalizedUsage => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 })

export function startWriter(brief: WriterBrief): WriterState {
  return { version: 1, phase: 'write', messages: [{ role: 'user', content: buildWriterTask(brief) }], parts: [], sources: [...(brief.sources ?? [])], reminded: false, draft: null, report: null, checkFailed: null, failure: null, turns: 0, retries: 0, searches: 0, usage: zero(), costUsd: 0 }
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
  const text = (key: string, max = 400) => (typeof raw[key] === 'string' && raw[key] ? { [key]: String(raw[key]).slice(0, max) } : {})
  return { url: raw.url, ...text('stranice'), ...text('trazi', 2_000), ...text('prva_stranica') }
}

/** Čitanja idu usporedno, a predaja i ispravci redom kojim ih je model poslao jer mijenjaju rad. */
async function runTools(state: WriterState, brief: WriterBrief, content: Block[], read: SourceReader, pick: PassagePicker): Promise<{ state: WriterState; results: Block[] }> {
  let next = state
  const change = (block: Block): { ok: boolean; message: string } => {
    if (block.name === SUBMIT_PART_TOOL.name && next.phase === 'write') {
      const outcome = submitPart(next.parts, block.input, brief.sections, brief.spec.totalWords.target)
      if (outcome.ok) next = { ...next, parts: outcome.value }
      return outcome
    }
    if (block.name === SUBMIT_SOURCES_TOOL.name) {
      const outcome = submitSources(next.sources, block.input, { at: brief.today, citation: brief.spec.citation })
      if (outcome.ok) next = { ...next, sources: outcome.value, copies: { ...next.copies, ...outcome.copies } }
      return outcome
    }
    if (block.name === FIX_TOOL.name) {
      const outcome = applyFix(next.parts, block.input)
      // Piščev ispravak vlastitog teksta nije nalaz provjere, pa ne ide u izvještaj studentu.
      if (outcome.ok) next = { ...next, parts: outcome.value.parts, report: next.phase === 'write' ? next.report : { neprovjereno: [], promjene: [...(next.report?.promjene ?? []), outcome.value.change] } }
      return outcome
    }
    return { ok: false, message: 'Taj alat ovdje nije dostupan.' }
  }
  const pending = content.filter((block) => block.type === 'tool_use').map(async (block): Promise<Block> => {
    const result = (ok: boolean, text: string): Block => ({ type: 'tool_result', tool_use_id: block.id, ...(ok ? {} : { is_error: true }), content: text })
    if (block.name !== READ_SOURCE_TOOL.name) { const outcome = change(block); return result(outcome.ok, outcome.message) }
    const request = readRequest(block.input)
    if (!request) return result(false, 'Neispravan poziv alata: potrebno je polje url.')
    const counted = countWholePages(next.wholePages ?? {}, request)
    next = { ...next, wholePages: counted.reads }
    if (counted.answer) return result(true, counted.answer)
    try { return result(true, await read(request, pick)) } catch { return result(false, 'Izvor se nije otvorio.') }
  })
  const results = await Promise.all(pending)
  const before = next.reads ?? 0
  const reads = before + content.filter((block) => block.type === 'tool_use' && block.name === READ_SOURCE_TOOL.name).length
  const note = (next.phase === 'write' ? readingNote : checkNote)(brief.spec, before, reads)
  return { state: { ...next, reads }, results: note ? [...results, { type: 'text', text: note }] : results }
}

/** Neuspjeh pisanja zaustavlja rad; prekinuta provjera predaje rad s dosadašnjim ispravcima uz oznaku. */
export function interruptWriter(state: WriterState, code: WriterFailure): WriterState {
  return state.phase === 'check' || state.phase === 'prepare' ? { ...state, phase: 'done', messages: [], checkFailed: code } : { ...state, phase: 'failed', failure: code }
}

const openCitations = (state: WriterState, brief: WriterBrief): string[] => citationsWithoutSource(paperText(state.parts, brief.sections), state.sources)

/** Što radu još nedostaje; pisac to dobiva jednom prije provjere. */
function gaps(state: WriterState, brief: WriterBrief): string[] {
  const { min } = brief.spec.totalWords
  const words = countPartWords(state.parts)
  const missing = brief.sections.filter((section) => !state.parts.some((part) => part.id === section.id))
  const open = openCitations(state, brief)
  return [
    ...(missing.length ? [`Nisu predani dijelovi: ${missing.map((section) => section.title).join('; ')}.`] : []),
    ...(words < min ? [`Predano je ${words} riječi, a najmanji opseg je ${min}.`] : []),
    ...(open.length ? [`Ovi citati nemaju djelo u literaturi: ${open.join('; ')}. Upiši djelo alatom predaj_izvore ili citat popravi alatom ispravi.`] : []),
  ]
}

function finish(state: WriterState, brief: WriterBrief, content: Block[]): WriterState {
  if (state.phase === 'check') {
    if (state.draft && countPartWords(state.parts) < countPartWords(state.draft.parts) * MIN_CHECKED_SHARE) return { ...interruptWriter(state, 'too_short'), ...state.draft, report: null }
    const missing = openCitations(state, brief)
    // Ispravak zna uvesti citat djela koje nije upisano; provjera to dobiva jednom prije predaje.
    if (missing.length && !state.reminded) return { ...state, reminded: true, messages: [...state.messages, { role: 'user', content: `Ovi citati nemaju djelo u literaturi: ${missing.join('; ')}. Upiši djelo alatom predaj_izvore ili citat popravi alatom ispravi, pa ponovno pošalji završni JSON.` }] }
    const open = missing.map((mjesto) => ({ mjesto, razlog: 'Citat nema djelo u literaturi rada.' }))
    const unchecked = parseUnchecked(answerText(content))
    // Nečitljiv popis nije prazan popis: rad se predaje, ali ne kao provjeren.
    return { ...state, phase: 'done', messages: [], checkFailed: unchecked ? null : 'unreadable', report: { promjene: state.report?.promjene ?? [], neprovjereno: [...(unchecked ?? []), ...open] } }
  }
  const open = state.reminded ? [] : gaps(state, brief)
  if (open.length) return { ...state, reminded: true, messages: [...state.messages, { role: 'user', content: `Rad još nije gotov. ${open.join(' ')} Dopuni to, pa odgovori: gotovo.` }] }
  if (countPartWords(state.parts) < brief.spec.totalWords.min * MIN_DRAFT_SHARE) return interruptWriter(state, 'too_short')
  const { parts, sources } = state
  return { ...state, phase: 'prepare', draft: { parts, sources }, messages: [], wholePages: {} }
}

/** Trošak malog modela pribraja se kao jednako skup ulaz glavnog, jer se odsječak naplaćuje po jednom modelu. */
function withSideCost(state: WriterState, model: ModelSpec, usd: number): WriterState {
  if (!usd) return state
  const inputTokens = state.usage.inputTokens + Math.ceil((usd * 1_000_000) / priceTierAt(model, new Date(), 0).inputPerM)
  return { ...state, costUsd: state.costUsd + usd, usage: { ...state.usage, inputTokens } }
}

/** Građa za provjeru; kad ne uspije, provjera izvore otvara sama. */
async function prepareCheck(state: WriterState, brief: WriterBrief, deps: WriterDeps, pick: PassagePicker): Promise<WriterState> {
  const { parts, sources } = state
  const dossier = await buildDossier({ text: paperText(parts, brief.sections), sources, copies: state.copies ?? {}, citation: brief.spec.citation, read: deps.read, pick, signal: deps.signal }).catch(() => '')
  return { ...state, phase: 'check', retries: 0, reads: 0, reminded: false, messages: [{ role: 'user', content: buildCheckTask(brief, parts, sources, dossier) }] }
}

/** Jedan potez. Ulazno stanje se ne mijenja, pa ga pozivatelj smije ponoviti. */
export async function stepWriter(state: WriterState, brief: WriterBrief, deps: WriterDeps): Promise<WriterState> {
  if (state.phase === 'done' || state.phase === 'failed') return state
  if (state.costUsd >= deps.maxCostUsd) return interruptWriter(state, 'cost_limit')
  if (state.turns >= WRITER_MAX_TURNS) return interruptWriter(state, 'turn_limit')
  let side = 0
  let counted = state
  const pick = deps.pick ?? createPassagePicker({
    apiKey: deps.apiKey, fetchImpl: deps.fetchImpl,
    onCost: (usd) => { side += usd; deps.onSpent?.(withSideCost(counted, deps.model, side)) },
  })
  if (state.phase === 'prepare') {
    const ready = await prepareCheck(state, brief, deps, pick)
    return withSideCost(ready, deps.model, side)
  }
  const result = await (deps.turn ?? runTurn)({
    model: deps.model, apiKey: deps.apiKey, system: WRITER_SYSTEM, messages: state.messages, tools: TOOLS[state.phase], effort: 'medium',
    maxOutputTokens: Math.min(deps.maxOutputTokens ?? WRITER_MAX_OUTPUT_TOKENS, deps.model.maxOutputTokens), signal: deps.signal, fetchImpl: deps.fetchImpl,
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
  counted = next
  deps.onSpent?.(next)
  if (result.ok === false) return result.retry && state.retries < WRITER_MAX_RETRIES ? { ...next, retries: state.retries + 1 } : interruptWriter(next, result.code === 'refused' ? 'refused' : 'model')
  if (result.stop === 'max_tokens') return interruptWriter(next, 'truncated')
  if (result.stop === 'other') return interruptWriter(next, 'model')
  const messages: TurnMessage[] = [...state.messages, { role: 'assistant', content: result.content }]
  if (result.stop === 'pause_turn') return { ...next, retries: 0, messages }
  if (result.stop === 'tool_use') {
    const done = await runTools({ ...next, retries: 0 }, brief, result.content, deps.read, pick)
    return { ...withSideCost(done.state, deps.model, side), messages: [...messages, { role: 'user', content: done.results }] }
  }
  return finish({ ...next, retries: 0, messages }, brief, result.content)
}

/** Potezi do kraja rada ili do roka. `save` sprema stanje nakon svakog poteza. */
export async function advanceWriter(state: WriterState, brief: WriterBrief, deps: WriterDeps, save?: (state: WriterState) => Promise<void>): Promise<WriterState> {
  const clock = deps.clock ?? (() => Date.now())
  let current = state
  while (current.phase !== 'done' && current.phase !== 'failed') {
    if (deps.signal?.aborted || (deps.deadline !== undefined && clock() >= deps.deadline)) return current
    current = await stepWriter(current, brief, deps)
    await save?.(current)
  }
  return current
}
