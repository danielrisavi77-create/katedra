/**
 * Autopilot na serveru, strana studija (val 8): cisto citanje stanja agent runa koji pise rad
 * (GET /api/agent-runs/[runId]) u zadatke studija. Bez I/O i bez uputa modelu; server ih sastavlja
 * u lib/agents/autopilot-run.ts. Tekst poglavlja je prijedlog dok ga student ne prihvati.
 */

import type { AiLedgerEntry, LedgerAction } from './ai-ledger'
import { WHOLE_WORK } from './ai-ledger'
import { isSourceRepairLog } from './source-repair/record'
import type { SourceRepairLog } from './source-repair/types'
import { isWholePaper, type WholePaperV1 } from './whole-paper'
import { isAnswerNotes } from '../academic/answer-notes'
import { sectionRole } from '../academic/section-roles'
import { MENTOR_ACK_STATEMENT_VERSION, parseAcademicPolicyBlock, type AcademicPolicyBlock } from '../academic-suite/mentor-permission-client'
import { AUDIT_JSON_OPEN, PLAN_JSON_CLOSE, PLAN_JSON_OPEN, isSummaryRole, parseAuditResponse, readStoredPlan, type AuditResult, type AutopilotPlan } from './autopilot'
import type { LiveErrorKind, LiveSessionError, LiveSessionPhase, LiveTask, LiveTaskStatus } from './live-writing'
import { countDocumentWords } from './model'
import type { ManuscriptSectionV1 } from './types'
import { isAutopilotChecks, type AutopilotChecksV1 } from '../agents/autopilot-checks'

/** Oznaka koraka koje autopilot izvodi bez modela (isti string koristi server). */
export const SERVER_AUTOPILOT_PROVIDER = 'katedra-autopilot'
export const SERVER_AUTOPILOT_STORAGE_PREFIX = 'katedra:server-autopilot:'
/**
 * Najviše znakova odlomaka punog teksta koje studio zamrzava uz run autopilota (zbroj svih poglavlja). Po poglavlju
 * vrijede granice zahtjeva (WRITING_TASK_LIMITS.evidencePassages i evidenceChars); zbroj drži kontekst runa
 * (MAX_AGENT_CONTEXT_BYTES, 5 MB) daleko od granice i uz najveći rukopis: 30 poglavlja po
 * 54.000 znakova, uz rukopis od 750.000 znakova i najviše dva bajta po znaku i dalje ispod 4,8 MB.
 */
export const SERVER_AUTOPILOT_EVIDENCE_CHARS = 1_620_000
const TERMINAL: ReadonlySet<string> = new Set(['completed', 'failed', 'blocked', 'cancelled'])

export interface ServerRunStep {
  id: string
  agent: string
  sectionId?: string
  order: number
  status: string
  provider?: string
  issue?: { code: string; message: string; policy?: AcademicPolicyBlock }
}

/** AI provjera citata poglavlja na serveru (lib/agents/autopilot-run), spremljena uz poglavlje. */
export type ServerCitationCheck = { status: 'done'; output: string } | { status: 'failed'; message: string }

export interface ServerRunResult {
  stepId: string
  sectionId?: string
  output: string
  provider: string
  attempt: number
  /** Revizija sekcije u zamrznutom rukopisu runa; prihvat poglavlja po njoj provjerava da se sekcija nije mijenjala. */
  baseRevision?: string
  citationCheck?: ServerCitationCheck
  /**
   * Odgovor je nastao i naplacen dok je pravilo fakulteta dopustalo pisanje, a isporucen je nakon
   * sto ga je pravilo zaustavilo (oporavak istog koraka). Studio ga prikazuje uz tekst.
   */
  policyNotice?: string
  /** RP7: ishod sadrzajnih provjera poglavlja (isporuceno naspram provjereno, RUCNO PROVJERI). */
  autopilotChecks?: AutopilotChecksV1
  /**
   * RP7: zadnji nacrt koraka koji je stao na blokirajucem nalazu nakon treceg pokusaja (deadlock guard). Run staje,
   * ali placeni nacrt i njegove provjere idu studentu na odluku, kao kod pisanja u pregledniku.
   */
  blockedDraft?: true
  /** Napomene nakon teksta (RUCNO PROVJERI), odvojene od teksta rada; studio ih prikazuje uz poglavlje. */
  answerNotes?: string[]
  /** Popravci izvora koje je server izveo iza provjere citata. */
  sourceRepair?: SourceRepairLog
  /** Cijeli rad iz jednog razgovora (pipelineVersion 3); nosi ga prvi korak pisanja. */
  wholePaper?: WholePaperV1
}

