// Korak otkrivanja izvora u datoteke-nacinu: isti put kao u produkciji nakon PR-ova 134, 137 i 138:
//   pojmovi (source_concepts) -> web pretraga (source_web_search) -> mreza: registri potvrduju web pogotke i dopunjuju
//   -> probir (source_screen) -> odabir; puni tekst samo za prihvacene (runFiles). Model je datoteka; cekanje na odgovor
//   staje slucaj (pending); premalo izvora takoder staje slucaj s jasnim razlogom, umjesto da se nastavi u plan s 0 izvora.
// Web pretragu u datoteke-nacinu radi agent petlje pretplatnickim alatom WebSearch (websearch.ts), ne API alatom.
// Presude probira: server u produkciji potpisuje presude (verdict-token.ts, kljuc iz tajne). Benchmark ih NE potpisuje i ne cita
// nikakav kljuc: koristi istu logiku odluke (unsignedScreenRows) bez potpisa; paritet s potpisivanjem dokazuje test
// (kratkotrajni kljuc samo u testu).
import { applyExclusion, type SourceExclusion } from '../../server/sources/exclusion'
import { gatherPool, measureQuotas, QUOTA_ADVICE, quotaNeeds, screenItems, selectFromPool, type DiscoverOptions, type DiscoverPool, type DiscoverResult } from '../../server/sources/discover'
import { inclusionWithStudyLanguages, studyLanguages } from '../../server/sources/study-language'
import { screenCandidates, screenItemOf } from '../../server/sources/screen'
import { SCREEN_THINKING_RESERVE_TOKENS, THINKING_RESERVE_TOKENS } from '../../server/writing-engine/output-cap'
import { SCREEN_BATCH } from '../../manuscript/source-verdict'
import { buildConceptPrompt, buildScreenPrompt, parseConceptAnswer, parseScreenAnswer, SCREEN_ROLE, SCREEN_STEP } from '../../server/sources/screen-prompt'
import { SCREEN_REASON_MIN, type ScreenAnswerRow } from '../../manuscript/source-screening'
import type { SourceCandidate } from '../../server/sources/types'
import type { PaperSpec } from '../../server/writing-engine/paper-spec'
import { listPriceUsd, type FileProvider } from './datoteke'
import { buildWebSearchFilePrompt, webAnswerFromFile, WEB_SEARCH_MODE_LABEL, WEB_STEP, type WebFileAnswer } from './websearch'

/** Korak prijedloga pojmova teme (source_concepts, uloga checks). */
export const POJMOVI_STEP = 'pojmovi'
export { WEB_STEP }

/** Oznaka u izvjescu: presude probira nisu potpisane (produkcija ih potpisuje serverskim kljucem). */
export const SCREENING_MODE_LABEL = 'Probir modelom (source_screen) bez potpisa presuda: benchmark ne koristi serverski ključ, odluka (da s razlogom, inače možda; ne ispada) je ista kao na serveru.'

export interface ModelStepCost { step: string; role: string; model: string; usd: number | null; usageEstimated: boolean; independence: null }

/** Sto je web pretraga dala u benchmarku (za izvjesce); nacin pretrage je uvijek oznacen. */
export interface WebStepReport {
  mode: string
  model: string
  queries: string[]
  searches: number
  overLimit: number
  results: number
  hits: number
  rejected: number
  /** Koliko je pogodaka registar potvrdio (Hrčak, Crossref, OpenAlex); iz retka pokrivenosti. */
  confirmed: number | null
  titles: string[]
}

/**
 * Odluka probira kao na serveru (signScreenAnswer u verdict-token.ts), ali bez potpisa i bez kljuca: samo id-ovi koji su dani,
 * id s tocno jednom ocjenom, a "da" s razlogom kracim od SCREEN_REASON_MIN postaje "mozda".
 */
