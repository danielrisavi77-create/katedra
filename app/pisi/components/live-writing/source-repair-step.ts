// Korak iza provjere citata u pregledniku: spaja popravak izvora (lib/manuscript/source-repair) s postojećim putevima.
// Pozivi modela idu kroz /api/chat (prijava, proračun, naplata i pravila ustanove kao i pisanje), a novi izvor istom
// pretragom registara, istim potpisanim probirom i istim dohvatom otvorenog teksta kao korak "Izvori".
import { ownNumbers } from '../../../../lib/empirical/data/check'
import { citationEvidence } from '../../../../lib/evidence/citation-evidence'
import type { EvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSourceRecord } from '../../../../lib/evidence/types'
import type { CitationStyleChoice } from '../../../../lib/academic/citation-style'
import { screenSourcesTask, streamAiTask } from '../../../../lib/manuscript/ai-task-client'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { LiveAction, LiveSession } from '../../../../lib/manuscript/live-writing'
import { candidateToManuscriptSource, discoverRequestBody, fetchFullTexts, fullTextTargets, newCandidates, requestDiscover, screenSnapshot } from '../../../../lib/manuscript/source-discovery'
import { protectionFor } from '../../../../lib/manuscript/source-repair/policy'
import { repairSources } from '../../../../lib/manuscript/source-repair/run'
import { REPAIR_ACTIVITY, REPAIR_LIMITS, type NewSource, type RepairBudget } from '../../../../lib/manuscript/source-repair/types'
import { screeningFromRow, screenTopic, sourcesForAi } from '../../../../lib/manuscript/source-verdict'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { chapterEvidence, serverRunEvidence } from './source-stage'

/** Koliko kandidata ciljane pretrage ide na probir (jedan poziv). */
const SEARCH_CANDIDATES = 12

/** Potrošnja rada iz sesije; svaki poziv i pretraga upisuju se u nju prije slanja, pa ih ni prekid ni osvježavanje ne briše. */
function sessionBudget(projectId: string, session: () => LiveSession, apply: (action: LiveAction) => void): RepairBudget {
  const now = (): RepairBudget => { const saved = session().repairBudget; return saved?.projectId === projectId ? saved : { calls: 0, searches: 0 } }
  return {
    get calls() { return now().calls },
    set calls(calls) { apply({ type: 'spend_repair', projectId, calls, searches: now().searches }) },
    get searches() { return now().searches },
    set searches(searches) { apply({ type: 'spend_repair', projectId, calls: now().calls, searches }) },
  }
}

export interface SourceRepairStepInput {
  manuscript: ManuscriptV1
  taskId: string
  sectionId: string
  plan: AutopilotPlan | null
  style: CitationStyleChoice
  store: EvidenceStore
  signal: AbortSignal
  session: () => LiveSession
  apply: (action: LiveAction) => void
  onResponse?: (response: Response) => void
  /** Greška naplate, prijave ili proračuna (classifyChatError). */
  isBudgetError: (error: unknown) => boolean
  /** Spremanje novih izvora u rad; bez njega se nova pretraga ne pokreće. */
  addSources?: (sources: ManuscriptSourceV1[], projectId: string) => Promise<boolean>
}

/** Izvori s presudom "da" iz ciljane pretrage za jednu tvrdnju, s otvorenim punim tekstom kad ga ima. */
async function searchFor(claim: string, input: SourceRepairStepInput): Promise<NewSource[]> {
  const { manuscript, plan, signal } = input
  const topic = screenTopic(manuscript.title)
  if (topic.length < 3 || claim.length < 3) return []
  const found = await requestDiscover({ ...discoverRequestBody(manuscript, plan, SEARCH_CANDIDATES), topic: claim.slice(0, 300) }, { signal })
  const candidates = newCandidates([...found.candidates, ...found.reserve], manuscript.sources).slice(0, SEARCH_CANDIDATES)
  if (!candidates.length || signal.aborted) return []
  const { frame } = await screenSourcesTask({ manuscript, signal, sourceScreen: screenSnapshot({ topic, researchQuestion: claim, concepts: found.concepts, candidates }) })
  if (!frame) return []
  const chosen = candidates.flatMap((candidate) => {
    const row = frame.verdicts.find((item) => item.id === candidate.id && item.verdict === 'yes')
    return row ? [{ candidate, source: { ...candidateToManuscriptSource(candidate), screening: screeningFromRow(row, frame) } }] : []
  }).slice(0, REPAIR_LIMITS.newSourcesPerSearch)
  if (!chosen.length || signal.aborted) return []
  const targets = fullTextTargets(chosen.map((item) => item.candidate), new Set(chosen.map((item) => item.source.id)))
  let records: EvidenceSourceRecord[] = []
  // Bez punog teksta izvor i dalje nosi sažetak iz registra.
  if (targets.length) records = (await fetchFullTexts(manuscript.projectId, targets, { signal })).records
  return chosen.map(({ source }) => { const record = records.find((item) => item.sourceId === source.id); return { source, ...(record ? { record } : {}) } })
}

