// Katedrin rad u načinu datoteka kroz produkcijski tok RP7: plan, PLAN GATE (uz promjenu plana kao što bi je student
// zatražio u studiju), odobrenje plana (simulirano, označeno u izvješću), poglavlja po potpoglavlju, iste determinističke
// provjere nakon svakog poglavlja (lib/agents/autopilot-checks), najviše jedan ciljani popravak koji verify-rewrite mora
// prihvatiti, provjera citata po dijelovima, sažetak i summary. Sve nakon poziva modela je pravi, dijeljeni kod.
//
// Odstupanja od produkcije su namjerna i vidljiva u izvješću:
// - odobrenje plana je simulirano (u produkciji ga daje student; ovdje se bilježi kao `simulated`);
// - poglavlje čija pokrivenost glasi treba_autora ne piše se (kao na serveru), ali benchmark nastavlja sa sljedećim
//   poglavljem umjesto da run stane, da izvješće pokaže cijeli rad;
// - blokirajući nalaz koji ostane nakon jedinog popravka ne pokreće novi nacrt (produkcija dopušta do MAX_CHECK_ATTEMPTS
//   pokušaja); poglavlje ostaje s nalazom i bez provjere citata, kao na serveru.
// Pokrivenost se računa kao na serveru (measureCoverage), uz odlomke punog teksta koje poglavlje dobiva.
// Izvori prije plana (katedra-pkg katedra-lite plan.md, isto kao studio): otkrivanje i puni tekst idu prije ovog toka
// (scripts/evals/obranjeni.mjs), pa uputa za plan nosi otkrivene izvore s ključevima I1, I2 ... i plan ih raspoređuje.
import { manuscriptCitationStyle } from '../../academic/citation-style'
import { numbersFrom, renderCitationKeys } from '../../manuscript/citation-keys'
import { citedReferenceList, referenceEntryText, referenceNotes, referenceNumber } from '../../manuscript/reference-list'
import {
  acceptFix, priorChapterText, coverageBlocks, draftParts, lengthFindings, fixFindings, fixUnit, measureCoverage, PREVIOUS_PART_TAIL, previousPartTail,
  rewriteReasons, runChapterChecks, stitchParts, summarizeChecks, worstCategory, type AutopilotChecksV1, type CoverageState, type DraftPart,
} from '../../agents/autopilot-checks'
import { mergeAnswerNotes, splitAnswerNotes } from '../../academic/answer-notes'
import { approvePlan, evaluatePlanGate, isPlanApproved } from '../../academic/plan-gate'
import { planConsistency, unreachableMinimum } from '../../academic/plan-consistency'
import { sectionRole } from '../../academic/section-roles'
import {
  acceptShortened, budgetedPlan, chapterCap, evidenceShare, exceedsCeiling, headingWords, MIN_PART_CEILING_WORDS, nextCeiling, partCeilings, proseWords, shortenFinding, specFloor, wholeChapterCeiling, type LengthTrace,
} from '../../agents/length-budget'
import { citationEvidence, citationParts } from '../../evidence/citation-evidence'
import { planEvidence, sectionEvidence } from '../../evidence/snapshot'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { sourceSnapshots } from '../../manuscript/ai-task-client'
import { WRITING_TASK_LIMITS, type EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import {
  applyPlanToManuscript, assembleBody, chapterSectionsToWrite, disciplineFor, fallbackPlan, pagesToWords, parsePlan, planApplicability, planChapterFor, summarySectionsToWrite, type AutopilotPlan,
} from '../../manuscript/autopilot'
import { mergeCitationCheckOutputs } from '../../manuscript/citation-chunks'
import { reviewCitationCheck } from '../../manuscript/citation-review'
import { priorFootnotes } from '../../manuscript/footnotes'
import { mergeFindings, parseCitationCheckResponse, scanChapterCitations, type CitationFinding } from '../../manuscript/citation-check'
import { ownNumbers } from '../../empirical/data/check'
import { protectionFor } from '../../manuscript/source-repair/policy'
import { citationCheckOutput } from '../../manuscript/source-repair/record'
import { repairSources } from '../../manuscript/source-repair/run'
import type { RepairAction, RepairBudget, RepairStop } from '../../manuscript/source-repair/types'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { PROVIDER_KEY_ENV } from '../../server/ai/model-registry'
import { effortForTask, resolveModelChain, roleForTask, type ModelRole, type ReviewIndependence } from '../../server/ai/model-router'
import { MAX_SYSTEM_PROMPT_CHARS } from '../../server/writing-engine/system-boundary'
import { buildTaskMessages, chainOutputCeiling, engineOverlay, parseWritingTaskRequest, taskOutputTokens, type TaskMessage } from '../../server/writing-engine'
import { foreignAbstractLanguage } from '../../server/writing-engine/foreign-abstract'
import { specSectionFor, type PaperSpec } from '../../server/writing-engine/paper-spec'
import type { QualityManuscript } from '../rubric'
import type { ObranjeniSource } from './checks'
import { withStudentData } from '../../academic/data-need'
import { listPriceUsd, type FileProvider, type PaperCase, type PipelineSource, type StepAnswer } from './datoteke'

/** Stalni trenutak simuliranog odobrenja: plan s odobrenjem ide u upute, pa promjenjiv sat ne smije zastarjeti odgovore. */
export const SIMULATED_APPROVAL_AT = '2000-01-01T00:00:00.000Z'
/** Stalni trenutak za sekcije složene iz plana (isti razlog). */
const FIXED_NOW = '2000-01-01T00:00:00.000Z'

export interface PlanRound { step: string; origin: 'ai' | 'fallback'; passed: boolean; reasons: string[]; /** Nalazi dosljednosti plana (plan-consistency): savjetodavni, ne blokiraju odobrenje. */ signals?: string[] }

export interface PlanReport {
  rounds: PlanRound[]
  /** Broj zatraženih promjena plana (plan-popravak) i granica iz studija. */
  revisions: number
  maxRevisions: number
  /** Odobrenje je simulirano: u produkciji ga daje student izričitim klikom. */
  approval: { simulated: true; actor: 'student'; fingerprint: string } | null
  /** `apply`: struktura rada složena je iz plana (prazan rukopis), `context`: plan je kontekst postojećim sekcijama. */
  structure: 'apply' | 'context' | null
}

/** Popravak izvora nakon provjere citata: isti modul i iste granice kao u pregledniku i na serveru. */
export interface SourceRepairReport {
  /** Mjesta s nalazom prije popravka (lokalni i modelski nalazi iste rečenice su jedno mjesto). */
  before: number
  /** Popravci koje dokazuje sam kod i popravci koje je predložio model (svi su prošli ponovljenu provjeru). */
  byCode: number
  byModel: number
  /** Mjesta s nalazom nakon popravka, uključivo nova koja je našla ponovljena provjera. */
  open: number
  calls: number
  repairs: Array<{ action: RepairAction; model: boolean; before: string; after: string }>
  /** Mjesta koja popravak nije riješio, s razlogom. */
  unresolved?: Array<{ quote: string; why: string }>
  stoppedBy?: RepairStop
  note?: string
}
/** Ciljana pretraga traži mrežu, probir i dohvat punog teksta usred pisanja; tok datoteka ih izvodi samo prije plana. */
export const REPAIR_SEARCH_OMITTED = 'Ciljana pretraga novih izvora je izostavljena (kao na serveru): popravak radi samo s izvorima rada, pa je broj otvorenih mjesta veći ili jednak onome u pregledniku.'

export interface ChapterReport {
  title: string
  /** Koraci modela ovog poglavlja redom (dijelovi, popravak, provjere citata). */
  steps: string[]
  /** Poglavlje nije pisano jer pokrivenost glasi treba_autora (bez poziva modela, kao na serveru). */
  written: boolean
  checks: AutopilotChecksV1 | null
  citationCheck: 'provedena' | 'ceka' | `preskočena: ${string}`
  note?: string
  sourceRepair?: SourceRepairReport
  /** Nalazi provjere citata koji stoje u konačnom tekstu poglavlja, i oni koje je otkrila tek ponovljena provjera. */
  openCitations?: CitationFinding[]
  /** Popis napomena nakon teksta iz odgovora modela (RUČNO PROVJERI); nije u tekstu poglavlja. */
  notes?: string[]
}

export interface PipelineResult {
  status: 'gotovo' | 'ceka' | 'plan-odbijen'
  /** Koraci koji čekaju odgovor (zahtjevi su zapisani). */
  pending: string[]
  manuscript?: QualityManuscript & { sources: ObranjeniSource[]; libraryOrder?: string[] }
  /** Napomene studentu o popisu literature: izvori izvan popisa jer ih tekst ne citira i citati bez izvora. */
  referenceNotes?: string[]
  steps: Array<{ step: string; role: ModelRole; model: string; usd: number | null; usageEstimated: boolean; independence: ReviewIndependence | null }>
  planOrigin?: 'ai' | 'fallback'
  plan: PlanReport
  /** Odobreni plan (sa sekcijama rada); null dok plan nije odobren. */
  approvedPlan: AutopilotPlan | null
  chapters: ChapterReport[]
  citationChecks: Record<string, string>
  /** Stil citiranja kojim je rad pisan (isti za upute, provjere i popis). */
  citationStyle?: string
  /** Broj odlomaka punog teksta poslanih uz svako poglavlje. */
  evidencePassages: Record<string, number>
  /** Svi odlomci poslani uz poglavlja (za pokrivenost u tvrdim provjerama). */
  passages: EvidenceSnapshot[]
  /** Isti odlomci po poglavlju (ključ: naslov sekcije): tvrde provjere njima mjere pokrivenost kao pisanje. */
  chapterPassages: Record<string, EvidenceSnapshot[]>
}

export interface PaperEvidence {
  /** Zapisi punog teksta pod id-om izvora (fulltext.ts). */
  records: readonly EvidenceSourceRecord[]
  /** Upiti pretrage (isti fokus kao u pregledniku). */
  queries?: readonly string[]
}

export interface PaperOptions {
  /** Najviše promjena plana u jednom pokretanju (MAX_PLAN_REVISIONS iz studija, extractPlanRevisionLimit). */
  maxPlanRevisions: number
  /** Samo mjerenje: pusti i popravke koji mijenjaju tvrdnju, koje aplikacija drži isključenima (REPAIR_TEXT_CHANGES). */
  repairTextChanges?: boolean
}

type Snapshot = { title: string; workType: 's' | 'z' | 'd'; sections: Array<{ id: string; title: string; kind: string; text: string; targetWords?: number }>; sources: ReturnType<typeof sourceSnapshots>; meta: { citationStyle?: string; unitId?: string } & Pick<ManuscriptV1['meta'], 'studentData' | 'researchKind'> }

/** Izvor rada kakav ima rukopis u produkciji (porijeklo, sažetak, lokator); isti zapis ide u upute i u pokrivenost. */
export function manuscriptSourceOf(s: PipelineSource): ManuscriptSourceV1 {
  const urlOrDoi = s.doi ? `https://doi.org/${s.doi}` : s.url
  return {
    id: s.id, title: s.title, verified: Boolean(s.verified),
    ...(s.authors ? { authors: s.authors } : {}), ...(s.year ? { year: s.year } : {}), ...(urlOrDoi ? { urlOrDoi } : {}),
    ...(s.venue ? { venue: s.venue } : {}), ...(s.type ? { type: s.type } : {}), ...(s.abstract ? { abstract: s.abstract } : {}),
    ...(s.firstPage ? { firstPage: s.firstPage } : {}), ...(s.origin ? { origin: s.origin } : {}),
    ...(s.retrievedAt ? { retrievedAt: s.retrievedAt } : {}),
    ...(s.volume ? { volume: s.volume } : {}), ...(s.issue ? { issue: s.issue } : {}), ...(s.pages ? { pages: s.pages } : {}), ...(s.place ? { place: s.place } : {}),
  }
}

/** Što bi student napisao u "Promijeni plan" kad plan ne prolazi PLAN GATE: razlozi provjere, ništa drugo. */
export function planFixInstruction(reasons: readonly string[]): string {
  const text = ['Plan ne prolazi provjeru plana, pa ga ne mogu odobriti. Promijeni ga tako da riješiš ove razloge, a ostalo zadrži:', ...reasons.map((reason) => `- ${reason}`)].join('\n')
  return text.slice(0, WRITING_TASK_LIMITS.instructionChars)
}

const passageKey = (item: EvidenceSnapshot) => `${item.sourceId}\n${item.passage}`
/** Redoslijed sažetaka: hrvatski, pa engleski, pa na jeziku studija (oba se prevode iz hrvatskog). */
const abstractRank = (item: { role: 'sazetak' | 'summary'; foreign: unknown }): number => (item.foreign ? 2 : item.role === 'sazetak' ? 0 : 1)
const wordCount = (text: string) => (text.match(/\S+/g) ?? []).length
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)

