import { describe, expect, it } from 'vitest'

import { summarizeChecks } from '../agents/autopilot-checks'
import { createLiveSession, isRevealing, liveProgress, liveReducer, undecidedChapterIds, type LiveAction, type LiveSession, type LiveTask } from './live-writing'

const tasks: LiveTask[] = [
  { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' },
  { id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' },
  { id: 'c2', kind: 'chapter', title: '2. Teorija', status: 'pending', sectionId: 's2' },
  { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
]

const run = (actions: LiveAction[], from: LiveSession = createLiveSession()) => actions.reduce(liveReducer, from)
const init = () => run([{ type: 'init', source: 'chat', tasks }])
const status = (session: LiveSession, id: string) => session.tasks.find((task) => task.id === id)?.status

describe('live writing reducer (chat source)', () => {
  it('initialises tasks as pending with an empty chapter per section', () => {
    const session = init()
    expect(session.tasks.every((task) => task.status === 'pending')).toBe(true)
    expect(Object.keys(session.chapters)).toEqual(['c1', 'c2'])
    expect(session.phase).toBe('idle')
  })

  it('marks one task running with an activity line and appends streamed text in order', () => {
    const session = run([{ type: 'start_task', taskId: 'c1', activity: 'Pišem 1. Uvod…' }, { type: 'append_text', taskId: 'c1', delta: 'Prva ' }, { type: 'append_text', taskId: 'c1', delta: 'rečenica.' }], init())
    expect(status(session, 'c1')).toBe('running')
    expect(session.activeTaskId).toBe('c1')
    expect(session.tasks.find((task) => task.id === 'c1')?.activity).toBe('Pišem 1. Uvod…')
    expect(session.chapters.c1.text).toBe('Prva rečenica.')
    expect(session.phase).toBe('running')
  })

  it('finishes a chapter as needs_decision and keeps the review task waiting for the user', () => {
    let session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Tekst' }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'start_task', taskId: 'c2' }, { type: 'append_text', taskId: 'c2', delta: 'Drugi' }, { type: 'finish_chapter', taskId: 'c2' }, { type: 'finish' }], init())
    expect(status(session, 'c1')).toBe('needs_decision')
    expect(status(session, 'review')).toBe('needs_decision')
    expect(session.phase).toBe('completed')
    expect(undecidedChapterIds(session)).toEqual(['c1', 'c2'])
    session = run([{ type: 'accept', taskId: 'c1' }, { type: 'reject', taskId: 'c2' }], session)
    expect(session.chapters.c1.decision).toBe('accepted')
    expect(session.chapters.c2.decision).toBe('rejected')
    expect(status(session, 'review')).toBe('done')
    expect(liveProgress(session).done).toBe(3)
  })

  it('does not decide a chapter that is still streaming or empty', () => {
    const session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'x' }, { type: 'accept', taskId: 'c1' }], init())
    expect(session.chapters.c1.decision).toBe('pending')
    expect(status(session, 'c1')).toBe('running')
  })

  it('lets the user edit only an undecided chapter', () => {
    let session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Staro' }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'edit', taskId: 'c1', text: 'Novo' }], init())
    expect(session.chapters.c1).toMatchObject({ text: 'Novo', edited: true })
    session = run([{ type: 'accept', taskId: 'c1' }, { type: 'edit', taskId: 'c1', text: 'Prekasno' }], session)
    expect(session.chapters.c1.text).toBe('Novo')
  })

  it('stops on an error, records its kind and keeps text already received', () => {
    const session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Dio' }, { type: 'fail_task', taskId: 'c1', message: 'Aktiviraj Pass za ovaj projekt.', kind: 'billing' }], init())
    expect(status(session, 'c1')).toBe('needs_decision')
    expect(session.chapters.c1.interrupted).toBe(true)
    expect(session.phase).toBe('failed')
    expect(session.error).toEqual({ message: 'Aktiviraj Pass za ovaj projekt.', kind: 'billing', taskId: 'c1' })
    expect(session.chapters.c1.text).toBe('Dio')
    expect(session.activeTaskId).toBeNull()
  })

  it('keeps a decision path for partial text after a stream error and lets it be retried', () => {
    const failed = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Dio' }, { type: 'fail_task', taskId: 'c1', message: 'Veza je pala.' }], init())
    expect(undecidedChapterIds(failed)).toEqual(['c1'])
    expect(liveReducer(failed, { type: 'edit', taskId: 'c1', text: 'Uređeno' }).chapters.c1.text).toBe('Uređeno')
    expect(liveReducer(failed, { type: 'accept', taskId: 'c1' }).chapters.c1.decision).toBe('accepted')
    const retried = liveReducer(failed, { type: 'retry_task', taskId: 'c1' })
    expect(status(retried, 'c1')).toBe('pending')
    // An empty failure still has nothing to decide.
    expect(status(run([{ type: 'start_task', taskId: 'c1' }, { type: 'fail_task', taskId: 'c1', message: 'x' }], init()), 'c1')).toBe('error')
  })

  it('pauses after the current chapter and resumes', () => {
    let session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'request_pause' }], init())
    expect(session.phase).toBe('pausing')
    session = liveReducer(session, { type: 'resume' })
    expect(session.phase).toBe('running')
    session = run([{ type: 'request_pause' }, { type: 'pause' }], session)
    expect(session.phase).toBe('paused')
    expect(liveReducer(session, { type: 'resume' }).phase).toBe('running')
  })

  it('stop keeps partial text as an interrupted proposal and returns empty chapters to pending', () => {
    const partial = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Pola' }, { type: 'stop' }], init())
    expect(partial.phase).toBe('stopped')
    expect(status(partial, 'c1')).toBe('needs_decision')
    expect(partial.chapters.c1.interrupted).toBe(true)
    const empty = run([{ type: 'start_task', taskId: 'c1' }, { type: 'stop' }], init())
    expect(status(empty, 'c1')).toBe('pending')
  })

  it('accept_all only works after the run is completed and decides every undecided chapter', () => {
    const base = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'a' }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'start_task', taskId: 'c2' }, { type: 'append_text', taskId: 'c2', delta: 'b' }, { type: 'finish_chapter', taskId: 'c2' }], init())
    expect(undecidedChapterIds(liveReducer(base, { type: 'accept_all' }))).toHaveLength(2)
    const done = run([{ type: 'finish' }, { type: 'accept_all' }], base)
    expect(undecidedChapterIds(done)).toHaveLength(0)
    expect(done.chapters.c1.decision).toBe('accepted')
    expect(status(done, 'review')).toBe('done')
  })

  it('ignores actions for unknown tasks', () => {
    const session = init()
    expect(liveReducer(session, { type: 'append_text', taskId: 'nope', delta: 'x' })).toBe(session)
    expect(liveReducer(session, { type: 'start_task', taskId: 'nope' })).toBe(session)
  })
})

