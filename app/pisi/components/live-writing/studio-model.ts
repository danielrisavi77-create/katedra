// Radni stol: sve što studio prikazuje izvodi se iz sesije pisanja. Agent, broj, bilješka ili popravak bez zapisa
// u sesiji ovdje ne postoji; ništa se ne procjenjuje i ne izmišlja za prikaz.
import type { AuditFinding } from '../../../../lib/manuscript/autopilot'
import { MARKERS } from '../../../../lib/academic/markers'
import { describeOnly } from '../../../../lib/manuscript/finding-note'
import { citationSummaryLine, PROBLEM_LABEL, splitMarkers, type CitationFinding } from '../../../../lib/manuscript/citation-check'
import { REPAIR_ACTIVITY } from '../../../../lib/manuscript/source-repair/types'
import { sourceRepairViews, type SourceRepairView } from '../../../../lib/manuscript/source-repair/view'
import { isChapterTask, undecidedChapterIds, type ChapterCitationCheck, type LiveSession, type LiveTask } from '../../../../lib/manuscript/live-writing'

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

/** Sažetak provjere citata kao stanje ("otvoreno"), ne kao posao za studenta. */
export const citationLine = (check: Pick<ChapterCitationCheck, 'status' | 'counts' | 'aiFailed'>): string => citationSummaryLine({ status: check.status, counts: check.counts, aiFailed: check.aiFailed }).replace('za provjeru', 'otvoreno')

function checks(session: LiveSession) {
  const list = session.tasks.filter(isChapterTask).map((task) => session.chapters[task.id]?.citations).filter((item) => item && item.status !== 'idle')
  const repairing = repairingTask(session) ? 1 : 0
  return { total: list.length, settled: list.filter((item) => item?.status !== 'running').length - repairing, running: repairing > 0 || list.some((item) => item?.status === 'running') }
}

