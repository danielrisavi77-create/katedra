import { describe, expect, it } from 'vitest'

import { createLiveSession, liveReducer, type LiveAction, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { activeReason, agentsHeadline, authorPlaces, failedCheckText, leadAgent, mentorNote, neutralNote, openPlaces, paragraphNotes, studioAgents, studioRepairs, studioSteps } from './studio-model'

const init: LiveAction = { type: 'init', source: 'chat', tasks: [
  { id: 'sources', kind: 'sources', title: 'Izvori', status: 'pending' }, { id: 'plan', kind: 'plan', title: 'Plan', status: 'pending' },
  { id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' }, { id: 'c2', kind: 'chapter', title: '2. Razrada', status: 'pending', sectionId: 's2' },
  { id: 'audit', kind: 'audit', title: 'Pregled', status: 'pending' }, { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
] }
const run = (...actions: LiveAction[]): LiveSession => [init, ...actions].reduce(liveReducer, createLiveSession())
const write = (id: string): LiveAction[] => [{ type: 'start_task', taskId: id, activity: `Pišem ${id}` }, { type: 'append_text', taskId: id, delta: 'Tekst.' }, { type: 'finish_chapter', taskId: id }]
const ready: LiveAction[] = [{ type: 'complete_task', taskId: 'sources' }, { type: 'complete_task', taskId: 'plan' }]
const states = (session: LiveSession) => studioSteps(session).map((step) => `${step.key}:${step.state}:${Math.round(step.ratio * 100)}`)

describe('koraci radnog stola', () => {
  it('napredak dolazi iz stanja zadataka, a provjera nije gotova dok ima nenapisanih poglavlja', () => {
    expect(states(run())).toEqual(['izvori:waiting:0', 'plan:waiting:0', 'pisanje:waiting:0', 'provjera:waiting:0', 'gotovo:waiting:0'])
    const half = run(...ready, ...write('c1'), { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] })
    expect(states(half)).toEqual(['izvori:done:100', 'plan:done:100', 'pisanje:waiting:50', 'provjera:active:0', 'gotovo:waiting:0'])
  })

  it('"Gotovo" se puni tek kad je sve odlučeno, ne samim završetkom pisanja', () => {
    const written = run(...ready, ...write('c1'), ...write('c2'), { type: 'complete_task', taskId: 'audit' }, { type: 'finish' })
    expect(states(written).at(-1)).toBe('gotovo:active:0')
    expect(states(liveReducer(written, { type: 'accept', taskId: 'c1' })).at(-1)).toBe('gotovo:active:50')
    expect(states([{ type: 'accept', taskId: 'c1' }, { type: 'reject', taskId: 'c2' }].reduce((s, a) => liveReducer(s, a as LiveAction), written)).at(-1)).toBe('gotovo:done:100')
  })
})

describe('agenti', () => {
  it('broj aktivnih je broj zadataka i provjera koje stvarno teku', () => {
    const session = run(...ready, ...write('c1'), { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] }, { type: 'start_task', taskId: 'c2', activity: 'Pišem 2. Razrada…' })
    const agents = studioAgents(session)
    expect(agents.filter((agent) => agent.state === 'running').map((agent) => agent.key)).toEqual(['pisac', 'citati'])
    expect(agentsHeadline(agents, session)).toBe('2 agenta rade')
    expect(leadAgent(agents)?.line).toBe('Pišem 2. Razrada…')
    // Bez pokrenute provjere citata tog agenta nema na popisu.
    expect(studioAgents(run(...ready, ...write('c1'))).some((agent) => agent.key === 'citati')).toBe(false)
  })

  it('dok plan čeka odobrenje, planer ne radi nego čeka studenta', () => {
    const session = run({ type: 'complete_task', taskId: 'sources' }, { type: 'start_task', taskId: 'plan', activity: 'Plan je spreman.' })
    expect(agentsHeadline(studioAgents(session, true), session)).toBe('Agenti čekaju tebe')
    expect(agentsHeadline(studioAgents(session, false), session)).toBe('1 agent radi')
  })

  it('razlog je svrha poglavlja iz plana; bez plana ga nema', () => {
    const start: LiveAction = { type: 'start_task', taskId: 'c1' }
    const plan = { thesis: '', question: '', perspectives: [], visuals: [], origin: 'ai' as const, chapters: [{ title: 'Uvod', role: 'uvod' as const, kind: 'chapter' as const, pages: 1, content: 'Zašto je tema važna.', visuals: [] }] }
    expect(activeReason(run({ type: 'set_plan', plan }, start))).toBe('Zašto je tema važna.')
    expect(activeReason(run(start))).toBeNull()
  })
})

describe('popravljeno bez tebe', () => {
  const before = 'Svi uvijek odgađaju.'
  const after = 'Neki ponekad odgađaju.'
  const log = { calls: 2, searches: 0, open: [], repairs: [{ id: 'popravak-1', action: 'ublazeno' as const, problem: 'izvor_ne_podupire' as const, before, after, reason: 'Odlomak nosi užu tvrdnju.', model: true, source: { id: 'h', title: 'Rad', page: '12', passage: 'Odlomak.' } }] }
  const repaired = run({ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: `Uvod teme. ${before}` }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] }, { type: 'citation_check_done', taskId: 'c1', findings: [] },
    { type: 'source_repair_done', taskId: 'c1', base: `Uvod teme. ${before}`, text: `Uvod teme. ${after}`, findings: [], uncitedSources: [], log })

  it('pokazuje zapisane popravke; bez zapisa popis je prazan', () => {
    expect(studioRepairs(repaired)).toMatchObject([{ taskId: 'c1', title: 'Tvrdnja ublažena', detail: expect.stringContaining('Rad, str. 12'), source: { before, after, canUndo: true, undone: false } }])
    expect(studioRepairs(run(...ready, ...write('c1')))).toEqual([])
    expect(studioRepairs(liveReducer(repaired, { type: 'reject', taskId: 'c1' }))).toEqual([])
  })

  it('vraćanje staroga vraća rečenicu i otvoreno mjesto, a sljedeće čitanje sa servera ga ne prepisuje', () => {
    const undone = liveReducer(repaired, { type: 'undo_source_repair', taskId: 'c1', repairId: 'popravak-1' })
    expect(undone.chapters.c1).toMatchObject({ text: `Uvod teme. ${before}`, citations: { counts: { total: 1 } } })
    expect(studioRepairs(undone)[0].source).toMatchObject({ undone: true, canUndo: false })
    const synced = liveReducer(undone, { type: 'sync_server', tasks: undone.tasks, texts: { c1: `Uvod teme. ${after}` }, sourceRepairs: { c1: log }, phase: 'running', error: null })
    expect(synced.chapters.c1.text).toBe(`Uvod teme. ${before}`)
    // Prihvaćeno poglavlje je u rukopisu: odavde se više ne mijenja.
    const accepted = liveReducer(repaired, { type: 'accept', taskId: 'c1' })
    expect(liveReducer(accepted, { type: 'undo_source_repair', taskId: 'c1', repairId: 'popravak-1' })).toBe(accepted)
    expect(studioRepairs(accepted)[0].source?.canUndo).toBe(false)
  })

  it('dok popravak traje, provjera citata radi i korak nije gotov', () => {
    const working = liveReducer(repaired, { type: 'set_activity', taskId: 'c1', activity: 'Popravljam izvore…' })
    expect(studioAgents(working).find((agent) => agent.key === 'citati')).toMatchObject({ state: 'running', line: expect.stringContaining('ispravlja izvore') })
    expect(studioAgents(repaired).find((agent) => agent.key === 'citati')?.state).toBe('done')
  })
})