describe('live writing reducer (agent source)', () => {
  const agentTasks: LiveTask[] = [
    { id: 'a1', kind: 'plan', title: 'Plan rada', status: 'done' },
    { id: 'a2', kind: 'chapter', title: '1. Uvod', status: 'done', sectionId: 's1' },
    { id: 'a3', kind: 'chapter', title: '2. Teorija', status: 'pending', sectionId: 's2' },
  ]

  it('shows text delivered before opening at once, then reveals only new text progressively', () => {
    let session = liveReducer(createLiveSession('agent'), { type: 'sync_agent', tasks: agentTasks, targets: { a2: 'Gotov uvod.' }, initial: true })
    expect(session.chapters.a2.text).toBe('Gotov uvod.')
    expect(isRevealing(session)).toBe(false)

    const next = agentTasks.map((task) => task.id === 'a3' ? { ...task, status: 'done' as const } : task)
    session = liveReducer(session, { type: 'sync_agent', tasks: next, targets: { a2: 'Gotov uvod.', a3: 'Nova teorija stiže.' } })
    expect(session.chapters.a3.text).toBe('')
    expect(status(session, 'a3')).toBe('running')
    expect(session.activeTaskId).toBe('a3')
    expect(session.tasks.find((task) => task.id === 'a3')?.activity).toBe('Pišem 2. Teorija…')

    session = liveReducer(session, { type: 'reveal', chars: 5 })
    expect(session.chapters.a3.text).toBe('Nova ')
    expect(isRevealing(session)).toBe(true)
    session = liveReducer(session, { type: 'reveal', chars: 100 })
    expect(session.chapters.a3.text).toBe('Nova teorija stiže.')
    expect(status(session, 'a3')).toBe('done')
    expect(isRevealing(session)).toBe(false)
  })

  it('surfaces a failed step as an error with its message', () => {
    const session = liveReducer(createLiveSession('agent'), { type: 'sync_agent', tasks: [{ id: 'a1', kind: 'plan', title: 'Plan', status: 'error', error: 'Provjera nije prošla.' }], targets: {}, initial: true })
    expect(session.phase).toBe('failed')
    expect(session.error?.message).toBe('Provjera nije prošla.')
  })
})

describe('agent reveal', () => {
  it('reveals every pending chapter when the budget is large (reduced motion)', () => {
    const base = init()
    const synced = liveReducer(base, { type: 'sync_agent', tasks: base.tasks, targets: { c1: 'Prvo poglavlje.', c2: 'Drugo poglavlje.' } })
    const revealed = liveReducer(synced, { type: 'reveal', chars: Number.MAX_SAFE_INTEGER })
    expect(revealed.chapters.c1.text).toBe('Prvo poglavlje.')
    expect(revealed.chapters.c2.text).toBe('Drugo poglavlje.')
    expect(isRevealing(revealed)).toBe(false)
  })
})

