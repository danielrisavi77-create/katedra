// Radni stol: sve što studio prikazuje izvodi se iz sesije pisanja. Agent, broj, bilješka ili popravak bez zapisa
// u sesiji ovdje ne postoji; ništa se ne procjenjuje i ne izmišlja za prikaz.
import type { AuditFinding } from '../../../../lib/manuscript/autopilot'
import { citationSummaryLine, PROBLEM_LABEL } from '../../../../lib/manuscript/citation-check'
import { isChapterTask, undecidedChapterIds, type LiveSession, type LiveTask } from '../../../../lib/manuscript/live-writing'

export type StudioStepKey = 'izvori' | 'plan' | 'pisanje' | 'provjera' | 'gotovo'
export interface StudioStep { key: StudioStepKey; label: string; state: 'done' | 'active' | 'waiting' | 'stuck'; ratio: number; current: boolean }

export type StudioAgentKey = 'istrazivac' | 'planer' | 'pisac' | 'citati' | 'mentor'
export interface StudioAgent { key: StudioAgentKey; name: string; state: 'running' | 'waiting' | 'done' | 'idle' | 'stuck'; line: string }

export const AGENT_NAME: Record<StudioAgentKey, string> = {
  istrazivac: 'Istraživač', planer: 'Planer', pisac: 'Pisac', citati: 'Provjera citata', mentor: 'Strogi mentor',
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  return mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? few : many
}

const isWriting = (task: LiveTask) => isChapterTask(task) || task.kind === 'statement'
/** U agentnom tijeku "review" je stvarna provjera; u studiju je to studentov pregled na kraju. */
const isReviewWork = (session: LiveSession, task: LiveTask) => task.kind === 'audit' || (session.source === 'agent' && task.kind === 'review')
const delivered = (task: LiveTask) => task.status === 'done' || task.status === 'needs_decision'

function checks(session: LiveSession) {
  const list = session.tasks.filter(isChapterTask).map((task) => session.chapters[task.id]?.citations).filter((item) => item && item.status !== 'idle')
  return { total: list.length, settled: list.filter((item) => item?.status !== 'running').length, running: list.some((item) => item?.status === 'running') }
}

/** Pet koraka izrade s napretkom iz stanja zadataka. Korak za koji sesija nema nijedan zadatak se ne prikazuje. */
export function studioSteps(session: LiveSession): StudioStep[] {
  const { tasks } = session
  const step = (key: StudioStepKey, label: string, list: LiveTask[], extra = { total: 0, settled: 0, running: false }): Omit<StudioStep, 'current'> | null => {
    const total = list.length + extra.total
    if (!total) return null
    const done = list.filter(delivered).length + extra.settled
    const running = extra.running || list.some((task) => task.status === 'running')
    return { key, label, ratio: done / total, state: list.some((task) => task.status === 'error') ? 'stuck' : done === total ? 'done' : running ? 'active' : 'waiting' }
  }
  const early = [
    { at: tasks.findIndex((task) => task.kind === 'sources'), value: step('izvori', 'Izvori', tasks.filter((task) => task.kind === 'sources')) },
    { at: tasks.findIndex((task) => task.kind === 'plan'), value: step('plan', 'Plan', tasks.filter((task) => task.kind === 'plan')) },
  ].sort((a, b) => a.at - b.at).map((item) => item.value)
  const review = step('provjera', 'Provjera', tasks.filter((task) => isReviewWork(session, task)), checks(session))
  const writing = step('pisanje', 'Pisanje', tasks.filter(isWriting))
  const finished = session.phase === 'completed'
  const undecided = undecidedChapterIds(session).length
  const steps = [
    ...early, writing,
    // Provjere citata teku usput: korak nije gotov dok ima nenapisanih poglavlja koja tek treba provjeriti.
    review && review.state === 'done' && writing && writing.ratio < 1 ? { ...review, state: 'waiting' as const, ratio: Math.min(review.ratio, writing.ratio) } : review,
    { key: 'gotovo' as const, label: 'Gotovo', ratio: finished && undecided === 0 ? 1 : 0, state: finished ? (undecided === 0 ? 'done' as const : 'active' as const) : 'waiting' as const },
  ].filter((item): item is Omit<StudioStep, 'current'> => Boolean(item))
  const activeTask = tasks.find((task) => task.id === session.activeTaskId)
  const activeKey: StudioStepKey | null = !activeTask ? null : activeTask.kind === 'sources' ? 'izvori' : activeTask.kind === 'plan' ? 'plan' : isReviewWork(session, activeTask) ? 'provjera' : isWriting(activeTask) ? 'pisanje' : null
  const current = steps.find((item) => item.key === activeKey) ?? steps.find((item) => item.state === 'stuck') ?? steps.find((item) => item.state === 'active') ?? steps.find((item) => item.state !== 'done') ?? steps[steps.length - 1]
  return steps.map((item) => ({ ...item, current: item === current }))
}

