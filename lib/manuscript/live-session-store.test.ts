import 'fake-indexeddb/auto'

import { describe, expect, it, vi } from 'vitest'

import type { AutopilotPlan } from './autopilot'
import { REPAIR_ACTIVITY } from './source-repair/types'
import { budgetRecord, createLiveSessionStore, recoverSession, writingBasis, type LiveSessionRecord } from './live-session-store'
import { createLiveSession, liveReducer, type LiveAction, type LiveSession, type LiveTask } from './live-writing'
import { createManuscript, plainTextDocument } from './model'
import type { ManuscriptV1 } from './types'

const manuscript = createManuscript({ projectId: 'p1', workType: 'z', title: 'Rad' })
const [one, two] = manuscript.sections
const plan = { thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai', chapters: [] } as unknown as AutopilotPlan
const tasksFor = (value: ManuscriptV1): LiveTask[] => [
  { id: 'sources', kind: 'sources', title: 'Izvori', status: 'pending' },
  { id: 'plan', kind: 'plan', title: 'Plan', status: 'pending' },
  ...value.sections.slice(0, 2).map((section): LiveTask => ({ id: `chapter:${section.id}`, kind: 'chapter', title: section.title, status: 'pending', sectionId: section.id })),
  { id: 'statement', kind: 'statement', title: 'Izjava', status: 'pending' },
  { id: 'review', kind: 'review', title: 'Pregled', status: 'pending' },
]
const after = (...actions: LiveAction[]) => [{ type: 'init', source: 'chat', tasks: tasksFor(manuscript) } as LiveAction, ...actions].reduce<LiveSession>(liveReducer, createLiveSession('chat'))
const record = (session: LiveSession, extra: Partial<LiveSessionRecord> = {}): LiveSessionRecord => ({ schemaVersion: 1, projectId: 'p1', savedAt: '2026-12-22T10:00:00.000Z', session, ...extra })
const statuses = (session: LiveSession | null) => Object.fromEntries(session?.tasks.map((task) => [task.id.replace(one.id, '1').replace(two.id, '2'), task.status]) ?? [])
const written: LiveAction[] = [
  { type: 'start_task', taskId: 'sources' }, { type: 'complete_task', taskId: 'sources' },
  { type: 'start_task', taskId: 'plan' }, { type: 'set_plan', plan }, { type: 'complete_task', taskId: 'plan' },
  { type: 'start_task', taskId: `chapter:${one.id}` }, { type: 'set_text', taskId: `chapter:${one.id}`, text: 'Prvo.' }, { type: 'finish_chapter', taskId: `chapter:${one.id}` },
]
const filled = (id: string, text: string): ManuscriptV1 => ({ ...manuscript, sections: manuscript.sections.map((section) => section.id === id ? { ...section, content: plainTextDocument(text) } : section) })

describe('zatvaranje stranice', () => {
  it('zadnje stanje preživi bez otvorene transakcije, prevlada nad starijim i briše se kad je preuzeto ili uklonjeno', async () => {
    const memory = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value) }, removeItem: (key: string) => { memory.delete(key) } } })
    const store = createLiveSessionStore('live-leaving-test')
    const older = record(after(...written))
    const newer = record(after(...written, { type: 'start_task', taskId: `chapter:${two.id}` }, { type: 'set_text', taskId: `chapter:${two.id}`, text: 'Plaćeno.' }), { savedAt: '2026-12-22T10:00:05.000Z' })
    await store.save(older)
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction')
    await store.leave(newer)
    expect(transaction).not.toHaveBeenCalled()
    transaction.mockRestore()

    expect((await store.load('p1'))?.session.chapters[`chapter:${two.id}`].text).toBe('Plaćeno.')
    expect(memory.size).toBe(0)
    expect((await createLiveSessionStore('live-leaving-test').load('p1'))?.savedAt).toBe(newer.savedAt)
    // Negativna kontrola: stariji zapis zatvaranja ne prepisuje novije spremljeno.
    await store.leave(older)
    expect((await store.load('p1'))?.savedAt).toBe(newer.savedAt)
    await store.leave(newer)
    await store.remove('p1')
    expect(memory.size).toBe(0)
    expect(await store.load('p1')).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('vraćanje pisanja uživo', () => {
  it('otisak pisanja prati podatke i citatni stil, ne vrijeme odgovora ni izvore', () => {
    const answered = (at: string, status: 'prikupit_cu' | 'nemam' = 'prikupit_cu'): ManuscriptV1 => ({ ...manuscript, meta: { ...manuscript.meta, studentData: { schemaVersion: 1, status, at } } })
    expect(writingBasis(answered('jutros'), 'apa')).toBe(writingBasis({ ...answered('navečer'), sources: [{ id: 'x', title: 'Novi' }] } as ManuscriptV1, 'apa'))
    expect(new Set([writingBasis(manuscript, 'apa'), writingBasis(answered('jutros'), 'apa'), writingBasis(answered('jutros', 'nemam'), 'apa'), writingBasis(manuscript, 'vancouver')]).size).toBe(4)
  })

  it('prekinuto poglavlje s tekstom čeka odluku i označeno je, a bez teksta čeka pisanje', () => {
    const base = after(...written, { type: 'start_task', taskId: `chapter:${two.id}` })
    const withText = recoverSession(record(liveReducer(base, { type: 'append_text', taskId: `chapter:${two.id}`, delta: 'Pola' })), manuscript, tasksFor)
    expect(withText?.chapters[`chapter:${two.id}`]).toMatchObject({ text: 'Pola', interrupted: true, decision: 'pending' })
    expect(withText?.chapters[`chapter:${one.id}`].interrupted).toBe(false)
    expect(withText?.phase).toBe('stopped')
    expect(statuses(recoverSession(record(base), manuscript, tasksFor))).toMatchObject({ 'chapter:1': 'needs_decision', 'chapter:2': 'pending', plan: 'done' })
  })

  it('prekinuta izmjena plana vraća zadnji cijeli plan, nikad napola stigli', () => {
    const base = after({ type: 'start_task', taskId: 'plan' }, { type: 'set_plan', plan: { ...plan, thesis: 'Napola' }, streaming: true })
    expect(recoverSession(record(base, { lastPlan: plan }), manuscript, tasksFor)?.plan).toEqual({ plan, streaming: false })
    // Negativna kontrola: bez cijelog plana nema ničega vrijednog, pa se ništa ne nudi.
    expect(recoverSession(record(base), manuscript, tasksFor)).toBeNull()
  })

  it('poglavlje čija sekcija već ima tekst ne piše se ponovno', () => {
    const recovered = recoverSession(record(after(...written)), filled(two.id, 'Student je sam napisao.'), tasksFor)
    expect(Object.keys(statuses(recovered))).not.toContain('chapter:2')
  })

  it('prihvaćeno poglavlje kojeg nema u rukopisu opet čeka odluku; ono koje je u rukopisu ne', () => {
    const accepted = record(after(...written, { type: 'accept', taskId: `chapter:${one.id}` }))
    expect(recoverSession(accepted, manuscript, tasksFor)?.chapters[`chapter:${one.id}`].decision).toBe('pending')
    expect(recoverSession(accepted, filled(one.id, 'Prvo.'), tasksFor)?.chapters[`chapter:${one.id}`].decision).toBe('accepted')
  })

  it('struktura iz plana koja se nije stigla spremiti traži samo novu potvrdu istog plana', () => {
    const session = after(...written.slice(0, 5))
    const other = createManuscript({ projectId: 'p1', workType: 'z', title: 'Rad' })
    const recovered = recoverSession(record(session), other, tasksFor)
    expect(recovered?.plan?.plan).toEqual(plan)
    expect(recovered?.tasks.map((task) => [task.kind, task.status])).toEqual([['sources', 'done'], ['plan', 'pending'], ['chapter', 'pending'], ['chapter', 'pending'], ['statement', 'pending'], ['review', 'pending']])
    expect(recovered?.tasks.filter((task) => task.kind === 'chapter').map((task) => task.sectionId)).toEqual(other.sections.slice(0, 2).map((section) => section.id))
  })

  it('prekinut popravak izvora ne ostaje u tijeku, a tekst, zapis popravaka i granica ostaju', () => {
    const id = `chapter:${one.id}`
    const checked: LiveAction[] = [...written, { type: 'start_citation_check', taskId: id, findings: [], uncitedSources: [] }, { type: 'citation_check_done', taskId: id, findings: [] }, { type: 'spend_repair', projectId: 'p1', calls: 3, searches: 1 }]
    const during = recoverSession(record(after(...checked, { type: 'set_activity', taskId: id, activity: REPAIR_ACTIVITY })), manuscript, tasksFor)
    expect(during?.tasks.find((task) => task.id === id)).toMatchObject({ status: 'needs_decision', activity: expect.not.stringContaining('Popravljam') })
    expect(during?.chapters[id]).toMatchObject({ text: 'Prvo.', sourceRepair: { stoppedBy: 'prekid' } })
    expect(during?.repairBudget).toEqual({ projectId: 'p1', calls: 3, searches: 1 })
    const log = { repairs: [{ id: 'r1', action: 'ublazeno' as const, problem: 'neutemeljeno' as never, before: 'Staro.', after: 'Prvo.', reason: 'Razlog', model: true }], open: [], calls: 1, searches: 0 }
    const done = recoverSession(record(after(...checked, { type: 'source_repair_done', taskId: id, base: 'Prvo.', text: 'Prvo.', findings: [], uncitedSources: [], log })), manuscript, tasksFor)
    expect(done?.chapters[id].sourceRepair).toEqual(log)
  })

  it('granica popravaka ostaje i kad se pisanje odbaci; bez potrošnje nema zapisa', () => {
    const spent = after(...written, { type: 'spend_repair', projectId: 'p1', calls: 5, searches: 2 })
    expect(budgetRecord(spent, 'p1')?.session).toMatchObject({ tasks: [], repairBudget: { calls: 5, searches: 2 } })
    expect(budgetRecord(spent, 'drugi')).toBeNull()
    expect(budgetRecord(after(...written), 'p1')).toBeNull()
  })

  it('zapis se čita samo za svoj projekt i u ispravnom obliku', async () => {
    const store = createLiveSessionStore('live-store-test')
    await store.save(record(after(...written)))
    expect((await store.load('p1'))?.session.chapters[`chapter:${one.id}`].text).toBe('Prvo.')
    expect(await store.load('p2')).toBeNull()
    await store.save({ ...record(after(...written)), session: { tasks: 'x' } as never })
    expect(await store.load('p1')).toBeNull()
    await store.remove('p1')
    expect(await store.load('p1')).toBeNull()
  })
})