describe('citation check sub-state', () => {
  const finding = { id: 'f1', quote: 'Tvrdnja.', problem: 'bez_izvora' as const, note: 'n', severity: 'vazno' as const, origin: 'local' as const, located: true }
  const finished = () => run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Tvrdnja.' }, { type: 'finish_chapter', taskId: 'c1' }], init())

  it('shows local findings at once, then the merged result, and restores the activity line', () => {
    const running = liveReducer(finished(), { type: 'start_citation_check', taskId: 'c1', findings: [finding], uncitedSources: [] })
    expect(running.chapters.c1.citations).toMatchObject({ status: 'running', counts: { total: 1, vazno: 1 } })
    expect(running.tasks.find((task) => task.id === 'c1')?.activity).toBe('Provjeravam citate…')
    const done = liveReducer(running, { type: 'citation_check_done', taskId: 'c1', findings: [finding, { ...finding, id: 'f2', quote: 'Druga.', severity: 'kriticno' }] })
    expect(done.chapters.c1.citations).toMatchObject({ status: 'done', aiFailed: false, counts: { total: 2, kriticno: 1 } })
    expect(done.tasks.find((task) => task.id === 'c1')?.activity).toBe('Poglavlje je spremno za tvoju odluku.')
  })

  it('keeps local findings and marks the AI check as failed, without touching the chapter decision', () => {
    const failed = run([{ type: 'start_citation_check', taskId: 'c1', findings: [finding], uncitedSources: [] }, { type: 'citation_check_failed', taskId: 'c1', message: 'mreža' }], finished())
    expect(failed.chapters.c1.citations).toMatchObject({ status: 'failed', aiFailed: true, counts: { total: 1 } })
    expect(failed.chapters.c1.interrupted).toBe(false)
    expect(failed.phase).toBe('running')
    expect(liveReducer(failed, { type: 'accept', taskId: 'c1' }).chapters.c1.decision).toBe('accepted')
  })

  it('treats a billing failure like a failed draft for the run, but keeps the chapter decidable', () => {
    const failed = run([{ type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] }, { type: 'citation_check_failed', taskId: 'c1', message: 'Aktiviraj Pass.', kind: 'billing' }], finished())
    expect(failed.phase).toBe('failed')
    expect(failed.error).toMatchObject({ kind: 'billing', taskId: 'c1' })
    expect(status(failed, 'c1')).toBe('needs_decision')
    expect(failed.chapters.c1.interrupted).toBe(false)
  })

  it('fails a running check on stop and marks findings stale after an edit', () => {
    const running = liveReducer(finished(), { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] })
    const stopped = liveReducer(running, { type: 'stop' })
    expect(stopped.chapters.c1.citations).toMatchObject({ status: 'failed', aiFailed: true })
    expect(stopped.tasks.find((task) => task.id === 'c1')?.activity).toBe('Poglavlje je spremno za tvoju odluku.')
    expect(liveReducer(finished(), { type: 'edit', taskId: 'c1', text: 'Novo.' }).chapters.c1.citations).toBeUndefined()
    const edited = liveReducer(liveReducer(finished(), { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] }), { type: 'edit', taskId: 'c1', text: 'Novo.' })
    expect(edited.chapters.c1.citations?.stale).toBe(true)
  })

  it('clears the previous check when the chapter is rewritten', () => {
    const rewritten = liveReducer(liveReducer(finished(), { type: 'start_citation_check', taskId: 'c1', findings: [finding], uncitedSources: [] }), { type: 'start_task', taskId: 'c1' })
    expect(rewritten.chapters.c1.citations).toBeUndefined()
  })
})

