/**
 * Pure session model for the "live writing" studio. Two data sources feed it:
 * a client-side chat adapter (one streamed draft per section) and the agentic run poller.
 * AI text is only ever a proposal here; entering the manuscript is a separate, user-confirmed step.
 */

import type { AuditResult, AutopilotPlan } from './autopilot'
import { countFindings, type CitationCounts, type CitationFinding } from './citation-check'
import type { RepairBudget, SourceRepairLog } from './source-repair/types'
import { findingsAfterUndo, undoRepair } from './source-repair/undo'
import type { AutopilotChecksV1 } from '../agents/autopilot-checks'

export type LiveTaskKind = 'plan' | 'sources' | 'chapter' | 'summary' | 'statement' | 'audit' | 'review'
export type LiveTaskStatus = 'pending' | 'running' | 'done' | 'needs_decision' | 'error'
export type LiveSessionPhase = 'idle' | 'running' | 'pausing' | 'paused' | 'stopped' | 'completed' | 'failed'
export type LiveSessionSource = 'chat' | 'agent'
export type LiveChapterDecision = 'pending' | 'accepted' | 'rejected'
export type LiveErrorKind = 'billing' | 'budget' | 'auth' | 'limit' | 'policy' | 'generic'

export interface LiveTask {
  id: string
  kind: LiveTaskKind
  title: string
  status: LiveTaskStatus
  /** Compact line under the active task, e.g. "Pišem 2.1 Teorijski okvir…". */
  activity?: string
  sectionId?: string
  error?: string
}

export type CitationCheckStatus = 'idle' | 'running' | 'done' | 'failed'

/** Provjera citata jednog poglavlja: lokalni nalazi stizu odmah, AI nalazi kasnije. */
export interface ChapterCitationCheck {
  status: CitationCheckStatus
  findings: CitationFinding[]
  counts: CitationCounts
  /** Izvori s popisa koje poglavlje ne citira (informativno). */
  uncitedSources: string[]
  /** AI provjera nije uspjela; vidljivi su samo lokalni nalazi. Nikad se ne prikazuje kao prosla. */
  aiFailed?: boolean
  message?: string
  /** Tekst je uredjen nakon provjere pa nalazi mozda vise ne stoje. */
  stale?: boolean
}

/** Napisano potpoglavlje: kad se poglavlje prekine, ponovni pokušaj ga preuzima umjesto da ga plati drugi put. */
export interface LiveChapterPart {
  index: number
  heading: string
  text: string
  /** Podaci i citatni stil uz koje je napisano (`writingBasis`); uz druge se piše iznova. */
  basis?: string
}

export interface LiveChapter {
  taskId: string
  sectionId: string
  title: string
  /** Text visible to the user so far. */
  text: string
  /** Fully delivered text when it is revealed progressively (agent source). */
  target?: string
  decision: LiveChapterDecision
  /** The stream was cut before it finished. */
  interrupted?: boolean
  edited?: boolean
  citations?: ChapterCitationCheck
  /** Autopilot na serveru: revizija sekcije iz koje je poglavlje pisano (prihvat provjerava da je ista). */
  baseRevision?: string
  /** Autopilot na serveru: tekst je nastao i naplacen prije nego sto ga je pravilo fakulteta zaustavilo. */
  policyNotice?: string
  /** RP7: sadrzajne provjere nacrta (isporuceno naspram provjereno, RUCNO PROVJERI, pitanja za autora). */
  checks?: AutopilotChecksV1
  /**
   * Napomene nakon teksta (RUCNO PROVJERI) iz odgovora modela, odvojene od teksta (lib/academic/answer-notes): studio ih
   * prikazuje uz poglavlje, a ne idu u rukopis, izvoz, opseg ni provjere.
   */
  notes?: string[]
  /** RP7: student je uredio tekst nakon provjera; nalazi vrijede za izvorni nacrt, a "provjereno" vise ne vrijedi. */
  checksStale?: boolean
  /** Popravci izvora koje je Katedra izvela sama nakon provjere citata, i mjesta koja su ostala otvorena. */
  sourceRepair?: SourceRepairLog
  /** Dovršena potpoglavlja nedovršenog poglavlja; dovršeno poglavlje ih nema. */
  parts?: LiveChapterPart[]
  /** Zapis u AI evidenciji (ai-ledger), da se odluka upiše i nakon osvježavanja stranice. */
  proposalId?: string
}

