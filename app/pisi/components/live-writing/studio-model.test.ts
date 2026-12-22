import { describe, expect, it } from 'vitest'

import { createLiveSession, liveReducer, type LiveAction, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { activeReason, agentsHeadline, leadAgent, paragraphNotes, studioAgents, studioRepairs, studioSteps } from './studio-model'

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

describe('bilješke i popravci', () => {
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