describe('live writing reducer (autopilot)', () => {
  const full: LiveTask[] = [
    { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' },
    { id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' },
    { id: 'sum', kind: 'summary', title: 'Sažetak', status: 'pending', sectionId: 's9' },
    { id: 'statement', kind: 'statement', title: 'Izjava o korištenju AI alata', status: 'pending' },
    { id: 'audit', kind: 'audit', title: 'Završni pregled', status: 'pending' },
    { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
  ]
  const start = () => run([{ type: 'init', source: 'chat', tasks: full }])

  it('treats the summary as a decidable chapter and keeps statement and audit as plain steps', () => {
    const session = run([{ type: 'start_task', taskId: 'sum' }, { type: 'append_text', taskId: 'sum', delta: 'Sažetak.' }, { type: 'finish_chapter', taskId: 'sum' }], start())
    expect(Object.keys(session.chapters)).toEqual(['c1', 'sum'])
    expect(undecidedChapterIds(session)).toEqual(['sum'])
    const plain = run([{ type: 'start_task', taskId: 'statement' }, { type: 'complete_task', taskId: 'statement', note: 'ok' }], start())
    expect(status(plain, 'statement')).toBe('done')
    expect(plain.chapters.statement).toBeUndefined()
  })

  it('stores the streaming plan, assumptions, statement and audit on the session and resets them on init', () => {
    const plan = { thesis: 'T', question: 'Q', perspectives: [], chapters: [], visuals: [], origin: 'ai' as const }
    const session = run([
      { type: 'set_plan', plan, streaming: true },
      { type: 'set_assumptions', items: ['Nema izvora.'] },
      { type: 'set_statement', text: 'Izjava', verify: true },
      { type: 'set_audit', audit: { status: 'done', findings: [] } },
    ], start())
    expect(session.plan).toEqual({ plan, streaming: true })
    expect(session.assumptions).toEqual(['Nema izvora.'])
    expect(session.statement).toMatchObject({ text: 'Izjava', verify: true })
    expect(session.audit?.status).toBe('done')
    expect(run([{ type: 'init', source: 'chat', tasks: full }], session).plan).toBeUndefined()
  })

  it('replaces the task list after the plan was applied, keeping finished steps and creating chapters for new sections', () => {
    const session = run([{ type: 'start_task', taskId: 'plan' }, { type: 'complete_task', taskId: 'plan' }], start())
    const next = liveReducer(session, { type: 'replace_tasks', tasks: [full[0], { id: 'chapter:n1', kind: 'chapter', title: '1. Novo', status: 'pending', sectionId: 'n1' }, { id: 'chapter:n2', kind: 'chapter', title: '2. Novo', status: 'pending', sectionId: 'n2' }, full[5]] })
    expect(next.tasks.map((task) => task.id)).toEqual(['plan', 'chapter:n1', 'chapter:n2', 'review'])
    expect(status(next, 'plan')).toBe('done')
    expect(Object.keys(next.chapters)).toEqual(['chapter:n1', 'chapter:n2'])
  })

  it('reset_task sends a running plan step back to pending', () => {
    const running = liveReducer(start(), { type: 'start_task', taskId: 'plan' })
    const reset = liveReducer(running, { type: 'reset_task', taskId: 'plan' })
    expect(status(reset, 'plan')).toBe('pending')
    expect(reset.activeTaskId).toBeNull()
  })

  it('records a policy failure as its own error kind', () => {
    const failed = run([{ type: 'start_task', taskId: 'c1' }, { type: 'fail_task', taskId: 'c1', message: 'AI politika.', kind: 'policy' }], start())
    expect(failed.phase).toBe('failed')
    expect(failed.error?.kind).toBe('policy')
  })
})

describe('RP7: sadrzajne provjere nakon studentove izmjene', () => {
  const checks = summarizeChecks({ text: 'Tekst.', run: { findings: [], questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null })
  const serverTasks = (status: LiveTask['status']): LiveTask[] => tasks.map((task) => task.id === 'c1' ? { ...task, status } : task)

  it('izmjena teksta oznacava provjere zastarjelima; novi nacrt s novim provjerama ih opet cini vazecima', () => {
    let session = run([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Tekst.' }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'set_checks', taskId: 'c1', checks }], init())
    expect(session.chapters.c1.checksStale).toBeUndefined()
    session = run([{ type: 'edit', taskId: 'c1', text: 'Tekst s p = 1,7.' }], session)
    expect(session.chapters.c1.checksStale).toBe(true)
    session = run([{ type: 'set_checks', taskId: 'c1', checks }], session)
    expect(session.chapters.c1.checksStale).toBeUndefined()
  })

  it('sljedece citanje runa ne vraca provjere sa servera uredenom tekstu (provjereno vrijedi samo za tekst sa servera)', () => {
    // Svako citanje runa daje novi objekt provjera (kao JSON s mreze).
    const sync = (session: LiveSession) => liveReducer(session, { type: 'sync_server', tasks: serverTasks('needs_decision'), texts: { c1: 'Tekst.' }, contentChecks: { c1: { ...checks } }, phase: 'running', error: null })
    let session = sync(init())
    const first = session.chapters.c1.checks
    expect(first).toMatchObject({ status: 'provjereno' })
    session = run([{ type: 'edit', taskId: 'c1', text: 'Uredeni tekst bez citata.' }], session)
    const next = sync(session)
    expect(next.chapters.c1.text).toBe('Uredeni tekst bez citata.')
    expect(next.chapters.c1.checks).toBe(first)
    expect(next.chapters.c1.checksStale).toBe(true)
    // Negativna kontrola: neuredeno poglavlje dobiva provjere sa servera pri svakom citanju.
    const untouched = sync(sync(init()))
    expect(untouched.chapters.c1.checks).not.toBe(first)
    expect(untouched.chapters.c1.checksStale).toBeUndefined()
  })
})