/** Popravi izvore poglavlja i vrati rukopis (s novim izvorima kad su spremljeni). Greška ne mijenja tekst poglavlja. */
export async function repairChapterSources(input: SourceRepairStepInput): Promise<ManuscriptV1> {
  const { manuscript, taskId, sectionId, plan, style, store, signal, apply } = input
  const chapter = input.session().chapters[taskId]
  if (!chapter?.citations || chapter.citations.status !== 'done' || !chapter.citations.findings.length || chapter.edited || chapter.decision !== 'pending') return manuscript
  const base = chapter.text
  const current = (): boolean => { const now = input.session().chapters[taskId]; return now?.text === base && !now.edited && now.decision === 'pending' }
  const same = { type: 'source_repair_done' as const, taskId, base, text: base, findings: chapter.citations.findings, uncitedSources: chapter.citations.uncitedSources }
  apply({ type: 'set_activity', taskId, activity: REPAIR_ACTIVITY })
  try {
    const sources = sourcesForAi(manuscript)
    const own = await chapterEvidence(store, manuscript, sectionId, plan)
    const other = own.length ? Object.values(await serverRunEvidence(store, manuscript, plan)).flat() : []
    const ids = new Set(sources.map((source) => source.id))
    const records = (await store.list(manuscript.projectId).catch(() => [])).filter((record) => ids.has(record.sourceId))
    const { addSources } = input
    /** Rukopis koji zahtjev vidi: uz izvore rada i oni koje je našla ciljana pretraga. */
    const withSources = (list: readonly ManuscriptSourceV1[]): ManuscriptV1 => {
      const extra = list.filter((source) => !manuscript.sources.some((item) => item.id === source.id))
      return extra.length ? { ...manuscript, sources: [...manuscript.sources, ...extra] } : manuscript
    }
    const result = await repairSources({
      text: base, findings: chapter.citations.findings, material: { sources, records, abstractFirstPage: manuscript.meta?.unitId === 'fpzg' },
      evidence: citationEvidence(base, own, other, sources), style: { key: style.key, pages: style.pages, footnotes: style.footnotes, numeric: style.numeric },
      protection: protectionFor(manuscript), ...ownNumbers(manuscript), elsewhere: Object.entries(input.session().chapters).filter(([id]) => id !== taskId).map(([, other]) => other.text).join('\n\n'), previous: chapter.sourceRepair ?? null, budget: sessionBudget(manuscript.projectId, input.session, apply), signal,
      ports: {
        propose: (repairItems, evidence, list) => streamAiTask({ manuscript: withSources(list), task: { kind: 'source_repair', sectionId }, context: { repairItems, ...(evidence.length ? { evidence } : {}) }, signal, onResponse: input.onResponse, onText: () => {} }),
        check: (chapterText, evidence, list) => streamAiTask({
          manuscript: withSources(list), task: { kind: 'citation_check', sectionId }, signal, onResponse: input.onResponse, onText: () => {},
          context: { chapterText, ...(evidence.length ? { evidence } : {}), ...(records.length ? { fullTextIds: records.map((record) => record.sourceId) } : {}) },
        }),
        ...(addSources ? {
          search: (claim: string) => searchFor(claim, input),
          save: async (added: NewSource[]) => {
            if (!(await addSources(added.map((item) => item.source), manuscript.projectId))) return false
            for (const { record } of added) if (record) await store.put(manuscript.projectId, record).catch(() => {})
            return true
          },
        } : {}),
        current, isBudgetError: input.isBudgetError,
      },
    })
    apply({ type: 'source_repair_done', taskId, base, text: result.text, findings: result.findings, uncitedSources: result.uncitedSources, log: result.log })
    return result.newSources.length ? { ...manuscript, sources: [...manuscript.sources, ...result.newSources.map((item) => item.source)] } : manuscript
  } catch {
    // Neočekivana greška popravka ne smije zaustaviti pisanje ni promijeniti tekst.
    apply({ ...same, log: chapter.sourceRepair ?? { repairs: [], open: [], calls: 0, searches: 0, stoppedBy: signal.aborted ? 'prekid' : 'greska' } })
    return manuscript
  }
}