export function unsignedScreenRows(candidates: ReadonlyArray<{ id: string }>, answer: string): ScreenAnswerRow[] {
  const rows = parseScreenAnswer(answer)
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  const out: ScreenAnswerRow[] = []
  for (const candidate of candidates) {
    if (counts.get(candidate.id) !== 1) continue
    const row = rows.find((item) => item.id === candidate.id)
    if (!row) continue
    const reason = row.reason.trim().slice(0, 300)
    out.push({ id: candidate.id, verdict: row.verdict === 'yes' && reason.length < SCREEN_REASON_MIN ? 'maybe' : row.verdict, reason })
  }
  return out
}

export interface DiscoveryCase { id: string; topic: string; researchQuestion?: string; profileId?: string; programme?: string }

export type DiscoveryStep =
  | { status: 'ceka'; reason: string; pending: string[]; pool?: DiscoverPool }
  | { status: 'gotovo'; candidates: SourceCandidate[]; origin: 'dostavljeno' | 'predmemorija' | 'registri'; result?: DiscoverResult; modelStep?: ModelStepCost; webStep?: ModelStepCost; webReport?: WebStepReport; screenStep?: ModelStepCost; modelQueries?: { hr: string[]; en: string[] }; pool?: DiscoverPool }

export interface DiscoveryInput {
  provider: FileProvider
  testCase: DiscoveryCase
  spec: PaperSpec
  exclusion: SourceExclusion | undefined
  /** Izvori koje je dostavio korisnik (izvori/<id>.json): ne prolaze otkrivanje, ali prolaze izuzece i provjeru broja. */
  supplied: SourceCandidate[] | null
  /** Predmemorija ranijeg otkrivanja: vrijedi samo ako ima dovoljno izvora, inace se otkriva ponovno. */
  cached: SourceCandidate[] | null
  /**
   * Skup kandidata iz ranijeg prolaza (mreza je gotova): s njim je zahtjev za ocjenu ("probir") isti pri svakom
   * ponovnom pokretanju, pa se odgovor ne zastarijeva zbog promjene u registrima.
   */
  cachedPool?: DiscoverPool | null
  discover?: (options: DiscoverOptions) => Promise<DiscoverResult>
  http?: DiscoverOptions['http']
  connectors?: DiscoverOptions['connectors']
  env?: DiscoverOptions['env']
}

const tooFew = (n: number, spec: PaperSpec, how: string, note?: string): DiscoveryStep => ({
  status: 'ceka', pending: [],
  reason: `premalo izvora: ${n} od najmanje ${spec.minSources.total} (${how}); proširi upite ili dostavi izvori/<id>.json${note ? `. ${note}` : ''}`,
})

/**
 * Izricita kvota profila (najmanje N knjiga) zaustavlja slucaj kao i premalen ukupan broj: pravilo je fakulteta, a rad bez knjiga
 * ne moze ga naknadno ispuniti. Manjak prema omjeru struke ne zaustavlja, nego ide u upozorenja i izvjesce.
 */
const quotaStop = (list: SourceCandidate[], spec: PaperSpec): DiscoveryStep | null => {
  const quotas = measureQuotas(list, spec)
  if (!quotas.blocking) return null
  return { status: 'ceka', pending: [], reason: `kvota profila nije ispunjena: ${quotas.shortfalls.join('; ')}. Prijedlog: ${QUOTA_ADVICE}, pa dostavi izvori/<id>.json` }
}

/** Poruka da dopuna do minimuma nije uvrstila izvore koje je model oznacio kao drugu regiju, populaciju ili jezik (discover.ts). */
const offTopicNote = (result: DiscoverResult): string | undefined => result.warnings.find((w) => w.startsWith('Popis staje ispod najmanjeg broja namjerno'))

/** Profil i program studija iz slucaja: iz njih se izvodi jezik studija (study-language.ts). */
const studyTextOf = (c: DiscoveryCase): string => `${c.profileId ?? ''} ${c.programme ?? ''}`.trim()