export interface LiveSessionError { message: string; kind: LiveErrorKind; taskId?: string }

/** `basis`: studentovi podaci uz koje je plan nastao (`writingBasis`); plan uz druge podatke se ne nudi kao gotov. */
export interface LivePlanState { plan: AutopilotPlan | null; streaming: boolean; basis?: string }
export interface LiveStatement { text: string; verify: boolean; streaming?: boolean; policyNotice?: string }

export interface LiveSession {
  source: LiveSessionSource
  phase: LiveSessionPhase
  tasks: LiveTask[]
  chapters: Record<string, LiveChapter>
  activeTaskId: string | null
  error: LiveSessionError | null
  /** Autopilot: plan rada koji se prikazuje kao kartica; nema ga u agentnom izvoru. */
  plan?: LivePlanState
  assumptions?: string[]
  statement?: LiveStatement
  audit?: AuditResult
  /**
   * Potrošnja popravaka izvora za ovaj rad (granica REPAIR_LIMITS.callsPerWork). Dio je sesije, pa preživi osvježavanje čim se
   * sesija sprema; vrijedi samo uz isti `projectId`.
   */
  repairBudget?: RepairBudget & { projectId: string }
}

export type LiveAction =
  | { type: 'init'; source: LiveSessionSource; tasks: LiveTask[] }
  | { type: 'start_task'; taskId: string; activity?: string; proposalId?: string }
  | { type: 'set_activity'; taskId: string; activity: string }
  | { type: 'complete_task'; taskId: string; note?: string }
  | { type: 'append_text'; taskId: string; delta: string }
  | { type: 'set_text'; taskId: string; text: string }
  | { type: 'set_part'; taskId: string; part: LiveChapterPart }
  /** Sesija vraćena s uređaja nakon osvježavanja (live-session-store). */
  | { type: 'restore'; session: LiveSession }
  | { type: 'finish_chapter'; taskId: string; interrupted?: boolean }
  | { type: 'start_citation_check'; taskId: string; findings: CitationFinding[]; uncitedSources: string[] }
  | { type: 'citation_check_done'; taskId: string; findings: CitationFinding[] }
  | { type: 'citation_check_failed'; taskId: string; message: string; kind?: LiveErrorKind }
  /** Popravak izvora: vrijedi samo za tekst nad kojim je napravljen (`base`); uređeno ili odlučeno poglavlje se ne mijenja. */
  | { type: 'spend_repair'; projectId: string; calls: number; searches: number }
  /** Student vraća rečenicu kakva je bila prije popravka izvora. */
  | { type: 'undo_source_repair'; taskId: string; repairId: string }
  | { type: 'source_repair_done'; taskId: string; base: string; text: string; findings: CitationFinding[]; uncitedSources: string[]; log: SourceRepairLog }
  | { type: 'set_checks'; taskId: string; checks: AutopilotChecksV1 }
  /** Popravak nakon završnog pregleda: vrijedi samo za neodlučen i neuređen tekst nad kojim je napravljen. */
  | { type: 'audit_fix_done'; taskId: string; base: string; text: string }
  | { type: 'fail_task'; taskId: string; message: string; kind?: LiveErrorKind }
  | { type: 'retry_task'; taskId: string }
  | { type: 'accept'; taskId: string }
  | { type: 'reject'; taskId: string }
  | { type: 'edit'; taskId: string; text: string }
  | { type: 'accept_all' }
  | { type: 'request_pause' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'finish' }
  | { type: 'sync_agent'; tasks: LiveTask[]; targets: Record<string, string>; initial?: boolean }
  | { type: 'reveal'; chars: number }
  | { type: 'set_plan'; plan: AutopilotPlan | null; streaming?: boolean; basis?: string }
  | { type: 'set_assumptions'; items: string[] }
  | { type: 'replace_tasks'; tasks: LiveTask[] }
  /** Napomene nakon teksta uz poglavlje (zamjenjuju prethodne; prazno ih brise). */
  | { type: 'set_notes'; taskId: string; notes: string[] }
  | { type: 'reset_task'; taskId: string }
  | { type: 'set_statement'; text: string; verify: boolean; streaming?: boolean }
  | { type: 'set_audit'; audit: AuditResult }
  /** Autopilot na serveru: stanje runa (lib/manuscript/server-autopilot) uz lokalne odluke o poglavljima. */
  | { type: 'sync_server'; tasks: LiveTask[]; texts: Record<string, string>; revisions?: Record<string, string>; notices?: Record<string, string>; contentChecks?: Record<string, AutopilotChecksV1>; answerNotes?: Record<string, string[]>; sourceRepairs?: Record<string, SourceRepairLog>; phase: LiveSessionPhase; error: LiveSessionError | null; plan?: AutopilotPlan | null; statement?: string | null; audit?: AuditResult | null }