/** Tko radi i što radi: samo agenti za koje sesija ima zadatak ili zabilježenu provjeru. */
export function studioAgents(session: LiveSession, planAwaitingApproval = false): StudioAgent[] {
  const out: StudioAgent[] = []
  const add = (key: StudioAgentKey, tasks: LiveTask[], doneLine: string, idleLine: string) => {
    if (!tasks.length) return
    const running = tasks.find((task) => task.status === 'running')
    const failed = tasks.find((task) => task.status === 'error')
    const base = { key, name: AGENT_NAME[key] }
    if (key === 'planer' && planAwaitingApproval) out.push({ ...base, state: 'waiting', line: 'Čeka tvoje odobrenje' })
    else if (running) out.push({ ...base, state: 'running', line: running.activity || running.title })
    else if (failed) out.push({ ...base, state: 'stuck', line: failed.error || 'Zastoj' })
    else if (tasks.every(delivered)) out.push({ ...base, state: 'done', line: doneLine })
    else out.push({ ...base, state: 'idle', line: idleLine })
  }
  const of = (kind: LiveTask['kind']) => session.tasks.filter((task) => task.kind === kind)
  const lastNote = (tasks: LiveTask[]) => tasks.at(-1)?.activity
  add('istrazivac', of('sources'), lastNote(of('sources')) || 'Izvori su pregledani', 'Čeka svoj red')
  add('planer', of('plan'), session.plan?.plan?.approval ? 'Plan je odobren' : lastNote(of('plan')) || 'Plan je gotov', 'Čeka svoj red')
  const chapters = session.tasks.filter(isWriting)
  const written = chapters.filter(delivered).length
  add('pisac', chapters, `${written} ${plural(written, 'dio je napisan', 'dijela su napisana', 'dijelova je napisano')}`, written ? `${written} od ${chapters.length} napisano` : 'Čeka svoj red')
  const check = checks(session)
  if (check.total) {
    const list = session.tasks.filter(isChapterTask)
    const now = list.find((task) => session.chapters[task.id]?.citations?.status === 'running')
    const findings = list.reduce((sum, task) => sum + (session.chapters[task.id]?.citations?.counts.total ?? 0), 0)
    const failed = list.some((task) => session.chapters[task.id]?.citations?.aiFailed)
    out.push({ key: 'citati', name: AGENT_NAME.citati, state: check.running ? 'running' : failed ? 'stuck' : 'done', line: now ? `Uspoređuje tvrdnje s izvorima: ${now.title}` : failed ? 'AI provjera nije uspjela za dio poglavlja' : findings ? `${findings} ${plural(findings, 'mjesto za provjeru', 'mjesta za provjeru', 'mjesta za provjeru')}` : 'Bez nalaza' })
  }
  const review = session.tasks.filter((task) => isReviewWork(session, task))
  add('mentor', review, lastNote(review) || 'Pregled je gotov', 'Čita rad kad je napisan')
  return out
}

export function agentsHeadline(agents: readonly StudioAgent[], session: LiveSession): string {
  const running = agents.filter((agent) => agent.state === 'running').length
  if (running) return `${running} ${plural(running, 'agent radi', 'agenta rade', 'agenata radi')}`
  if (agents.some((agent) => agent.state === 'waiting')) return 'Agenti čekaju tebe'
  if (session.phase === 'completed') return 'Agenti su završili'
  if (session.phase === 'paused') return 'Pauzirano'
  return 'Agenti'
}

/** Agent koji je trenutačno u tekstu; kad nitko ne radi, onaj čiji je korak zadnji završio. */
export function leadAgent(agents: readonly StudioAgent[]): StudioAgent | undefined {
  const order: StudioAgentKey[] = ['pisac', 'mentor', 'planer', 'istrazivac', 'citati']
  return order.map((key) => agents.find((agent) => agent.key === key && (agent.state === 'running' || agent.state === 'waiting' || agent.state === 'stuck'))).find(Boolean)
    ?? agents.find((agent) => agent.key === 'citati' && agent.state === 'running')
    ?? [...agents].reverse().find((agent) => agent.state === 'done')
    ?? agents[0]
}

/** Zašto agent radi baš to: svrha poglavlja iz odobrenog plana. Bez plana nema razloga. */
export function activeReason(session: LiveSession): string | null {
  const task = session.tasks.find((item) => item.id === session.activeTaskId)
  const plan = session.plan?.plan
  if (!task || !plan || !isChapterTask(task)) return null
  const bare = (title: string) => title.replace(/^\s*\d+(?:\.\d+)*\.?\s+/, '').trim().toLocaleLowerCase('hr-HR')
  const chapter = plan.chapters.find((item) => bare(item.title) === bare(task.title))
  return chapter?.content?.trim() || null
}