/**
 * Pisanje Katedrina rada korak po korak istim redom kao studio i autopilot. Staje na prvom koraku bez odgovora
 * (stanje `ceka`); koraci čiji ulaz ne ovisi jedan o drugome (dijelovi provjere citata) zapisuju se u istom prolazu.
 */
export async function runKatedraPaper(provider: FileProvider, testCase: PaperCase, spec: PaperSpec, sources: PipelineSource[], evidence: PaperEvidence = { records: [] }, options: PaperOptions = { maxPlanRevisions: 5 }): Promise<PipelineResult> {
  const result: PipelineResult = {
    status: 'ceka', pending: [], steps: [], citationChecks: {}, evidencePassages: {}, passages: [], chapterPassages: {}, chapters: [], approvedPlan: null,
    plan: { rounds: [], revisions: 0, maxRevisions: options.maxPlanRevisions, approval: null, structure: null },
  }
  const msources = sources.map(manuscriptSourceOf)
  const snapshotSources = sourceSnapshots(msources)
  // Rukopis prije plana: novi projekt kao u produkciji (createManuscript, zadani outline vrste rada), bez teksta, s izvorima
  // iz otkrivanja. Id-evi sekcija su deterministični (s1, s2...) da upute ne zastarijevaju između pokretanja.
  const fresh = createManuscript({ projectId: `obranjeni-${testCase.id}`, title: testCase.title, workType: testCase.workType, now: FIXED_NOW })
  // Odgovor studenta o podacima ulazi istim putem kao u aplikaciji: vrsta istraživanja i zbirni rezultati u meta.
  const dataMeta: Pick<ManuscriptV1['meta'], 'studentData' | 'researchKind'> = testCase.studentData ? withStudentData({ meta: {} as ManuscriptV1['meta'] }, testCase.studentData).meta : {}
  const base: ManuscriptV1 = {
    ...fresh,
    sections: fresh.sections.map((section, index) => ({ ...section, id: `s${index + 1}` })),
    sources: msources,
    meta: { ...(testCase.citationStyle ? { citationStyle: testCase.citationStyle } : {}), ...(testCase.unitId ? { unitId: testCase.unitId } : {}), ...dataMeta },
  }
  base.activeSectionId = base.sections[0].id
  let manuscript: ManuscriptV1 = base
  // Rukopis u uputama ostaje bez teksta poglavlja (kao zamrznuti rukopis na serveru i nepotvrđeni prijedlozi u studiju);
  // napisano ide kroz previousChapter i proposed.
  const snapshot = (): Snapshot => ({
    title: testCase.title, workType: testCase.workType,
    sections: manuscript.sections.map(({ id, title, kind, targetWords }) => ({ id, title, kind, text: '', ...(targetWords ? { targetWords } : {}) })),
    sources: snapshotSources,
    meta: { citationStyle: testCase.citationStyle, unitId: testCase.unitId, ...dataMeta },
  })
  const engineFor = (task: Record<string, unknown>, context: Record<string, unknown>) => {
    const parsed = parseWritingTaskRequest({ projectId: `obranjeni-${testCase.id}`, task, context: { manuscript: snapshot(), ...context } })
    if (!parsed.ok) throw new Error(`zahtjev odbijen: ${(parsed as { error: string }).error}`)
    // Sloj fakulteta istim putem kao ruta (resolveEngineProfile): iz meta.unitId snimka.
    const overlay = engineOverlay(parsed.value.manuscript.meta)
    return { task: parsed.value.task, ctx: { ...parsed.value, profile: testCase.profileHint ?? null, overlay, spec } }
  }
  const env = Object.fromEntries(provider.available.map((p) => [PROVIDER_KEY_ENV[p], 'datoteke']))
  /** Kao /api/chat: uloga iz vrste zadatka, poruke iz stroja, granica izlaza po opsegu dijela rezana izlazom lanca uloge. */
  const request = (task: Record<string, unknown>, context: Record<string, unknown>): { role: ModelRole; messages: TaskMessage[]; maxOutputTokens: number; effort?: 'low' } => {
    const built = engineFor(task, context)
    const role = roleForTask(String(task.kind))
    const messages = buildTaskMessages(built.task, built.ctx)
    const inputChars = messages.reduce((sum, message) => sum + message.content.length, MAX_SYSTEM_PROMPT_CHARS)
    const maxOutputTokens = taskOutputTokens(built.task, built.ctx, { base: provider.constants.maxOutputTokens, ceiling: chainOutputCeiling(resolveModelChain(role, env).models), inputChars })
    return { role, messages, maxOutputTokens, effort: effortForTask(String(task.kind)) }
  }
  const call = (name: string, req: ReturnType<typeof request>): StepAnswer | null => {
    const r = provider.call({ caseId: testCase.id, step: name, role: req.role, messages: req.messages, maxOutputTokens: req.maxOutputTokens, effort: req.effort })
    if (r.status === 'ceka') { result.pending.push(name); return null }
    result.steps.push({ step: name, role: req.role, model: r.answer.pick.model, usd: listPriceUsd(r.answer.pick.model, r.answer.usage), usageEstimated: r.answer.usageEstimated, independence: r.answer.pick.independence })
    return r.answer
  }
  const step = (name: string, task: Record<string, unknown>, context: Record<string, unknown>) => call(name, request(task, context))

  // 1. Plan i PLAN GATE. Plan koji ne prolazi ne može se odobriti; student traži promjenu (najviše kao u studiju).
  const parse = (text: string): AutopilotPlan => {
    const parsed = parsePlan(text, { workType: testCase.workType, profile: testCase.profileHint ?? null })
    return parsed.ok ? parsed.plan : fallbackPlan(base, testCase.profileHint ?? null)
  }
  const planPassages = planEvidence({ records: evidence.records, sourceIds: sources.map((s) => s.id), workTitle: testCase.title, queries: evidence.queries })
  const planContext = planPassages.length ? { evidence: planPassages } : {}
  /** Izvori s pročitanim punim tekstom idu uz svaki korak: oznaka građe ne ovisi o tome čiji su odlomci stali. */
  const readContext = planPassages.length ? { fullTextIds: planPassages.map((item) => item.sourceId) } : {}
  const fullTextIds = new Set(planPassages.map((item) => item.sourceId))
  const consistency = { sources: msources, fullTextIds, minCited: spec.minSources.total }
  const signalsOf = (plan: AutopilotPlan) => planConsistency(plan, consistency)
  /** Uz krug se bilježi i minimum koji raspored ne može dosegnuti; on ne traži promjenu plana. */
  const recorded = (plan: AutopilotPlan, found: string[]) => [...found, ...[unreachableMinimum(plan, consistency)].filter((item): item is string => item !== null)]
  const planAnswer = step('plan', { kind: 'plan' }, planContext)
  if (!planAnswer) return result
  let drafted = parse(planAnswer.text)
  let gate = evaluatePlanGate(drafted, testCase.workType)
  let signals = signalsOf(drafted)
  result.plan.rounds.push({ step: 'plan', origin: drafted.origin, passed: gate.passed, reasons: gate.reasons, signals: recorded(drafted, signals) })
  // Nalazi dosljednosti traže najviše jednu promjenu; što ostane je zabilježeno uz krug, ali ne blokira odobrenje (gate odlučuje).
  let consistencyAsked = false
  while ((!gate.passed || (signals.length > 0 && !consistencyAsked)) && result.plan.revisions < options.maxPlanRevisions) {
    const name = result.plan.revisions === 0 ? 'plan-popravak' : `plan-popravak-${result.plan.revisions + 1}`
    const answer = step(name, { kind: 'plan_revision', instruction: planFixInstruction([...gate.reasons, ...signals]) }, { plan: drafted, ...planContext })
    if (!answer) return result
    if (signals.length) consistencyAsked = true
    result.plan.revisions += 1
    drafted = parse(answer.text)
    gate = evaluatePlanGate(drafted, testCase.workType)
    signals = signalsOf(drafted)
    result.plan.rounds.push({ step: name, origin: drafted.origin, passed: gate.passed, reasons: gate.reasons, signals: recorded(drafted, signals) })
  }
  // Isti stil za provjere i popis kao u uputi piscu.
  const paperChoice = manuscriptCitationStyle({ citationStyle: testCase.citationStyle, unitId: testCase.unitId }, testCase.profileHint ?? null)
  const paperStyle = paperChoice.key
  result.citationStyle = paperStyle
  result.planOrigin = drafted.origin
  const approved = gate.passed ? approvePlan(drafted, testCase.workType, SIMULATED_APPROVAL_AT) : null
  if (!approved) { result.status = 'plan-odbijen'; return result }
  result.plan.approval = { simulated: true, actor: 'student', fingerprint: approved.approval?.fingerprint ?? '' }

  // 2. Primjena plana kao u studiju (applyPlanToManuscript); id-evi sekcija su deterministični da upute ne zastarijevaju.
  const application = applyPlanToManuscript(base, approved, FIXED_NOW)
  result.plan.structure = planApplicability(base)
  const ids = new Map(application.manuscript.sections.map((s, i) => [s.id, application.applied ? `s${i + 1}` : s.id]))
  manuscript = { ...application.manuscript, sections: application.manuscript.sections.map((s) => ({ ...s, id: ids.get(s.id) ?? s.id })) }
  const plan: AutopilotPlan = { ...application.plan, chapters: application.plan.chapters.map((c) => (c.sectionId ? { ...c, sectionId: ids.get(c.sectionId) ?? c.sectionId } : c)) }
  if (!isPlanApproved(plan, testCase.workType)) throw new Error('Odobrenje plana ne vrijedi nakon primjene na rukopis (otisak se promijenio).')
  result.approvedPlan = plan

  // 3. Poglavlja: po potpoglavlju, provjere, najviše jedan popravak, provjera citata.
  const texts = new Map<string, string>()
  // Zajednička potrošnja popravka za cijeli rad; računa se iznova iz istih odgovora, pa je pri nastavku ista.
  const repairBudget: RepairBudget = { calls: 0, searches: 0 }
  let previous: { title: string; text: string } | null = null
  // Isto kao autopilot-run: fusnote ranijih poglavlja, izvori rada i disciplina za provjeru bilježaka (pravni ključevi).
  const footnoteContext = (sectionId: string) => ({
    priorFootnotes: priorFootnotes(manuscript.sections, sectionId, Object.fromEntries(texts)),
    priorText: priorChapterText(manuscript.sections, sectionId, Object.fromEntries(texts)),
    sources: manuscript.sources,
    discipline: disciplineFor(manuscript, testCase.profileHint ?? null),
  })
  let n = 0
  const chapterSections = chapterSectionsToWrite(manuscript)
  /** Riječi do sada napisanih poglavlja (naslovi i proza): osnova granice poglavlja prema ukupnom rasponu rada. */
  const wordsOfText = proseWords
  for (const section of chapterSections) {
    n += 1
    const tag = String(n).padStart(2, '0')
    const report: ChapterReport = { title: section.title, steps: [], written: true, checks: null, citationCheck: 'ceka' }
    result.chapters.push(report)
    const passages = sectionEvidence({ records: evidence.records, sourceIds: sources.map((s) => s.id), section, plan, workTitle: testCase.title, queries: evidence.queries, titles: new Map(sources.map((s) => [s.id, s.title])) })
    result.evidencePassages[section.title] = passages.length
    result.chapterPassages[section.title] = passages
    const seen = new Set(result.passages.map(passageKey))
    result.passages.push(...passages.filter((item) => !seen.has(passageKey(item))))
    // Isto mjerenje kao autopilot na serveru i u pregledniku (odlomci izabrani za ovo poglavlje).
    const coverage: CoverageState = measureCoverage(plan, section, msources, passages)
    if (coverageBlocks(coverage)) {
      const run = runChapterChecks({ text: '', section, plan, parts: null, coverage })
      report.written = false
      report.checks = summarizeChecks({ text: '', run, coverage, parts: null, fix: null })
      report.citationCheck = 'preskočena: poglavlje nije pisano'
      report.note = 'treba autora: poglavlje se ne piše (kao na serveru); u produkciji bi run ovdje stao do autorove građe'
      continue
    }
    const evidenceContext = { ...readContext, ...(passages.length ? { evidence: passages } : {}) }
    const ask = (name: string, task: Record<string, unknown>, context: Record<string, unknown>) => { report.steps.push(name); return step(name, task, context) }
    /** Kao produkcija: popis napomena nakon teksta (RUČNO PROVJERI) ide uz poglavlje, ne u tekst, opseg ni provjere. */
    const bodyOf = (raw: string) => {
      const split = splitAnswerNotes(raw)
      if (split.notes.length) report.notes = mergeAnswerNotes(report.notes, split.notes)
      return split.body
    }

    const parts = draftParts(plan, section)
    let written: Array<{ part: DraftPart; text: string }> | null = null
    let text: string
    const citationStyle = paperStyle
    // Tvrda granica opsega (lib/agents/length-budget): iz plana, građe i raspona poglavlja i rada; dio iznad granice
    // (uz toleranciju) dobiva jedan prolaz skraćivanja kao običan zahtjev pisaćem modelu.
    const writtenBefore = [...texts.values()].reduce((sum, value) => sum + wordsOfText(value), 0)
    const laterMin = chapterSections.slice(chapterSections.indexOf(section) + 1).reduce((sum, later) => {
      const match = specSectionFor(spec, later, manuscript.sections)
      return sum + (match && !match.outsideTotal ? match.wordMin : 0)
    }, 0)
    const sectionMax = specSectionFor(spec, section, manuscript.sections)?.wordMax || null
    const paperMax = [spec.totalWords.max, testCase.wordCount?.max].filter((value): value is number => typeof value === 'number' && value > 0).reduce<number | null>((min, value) => (min === null ? value : Math.min(min, value)), null)
    const cap = chapterCap({ sectionMin: specSectionFor(spec, section, manuscript.sections)?.wordMin, sectionMax, paperMax, writtenBefore, laterMin })
    const share = evidenceShare(coverage)
    const floor = specFloor(specSectionFor(spec, section, manuscript.sections), cap)
    const lengthTrace: LengthTrace[] = []
    /** Jedan prolaz skraćivanja: nikad ne gubi citat, brojku ni oznaku; odbijen prolaz ostavlja izvorni tekst uz upozorenje. */
    const shorten = (name: string, body: string, ceiling: number, partIndex: number): { text: string; pending: boolean } => {
      const trace: LengthTrace = { part: partIndex, ceiling, before: proseWords(body), after: null, shortened: false }
      lengthTrace.push(trace)
      if (!exceedsCeiling(trace.before, ceiling)) return { text: body, pending: false }
      let req: ReturnType<typeof request> | null = null
      try {
        req = request({ kind: 'improve', sectionId: section.id, selection: body }, { fixFindings: [shortenFinding(trace.before, ceiling)] })
      } catch (error) { trace.warning = errorText(error) }
      if (!req) return { text: body, pending: false }
      report.steps.push(name)
      const answer = call(name, req)
      if (!answer) return { text: body, pending: true }
      const output = bodyOf(answer.text)
      const verdict = acceptShortened(body, output, { citationStyle })
      if (!verdict.safe) { trace.warning = verdict.reasons.join('; '); return { text: body, pending: false } }
      trace.after = verdict.words
      trace.shortened = true
      return { text: output, pending: false }
    }
    if (parts) {
      written = []
      const initial = partCeilings(parts.map((item) => item.plannedWords), share, cap, floor, parts.map((item) => item.minWords ?? MIN_PART_CEILING_WORDS))
      const used: number[] = []
      for (const part of parts) {
        const stitched = stitchParts(written)
        const prev = written.length ? { title: `${section.title}, ${written[written.length - 1].part.heading}`, text: previousPartTail(stitched) } : previous
        const ceiling = nextCeiling(initial, used, part.index - 1, cap, part.minWords)
        const partPlan = ceiling > 0 ? budgetedPlan(plan, section, new Map([[part.index, ceiling]])) : plan
        const answer = ask(`poglavlje-${tag}-dio-${part.index}`, { kind: 'chapter_draft', sectionId: section.id, part: part.index }, { plan: partPlan, previousChapter: prev, proposed: { ...Object.fromEntries(texts), ...(stitched ? { [section.id]: stitched } : {}) }, ...evidenceContext })
        if (!answer) return result
        const short = shorten(`poglavlje-${tag}-dio-${part.index}-skracivanje`, bodyOf(answer.text), ceiling, part.index)
        if (short.pending) return result
        written.push({ part, text: short.text })
        used.push(headingWords(part.heading) + proseWords(short.text))
      }
      text = stitchParts(written)
    } else {
      const chapter = planChapterFor(plan, section)
      const planned = chapter && chapter.pages > 0 ? pagesToWords(chapter.pages) : 0
      const ceiling = wholeChapterCeiling(planned, share, cap, floor)
      const chapterPlan = ceiling > 0 ? budgetedPlan(plan, section, new Map(), ceiling) : plan
      const answer = ask(`poglavlje-${tag}`, { kind: 'chapter_draft', sectionId: section.id }, { plan: chapterPlan, previousChapter: previous, proposed: Object.fromEntries(texts), ...evidenceContext })
      if (!answer) return result
      const short = shorten(`poglavlje-${tag}-skracivanje`, bodyOf(answer.text), ceiling, 0)
      if (short.pending) return result
      text = short.text
    }

    let checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle, studentData: testCase.studentData, ...footnoteContext(section.id) })
    let fix: AutopilotChecksV1['fix'] = null
    if (text && worstCategory(checked.findings) === 'mehanicko') {
      const unit = fixUnit(checked.findings, written)
      const target = unit.part !== null && written ? written[unit.part - 1] : null
      const before = target ? target.text : text
      const headings = target ? [] : (written ?? []).map((item) => item.part.heading)
      const name = `poglavlje-${tag}-popravak`
      let req: ReturnType<typeof request> | null = null
      try {
        req = request({ kind: 'improve', sectionId: section.id, selection: before }, { fixFindings: fixFindings(checked.findings) })
      } catch (error) {
        // Kao AgentStepBlockedError na serveru: zahtjev koji stroj odbija je iskren neuspjeh popravka uz isporučeni nacrt.
        fix = { attempted: true, applied: false, reasons: [errorText(error)] }
      }
      if (req) {
        report.steps.push(name)
        const answer = call(name, req)
        if (!answer) return result
        const output = bodyOf(answer.text)
        const verdict = acceptFix(before, output, { citationStyle, headings })
        if (verdict.safe) {
          if (target && written) { target.text = output; text = stitchParts(written) } else text = output
          fix = { attempted: true, applied: true, reasons: [] }
          checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle, studentData: testCase.studentData, ...footnoteContext(section.id) })
        } else fix = { attempted: true, applied: false, reasons: rewriteReasons(verdict) }
      }
    }
    checked = { ...checked, findings: [...checked.findings, ...lengthFindings(lengthTrace, (index) => (index ? written?.[index - 1]?.part.heading : null) ?? section.title)] }
    report.checks = summarizeChecks({ text, run: checked, coverage, parts: written, fix, length: lengthTrace })
    if (text) {
      texts.set(section.id, text)
      previous = { title: section.title, text: text.slice(-PREVIOUS_PART_TAIL) }
    }

    // Provjera citata nad konačnim tekstom, samo kad nema preostalog blokirajućeg nalaza (kao na serveru).
    if (!text) { report.citationCheck = 'preskočena: poglavlje nema teksta'; continue }
    if (worstCategory(report.checks.hard)) { report.citationCheck = `preskočena: blokirajući nalaz (${worstCategory(report.checks.hard)})`; continue }
    const chunks = citationParts(text, passages, msources, evidence.records)
    const outputs: string[] = []
    let waiting = false
    for (let index = 0; index < chunks.length; index += 1) {
      const name = chunks.length === 1 ? `provjera-citata-${tag}` : `provjera-citata-${tag}-d${index + 1}`
      // Kao studio (RP8): dio poglavlja i odlomci citiranih izvora, i oni koje su dobila ranija poglavlja.
      const cited = citationEvidence(chunks[index], passages, result.passages, msources, evidence.records)
      const check = ask(name, { kind: 'citation_check', sectionId: section.id }, { chapterText: chunks[index], ...readContext, ...(cited.length ? { evidence: cited } : {}) })
      if (!check) { waiting = true; continue }
      outputs.push(check.text.trim())
    }
    if (waiting) return result
    report.citationCheck = 'provedena'
    if (outputs.length === 1) result.citationChecks[section.title] = outputs[0]
    else {
      const merged = mergeCitationCheckOutputs(outputs)
      result.citationChecks[section.title] = merged.ok === false ? `nečitljiv odgovor provjere za dio ${merged.part}: ${merged.reason}` : merged.raw
    }

    // Drugi pogled na tvrdnje bez izvora, kao u studiju; odgovor koji još nedostaje zaustavlja tok.
    let reviewWaits = false
    if (parseCitationCheckResponse(result.citationChecks[section.title], text).ok) {
      result.citationChecks[section.title] = await reviewCitationCheck(result.citationChecks[section.title], text, async (review, index) => {
        const answer = ask(`pregled-nalaza-${tag}-${index + 1}`, { kind: 'citation_check', sectionId: section.id }, { ...review })
        if (!answer) { reviewWaits = true; throw new Error('čeka odgovor') }
        return answer.text
      })
    }
    if (reviewWaits) return result

    // Popravak izvora iza provjere citata (lib/manuscript/source-repair). Svaki poziv je zaseban korak; kad odgovora još
    // nema, tok staje, a pri nastavku isti odgovori daju iste sljedeće zahtjeve.
    const parsedCheck = parseCitationCheckResponse(result.citationChecks[section.title], text)
    if (!parsedCheck.ok) { report.sourceRepair = { before: 0, byCode: 0, byModel: 0, open: 0, calls: 0, repairs: [], note: 'nije pokrenut: odgovor provjere citata nije čitljiv' }; continue }
    const checkEvidence = citationEvidence(text, passages, result.passages, msources)
    const own = ownNumbers({ meta: dataMeta as ManuscriptV1['meta'] })
    const findings = mergeFindings(scanChapterCitations(text, msources, checkEvidence, own).findings, parsedCheck.findings)
    if (!findings.length) { report.sourceRepair = { before: 0, byCode: 0, byModel: 0, open: 0, calls: 0, repairs: [] }; continue }
    let missing = false
    let failure = ''
    let repairCalls = 0
    const askRepair = async (task: Record<string, unknown>, context: Record<string, unknown>): Promise<string> => {
      repairCalls += 1
      const name = `popravak-izvora-${tag}-${repairCalls}${task.kind === 'citation_check' ? '-provjera' : ''}`
      let answer: StepAnswer | null
      try { answer = ask(name, task, context) } catch (error) { failure = errorText(error); throw error }
      if (!answer) { missing = true; throw new Error('čeka odgovor') }
      return answer.text
    }
    const repaired = await repairSources({
      text, findings, material: { sources: msources, records: evidence.records, abstractFirstPage: testCase.unitId === 'fpzg' }, evidence: checkEvidence,
      style: { key: paperChoice.key, pages: paperChoice.pages, footnotes: paperChoice.footnotes, numeric: paperChoice.numeric },
      protection: protectionFor({ meta: dataMeta, sources: msources }), ...own, ...(options.repairTextChanges ? { textChanges: true } : {}), elsewhere: [...texts].filter(([id]) => id !== section.id).map(([, value]) => value).join('\n\n'), budget: repairBudget, signal: new AbortController().signal,
      ports: {
        propose: (repairItems, chosen) => askRepair({ kind: 'source_repair', sectionId: section.id }, { repairItems, ...(chosen.length ? { evidence: chosen } : {}) }),
        check: (chapterText, chosen) => askRepair({ kind: 'citation_check', sectionId: section.id }, { chapterText, ...readContext, ...(chosen.length ? { evidence: chosen } : {}) }),
        current: () => true, isBudgetError: () => false,
      },
    })
    if (missing) return result
    const { log } = repaired
    report.sourceRepair = {
      before: findings.length, byCode: log.repairs.filter((item) => !item.model).length, byModel: log.repairs.filter((item) => item.model).length,
      open: repaired.findings.length, calls: log.calls, repairs: log.repairs.map(({ action, model, before, after }) => ({ action, model, before, after })),
      unresolved: log.open.map(({ quote, why }) => ({ quote, why })),
      ...(log.stoppedBy ? { stoppedBy: log.stoppedBy } : {}), ...(failure ? { note: failure } : {}),
    }
    if (log.repairs.length) {
      text = repaired.text
      texts.set(section.id, text)
      previous = { title: section.title, text: text.slice(-PREVIOUS_PART_TAIL) }
    }
    report.openCitations = repaired.findings
    if (log.calls) result.citationChecks[section.title] = citationCheckOutput(repaired.findings)
  }

  // 4. Sažetak, pa summary (prijevod hrvatskog sažetka), pa sažetak na jeziku studija (isto prijevod). Svaki korak ima
  // vlastito ime: sažetak na stranom jeziku nije hrvatski sažetak, pa ne smije dijeliti korak (odgovori su se poništavali).
  const summaries = summarySectionsToWrite(manuscript)
    .map(({ section, role }) => ({ section, role: role === 'sazetak_strani' ? 'sazetak' as const : role, foreign: role === 'sazetak_strani' ? foreignAbstractLanguage(section.title) : null }))
    .sort((a, b) => abstractRank(a) - abstractRank(b))
  for (const { section, role, foreign } of summaries) {
    const proposed = Object.fromEntries(texts)
    if (role === 'sazetak') {
      if (!assembleBody(manuscript, proposed).length) continue
      const answer = step(foreign ? `sazetak-${foreign.code}` : 'sazetak', { kind: 'summary', sectionId: section.id }, { plan, proposed })
      if (!answer) return result
      texts.set(section.id, splitAnswerNotes(answer.text).body)
    } else {
      const croatian = manuscript.sections.some((item) => sectionRole(item.title, item.kind) === 'sazetak' && !foreignAbstractLanguage(item.title) && Boolean(proposed[item.id]?.trim()))
      if (!croatian) continue
      const answer = step('summary', { kind: 'summary_en', sectionId: section.id }, { proposed })
      if (!answer) return result
      texts.set(section.id, splitAnswerNotes(answer.text).body)
    }
  }
  // Popis literature rada: samo djela koja tekst citira (isti parser kao provjera citata); pravni izvor bez autora ide punim
  // nazivom i glasilom. Necitirani izvori ostaju u knjižnici (sources), ne u popisu rada.
  const bodyText = assembleBody(manuscript, Object.fromEntries(texts)).map((part) => part.text).join('\n\n')
  const referenceList = citedReferenceList(bodyText, msources, paperStyle)
  result.referenceNotes = referenceNotes(referenceList)
  const referencesText = referenceList.entries.map((source, index) => `${referenceList.numbered ? referenceNumber(index + 1, paperStyle) : ''}${referenceEntryText(source, { style: paperStyle })}`).join('\n')
  // Kao Word izvoz: ključevi postaju brojevi popisa. Izvori rukopisa idu istim redom, pa [3] i u provjerama znači treću stavku.
  const numbers = numbersFrom(referenceList.entries.map((source) => msources.indexOf(source)))
  const readerText = (text: string) => renderCitationKeys(text, msources, referenceList.numbered ? numbers : new Map(), paperStyle)
  const listed = new Set(referenceList.entries.map((source) => source.id))
  const orderedSources = referenceList.numbered && !referenceList.legacyNumbers
    ? [...referenceList.entries.flatMap((entry) => sources.filter((source) => source.id === entry.id)), ...sources.filter((source) => !listed.has(source.id))]
    : sources
  result.manuscript = {
    title: testCase.title, researchQuestion: plan.question || testCase.researchQuestion, thesis: plan.thesis || undefined,
    sections: manuscript.sections.map((s) => {
      const role = planChapterFor(plan, s)?.role ?? sectionRole(s.title, s.kind)
      return { id: s.id, title: s.title, role, text: role === 'literatura' ? referencesText : readerText(texts.get(s.id) ?? '') }
    }).filter((s) => wordCount(s.text) > 0 || s.role === 'literatura'),
    sources: orderedSources,
    libraryOrder: sources.map((source) => source.id),
  }
  result.status = 'gotovo'
  return result
}