describe('tko što rješava', () => {
  const finding = (id: string, quote: string, problem: 'oznaka' | 'provjeri_stranicu' | 'bez_izvora', note: string) => ({ id, quote, problem, note, severity: 'vazno' as const, origin: 'ai' as const, located: true })
  const session = (text: string, findings: ReturnType<typeof finding>[] = []) => run({ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: text }, { type: 'finish_chapter', taskId: 'c1' }, { type: 'start_citation_check', taskId: 'c1', findings, uncitedSources: [] })

  it('izvori i stranice su otvorena mjesta, a studentu ostaje samo vlastiti podatak', () => {
    const live = session('Tvrdnja [TREBA IZVOR].\n\nNavod [PROVJERI STR.].\n\nIspitano je [PODATAK: broj ispitanika].')
    expect(openPlaces(live).map((item) => item.label)).toEqual(['Tvrdnja bez izvora', 'Stranica nije potvrđena'])
    expect(authorPlaces(live).map((item) => item.detail)).toEqual(['broj ispitanika'])
  })

  it('isto mjesto ne broji dvaput kad ga jave i oznaka i provjera', () => {
    const quote = 'Navod (Kralj, 2023) [PROVJERI STR.].'
    const live = session(quote, [finding('a', quote, 'oznaka', 'Stranica nije potvrđena.'), finding('b', quote, 'provjeri_stranicu', 'Potvrdi stranicu.')])
    expect(openPlaces(live)).toHaveLength(1)
    // Negativna kontrola: dva različita problema u istoj rečenici ostaju dva mjesta.
    expect(openPlaces(session(quote, [finding('a', quote, 'oznaka', 'x'), finding('c', quote, 'bez_izvora', 'x')]))).toHaveLength(2)
  })

  it('iz opisa nalaza ispada nalog studentu, a sam opis ostaje', () => {
    expect(neutralNote('Brojka nema citat. Dodaj izvor ili je ublaži.')).toBe('Brojka nema citat.')
    expect(neutralNote('Provjeri je u samom izvoru.')).toBe('Katedra ovo mjesto još nije riješila.')
    expect(mentorNote('Objasni zašto je iznimka važna.')).toBe('Objasni zašto je iznimka važna.')
    expect(neutralNote('Izvor govori o drugoj skupini.')).toBe('Izvor govori o drugoj skupini.')
  })
})

