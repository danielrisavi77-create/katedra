// Katedrin rad u načinu datoteka putem kojim piše preglednik (studio, app/pisi/components/live-writing): plan i PLAN GATE
// (uz promjenu plana kakvu bi student zatražio), odobrenje plana (simulirano, označeno u izvješću), poglavlja kroz
// writeCheckedRounds (isti krugovi, popravak i uvjeti zaustavljanja kao studio), provjera citata, popravak izvora,
// sažetak i summary. Zahtjevi nastaju kao u pregledniku (aiTaskRequest), upute kao u /api/chat.
//
// Odstupanja od preglednika:
// - odobrenje plana i promjene plana su simulirani (u produkciji ih daje student);
// - izvori se smatraju primljenima (probir bez potpisa), a odlomci dolaze iz otkrivanja prije plana, ne iz IndexedDB-a;
// - izvori nemaju potpisan dokaz podrijetla, pa FPZG zaštita građe (material-preflight) ovdje ne radi;
// - popravak izvora radi bez ciljane pretrage novih izvora; završni pregled i izjava o AI-ju se ne traže.
import { manuscriptCitationStyle } from '../../academic/citation-style'
import { numbersFrom, renderCitationKeys } from '../../manuscript/citation-keys'
import { citedReferenceList, referenceEntryText, referenceNotes, referenceNumber } from '../../manuscript/reference-list'
import { writeCheckedRounds, type ChapterRoundsResult, type ChapterStream } from '../../../app/pisi/components/live-writing/checked-chapter'
import { priorChapterText, PREVIOUS_PART_TAIL, type AutopilotChecksV1 } from '../../agents/autopilot-checks'
import { mergeAnswerNotes, splitAnswerNotes } from '../../academic/answer-notes'
import { approvePlan, evaluatePlanGate, isPlanApproved } from '../../academic/plan-gate'
import { planConsistency, unreachableMinimum } from '../../academic/plan-consistency'
import { sectionRole } from '../../academic/section-roles'
import { citationEvidence, citationParts } from '../../evidence/citation-evidence'
import { planEvidence, sectionEvidence } from '../../evidence/snapshot'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { aiTaskRequest } from '../../manuscript/ai-task-client'
import { WRITING_TASK_LIMITS, type EvidenceSnapshot, type WritingTask, type WritingTaskContext } from '../../manuscript/ai-task-contract'
import {
  applyPlanToManuscript, assembleBody, chapterSectionsToWrite, disciplineFor, fallbackPlan, parsePlan, planApplicability, planChapterFor, summarySectionsToWrite, type AutopilotPlan,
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
import { acceptLiveChaptersInto } from '../../manuscript/live-acceptance'
import { createManuscript } from '../../manuscript/model'
import { topicKey } from '../../manuscript/source-verdict'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { PROVIDER_KEY_ENV } from '../../server/ai/model-registry'
import { effortForTask, resolveModelChain, roleForTask, type ModelRole, type ReviewIndependence } from '../../server/ai/model-router'
import { MAX_SYSTEM_PROMPT_CHARS } from '../../server/writing-engine/system-boundary'
import { buildTaskMessages, chainOutputCeiling, engineOverlay, minSourcesFor, parseWritingTaskRequest, researchKindFor, resolveEngineProfile, taskOutputTokens, type TaskMessage } from '../../server/writing-engine'
import { foreignAbstractLanguage } from '../../server/writing-engine/foreign-abstract'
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
  status: 'gotovo' | 'ceka' | 'plan-odbijen' | 'stalo'
  /** Studio bi ovdje stao (treba autora, nalaz i nakon zadnjeg pokušaja ili prekinuto poglavlje). */
  stopped?: { chapter: string; reason: string }
  /** Rukopis kakav bi imao student koji prihvati napisano; iz njega nastaje Word. */
  accepted?: ManuscriptV1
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
export async function runKatedraPaper(provider: FileProvider, testCase: PaperCase, sources: PipelineSource[], evidence: PaperEvidence = { records: [] }, options: PaperOptions = { maxPlanRevisions: 5 }): Promise<PipelineResult> {
  const result: PipelineResult = {
    status: 'ceka', pending: [], steps: [], citationChecks: {}, evidencePassages: {}, passages: [], chapterPassages: {}, chapters: [], approvedPlan: null,
    plan: { rounds: [], revisions: 0, maxRevisions: options.maxPlanRevisions, approval: null, structure: null },
  }
  // Probir izvora je dio otkrivanja; ovdje nema potpisa servera, pa svaki primljeni izvor nosi simuliranu presudu "da"
  // (bez nje ga aiTaskRequest, kao i studio, ne bi poslao).
  const screening: ManuscriptSourceV1['screening'] = { token: 'ks1.simulirano', verdict: 'yes', reason: 'benchmark', topicKey: topicKey(testCase.title), at: FIXED_NOW }
  const msources: ManuscriptSourceV1[] = sources.map((source) => ({ ...manuscriptSourceOf(source), screening }))
  // Rukopis prije plana: novi projekt kao u produkciji (createManuscript, zadani outline vrste rada), bez teksta, s izvorima
  // iz otkrivanja. Id-evi sekcija su deterministični (s1, s2...) da upute ne zastarijevaju između pokretanja.
  const fresh = createManuscript({ projectId: `obranjeni-${testCase.id}`, title: testCase.title, workType: testCase.workType, now: FIXED_NOW })
  // Odgovor studenta o podacima ulazi istim putem kao u aplikaciji: vrsta istraživanja i zbirni rezultati u meta.
  const dataMeta: Pick<ManuscriptV1['meta'], 'studentData' | 'researchKind'> = testCase.studentData ? withStudentData({ meta: {} as ManuscriptV1['meta'] }, testCase.studentData).meta : {}
  const meta: ManuscriptV1['meta'] = {
    ...(testCase.citationStyle ? { citationStyle: testCase.citationStyle } : {}), ...(testCase.unitId ? { unitId: testCase.unitId } : {}),
    ...(testCase.profileId ? { profileId: testCase.profileId } : {}), ...(testCase.institution ? { institution: testCase.institution } : {}), ...(testCase.program ? { program: testCase.program } : {}),
    ...(testCase.wordCount ? { requestedLength: { ...testCase.wordCount, unit: 'rijeci' as const } } : {}),
    ...dataMeta,
  }
  const base: ManuscriptV1 = {
    ...fresh,
    sections: fresh.sections.map((section, index) => ({ ...section, id: `s${index + 1}` })),
    sources: msources,
    meta,
  }
  base.activeSectionId = base.sections[0].id
  let manuscript: ManuscriptV1 = base
  // Profil i sloj fakulteta iz meta.profileId, kao ruta (resolveEngineProfile); bez id-a profila vrijedi predani hint.
  const engine = testCase.profileId
    ? await resolveEngineProfile({ profileId: testCase.profileId, unitId: testCase.unitId })
    : { profile: testCase.profileHint ?? null, overlay: engineOverlay(meta) }
  const profile = engine.profile
  /** Zahtjev kao iz preglednika (aiTaskRequest), provjeren i obogaćen kao u ruti. Specifikaciju stroj izvodi sam. */
  const engineFor = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>) => {
    const parsed = parseWritingTaskRequest(JSON.parse(JSON.stringify(aiTaskRequest(manuscript, task, context))))
    if (!parsed.ok) throw new Error(`zahtjev odbijen: ${(parsed as { error: string }).error}`)
    // Bez projectUnitId: FPZG zaštita građe traži potpisan dokaz podrijetla izvora, koji benchmark nema (ne čita ključ).
    return { task: parsed.value.task, ctx: { ...parsed.value, ...engine } }
  }
  const env = Object.fromEntries(provider.available.map((p) => [PROVIDER_KEY_ENV[p], 'datoteke']))
  /** Kao /api/chat: uloga iz vrste zadatka, poruke iz stroja, granica izlaza po opsegu dijela rezana izlazom lanca uloge. */
  const request = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>): { role: ModelRole; messages: TaskMessage[]; maxOutputTokens: number; effort?: 'low' } => {
    const built = engineFor(task, context)
    const role = roleForTask(task.kind)
    const messages = buildTaskMessages(built.task, built.ctx)
    const inputChars = messages.reduce((sum, message) => sum + message.content.length, MAX_SYSTEM_PROMPT_CHARS)
    const maxOutputTokens = taskOutputTokens(built.task, built.ctx, { base: provider.constants.maxOutputTokens, ceiling: chainOutputCeiling(resolveModelChain(role, env).models), inputChars })
    return { role, messages, maxOutputTokens, effort: effortForTask(task.kind) }
  }
  const call = (name: string, req: ReturnType<typeof request>): StepAnswer | null => {
    const r = provider.call({ caseId: testCase.id, step: name, role: req.role, messages: req.messages, maxOutputTokens: req.maxOutputTokens, effort: req.effort })
    if (r.status === 'ceka') { result.pending.push(name); return null }
    result.steps.push({ step: name, role: req.role, model: r.answer.pick.model, usd: listPriceUsd(r.answer.pick.model, r.answer.usage), usageEstimated: r.answer.usageEstimated, independence: r.answer.pick.independence })
    return r.answer
  }
  const step = (name: string, task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>) => call(name, request(task, context))

  // 1. Plan i PLAN GATE. Plan koji ne prolazi ne može se odobriti; student traži promjenu (najviše kao u studiju).
  const parse = (text: string): AutopilotPlan => {
    const parsed = parsePlan(text, { workType: testCase.workType, profile, requestedLength: meta.requestedLength })
    const built = parsed.ok ? parsed.plan : fallbackPlan(base, profile)
    // Kao studio: plan pamti vrstu istraživanja za koju je građen (zaglavlje rute, researchKindFor).
    const research = researchKindFor(engineFor({ kind: 'plan' }, {}).ctx)
    return research ? { ...built, research } : built
  }
  const planPassages = planEvidence({ records: evidence.records, sourceIds: sources.map((s) => s.id), workTitle: testCase.title, queries: evidence.queries })
  const planContext = planPassages.length ? { evidence: planPassages } : {}
  /** Izvori s pročitanim punim tekstom idu uz svaki korak: oznaka građe ne ovisi o tome čiji su odlomci stali. */
  const fullTextIds = evidence.records.filter((record) => record.passages.length > 0).map((record) => record.sourceId)
  const readContext = fullTextIds.length ? { fullTextIds } : {}
  const consistency = { meta, sources: msources, fullTextIds: new Set(planPassages.map((item) => item.sourceId)), minCited: minSourcesFor(engineFor({ kind: 'plan' }, {}).ctx) }
  const signalsOf = (plan: AutopilotPlan) => planConsistency(plan, consistency)
  /** Uz krug se bilježi i minimum koji raspored ne može dosegnuti; on ne traži promjenu plana. */
  const recorded = (plan: AutopilotPlan, found: string[]) => [...found, ...[unreachableMinimum(plan, consistency)].filter((item): item is string => item !== null)]
  const planAnswer = step('plan', { kind: 'plan' }, { plan: null, ...planContext })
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
  const paperChoice = manuscriptCitationStyle(meta, profile, engine.overlay)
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
  // Odobrenjem student potvrđuje i vrstu istraživanja; od tada ide u svaki zahtjev (studio: kindChoiceRef).
  manuscript = { ...application.manuscript, meta: { ...application.manuscript.meta, ...(approved.research ? { researchKind: approved.research.kind } : {}) }, sections: application.manuscript.sections.map((s) => ({ ...s, id: ids.get(s.id) ?? s.id })) }
  const plan: AutopilotPlan = { ...application.plan, chapters: application.plan.chapters.map((c) => (c.sectionId ? { ...c, sectionId: ids.get(c.sectionId) ?? c.sectionId } : c)) }
  if (!isPlanApproved(plan, testCase.workType)) throw new Error('Odobrenje plana ne vrijedi nakon primjene na rukopis (otisak se promijenio).')
  result.approvedPlan = plan

  // 3. Poglavlja: isti krugovi kao studio (writeCheckedRounds), zatim provjera citata i popravak izvora.
  const texts = new Map<string, string>()
  // Zajednička potrošnja popravka za cijeli rad; računa se iznova iz istih odgovora, pa je pri nastavku ista.
  const repairBudget: RepairBudget = { calls: 0, searches: 0 }
  let previous: { title: string; text: string } | null = null
  let n = 0
  const chapterSections = chapterSectionsToWrite(manuscript)
  const passagesFor = (section: ManuscriptV1['sections'][number]) => sectionEvidence({ records: evidence.records, sourceIds: sources.map((s) => s.id), section, plan, workTitle: testCase.title, queries: evidence.queries, titles: new Map(sources.map((s) => [s.id, s.title])) })
  /** Kao serverRunEvidence u studiju: odlomci svih poglavlja, za provjeru tvrdnji koje navode izvor drugog poglavlja. */
  const allPassages = chapterSections.flatMap(passagesFor)
  for (const section of chapterSections) {
    n += 1
    const tag = String(n).padStart(2, '0')
    const report: ChapterReport = { title: section.title, steps: [], written: true, checks: null, citationCheck: 'ceka' }
    result.chapters.push(report)
    const passages = passagesFor(section)
    result.evidencePassages[section.title] = passages.length
    result.chapterPassages[section.title] = passages
    const seen = new Set(result.passages.map(passageKey))
    result.passages.push(...passages.filter((item) => !seen.has(passageKey(item))))
    const evidenceContext = { ...readContext, ...(passages.length ? { evidence: passages } : {}) }
    const ask = (name: string, task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>) => { report.steps.push(name); return step(name, task, context) }

    let round = 1
    const stream: ChapterStream = async (task, context) => {
      // Ime koraka je jedinstveno po pokušaju; odgovor koji nedostaje hvata se iz result.pending, jer
      // writeCheckedChapter grešku kasnijeg dijela pretvara u 'partial'.
      const name = `poglavlje-${tag}${round > 1 ? `-pokusaj-${round}` : ''}${task.kind === 'improve' ? '-popravak' : task.part ? `-dio-${task.part}` : ''}`
      const req = request(task, context)
      report.steps.push(name)
      const answer = call(name, req)
      if (!answer) throw new Error('čeka odgovor')
      return answer.text
    }
    const proposed = Object.fromEntries(texts)
    let outcome: ChapterRoundsResult | null = null
    let failed = ''
    try {
      outcome = await writeCheckedRounds({
        section, plan, previousChapter: previous, evidence: passages, fullTextIds, sources: manuscript.sources, studentData: manuscript.meta.studentData, citationStyle: paperStyle,
        priorFootnotes: priorFootnotes(manuscript.sections, section.id, proposed), priorText: priorChapterText(manuscript.sections, section.id, proposed), proposed,
        discipline: disciplineFor(manuscript, profile), stream, show: () => {}, isFatal: () => result.pending.length > 0,
      }, {
        onRound: (value) => { round = value },
        onDone: (done) => { report.checks = done.checks; if (done.notes.length) report.notes = done.notes },
      })
    } catch (error) {
      failed = errorText(error)
    }
    if (result.pending.length) return result
    const stop = (reason: string) => { report.note = reason; result.stopped = { chapter: section.title, reason } }
    if (!outcome || outcome.kind !== 'done') {
      report.citationCheck = 'preskočena: poglavlje nije dovršeno'
      if (outcome?.kind === 'needs_author') {
        report.written = false
        report.checks = outcome.checks
        report.citationCheck = 'preskočena: poglavlje nije pisano'
        stop(`Treba autora: ${outcome.checks.questions.join(' ')}`)
      } else {
        if (outcome?.kind === 'partial') { texts.set(section.id, outcome.text); if (outcome.notes.length) report.notes = mergeAnswerNotes(report.notes, outcome.notes) }
        stop(outcome?.kind === 'partial' ? errorText(outcome.error) : failed)
      }
      break
    }
    let text = outcome.text
    texts.set(section.id, text)
    previous = { title: section.title, text: text.slice(-PREVIOUS_PART_TAIL) }
    if (outcome.blocked) {
      report.citationCheck = 'preskočena: blokirajući nalaz'
      stop(outcome.blocked)
      break
    }

    // Provjera citata nad konačnim tekstom (studio do nje ne dolazi s blokirajućim nalazom).
    const chunks = citationParts(text, passages, msources, evidence.records)
    const outputs: string[] = []
    let waiting = false
    for (let index = 0; index < chunks.length; index += 1) {
      const name = chunks.length === 1 ? `provjera-citata-${tag}` : `provjera-citata-${tag}-d${index + 1}`
      // Kao studio (RP8): dio poglavlja i odlomci citiranih izvora, i oni koje su dobila ranija poglavlja.
      const cited = citationEvidence(chunks[index], passages, passages.length ? allPassages : [], msources, evidence.records)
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
    const checkEvidence = citationEvidence(text, passages, passages.length ? allPassages : [], msources)
    const own = ownNumbers(manuscript)
    const findings = mergeFindings(scanChapterCitations(text, msources, checkEvidence, own).findings, parsedCheck.findings)
    if (!findings.length) { report.sourceRepair = { before: 0, byCode: 0, byModel: 0, open: 0, calls: 0, repairs: [] }; continue }
    let missing = false
    let failure = ''
    let repairCalls = 0
    const askRepair = async (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>): Promise<string> => {
      repairCalls += 1
      const name = `popravak-izvora-${tag}-${repairCalls}${task.kind === 'citation_check' ? '-provjera' : ''}`
      let answer: StepAnswer | null
      try { answer = ask(name, task, context) } catch (error) { failure = errorText(error); throw error }
      if (!answer) { missing = true; throw new Error('čeka odgovor') }
      return answer.text
    }
    const repaired = await repairSources({
      text, findings, material: { sources: msources, records: evidence.records, abstractFirstPage: manuscript.meta.unitId === 'fpzg' }, evidence: checkEvidence,
      style: { key: paperChoice.key, pages: paperChoice.pages, footnotes: paperChoice.footnotes, numeric: paperChoice.numeric },
      protection: protectionFor(manuscript), ...own, ...(options.repairTextChanges ? { textChanges: true } : {}), elsewhere: [...texts].filter(([id]) => id !== section.id).map(([, value]) => value).join('\n\n'), budget: repairBudget, signal: new AbortController().signal,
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
  // Studio nakon zaustavljanja ne piše dalje, pa ni sažetke.
  for (const { section, role, foreign } of result.stopped ? [] : summaries) {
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
  const accepted = acceptLiveChaptersInto(manuscript, [...texts].map(([sectionId, text]) => ({ sectionId, text })), FIXED_NOW)
  if (accepted.ok) result.accepted = accepted.manuscript
  result.status = result.stopped ? 'stalo' : 'gotovo'
  return result
}