export interface FeedEntry { id: string; from: StudioAgentKey | 'student'; text: string }

/** Tijek odluka: zabilješke završenih koraka, ishodi provjera i studentove odluke, redom izrade. */
export function studioFeed(session: LiveSession): FeedEntry[] {
  const out: FeedEntry[] = []
  for (const task of session.tasks) {
    const chapter = session.chapters[task.id]
    const agent: StudioAgentKey = task.kind === 'sources' ? 'istrazivac' : task.kind === 'plan' ? 'planer' : isReviewWork(session, task) ? 'mentor' : 'pisac'
    if (!chapter && task.status === 'done' && task.activity) out.push({ id: `${task.id}:note`, from: agent, text: task.activity })
    if (task.kind === 'plan' && session.plan?.plan?.approval) out.push({ id: `${task.id}:approved`, from: 'student', text: 'Odobravam plan.' })
    if (!chapter) continue
    if (chapter.citations && chapter.citations.status !== 'running' && chapter.citations.status !== 'idle') {
      out.push({ id: `${task.id}:citations`, from: 'citati', text: `${chapter.title}. ${citationSummaryLine({ status: chapter.citations.status, counts: chapter.citations.counts, aiFailed: chapter.citations.aiFailed })}.` })
    }
    if (chapter.decision !== 'pending') out.push({ id: `${task.id}:${chapter.decision}`, from: 'student', text: chapter.decision === 'accepted' ? `Prihvaćam: ${chapter.title}` : `Odbacujem: ${chapter.title}` })
  }
  return out
}

export interface MarginNote { id: string; agent: 'citati' | 'mentor'; title: string; text: string }

/** Bilješke agenata uz odlomak u kojem stoji citirana rečenica. Nalaz bez mjesta u tekstu ostaje u Pregledu. */
export function paragraphNotes(paragraph: string, taskId: string, session: LiveSession): MarginNote[] {
  const chapter = session.chapters[taskId]
  const inside = (quote: string) => { const value = quote.replace(/…$/, '').trim(); return value.length > 3 && paragraph.includes(value) }
  const notes: MarginNote[] = (chapter?.citations?.findings ?? []).filter((item) => inside(item.quote)).map((item) => ({ id: `${taskId}:${item.id}`, agent: 'citati', title: PROBLEM_LABEL[item.problem], text: item.note }))
  if (session.audit?.status === 'done') {
    session.audit.findings.forEach((item: AuditFinding, index) => { if (inside(item.quote)) notes.push({ id: `audit:${index}`, agent: 'mentor', title: 'Primjedba mentora', text: item.note }) })
  }
  return notes
}

export interface StudioRepair { id: string; title: string; detail: string; taskId?: string }

/**
 * Popravci koje je Katedra stvarno izvela i zabilježila. Danas je to automatski popravak nacrta (`checks.fix.applied`).
 * Popravak izvora upisuje se ovdje kad njegov zapis stigne u sesiju; bez zapisa popis je prazan.
 */
export function studioRepairs(session: LiveSession): StudioRepair[] {
  return session.tasks.filter(isChapterTask).flatMap((task) => {
    const chapter = session.chapters[task.id]
    return chapter?.checks?.fix?.applied ? [{ id: `${task.id}:fix`, title: `Popravljen nacrt: ${chapter.title}`, detail: chapter.checks.fix.reasons.join('; ') || 'Blokirajući nalaz provjere riješen je prije isporuke.', taskId: task.id }] : []
  })
}

export interface SearchHit { taskId: string; paragraph: number; before: string; match: string; after: string }

/** Traženje u napisanom tekstu; razlikovanje velikih slova se zanemaruje, najviše 40 pogodaka. */
export function searchChapters(session: LiveSession, query: string): SearchHit[] {
  const needle = query.trim().toLocaleLowerCase('hr-HR')
  if (needle.length < 2) return []
  const hits: SearchHit[] = []
  for (const task of session.tasks.filter(isChapterTask)) {
    const chapter = session.chapters[task.id]
    if (!chapter || chapter.decision === 'rejected') continue
    chapter.text.split(/\n{2,}/).map((item) => item.trim()).filter(Boolean).forEach((text, paragraph) => {
      const at = text.toLocaleLowerCase('hr-HR').indexOf(needle)
      if (at < 0 || hits.length >= 40) return
      hits.push({ taskId: task.id, paragraph, before: `${at > 30 ? '…' : ''}${text.slice(Math.max(0, at - 30), at)}`, match: text.slice(at, at + needle.length), after: text.slice(at + needle.length, at + needle.length + 50) })
    })
  }
  return hits
}