describe('bilješke i popravci', () => {
  it('bilješka uz citat ne ponavlja naslov i ne daje nalog', () => {
    const quote = 'Navod (Kralj, 2023, str. 41) [PROVJERI STR.].'
    const notes = (note: string) => paragraphNotes(quote, 'c1', run(...write('c1'), { type: 'start_citation_check', taskId: 'c1', findings: [{ id: 'f', quote, problem: 'provjeri_stranicu', note, severity: 'sitno', origin: 'ai', located: true }], uncitedSources: [] }))
    expect(notes('Stranica nije potvrđena. Stranicu 41 potvrdi u izvoru.')).toMatchObject([{ title: 'Stranica nije potvrđena', text: 'Katedra ovo mjesto još nije riješila.' }])
    expect(notes('Stranica nije potvrđena. Odlomak nema oznaku stranice.')).toMatchObject([{ text: 'Odlomak nema oznaku stranice.' }])
  })

  it('bilješka stoji samo uz odlomak u kojem je citirana rečenica', () => {
    const findings = [{ id: 'f', quote: 'Udio je 40 %.', problem: 'brojka_bez_izvora' as const, note: 'Bez citata.', severity: 'vazno' as const, origin: 'local' as const, located: true }]
    const session = run(...write('c1'), { type: 'start_citation_check', taskId: 'c1', findings, uncitedSources: [] })
    expect(paragraphNotes('Ranije. Udio je 40 %. Dalje.', 'c1', session)).toHaveLength(1)
    expect(paragraphNotes('Neki drugi odlomak.', 'c1', session)).toHaveLength(0)
  })

  it('popravak se prikazuje samo kad je zapisan kao primijenjen', () => {
    const checks = (applied: boolean) => ({ fix: { attempted: true, applied, reasons: [] } }) as never
    expect(studioRepairs(run(...write('c1'), { type: 'set_checks', taskId: 'c1', checks: checks(true) }))).toHaveLength(1)
    expect(studioRepairs(run(...write('c1'), { type: 'set_checks', taskId: 'c1', checks: checks(false) }))).toHaveLength(0)
    expect(studioRepairs(run(...write('c1')))).toHaveLength(0)
  })
})

describe('failedCheckText', () => {
  it('ne udvaja uvod ni točku iz poruke', () => {
    expect(failedCheckText('AI provjera nije uspjela. Provjera nije dovršena.')).toBe('AI provjera nije uspjela: Provjera nije dovršena.')
    expect(failedCheckText('AI provjera nije uspjela.')).toBe('AI provjera nije uspjela.')
    expect(failedCheckText()).toBe('AI provjera nije uspjela.')
  })
})
