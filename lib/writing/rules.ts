// Pravila pisanja koja vrijede bez obzira na to tko vodi pisanje: studio u pregledniku, autopilot na serveru i proba radova.
// Pozivatelji drže samo svoje (prikaz, spremanje, naplata, čekanje odgovora); što je ovdje, ne prepisuje se kod njih.
// Čisto i bez serverskih uvoza, jer ulazi i u preglednik.
import type { CitationStyleChoice } from '../academic/citation-style'
import { planConsistency, unreachableMinimum } from '../academic/plan-consistency'
import type { DoctrineProfileHint } from '../academic/profile-hint'
import { priorChapterText, PREVIOUS_PART_TAIL } from '../agents/autopilot-checks'
import { ownNumbers } from '../empirical/data/check'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { disciplineFor, fallbackPlan, parsePlan, type AutopilotPlan } from '../manuscript/autopilot'
import { mergeFindings, scanChapterCitations, type CitationFinding } from '../manuscript/citation-check'
import { priorFootnotes } from '../manuscript/footnotes'
import { protectionFor } from '../manuscript/source-repair/policy'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'

/** Najviše promjena plana koje student može zatražiti u jednom pokretanju. */
export const MAX_PLAN_REVISIONS = 5

/** Plan iz odgovora modela; nečitljiv odgovor daje kanonsku strukturu. Plan pamti vrstu istraživanja i minimum izvora za koje je građen. */
export function planFromAnswer(raw: string, input: {
  manuscript: ManuscriptV1
  profile: DoctrineProfileHint | null
  research?: AutopilotPlan['research'] | null
  minSources?: number | null
}): AutopilotPlan {
  const { manuscript, profile, research, minSources } = input
  const parsed = parsePlan(raw, { workType: manuscript.workType, profile, requestedLength: manuscript.meta.requestedLength })
  const built = parsed.ok ? parsed.plan : fallbackPlan(manuscript, profile)
  return { ...built, ...(research ? { research } : {}), ...(minSources ? { minSources } : {}) }
}

/** Savjeti uz plan prije odobrenja. `unreachable` (minimum koji raspored ne može dosegnuti) sam ne traži promjenu plana. */
export function planSignals(plan: AutopilotPlan, input: {
  meta: ManuscriptV1['meta']
  sources: readonly ManuscriptSourceV1[]
  /** Odlomci poslani uz plan: njihovi izvori imaju pročitan puni tekst. */
  evidence: ReadonlyArray<Pick<EvidenceSnapshot, 'sourceId'>>
  profile: DoctrineProfileHint | null
}): { consistency: string[]; unreachable: string[] } {
  const context = { meta: input.meta, sources: [...input.sources], fullTextIds: new Set(input.evidence.map((item) => item.sourceId)), minCited: plan.minSources ?? input.profile?.minReferences }
  const unreachable = unreachableMinimum(plan, context)
  return { consistency: planConsistency(plan, context), unreachable: unreachable === null ? [] : [unreachable] }
}

/** Kraj prethodnog poglavlja koji ide uz sljedeće. */
export const previousChapterFor = (title: string, text: string): { title: string; text: string } => ({ title, text: text.slice(-PREVIOUS_PART_TAIL) })

/** Ono što provjere poglavlja znaju o ostatku rada: ranije fusnote i tekst, izvori, studentovi podaci i struka. */
export function chapterCheckContext(input: { manuscript: ManuscriptV1; sectionId: string; drafts: Readonly<Record<string, string>>; profile: DoctrineProfileHint | null | undefined }) {
  const { manuscript, sectionId, drafts, profile } = input
  return {
    priorFootnotes: priorFootnotes(manuscript.sections, sectionId, drafts),
    priorText: priorChapterText(manuscript.sections, sectionId, drafts),
    sources: manuscript.sources,
    studentData: manuscript.meta?.studentData,
    discipline: disciplineFor(manuscript, profile),
  }
}

/** Nalazi za popravak izvora: lokalna provjera i odgovor modela nad istom građom, spojeni. */
export function chapterCitationFindings(input: { manuscript: ManuscriptV1; text: string; sources: readonly ManuscriptSourceV1[]; evidence: EvidenceSnapshot[]; model: CitationFinding[] }): CitationFinding[] {
  return mergeFindings(scanChapterCitations(input.text, [...input.sources], input.evidence, ownNumbers(input.manuscript)).findings, input.model)
}

/** Dio ulaza popravka izvora koji ovisi samo o radu i stilu, isti za svaki put pisanja. */
export function repairRules(manuscript: ManuscriptV1, style: CitationStyleChoice) {
  return {
    style: { key: style.key, pages: style.pages, footnotes: style.footnotes, numeric: style.numeric },
    protection: protectionFor(manuscript),
    ...ownNumbers(manuscript),
  }
}

/** FPZG: tvrdnja iz sažetka članka citira prvu stranicu članka (podatak registra). */
export const abstractFirstPage = (manuscript: ManuscriptV1): boolean => manuscript.meta?.unitId === 'fpzg'