export async function runDiscoveryStep(input: DiscoveryInput): Promise<DiscoveryStep> {
  const { provider, testCase, spec, exclusion } = input
  const enough = (list: SourceCandidate[]) => { const kept = applyExclusion(list, exclusion).kept; return kept.length >= spec.minSources.total && !quotaStop(kept, spec) }
  if (input.supplied) {
    const kept = applyExclusion(input.supplied, exclusion).kept
    if (kept.length < spec.minSources.total) return tooFew(kept.length, spec, 'dostavljeni izvori')
    return quotaStop(kept, spec) ?? { status: 'gotovo', candidates: input.supplied, origin: 'dostavljeno' }
  }
  if (input.cached && enough(input.cached)) return { status: 'gotovo', candidates: input.cached, origin: 'predmemorija' }

  // (1) Pojmovi teme (source_concepts): server ih u gatherPool provjerava deterministicki (concepts.ts).
  const conceptPrompt = buildConceptPrompt({ topic: testCase.topic, researchQuestion: testCase.researchQuestion })
  const conceptAsk = provider.call({ caseId: testCase.id, step: POJMOVI_STEP, role: SCREEN_ROLE, messages: conceptPrompt.messages, system: conceptPrompt.system, maxOutputTokens: conceptPrompt.maxOutputTokens + THINKING_RESERVE_TOKENS, effort: 'low' })
  if (conceptAsk.status === 'ceka') return { status: 'ceka', reason: `čeka odgovore: ${POJMOVI_STEP}`, pending: [POJMOVI_STEP] }
  const proposedConcepts = parseConceptAnswer(conceptAsk.answer.text)
  const cost = (step: string, ask: { answer: { pick: { model: string }; usage: { inputTokens: number; outputTokens: number }; usageEstimated: boolean } }): ModelStepCost => ({ step, role: SCREEN_ROLE, model: ask.answer.pick.model, usd: listPriceUsd(ask.answer.pick.model, ask.answer.usage), usageEstimated: ask.answer.usageEstimated, independence: null })
  const pojmovi = cost(POJMOVI_STEP, conceptAsk)

  // (2) Web pretraga (source_web_search): prvi put do izvora; poveznice samo iz rezultata pretrage koje je agent upisao.
  const webPrompt = buildWebSearchFilePrompt({ topic: testCase.topic, researchQuestion: testCase.researchQuestion, concepts: proposedConcepts.map((c) => c.hr), discipline: spec.discipline, language: 'hr' })
  const webAsk = provider.call({ caseId: testCase.id, step: WEB_STEP, role: SCREEN_ROLE, messages: webPrompt.messages, system: webPrompt.system, maxOutputTokens: webPrompt.maxOutputTokens + THINKING_RESERVE_TOKENS, effort: 'low' })
  if (webAsk.status === 'ceka') return { status: 'ceka', reason: `čeka odgovore: ${WEB_STEP}`, pending: [WEB_STEP] }
  const webAnswer: WebFileAnswer = webAnswerFromFile(webAsk.answer.text)
  const webStep = cost(WEB_STEP, webAsk)

  const options: DiscoverOptions = { spec, topic: testCase.topic, researchQuestion: testCase.researchQuestion, proposedConcepts, studyText: studyTextOf(testCase), web: webAnswer.hits, exclude: exclusion, http: input.http, connectors: input.connectors, env: input.env }
  let result: DiscoverResult
  let pool: DiscoverPool | undefined
  let screenStep: ModelStepCost | undefined
  try {
    if (input.discover) result = await input.discover(options)
    else {
      // Kao u produkciji: mreza (web pogoci potvrdeni u registrima + registri), pa ocjena relevantnosti modelom ("probir",
      // uloga checks), pa odabir. U rad ide samo izvor koji je relevantan po pojmovima teme I koji model prihvati s razlogom.
      pool = input.cachedPool ?? await gatherPool(options)
      const items = screenItems(pool, Math.max(30, spec.minSources.total), quotaNeeds(spec).books, quotaNeeds(spec).primary)
      const info = { topic: testCase.topic, researchQuestion: testCase.researchQuestion, aspects: pool.concepts, inclusion: inclusionWithStudyLanguages(spec.researchPlan.inclusion, studyLanguages(studyTextOf(testCase))), exclusion: spec.researchPlan.exclusion }
      // Kao studio: najviše SCREEN_BATCH kandidata po pozivu (jedan poziv za cijeli bazen probije granicu izlaza). Studio
      // staje čim dosegne minimum; ovdje se ocjenjuju sve skupine, pa odabir vidi cijeli bazen.
      const rows: ReturnType<typeof unsignedScreenRows> = []
      const asks = []
      const pending: string[] = []
      for (let at = 0; at < items.length; at += SCREEN_BATCH) {
        const batch = items.slice(at, at + SCREEN_BATCH)
        const step = at ? `${SCREEN_STEP}-${at / SCREEN_BATCH + 1}` : SCREEN_STEP
        const prompt = buildScreenPrompt({ ...info, items: batch.map(screenItemOf) })
        const ask = provider.call({ caseId: testCase.id, step, role: SCREEN_ROLE, messages: prompt.messages, system: prompt.system, maxOutputTokens: prompt.maxOutputTokens + SCREEN_THINKING_RESERVE_TOKENS, effort: 'low' })
        if (ask.status === 'ceka') { pending.push(step); continue }
        asks.push(ask)
        // Presude bez potpisa (vidi zaglavlje): ista odluka kao na serveru, ne cita se nikakav kljuc.
        rows.push(...unsignedScreenRows(batch, ask.answer.text))
      }
      if (pending.length) return { status: 'ceka', reason: `čeka odgovore: ${pending.join(', ')}`, pending, pool }
      const screening = await screenCandidates(items, async () => rows, info)
      const costs = asks.map((ask) => cost(SCREEN_STEP, ask))
      if (costs.length) screenStep = { ...costs[0], usd: costs.some((c) => c.usd === null) ? null : costs.reduce((sum, c) => sum + (c.usd ?? 0), 0), usageEstimated: costs.some((c) => c.usageEstimated) }
      result = selectFromPool(pool, { spec, screening })
    }
  } catch (error) {
    return { status: 'ceka', pending: [], reason: `nema izvora (otkrivanje nije uspjelo: ${(error as Error).message}); dostavi izvori/${testCase.id}.json` }
  }
  const webRow = result.coverage.find((row) => row.connector === 'web')
  const confirmed = webRow ? Number(/(\d+) od \d+ potvrđeno/.exec(webRow.note ?? '')?.[1] ?? NaN) : NaN
  const webReport: WebStepReport = {
    mode: WEB_SEARCH_MODE_LABEL, model: webAsk.answer.pick.model, queries: webAnswer.queries, searches: webAnswer.searches, overLimit: webAnswer.overLimit,
    results: webAnswer.resultCount, hits: webAnswer.hits.length, rejected: webAnswer.rejected, confirmed: Number.isFinite(confirmed) ? confirmed : null, titles: webAnswer.hits.map((h) => h.title),
  }
  const kept = applyExclusion(result.candidates, exclusion).kept
  if (kept.length < spec.minSources.total) return { ...tooFew(kept.length, spec, `upiti: ${result.queries.join(' | ')}`, offTopicNote(result)), ...(pool ? { pool } : {}) }
  const stopped = quotaStop(kept, spec)
  if (stopped) return { ...stopped, ...(pool ? { pool } : {}) }
  return { status: 'gotovo', candidates: result.candidates, origin: 'registri', result, modelStep: pojmovi, webStep, webReport, ...(screenStep ? { screenStep } : {}), ...(pool ? { pool } : {}) }
}