export function createLiveSession(source: LiveSessionSource = 'chat'): LiveSession {
  return { source, phase: 'idle', tasks: [], chapters: {}, activeTaskId: null, error: null }
}

export function isChapterTask(task: LiveTask): boolean { return (task.kind === 'chapter' || task.kind === 'summary') && Boolean(task.sectionId) }

function patchTask(session: LiveSession, taskId: string, patch: Partial<LiveTask>): LiveSession {
  if (!session.tasks.some((task) => task.id === taskId)) return session
  return { ...session, tasks: session.tasks.map((task) => task.id === taskId ? { ...task, ...patch } : task) }
}

function patchChapter(session: LiveSession, taskId: string, patch: Partial<LiveChapter>): LiveSession {
  const chapter = session.chapters[taskId]
  if (!chapter) return session
  return { ...session, chapters: { ...session.chapters, [taskId]: { ...chapter, ...patch } } }
}

/** Counts used for the progress strip: a task counts as finished once it is done. */
export function liveProgress(session: LiveSession): { done: number; total: number; ratio: number } {
  const total = session.tasks.length
  const done = session.tasks.filter((task) => task.status === 'done').length
  return { done, total, ratio: total ? done / total : 0 }
}

export function undecidedChapterIds(session: LiveSession): string[] {
  return session.tasks.filter((task) => isChapterTask(task) && task.status === 'needs_decision' && session.chapters[task.id]?.decision === 'pending').map((task) => task.id)
}

export function nextPendingTaskId(session: LiveSession): string | null {
  return session.tasks.find((task) => task.status === 'pending' || task.status === 'error')?.id ?? null
}

/** The review task mirrors the user's decisions: it waits for them while any chapter is undecided. */
function syncReviewTask(session: LiveSession): LiveSession {
  const review = session.tasks.find((task) => task.kind === 'review')
  if (!review || session.source !== 'chat') return session
  const chapters = session.tasks.filter(isChapterTask)
  const allFinished = chapters.length > 0 && chapters.every((task) => task.status === 'done' || task.status === 'needs_decision')
  if (!allFinished) return review.status === 'pending' ? session : patchTask(session, review.id, { status: 'pending', activity: undefined })
  const undecided = undecidedChapterIds(session).length
  if (undecided > 0) return patchTask(session, review.id, { status: 'needs_decision', activity: `Pregledaj poglavlja (${undecided} čeka tvoju odluku).` })
  return patchTask(session, review.id, { status: 'done', activity: undefined })
}

const settle = syncReviewTask

const READY_ACTIVITY = 'Poglavlje je spremno za tvoju odluku.'
const INTERRUPTED_ACTIVITY = 'Prekinuto. Provjeri što je stiglo.'

