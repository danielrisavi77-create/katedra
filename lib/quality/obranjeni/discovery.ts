// Korak otkrivanja izvora u datoteke-nacinu: isti put kao u produkciji (upiti modelom "checks", pa registri),
// ali model je datoteka. Cekanje na odgovor "upiti" staje slucaj (pending); premalo izvora takoder staje slucaj
// s jasnim razlogom, umjesto da se nastavi u plan s 0 izvora.
import { applyExclusion, type SourceExclusion } from '../../server/sources/exclusion'
import { buildExpandPrompt, interleaveAnswer, parseExpandAnswer, EXPAND_ROLE } from '../../server/sources/expand'
import { gatherPool, screenItems, selectFromPool, type DiscoverOptions, type DiscoverPool, type DiscoverResult } from '../../server/sources/discover'
import { screenCandidates } from '../../server/sources/screen'
import { buildScreenPrompt, parseScreenAnswer, SCREEN_ROLE, SCREEN_STEP } from '../../server/sources/screen-prompt'
import type { SourceCandidate } from '../../server/sources/types'
import type { PaperSpec } from '../../server/writing-engine/paper-spec'
import { listPriceUsd, type FileProvider } from './datoteke'

export const UPITI_STEP = 'upiti'

export interface ModelStepCost { step: string; role: string; model: string; usd: number | null; usageEstimated: boolean; independence: null }

export interface DiscoveryCase { id: string; topic: string; researchQuestion?: string }

export type DiscoveryStep =
  | { status: 'ceka'; reason: string; pending: string[]; pool?: DiscoverPool }
  | { status: 'gotovo'; candidates: SourceCandidate[]; origin: 'dostavljeno' | 'predmemorija' | 'registri'; result?: DiscoverResult; modelStep?: ModelStepCost; screenStep?: ModelStepCost; modelQueries?: { hr: string[]; en: string[] }; pool?: DiscoverPool }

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

const tooFew = (n: number, spec: PaperSpec, how: string): DiscoveryStep => ({
  status: 'ceka', pending: [],
  reason: `premalo izvora: ${n} od najmanje ${spec.minSources.total} (${how}); proširi upite ili dostavi izvori/<id>.json`,
})

export async function runDiscoveryStep(input: DiscoveryInput): Promise<DiscoveryStep> {
  const { provider, testCase, spec, exclusion } = input
  const enough = (list: SourceCandidate[]) => applyExclusion(list, exclusion).kept.length >= spec.minSources.total
  if (input.supplied) {
    const kept = applyExclusion(input.supplied, exclusion).kept
    return kept.length >= spec.minSources.total ? { status: 'gotovo', candidates: input.supplied, origin: 'dostavljeno' } : tooFew(kept.length, spec, 'dostavljeni izvori')
  }
  if (input.cached && enough(input.cached)) return { status: 'gotovo', candidates: input.cached, origin: 'predmemorija' }

  const prompt = buildExpandPrompt({ topic: testCase.topic, researchQuestion: testCase.researchQuestion })
  const ask = provider.call({ caseId: testCase.id, step: UPITI_STEP, role: EXPAND_ROLE, messages: prompt.messages, system: prompt.system, maxOutputTokens: prompt.maxOutputTokens })
  if (ask.status === 'ceka') return { status: 'ceka', reason: `čeka odgovore: ${UPITI_STEP}`, pending: [UPITI_STEP] }
  const answer = parseExpandAnswer(ask.answer.text)
  const expand = async () => interleaveAnswer(answer)
  const upiti: ModelStepCost = { step: UPITI_STEP, role: EXPAND_ROLE, model: ask.answer.pick.model, usd: listPriceUsd(ask.answer.pick.model, ask.answer.usage), usageEstimated: ask.answer.usageEstimated, independence: null }
  const options: DiscoverOptions = { spec, topic: testCase.topic, researchQuestion: testCase.researchQuestion, exclude: exclusion, expand, http: input.http, connectors: input.connectors, env: input.env }
  let result: DiscoverResult
  let pool: DiscoverPool | undefined
  let screenStep: ModelStepCost | undefined
  try {
    if (input.discover) result = await input.discover(options)
    else {
      // Kao u produkciji s putom naplate: mreza, pa ocjena relevantnosti modelom ("probir", uloga checks), pa odabir.
      // U rad ide samo izvor koji je relevantan po pojmovima teme I koji model prihvati s razlogom.
      pool = input.cachedPool ?? await gatherPool(options)
      const items = screenItems(pool, Math.max(30, spec.minSources.total))
      const info = { topic: testCase.topic, researchQuestion: testCase.researchQuestion, aspects: pool.concepts, inclusion: spec.researchPlan.inclusion, exclusion: spec.researchPlan.exclusion }
      const prompt = buildScreenPrompt({ ...info, items: items.map((c) => ({ id: c.id, title: c.title, abstract: c.abstract, year: c.year })) })
      const screenAsk = provider.call({ caseId: testCase.id, step: SCREEN_STEP, role: SCREEN_ROLE, messages: prompt.messages, system: prompt.system, maxOutputTokens: prompt.maxOutputTokens })
      if (screenAsk.status === 'ceka') return { status: 'ceka', reason: `čeka odgovore: ${SCREEN_STEP}`, pending: [SCREEN_STEP], pool }
      const screening = await screenCandidates(items, async () => parseScreenAnswer(screenAsk.answer.text), info)
      screenStep = { step: SCREEN_STEP, role: SCREEN_ROLE, model: screenAsk.answer.pick.model, usd: listPriceUsd(screenAsk.answer.pick.model, screenAsk.answer.usage), usageEstimated: screenAsk.answer.usageEstimated, independence: null }
      result = selectFromPool(pool, { spec, screening })
    }
  } catch (error) {
    return { status: 'ceka', pending: [], reason: `nema izvora (otkrivanje nije uspjelo: ${(error as Error).message}); dostavi izvori/${testCase.id}.json` }
  }
  const kept = applyExclusion(result.candidates, exclusion).kept
  if (kept.length < spec.minSources.total) return { ...tooFew(kept.length, spec, `upiti: ${result.queries.join(' | ')}`), ...(pool ? { pool } : {}) }
  return { status: 'gotovo', candidates: result.candidates, origin: 'registri', result, modelQueries: answer, modelStep: upiti, ...(screenStep ? { screenStep } : {}), ...(pool ? { pool } : {}) }
}