/** Pet koraka izrade s napretkom iz stanja zadataka. Korak za koji sesija nema nijedan zadatak se ne prikazuje. */
/** Razlog zašto AI provjera nije uspjela, kao jedna rečenica (poruke sa servera već same počinju ili završavaju tako). */
export function failedCheckText(message?: string): string {
  const reason = (message ?? '').replace(/^AI provjera nije uspjela\.?:?\s*/, '').trim().replace(/\.$/, '')
  return reason ? `AI provjera nije uspjela: ${reason}.` : 'AI provjera nije uspjela.'
}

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
  const decidable = tasks.filter(isChapterTask).length
  const steps = [
    ...early, writing,
    // Provjere citata teku usput: korak nije gotov dok ima nenapisanih poglavlja koja tek treba provjeriti.
    review && review.state === 'done' && writing && writing.ratio < 1 ? { ...review, state: 'waiting' as const, ratio: Math.min(review.ratio, writing.ratio) } : review,
    { key: 'gotovo' as const, label: 'Gotovo', ratio: !finished ? 0 : decidable ? (decidable - undecided) / decidable : 1, state: finished ? (undecided === 0 ? 'done' as const : 'active' as const) : 'waiting' as const },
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
    const repairing = repairingTask(session)
    out.push({ key: 'citati', name: AGENT_NAME.citati, state: check.running ? 'running' : failed ? 'stuck' : 'done', line: repairing ? `Traži potporu i ispravlja izvore: ${repairing.title}` : now ? `Uspoređuje tvrdnje s izvorima: ${now.title}` : failed ? 'AI provjera nije uspjela za dio poglavlja' : findings ? `${findings} ${plural(findings, 'otvoreno mjesto', 'otvorena mjesta', 'otvorenih mjesta')}` : 'Bez nalaza' })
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
    const repaired = chapter.sourceRepair?.repairs.filter((item) => !item.undone).length ?? 0
    if (chapter.citations && chapter.citations.status !== 'running' && chapter.citations.status !== 'idle') {
      out.push({ id: `${task.id}:citations`, from: 'citati', text: `${chapter.title}. ${citationLine(chapter.citations)}.${repaired ? ` Popravljeno bez tebe: ${repaired}.` : ''}` })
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
  const notes: MarginNote[] = (chapter?.citations?.findings ?? []).filter((item) => inside(item.quote)).map((item) => ({ id: `${taskId}:${item.id}`, agent: 'citati', title: findingLabel(item), text: findingText(item) }))
  if (session.audit?.status === 'done') {
    session.audit.findings.forEach((item: AuditFinding, index) => { if (inside(item.quote)) notes.push({ id: `audit:${index}`, agent: 'mentor', title: 'Primjedba mentora', text: mentorNote(item.note) }) })
  }
  return notes
}

const MARKER_LABEL: Record<string, string> = {
  [MARKERS.needsSource]: 'Tvrdnja bez izvora', [MARKERS.checkPage]: 'Stranica nije potvrđena',
  [MARKERS.checkArticle]: 'Broj članka nije potvrđen', [MARKERS.checkGazette]: 'Broj Narodnih novina nije potvrđen',
}
/** Oznaka iz teksta kao stanje, ne kao nalog studentu. Vlastiti podatak ([PODATAK: ...]) ostaje kako piše. */
export const markerLabel = (marker: string): string => MARKER_LABEL[marker] ?? marker
const isDataMarker = (marker: string) => marker.startsWith('[PODATAK:')
const markersOf = (text: string) => splitMarkers(text).filter((part) => part.marker).map((part) => part.text)

/** Podatak koji zna samo student: vrijednost iz njegove građe. Sve ostalo o izvorima rješava Katedra. */
export const isAuthorFinding = (finding: Pick<CitationFinding, 'problem' | 'note' | 'quote'>): boolean => finding.problem === 'oznaka' && markersOf(finding.quote).some(isDataMarker) && /podatak/i.test(finding.note)

export function findingLabel(finding: Pick<CitationFinding, 'problem' | 'note' | 'quote'>): string {
  if (finding.problem !== 'oznaka') return PROBLEM_LABEL[finding.problem]
  if (isAuthorFinding(finding)) return 'Treba tvoj podatak'
  return markersOf(finding.quote).filter((marker) => !isDataMarker(marker)).map(markerLabel)[0] ?? PROBLEM_LABEL.oznaka
}

const INSTRUCTION = /^(?:dodaj|provjeri|potvrdi|ukloni|ublaži|zamijeni|upiši|izbriši|navedi|ispravi|pronađi|nađi|priloži|pročitaj|uskladi|objasni|dopuni|preformuliraj)(?=\s|$)/iu
const UNSOLVED = 'Katedra ovo mjesto još nije riješila.'
const withoutInstructions = (note: string) => note.split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter((sentence) => !INSTRUCTION.test(sentence.trim())).join(' ').trim()
export const neutralNote = (note: string): string => describeOnly(note) || UNSOLVED
/** Opis nalaza ispod naslova: bez naloga i bez rečenice koja samo ponavlja naslov ili prethodnu rečenicu. */
export function findingText(finding: Pick<CitationFinding, 'problem' | 'note' | 'quote'>): string {
  if (isAuthorFinding(finding)) return finding.note
  const plain = (text: string) => text.replace(/[.!?\s]+$/, '').trim().toLowerCase()
  const seen = new Set([plain(findingLabel(finding))])
  const rows = describeOnly(finding.note).split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter((row) => { const key = plain(row); if (!key || seen.has(key)) return false; seen.add(key); return true })
  return rows.join(' ') || UNSOLVED
}
/** Primjedba mentora govori o sadržaju: kad je cijela napisana kao nalog, ostaje kako je napisana, da se ne izgubi. */
export const mentorNote = (note: string): string => withoutInstructions(note) || note

export interface WorkPlace { id: string; taskId: string; label: string; detail: string; match?: string }

const shorten = (text: string) => { const value = text.replace(/\s+/g, ' ').trim(); return value.length > 110 ? `${value.slice(0, 109).trimEnd()}…` : value }

/** Otvorena mjesta: nalazi o izvorima i pregled mentora koje sustav nije riješio. Stanje, ne zadatak studentu. */
export function openPlaces(session: LiveSession): WorkPlace[] {
  const out: WorkPlace[] = []
  for (const task of session.tasks.filter(isChapterTask)) {
    const chapter = session.chapters[task.id]
    if (!chapter || chapter.decision === 'rejected' || !chapter.text.trim()) continue
    const seen = new Set<string>()
    const add = (id: string, label: string, quote: string) => {
      const key = `${label}|${quote.replace(/…$/, '').trim()}`
      if (seen.has(key)) return
      seen.add(key)
      out.push({ id: `${task.id}:${id}`, taskId: task.id, label, detail: shorten(splitMarkers(quote).filter((part) => !part.marker).map((part) => part.text).join('').replace(/\s+([.,;:])/g, '$1')), match: quote.replace(/…$/, '').trim() })
    }
    for (const finding of chapter.citations?.findings ?? []) if (!isAuthorFinding(finding)) add(finding.id, findingLabel(finding), finding.quote)
    // Oznaka u tekstu bez nalaza (provjera nije izvedena) i dalje je otvoreno mjesto.
    const found = (chapter.citations?.findings ?? []).map((finding) => finding.quote).join('\n')
    chapter.text.split(/\n+/).forEach((paragraph, index) => {
      for (const marker of new Set(markersOf(paragraph))) if (!isDataMarker(marker) && !found.includes(marker)) add(`oznaka-${index}`, markerLabel(marker), paragraph)
    })
  }
  if (session.audit?.status === 'done') session.audit.findings.forEach((item, index) => { if (item.severity !== 'sitno') out.push({ id: `audit:${index}`, taskId: 'audit', label: 'Primjedba strogog mentora', detail: shorten(mentorNote(item.note)) }) })
  return out
}

/** Ono što zna samo student: vlastiti podaci i pitanja na koja je pisanje stalo. */
export function authorPlaces(session: LiveSession): WorkPlace[] {
  return session.tasks.filter(isChapterTask).flatMap((task) => {
    const chapter = session.chapters[task.id]
    if (!chapter || chapter.decision === 'rejected') return []
    return [
      ...markersOf(chapter.text).filter(isDataMarker).map((marker, index) => ({ id: `${task.id}:podatak-${index}`, taskId: task.id, label: 'Upiši svoj podatak', detail: marker.slice(9, -1).trim() || chapter.title, match: marker })),
      ...(chapter.checksStale ? [] : chapter.checks?.questions ?? []).map((question, index) => ({ id: `${task.id}:pitanje-${index}`, taskId: task.id, label: 'Odgovori na pitanje', detail: question })),
    ]
  })
}

export interface StudioRepair { id: string; title: string; detail: string; taskId?: string; /** Popravak izvora: što je pisalo, što piše sada i može li se staro vratiti. */ source?: SourceRepairView }

/**
 * Popravci koje je Katedra stvarno izvela i zabilježila: popravak nacrta (`checks.fix.applied`) i popravci izvora
 * (`chapter.sourceRepair`). Bez zapisa popis je prazan.
 */
export function studioRepairs(session: LiveSession): StudioRepair[] {
  const sources = sourceRepairViews(session)
  return session.tasks.filter(isChapterTask).flatMap((task): StudioRepair[] => {
    const chapter = session.chapters[task.id]
    if (chapter?.decision === 'rejected') return []
    return [
      ...(chapter?.checks?.fix?.applied ? [{ id: `${task.id}:fix`, title: `Popravljen nacrt: ${chapter.title}`, detail: chapter.checks.fix.reasons.join('; ') || 'Blokirajući nalaz provjere riješen je prije isporuke.', taskId: task.id }] : []),
      ...sources.filter((item) => item.taskId === task.id).map((item) => ({ id: item.id, title: item.title, detail: item.detail, taskId: item.taskId, source: item })),
    ]
  })
}

/** Popravak izvora još traje: provjera citata nije gotova dok on ne završi. */
export const repairingTask = (session: LiveSession): LiveTask | undefined => session.tasks.find((task) => task.activity === REPAIR_ACTIVITY)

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