function restoreActivity(session: LiveSession, taskId: string): LiveSession {
  const task = session.tasks.find((item) => item.id === taskId)
  if (!task || task.status !== 'needs_decision') return session
  return patchTask(session, taskId, { activity: session.chapters[taskId]?.interrupted ? INTERRUPTED_ACTIVITY : READY_ACTIVITY })
}

export function liveReducer(session: LiveSession, action: LiveAction): LiveSession {
  switch (action.type) {
    case 'init': {
      const chapters: Record<string, LiveChapter> = {}
      for (const task of action.tasks) {
        if (isChapterTask(task)) chapters[task.id] = { taskId: task.id, sectionId: task.sectionId as string, title: task.title, text: '', decision: 'pending' }
      }
      // Novo pisanje istog rada ne vraća potrošenu granicu popravaka.
      return { source: action.source, phase: 'idle', tasks: action.tasks, chapters, activeTaskId: null, error: null, ...(session.repairBudget ? { repairBudget: session.repairBudget } : {}) }
    }
    case 'start_task': {
      const task = session.tasks.find((item) => item.id === action.taskId)
      if (!task) return session
      const base = patchTask({ ...session, phase: 'running', activeTaskId: task.id, error: null }, task.id, { status: 'running', activity: action.activity, error: undefined })
      return isChapterTask(task) ? patchChapter(base, task.id, { text: '', decision: 'pending', interrupted: false, edited: false, citations: undefined, checks: undefined, checksStale: undefined, sourceRepair: undefined, ...(action.proposalId ? { proposalId: action.proposalId } : {}) }) : base
    }
    case 'set_activity': return patchTask(session, action.taskId, { activity: action.activity })
    case 'complete_task': {
      const next = patchTask(session, action.taskId, { status: 'done', activity: action.note })
      return settle({ ...next, activeTaskId: next.activeTaskId === action.taskId ? null : next.activeTaskId })
    }
    case 'append_text': {
      const chapter = session.chapters[action.taskId]
      if (!chapter || !action.delta) return session
      return patchChapter(session, action.taskId, { text: chapter.text + action.delta })
    }
    case 'set_text': return patchChapter(session, action.taskId, { text: action.text })
    case 'set_part': {
      const parts = session.chapters[action.taskId]?.parts ?? []
      return patchChapter(session, action.taskId, { parts: [...parts.filter((part) => part.index !== action.part.index), action.part] })
    }
    case 'restore': return action.session
    case 'finish_chapter': {
      const chapter = session.chapters[action.taskId]
      if (!chapter) return session
      const hasText = chapter.text.trim().length > 0
      const next = patchTask(patchChapter(session, action.taskId, { interrupted: Boolean(action.interrupted), ...(action.interrupted ? {} : { parts: undefined }) }), action.taskId, hasText ? { status: 'needs_decision', activity: action.interrupted ? 'Prekinuto. Provjeri što je stiglo.' : 'Poglavlje je spremno za tvoju odluku.' } : { status: 'pending', activity: undefined })
      return settle({ ...next, activeTaskId: next.activeTaskId === action.taskId ? null : next.activeTaskId })
    }
    case 'start_citation_check': {
      const chapter = session.chapters[action.taskId]
      if (!chapter) return session
      const citations: ChapterCitationCheck = { status: 'running', findings: action.findings, counts: countFindings(action.findings), uncitedSources: action.uncitedSources }
      const next = patchChapter(session, action.taskId, { citations })
      return next.tasks.find((task) => task.id === action.taskId)?.status === 'needs_decision' ? patchTask(next, action.taskId, { activity: 'Provjeravam citate…' }) : next
    }
    case 'citation_check_done': {
      const chapter = session.chapters[action.taskId]
      if (!chapter?.citations) return session
      const next = patchChapter(session, action.taskId, { citations: { ...chapter.citations, status: 'done', findings: action.findings, counts: countFindings(action.findings), aiFailed: false, message: undefined } })
      return restoreActivity(next, action.taskId)
    }
    case 'citation_check_failed': {
      const chapter = session.chapters[action.taskId]
      if (!chapter) return session
      const previous = chapter.citations ?? { status: 'failed' as const, findings: [], counts: countFindings([]), uncitedSources: [] }
      let next = patchChapter(session, action.taskId, { citations: { ...previous, status: 'failed', aiFailed: true, message: action.message } })
      next = restoreActivity(next, action.taskId)
      // Billing, auth and limit problems stop the run like a failed draft, but the finished chapter stays decidable and uninterrupted.
      if (action.kind && action.kind !== 'generic') next = { ...next, phase: 'failed', activeTaskId: null, error: { message: action.message, kind: action.kind, taskId: action.taskId } }
      return next
    }
    case 'spend_repair': return { ...session, repairBudget: { projectId: action.projectId, calls: action.calls, searches: action.searches } }
    case 'undo_source_repair': {
      const chapter = session.chapters[action.taskId]
      const repair = chapter?.sourceRepair?.repairs.find((item) => item.id === action.repairId)
      const text = chapter && repair && chapter.decision === 'pending' ? undoRepair(chapter.text, repair) : null
      if (!chapter?.sourceRepair || !repair || text === null) return session
      const findings = findingsAfterUndo(chapter.citations?.findings ?? [], repair)
      return patchChapter(session, action.taskId, {
        // Studentova izmjena: sljedeće čitanje runa sa servera je ne prepisuje.
        edited: true,
        text, sourceRepair: { ...chapter.sourceRepair, repairs: chapter.sourceRepair.repairs.map((item) => (item.id === repair.id ? { ...item, undone: true } : item)) },
        ...(chapter.citations ? { citations: { ...chapter.citations, findings, counts: countFindings(findings) } } : {}),
      })
    }
    case 'source_repair_done': {
      const chapter = session.chapters[action.taskId]
      if (!chapter?.citations) return session
      const settled = restoreActivity(session, action.taskId)
      if (chapter.text !== action.base || chapter.edited || chapter.decision !== 'pending') return settled
      const changed = action.text !== chapter.text
      // Provjere nacrta mjerile su stari tekst; ponovljena je samo provjera citata.
      return patchChapter(settled, action.taskId, {
        text: action.text, sourceRepair: action.log, ...(changed && chapter.checks ? { checksStale: true } : {}),
        citations: { ...chapter.citations, findings: action.findings, counts: countFindings(action.findings), uncitedSources: action.uncitedSources },
      })
    }
    case 'audit_fix_done': {
      const chapter = session.chapters[action.taskId]
      if (!session.audit || !chapter || chapter.text !== action.base || chapter.edited || chapter.decision !== 'pending') return session
      // Raniji popravak istog poglavlja zadržava izvorni tekst: vraćanje ide na stanje prije pregleda.
      const earlier = session.audit.fixes?.find((item) => item.taskId === action.taskId)
      const fixes = [...(session.audit.fixes ?? []).filter((item) => item.taskId !== action.taskId), { taskId: action.taskId, before: earlier?.before ?? action.base, after: action.text }]
      return patchChapter({ ...session, audit: { ...session.audit, fixes } }, action.taskId, {
        text: action.text,
        ...(chapter.citations ? { citations: { ...chapter.citations, stale: true } } : {}),
        ...(chapter.checks ? { checksStale: true } : {}),
      })
    }
    case 'fail_task': {
      const chapter = session.chapters[action.taskId]
      const keepsText = Boolean(chapter?.text.trim())
      // Partial text from an interrupted stream stays decidable (accept, edit, reject), like after an explicit stop.
      const next = patchTask(session, action.taskId, keepsText ? { status: 'needs_decision', error: action.message, activity: 'Prekinuto. Provjeri što je stiglo.' } : { status: 'error', error: action.message, activity: undefined })
      return settle({
        ...patchChapter(next, action.taskId, { interrupted: keepsText }),
        phase: 'failed',
        activeTaskId: null,
        error: { message: action.message, kind: action.kind ?? 'generic', taskId: action.taskId },
      })
    }
    case 'retry_task': {
      const chapter = session.chapters[action.taskId]
      const task = session.tasks.find((item) => item.id === action.taskId)
      if (!chapter || !task || chapter.decision !== 'pending' || !(task.status === 'error' || (task.status === 'needs_decision' && chapter.interrupted))) return session
      return settle(patchTask(session, action.taskId, { status: 'pending', activity: undefined, error: undefined }))
    }
    case 'accept':
    case 'reject': {
      const chapter = session.chapters[action.taskId]
      const task = session.tasks.find((item) => item.id === action.taskId)
      if (!chapter || task?.status !== 'needs_decision') return session
      const next = patchTask(patchChapter(session, action.taskId, { decision: action.type === 'accept' ? 'accepted' : 'rejected' }), action.taskId, { status: 'done', activity: undefined })
      return settle(next)
    }
    case 'edit': {
      const chapter = session.chapters[action.taskId]
      if (!chapter || chapter.decision !== 'pending') return session
      const citations = chapter.citations && !chapter.citations.stale ? { ...chapter.citations, stale: true } : chapter.citations
      // Sadrzajne provjere (RP7) odnose se na izvorni nacrt: nakon izmjene su zastarjele, kao i provjera citata.
      return patchChapter(session, action.taskId, { text: action.text, edited: true, citations, ...(chapter.checks ? { checksStale: true } : {}) })
    }
    case 'accept_all': {
      if (session.phase !== 'completed') return session
      let next = session
      for (const id of undecidedChapterIds(session)) next = liveReducer(next, { type: 'accept', taskId: id })
      return next
    }
    case 'request_pause': return session.phase === 'running' ? { ...session, phase: 'pausing' } : session
    case 'pause': return session.phase === 'running' || session.phase === 'pausing' ? { ...session, phase: 'paused', activeTaskId: null } : session
    case 'resume': return session.phase === 'pausing' ? { ...session, phase: 'running' } : session.phase === 'paused' || session.phase === 'stopped' || session.phase === 'failed' ? { ...session, phase: 'running', error: null } : session
    case 'stop': {
      const active = session.activeTaskId
      const interruptedChecks = { ...session.chapters }
      for (const [id, chapter] of Object.entries(interruptedChecks)) {
        if (chapter.citations?.status === 'running') interruptedChecks[id] = { ...chapter, citations: { ...chapter.citations, status: 'failed', aiFailed: true, message: 'Provjera je prekinuta.' } }
      }
      const checksStopped = session.tasks.reduce((current, item) => (item.activity === 'Provjeravam citate…' ? restoreActivity(current, item.id) : current), { ...session, chapters: interruptedChecks })
      const stopped = { ...checksStopped, phase: 'stopped' as const, activeTaskId: null }
      const task = active ? session.tasks.find((item) => item.id === active) : undefined
      if (!task || task.status !== 'running') return stopped
      return isChapterTask(task) ? liveReducer(stopped, { type: 'finish_chapter', taskId: task.id, interrupted: true }) : patchTask(stopped, task.id, { status: 'pending', activity: undefined })
    }
    case 'finish': return settle({ ...session, phase: 'completed', activeTaskId: null })
    case 'sync_agent': return syncAgent(session, action)
    case 'sync_server': return syncServer(session, action)
    case 'set_checks': {
      const chapter = session.chapters[action.taskId]
      return chapter ? { ...session, chapters: { ...session.chapters, [action.taskId]: { ...chapter, checks: action.checks, checksStale: undefined } } } : session
    }
    case 'set_notes': {
      const chapter = session.chapters[action.taskId]
      if (!chapter) return session
      const { notes: _previous, ...rest } = chapter
      return { ...session, chapters: { ...session.chapters, [action.taskId]: action.notes.length ? { ...rest, notes: action.notes } : rest } }
    }
    case 'reveal': return revealText(session, action.chars)
    case 'set_plan': return { ...session, plan: { plan: action.plan, streaming: Boolean(action.streaming), ...(action.basis ? { basis: action.basis } : {}) } }
    case 'set_assumptions': return { ...session, assumptions: action.items }
    case 'set_statement': return { ...session, statement: { text: action.text, verify: action.verify, streaming: action.streaming } }
    case 'set_audit': return { ...session, audit: action.audit }
    case 'reset_task': return patchTask({ ...session, activeTaskId: session.activeTaskId === action.taskId ? null : session.activeTaskId }, action.taskId, { status: 'pending', activity: undefined, error: undefined })
    case 'replace_tasks': {
      const old = new Map(session.tasks.map((task) => [task.id, task]))
      const tasks = action.tasks.map((task) => old.get(task.id) ?? task)
      const chapters: Record<string, LiveChapter> = {}
      for (const task of tasks) {
        if (!isChapterTask(task)) continue
        chapters[task.id] = session.chapters[task.id] ?? { taskId: task.id, sectionId: task.sectionId as string, title: task.title, text: '', decision: 'pending' }
      }
      return settle({ ...session, tasks, chapters })
    }
  }
}