/** Zamjenski tekst kad server oznaci odgovor bez citljive poruke (ista tvrdnja kao na serveru). */
export const PRODUCED_BEFORE_POLICY_BLOCK_NOTE = 'Ovaj tekst nastao je i naplaćen prije nego što su pravila fakulteta zaustavila pisanje. Prije nego što ga prihvatiš, provjeri smiješ li ga koristiti.'

export interface ServerAutopilotRun {
  runId: string
  status: string
  steps: ServerRunStep[]
  results: ServerRunResult[]
  createdAt?: string
  /** Vrsta runa iz zamrznutog konteksta (GET /api/agent-runs/[runId]?flow=1). */
  flow?: 'autopilot' | 'regular' | 'unknown'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string { return typeof value === 'string' ? value : '' }

/** Odgovor GET /api/agent-runs/[runId]; sve sto nije prepoznato se preskace. */
export function parseServerRun(body: unknown): ServerAutopilotRun | null {
  if (!isRecord(body) || !isRecord(body.run)) return null
  const runId = str(body.run.run_id)
  const status = str(body.run.status)
  if (!runId || !status) return null
  const steps: ServerRunStep[] = (Array.isArray(body.steps) ? body.steps : []).flatMap((row): ServerRunStep[] => {
    if (!isRecord(row)) return []
    const id = str(row.step_id)
    const agent = str(row.agent)
    if (!id || !agent) return []
    const verification = isRecord(row.last_verification) ? row.last_verification : null
    const first = verification && Array.isArray(verification.issues) ? verification.issues.find(isRecord) : undefined
    const policy = first && str(first.code) === 'academic_policy_block' ? readPolicyFact(first.policy) : null
    return [{
      id, agent, status: str(row.status),
      order: typeof row.step_order === 'number' ? row.step_order : 0,
      ...(str(row.section_id) ? { sectionId: str(row.section_id) } : {}),
      ...(str(row.provider) ? { provider: str(row.provider) } : {}),
      ...(first ? { issue: { code: str(first.code), message: str(first.message), ...(policy ? { policy } : {}) } } : {}),
    }]
  }).sort((a, b) => a.order - b.order)
  const results: ServerRunResult[] = (Array.isArray(body.results) ? body.results : []).flatMap((row): ServerRunResult[] => {
    if (!isRecord(row) || !str(row.stepId)) return []
    const verification = isRecord(row.verification) ? row.verification : null
    const contentChecks = isAutopilotChecks(row.autopilotChecks) ? row.autopilotChecks : null
    // Nacrt koji je zaustavio blokirajuci nalaz (needs_revision; worker treci pokusaj zakljucuje kao blocked) cita se uz
    // oznaku; studio ga prikazuje samo kad je korak konacno blokiran. Svaka druga blokada (pravilo fakulteta, autor,
    // kvar) i dalje nema teksta za studio.
    const blockedDraft = (verification?.status === 'needs_revision' || verification?.status === 'blocked') && Boolean(contentChecks?.delivered)
      && (contentChecks?.status === 'mehanicko' || contentChecks?.status === 'strukturno') && Boolean(str(row.output).trim())
    if (verification?.status !== 'verified' && !blockedDraft) return []
    const check = readCitationCheck(row.citationCheck)
    const notice = readPolicyNotice(row.policyNotice)
    return [{
      stepId: str(row.stepId), output: str(row.output), provider: str(row.provider), attempt: typeof row.attempt === 'number' ? row.attempt : 1,
      ...(str(row.sectionId) ? { sectionId: str(row.sectionId) } : {}),
      ...(str(row.baseRevision) ? { baseRevision: str(row.baseRevision) } : {}),
      ...(check ? { citationCheck: check } : {}),
      ...(notice ? { policyNotice: notice } : {}),
      ...(contentChecks ? { autopilotChecks: contentChecks } : {}),
      ...(blockedDraft ? { blockedDraft: true as const } : {}),
      ...(isAnswerNotes(row.answerNotes) && row.answerNotes.length ? { answerNotes: row.answerNotes } : {}),
      ...(isSourceRepairLog(row.sourceRepair) ? { sourceRepair: row.sourceRepair } : {}),
      ...(isWholePaper(row.wholePaper) ? { wholePaper: row.wholePaper } : {}),
    }]
  })
  const flow = body.flow === 'autopilot' || body.flow === 'regular' || body.flow === 'unknown' ? body.flow : undefined
  const createdAt = str(body.run.created_at)
  return { runId, status, steps, results, ...(createdAt ? { createdAt } : {}), ...(flow ? { flow } : {}) }
}

function readCitationCheck(value: unknown): ServerCitationCheck | null {
  if (!isRecord(value)) return null
  if (value.status === 'done' && str(value.output)) return { status: 'done', output: str(value.output) }
  if (value.status === 'failed' && str(value.message)) return { status: 'failed', message: str(value.message) }
  return null
}

function readPolicyNotice(value: unknown): string | null {
  if (!isRecord(value) || value.kind !== 'produced_before_policy_block') return null
  return str(value.message).trim() || PRODUCED_BEFORE_POLICY_BLOCK_NOTE
}

/**
 * Cinjenica blokade iz koraka (isti oblik kao 403 iz /api/chat). Potvrda za drugu verziju izjave
 * server ne bi prihvatio, pa je studio tada ne nudi (student osvjezava stranicu).
 */
function readPolicyFact(value: unknown): AcademicPolicyBlock | null {
  if (!isRecord(value)) return null
  const block = parseAcademicPolicyBlock({ ...value, reason: 'ACADEMIC_POLICY_BLOCK' })
  if (!block) return null
  return value.statementVersion === MENTOR_ACK_STATEMENT_VERSION ? block : { ...block, mentorUnlockable: false }
}

/**
 * Vrsta runa: zamrznuti kontekst (flow sa servera) ili uvodni korak izveden bez modela. Prije prvog
 * koraka i bez citljivog konteksta vrsta je `unknown`; studio tada pita ponovno, ne odlucuje.
 */
export function serverRunKind(run: ServerAutopilotRun): 'autopilot' | 'regular' | 'unknown' {
  const intake = run.steps.find((step) => step.agent === 'intake')
  if (run.flow === 'autopilot' || intake?.provider === SERVER_AUTOPILOT_PROVIDER) return 'autopilot'
  if (run.flow === 'regular') return 'regular'
  return 'unknown'
}

export function isServerAutopilotRun(run: ServerAutopilotRun): boolean {
  return serverRunKind(run) === 'autopilot'
}

export function isTerminalRunStatus(status: string): boolean { return TERMINAL.has(status) }

export interface ServerAutopilotView {
  tasks: LiveTask[]
  /** Tekst poglavlja po id-u zadatka (`chapter:<sectionId>` ili `summary:<sectionId>`). */
  texts: Record<string, string>
  /** Revizija sekcije iz koje je poglavlje pisano, po id-u zadatka. */
  revisions: Record<string, string>
  /** AI provjera citata poglavlja sa servera, po id-u zadatka (samo poglavlja s tekstom). */
  checks: Record<string, ServerCitationCheck>
  /** Napomena uz tekst nastao prije blokade pravilom fakulteta, po id-u zadatka (poglavlja, sazeci, `statement`). */
  notices: Record<string, string>
  /** RP7: sadrzajne provjere poglavlja sa servera, po id-u zadatka (samo poglavlja s tekstom). */
  contentChecks: Record<string, AutopilotChecksV1>
  /** Napomene nakon teksta po zadatku poglavlja ili sazetka. */
  answerNotes: Record<string, string[]>
  /** Popravci izvora po zadatku poglavlja. */
  sourceRepairs: Record<string, SourceRepairLog>
  /** Cijeli rad iz jednog razgovora: njegova literatura i stanje provjere. Null kad su poglavlja pisana zasebno. */
  paper: WholePaperV1 | null
  /** Pravilo fakulteta koje je zaustavilo run; studio po njemu nudi mentorovu potvrdu. */
  policyBlock: AcademicPolicyBlock | null
  plan: AutopilotPlan | null
  statement: string | null
  audit: AuditResult | null
  phase: LiveSessionPhase
  error: LiveSessionError | null
  terminal: boolean
}

function latestResults(results: readonly ServerRunResult[]): Map<string, ServerRunResult> {
  const byStep = new Map<string, ServerRunResult>()
  for (const result of results) {
    const previous = byStep.get(result.stepId)
    if (!previous || previous.attempt <= result.attempt) byStep.set(result.stepId, result)
  }
  return byStep
}

function readPlan(output: string): AutopilotPlan | null {
  const start = output.indexOf(PLAN_JSON_OPEN)
  const end = output.indexOf(PLAN_JSON_CLOSE)
  if (start < 0 || end < start) return null
  try {
    const value: unknown = JSON.parse(output.slice(start + PLAN_JSON_OPEN.length, end))
    return readStoredPlan(value)
  } catch { return null }
}

function stepStatus(step: ServerRunStep, hasText: boolean, deterministic: boolean): LiveTaskStatus {
  if (step.status === 'running') return 'running'
  if (step.status === 'verified') return deterministic || !hasText ? 'done' : 'needs_decision'
  if (step.status === 'failed' || step.status === 'blocked') return 'error'
  return 'pending'
}

function errorKind(issue: ServerRunStep['issue']): LiveErrorKind {
  if (issue?.code === 'academic_policy_block') return 'policy'
  // Iscrpljen proracun Passa (Lekta 0219): studio nudi dokup, ne genericku gresku.
  if (issue?.code === 'pass_budget_exhausted') return 'budget'
  return 'generic'
}

function runPhase(status: string): LiveSessionPhase {
  if (status === 'paused') return 'paused'
  if (status === 'completed') return 'completed'
  if (status === 'cancelled') return 'stopped'
  if (status === 'failed' || status === 'blocked') return 'failed'
  return 'running'
}

/** Stanje runa kao zadaci studija; redoslijed prati studio (plan, izvori, poglavlja, sazetak, izjava, pregled). */
export function mapServerAutopilot(run: ServerAutopilotRun, sections: ReadonlyArray<Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'> & Partial<Pick<ManuscriptSectionV1, 'content'>>>): ServerAutopilotView {
  const results = latestResults(run.results)
  const output = (step: ServerRunStep | undefined) => (step ? results.get(step.id) : undefined)
  const byAgent = (agent: string) => run.steps.find((step) => step.agent === agent)
  const tasks: LiveTask[] = []
  const texts: Record<string, string> = {}
  const revisions: Record<string, string> = {}
  const checks: Record<string, ServerCitationCheck> = {}
  const notices: Record<string, string> = {}
  const contentChecks: Record<string, AutopilotChecksV1> = {}
  const answerNotes: Record<string, string[]> = {}
  const sourceRepairs: Record<string, SourceRepairLog> = {}

  // Isti red kao u studiju i u koracima runa: izvori prije plana (plan imenuje izvore po poglavlju i potpoglavlju).
  const sources = byAgent('sources')
  if (sources) {
    const result = output(sources)
    tasks.push({ id: 'sources', kind: 'sources', title: 'Izvori', status: stepStatus(sources, false, true), activity: result?.output || undefined })
  }
  const structure = output(byAgent('structure'))
  tasks.push({ id: 'plan', kind: 'plan', title: 'Plan rada', status: 'done', activity: structure?.output || undefined })

  let failure: { step: ServerRunStep; taskId: string } | null = null
  for (const step of run.steps.filter((item) => item.agent === 'writing' && item.sectionId)) {
    const section = sections.find((item) => item.id === step.sectionId)
    const role = section ? sectionRole(section.title, section.kind) : 'razrada'
    const kind = isSummaryRole(role) ? 'summary' : 'chapter'
    const id = `${kind}:${step.sectionId}`
    const title = section?.title || 'Poglavlje'
    // Nacrt koji ceka ponovno pisanje nije rezultat koraka; postaje odluka studenta tek kad je korak konacno blokiran.
    const latest = output(step)
    const result = latest?.blockedDraft && step.status !== 'blocked' ? undefined : latest
    const deterministic = result?.provider === SERVER_AUTOPILOT_PROVIDER
    // Sekcija koja u rukopisu vec ima tekst (prihvaceno ranije, i na drugom uredaju) ne nudi se ponovno,
    // da isti tekst ne ude u rukopis dvaput.
    const alreadyWritten = Boolean(section?.content && countDocumentWords(section.content) > 0)
    const text = result && !deterministic && !alreadyWritten ? result.output.trim() : ''
    if (text) {
      texts[id] = text
      if (result?.baseRevision) revisions[id] = result.baseRevision
      if (kind === 'chapter' && result?.citationCheck) checks[id] = result.citationCheck
      if (result?.policyNotice) notices[id] = result.policyNotice
      if (kind === 'chapter' && result?.autopilotChecks) contentChecks[id] = result.autopilotChecks
      if (result?.answerNotes?.length) answerNotes[id] = result.answerNotes
      if (kind === 'chapter' && result?.sourceRepair) sourceRepairs[id] = result.sourceRepair
    }
    // Zadnji nacrt nakon treceg pokusaja: run je stao, a tekst ceka studentovu odluku (prihvati, uredi, odbaci) uz
    // nalaze, kao fail_task s tekstom u pregledniku.
    const blockedDraft = Boolean(text) && step.status === 'blocked' && result?.blockedDraft === true
    const status = alreadyWritten && step.status === 'verified' ? 'done' : blockedDraft ? 'needs_decision' : stepStatus(step, Boolean(text), deterministic)
    if ((status === 'error' || blockedDraft) && !failure) failure = { step, taskId: id }
    tasks.push({
      id, kind, title, status, sectionId: step.sectionId,
      activity: status === 'running' ? `Pišem ${title}…` : blockedDraft ? 'Pisanje je stalo na blokirajućem nalazu. Pogledaj nacrt i nalaze pa odluči.' : deterministic ? result?.output : alreadyWritten && status === 'done' ? 'Sekcija već ima tekst u rukopisu.' : undefined,
      error: status === 'error' || blockedDraft ? step.issue?.message || 'Korak nije uspio.' : undefined,
    })
  }

  const exportStep = byAgent('export')
  const statementResult = output(exportStep)
  const statement = statementResult?.output.trim() || null
  if (statement && statementResult?.policyNotice) notices.statement = statementResult.policyNotice
  if (exportStep) {
    const status = stepStatus(exportStep, false, true)
    if (status === 'error' && !failure) failure = { step: exportStep, taskId: 'statement' }
    tasks.push({ id: 'statement', kind: 'statement', title: 'Izjava o korištenju AI alata', status, activity: status === 'running' ? 'Pišem prijedlog izjave o korištenju AI alata…' : undefined, error: status === 'error' ? exportStep.issue?.message || 'Korak nije uspio.' : undefined })
  }
  const reviewStep = byAgent('review')
  const reviewOutput = output(reviewStep)?.output ?? ''
  const parsedAudit = reviewOutput.includes(AUDIT_JSON_OPEN) ? parseAuditResponse(reviewOutput) : null
  const audit: AuditResult | null = parsedAudit?.ok ? { status: 'done', findings: parsedAudit.findings, summary: parsedAudit.summary } : reviewStep?.status === 'running' ? { status: 'running', findings: [] } : null
  if (reviewStep) {
    const status = stepStatus(reviewStep, false, true)
    if (status === 'error' && !failure) failure = { step: reviewStep, taskId: 'audit' }
    tasks.push({ id: 'audit', kind: 'audit', title: 'Završni pregled', status, activity: status === 'running' ? 'Čitam rad kao mentor…' : parsedAudit?.ok ? (parsedAudit.findings.length ? `${parsedAudit.findings.length} nalaza.` : 'Bez nalaza. To nije potvrda da je rad dobar, samo da pregled nije našao problem.') : undefined, error: status === 'error' ? reviewStep.issue?.message || 'Korak nije uspio.' : undefined })
  }
  const terminal = isTerminalRunStatus(run.status)
  tasks.push({ id: 'review', kind: 'review', title: 'Tvoj pregled', status: run.status === 'completed' ? 'done' : 'pending' })

  const phase = runPhase(run.status)
  const blockedStep = failure?.step ?? run.steps.find((step) => step.status === 'blocked' || step.status === 'failed')
  const error: LiveSessionError | null = phase === 'failed'
    ? { message: blockedStep?.issue?.message || 'Pisanje na serveru je stalo.', kind: errorKind(blockedStep?.issue), ...(failure ? { taskId: failure.taskId } : {}) }
    : null
  const policyBlock = phase === 'failed' && blockedStep?.issue?.code === 'academic_policy_block' ? blockedStep.issue.policy ?? null : null
  const paper = [...results.values()].find((result) => result.wholePaper)?.wholePaper ?? null
  return { tasks, texts, revisions, checks, notices, contentChecks, answerNotes, sourceRepairs, paper, policyBlock, plan: readPlan(output(byAgent('planning'))?.output ?? ''), statement, audit, phase, error, terminal }
}

/** Id zapisa evidencije za poglavlje iz runa; isti run uvijek daje isti red. */
export const serverLedgerId = (runId: string, sectionId: string) => `run:${runId}:draft:${sectionId}`

const RUN_ACTION: Readonly<Record<string, LedgerAction>> = { writing: 'draft', planning: 'plan', structure: 'plan', sources: 'source_screen', citation: 'citation_check', review: 'final_review' }

/**
 * AI koraci runa na poslužitelju kao redci lokalne evidencije. Odgovor runa ne nosi ime modela, pa ga ni redak nema.
 * Koraci bez modela (`SERVER_AUTOPILOT_PROVIDER`) nisu korištenje AI-ja.
 */
export function serverLedgerRows(run: ServerAutopilotRun, projectId: string, seenAt: string, kind: 'autopilot' | 'regular' = 'autopilot'): AiLedgerEntry[] {
  const at = run.createdAt && Number.isFinite(Date.parse(run.createdAt)) ? new Date(run.createdAt).toISOString() : seenAt
  const agents = new Map(run.steps.map((step) => [step.id, step.agent]))
  const row = (proposalId: string, action: LedgerAction, sectionId?: string): AiLedgerEntry => ({
    projectId, proposalId, sectionId: sectionId || WHOLE_WORK, action, requestedAt: at, finishedAt: at, outcome: 'completed', decision: 'none',
    userInitiated: true, mode: 'manual', sourceBacked: 'unknown', policy: 'unknown', billing: 'unknown',
  })
  return run.results.flatMap((result) => {
    const agent = agents.get(result.stepId)
    if (!agent || !result.provider || result.provider === SERVER_AUTOPILOT_PROVIDER) return []
    const action = RUN_ACTION[agent] ?? (kind === 'autopilot' && agent === 'export' ? 'ai_statement' : 'workshop')
    const section = result.sectionId
    return [
      row(action === 'draft' && section ? serverLedgerId(run.runId, section) : `run:${run.runId}:${result.stepId}`, action, section),
      ...(result.citationCheck?.status === 'done' ? [row(`run:${run.runId}:${result.stepId}:citati`, 'citation_check', section)] : []),
      ...(result.sourceRepair?.calls ? [row(`run:${run.runId}:${result.stepId}:izvori`, 'source_repair', section)] : []),
    ]
  })
}

export function serverAutopilotStorageKey(projectId: string): string {
  return `${SERVER_AUTOPILOT_STORAGE_PREFIX}${projectId}`
}