function syncAgent(session: LiveSession, action: Extract<LiveAction, { type: 'sync_agent' }>): LiveSession {
  const chapters: Record<string, LiveChapter> = {}
  for (const task of action.tasks) {
    if (!isChapterTask(task)) continue
    const previous = session.chapters[task.id]
    const target = action.targets[task.id] ?? previous?.target ?? ''
    // Text already delivered when the studio opens is shown at once; only new text is revealed progressively.
    const text = action.initial ? target : previous?.text ?? ''
    chapters[task.id] = { taskId: task.id, sectionId: task.sectionId as string, title: task.title, text: target.startsWith(text) ? text : target, target, decision: previous?.decision ?? 'pending' }
  }
  const tasks = action.tasks.map((task) => {
    const chapter = chapters[task.id]
    if (chapter && chapter.target && chapter.text.length < chapter.target.length && task.status !== 'error') {
      return { ...task, status: 'running' as const, activity: `Pišem ${chapter.title}…` }
    }
    return task
  })
  const active = tasks.find((task) => task.status === 'running')
  const allDone = tasks.length > 0 && tasks.every((task) => task.status === 'done')
  const failed = tasks.find((task) => task.status === 'error')
  return {
    ...session,
    source: 'agent',
    tasks,
    chapters,
    activeTaskId: active?.id ?? null,
    phase: failed ? 'failed' : allDone ? 'completed' : action.tasks.some((task) => task.status === 'pending' || task.status === 'running' || task.status === 'needs_decision') ? 'running' : session.phase,
    error: failed ? { message: failed.error || 'Korak nije uspio.', kind: 'generic', taskId: failed.id } : null,
  }
}

function syncServer(session: LiveSession, action: Extract<LiveAction, { type: 'sync_server' }>): LiveSession {
  const chapters: Record<string, LiveChapter> = {}
  const tasks = action.tasks.map((task) => {
    if (!isChapterTask(task)) return task
    const previous = session.chapters[task.id]
    const delivered = action.texts[task.id] ?? ''
    // Odluka i studentove izmjene su lokalne i imaju prednost pred onim sto server javi.
    const keepLocal = previous && (previous.decision !== 'pending' || previous.edited)
    // Napomena o blokadi pravilom ostaje uz tekst i kad student vec odlucuje ili ga je uredio.
    const policyNotice = action.notices?.[task.id] ?? previous?.policyNotice
    const chapter: LiveChapter = keepLocal
      ? previous
      : { taskId: task.id, sectionId: task.sectionId as string, title: task.title, text: delivered || previous?.text || '', decision: 'pending', citations: previous?.citations, ...(action.revisions?.[task.id] ?? previous?.baseRevision ? { baseRevision: action.revisions?.[task.id] ?? previous?.baseRevision } : {}) }
    const noticed = policyNotice && chapter.policyNotice !== policyNotice ? { ...chapter, policyNotice } : chapter
    // Provjere sa servera vrijede za tekst sa servera: uz lokalno uredeno ili vec odluceno poglavlje ostaju lokalne
    // provjere (i oznaka da su zastarjele), da sljedece citanje runa ne vrati "provjereno" tekstu koji nije provjeren.
    const checks = keepLocal ? previous?.checks : action.contentChecks?.[task.id] ?? previous?.checks
    const checked = checks && noticed.checks !== checks ? { ...noticed, checks } : noticed
    // Napomene sa servera idu uz tekst sa servera; uz lokalno odluceno ili uredeno poglavlje ostaju lokalne.
    const notes = keepLocal ? previous?.notes : action.answerNotes?.[task.id] ?? previous?.notes
    const noted = notes?.length && checked.notes !== notes ? { ...checked, notes } : checked
    // Provjere nacrta mjerile su tekst prije popravka izvora, kao i u pregledniku.
    const repair = keepLocal ? undefined : action.sourceRepairs?.[task.id] ?? previous?.sourceRepair
    chapters[task.id] = repair ? { ...noted, sourceRepair: repair, ...(noted.checks && repair.repairs.some((item) => item.before !== item.after) ? { checksStale: true } : {}) } : noted
    return previous && previous.decision !== 'pending' ? { ...task, status: 'done' as const, activity: undefined } : task
  })
  const active = tasks.find((task) => task.status === 'running')
  return {
    ...session,
    tasks,
    chapters,
    activeTaskId: active?.id ?? null,
    phase: action.phase,
    error: action.error,
    ...(action.plan ? { plan: { plan: action.plan, streaming: false } } : {}),
    ...(action.statement ? { statement: { text: action.statement, verify: session.statement?.verify ?? true, ...(action.notices?.statement ? { policyNotice: action.notices.statement } : {}) } } : {}),
    ...(action.audit ? { audit: action.audit } : {}),
  }
}

function revealText(session: LiveSession, chars: number): LiveSession {
  let changed = false
  let budget = chars
  const chapters = { ...session.chapters }
  // Chapters are revealed in reading order; leftover budget flows on to the next pending chapter.
  for (const [id, chapter] of Object.entries(session.chapters)) {
    if (budget <= 0) break
    if (chapter.target === undefined || chapter.text.length >= chapter.target.length) continue
    changed = true
    const take = Math.min(budget, chapter.target.length - chapter.text.length)
    chapters[id] = { ...chapter, text: chapter.target.slice(0, chapter.text.length + take) }
    budget -= take
  }
  if (!changed) return session
  let next: LiveSession = { ...session, chapters }
  // A task flips back to its delivered status the moment its text is fully shown.
  next = { ...next, tasks: next.tasks.map((task) => {
    const chapter = next.chapters[task.id]
    return chapter?.target !== undefined && chapter.text.length >= chapter.target.length && task.status === 'running' && task.activity?.startsWith('Pišem') ? { ...task, status: 'done' as const, activity: undefined } : task
  }) }
  const active = next.tasks.find((task) => task.status === 'running')
  return { ...next, activeTaskId: active?.id ?? null }
}

export function isRevealing(session: LiveSession): boolean {
  return Object.values(session.chapters).some((chapter) => chapter.target !== undefined && chapter.text.length < chapter.target.length)
}

/** Nacrti poglavlja ove sesije po sekciji (bez odbačenih i bez zadanog zadatka), za kontekst ranijih poglavlja. */
export function sessionDrafts(session: LiveSession, exceptTaskId?: string): Record<string, string> {
  const drafts: Record<string, string> = {}
  for (const chapter of Object.values(session.chapters)) {
    if (chapter.taskId === exceptTaskId || chapter.decision === 'rejected' || !chapter.text) continue
    drafts[chapter.sectionId] = chapter.text
  }
  return drafts
}
