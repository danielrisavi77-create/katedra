// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { liveReducer, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { createManuscript, createSection } from '../../../../lib/manuscript/model'
import { sourceRepairViews } from '../../../../lib/manuscript/source-repair/view'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { skipStudioHold } from '../../../../test/short-pacing'
import { repairChapterSources } from '../../../../lib/writing/source-repair-step'
import { json, routeFetch, screenedTestSource, screenStream, streamOf, useApprovedPlan, type TaskBody } from './test-fetch'
import { useChatLiveWriting } from './use-chat-live-writing'

// Izmjene tvrdnje su u aplikaciji isključene (REPAIR_TEXT_CHANGES); ovdje se provjerava put kad su uključene.
vi.mock('../../../../lib/manuscript/source-repair/types', async (original) => ({ ...(await original<Record<string, unknown>>()), REPAIR_TEXT_CHANGES: true }))

const CLAIM = 'Oporavak turizma uvijek je isključivo vrijednosni (Horvat, 2020).'
const SOFT = 'Oporavak turizma je vrijednosni (Horvat, 2020).'
const DRAFT = `Uvodna rečenica najavljuje temu. ${CLAIM} Završna rečenica zaokružuje misao.`
const check = (rows: unknown[]) => streamOf(`<!-- CITATI:JSON -->${JSON.stringify({ findings: rows })}<!-- /CITATI:JSON -->`)

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p-popravak', title: 'Oporavak turizma', workType: 's' })
  return { ...base, sections: [createSection({ title: '1. Uvod', order: 0 })], sources: [screenedTestSource('Oporavak turizma')] }
}

const fetchMock = vi.fn()
beforeEach(() => { skipStudioHold(); vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const tasks = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/chat')).map((call) => JSON.parse(String((call[1] as RequestInit).body)) as TaskBody)

async function run(repair: () => Response | Promise<Response>, second: () => Response = () => check([])) {
  routeFetch(fetchMock, {
    draft: () => streamOf(DRAFT),
    repair,
    check: (index) => (index === 0 ? check([{ quote: CLAIM, problem: 'izvor_ne_podupire', relation: 'contextualizes', source: 'I1', note: 'Preširoko.', severity: 'vazno' }]) : second()),
  })
  const fixed = manuscript()
  const store = createMemoryEvidenceStore()
  const view = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, evidenceStore: store })))
  act(() => view.result.current.start())
  await waitFor(() => expect(['completed', 'failed']).toContain(view.result.current.session.phase), { timeout: 5000 })
  return view.result.current.session
}
const chapterOf = (session: LiveSession) => Object.values(session.chapters)[0]
const softened = () => streamOf(JSON.stringify({ popravci: [{ id: 1, radnja: 'ublazi', odlomak: 'P1', recenica: 'Oporavak turizma je vrijednosni ⟦1⟧.', traziti: false }] }))

describe('popravak izvora iza provjere citata', () => {
  it('ublaži tvrdnju, ponovi provjeru nad izmijenjenim odlomkom i zapiše što je bilo', async () => {
    const session = await run(softened)
    const chapter = chapterOf(session)
    expect(chapter.text).toBe(DRAFT.replace(CLAIM, SOFT))
    expect(chapter).toMatchObject({ decision: 'pending', citations: { status: 'done', findings: [] } })
    expect(chapter.edited).toBeFalsy()
    const kinds = tasks().map((body) => body.task.kind).filter((kind) => kind === 'source_repair' || kind === 'citation_check')
    expect(kinds).toEqual(['citation_check', 'source_repair', 'citation_check'])
    // Potrošnja je u sesiji, pa preživi osvježavanje kad se sesija sprema; novo pisanje istog rada je ne vraća na nulu.
    expect(session.repairBudget).toEqual({ projectId: 'p-popravak', calls: 2, searches: 0 })
    const restored = JSON.parse(JSON.stringify(session)) as LiveSession
    expect(liveReducer(restored, { type: 'init', source: 'chat', tasks: [] }).repairBudget?.calls).toBe(2)
    expect(sourceRepairViews(session)).toMatchObject([{ title: 'Tvrdnja ublažena', before: CLAIM, after: SOFT, taskId: chapter.taskId }])
    expect(session.tasks.find((task) => task.id === chapter.taskId)?.activity).not.toBe('Popravljam izvore…')
  }, 10000)

  it('istek proračuna na popravku ostavlja tekst i nalaz, a pisanje ne ruši', async () => {
    const chapter = chapterOf(await run(() => json(402, { reason: 'budget' })))
    expect(chapter.text).toBe(DRAFT)
    expect(chapter.citations?.findings).toHaveLength(1)
    expect(chapter.sourceRepair).toMatchObject({ stoppedBy: 'proracun', repairs: [] })
  }, 10000)

  it('bez nalaza nema nijednog poziva popravka (negativna kontrola)', async () => {
    routeFetch(fetchMock, { draft: () => streamOf('Rečenica bez ikakve tvrdnje.') })
    const fixed = manuscript()
    const view = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, evidenceStore: createMemoryEvidenceStore() })))
    act(() => view.result.current.start())
    await waitFor(() => expect(view.result.current.session.phase).toBe('completed'), { timeout: 5000 })
    expect(tasks().some((body) => body.task.kind === 'source_repair')).toBe(false)
  }, 10000)

  it.each([
    ['da', true],
    ['ne', false],
  ])('ciljana pretraga ide postojećim rutama, a izvor ulazi u rad samo s potpisanom presudom "da" (%s)', async (ocjena, enters) => {
    const claim = 'Prihod po noćenju rastao je brže od dolazaka [TREBA IZVOR].'
    const found = { id: 'doi:10.1000/novi', title: 'Prihod po noćenju', authors: [{ family: 'Novak', given: 'Petra' }], year: 2022, doi: '10.1000/novi', provider: ['crossref'], abstract: 'Rad pokazuje da je prihod po noćenju rastao brže od dolazaka.', type: 'article' }
    const urls: string[] = []
    let round = 0
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      urls.push(String(url))
      const body = JSON.parse(String(init.body))
      if (String(url).endsWith('/discover')) return json(200, { candidates: [found], reserve: [], maybe: [], concepts: [], queries: [], warnings: [] })
      if (String(url).endsWith('/fetch')) return json(200, { results: [] })
      if (body.task.kind === 'source_screen') return screenStream(body, JSON.stringify({ ocjene: [{ id: found.id, ocjena, razlog: 'Izravno o prihodu.' }] }))
      if (body.task.kind === 'citation_check') return check([])
      round += 1
      const item = body.context.repairItems[0]
      const own = item.passages.indexOf(`sazetak|${found.id}`)
      return streamOf(JSON.stringify({ popravci: [round === 1 ? { id: 1, radnja: 'nista', odlomak: null, recenica: '', traziti: true } : { id: 1, radnja: 'podupire', odlomak: `P${own + 1}`, recenica: '', traziti: false }] }))
    })
    const work = manuscript()
    const text = `Uvodna rečenica najavljuje temu. ${claim} Završna rečenica zaokružuje misao.`
    const sectionId = work.sections[0].id
    let session: LiveSession = { source: 'chat', phase: 'running', activeTaskId: null, error: null, tasks: [{ id: 'c', kind: 'chapter', title: 'Uvod', status: 'needs_decision', sectionId }], chapters: { c: { taskId: 'c', sectionId, title: 'Uvod', text, decision: 'pending', citations: { status: 'done', findings: [{ id: 'f', quote: claim, problem: 'oznaka', note: 'Čeka izvor.', severity: 'vazno', origin: 'local', located: true }], counts: { total: 1, kriticno: 0, vazno: 1, sitno: 0, markers: 1 }, uncitedSources: [] } } } }
    const addSources = vi.fn(async () => true)
    const next = await repairChapterSources({
      manuscript: work, taskId: 'c', sectionId, plan: null, store: createMemoryEvidenceStore(), signal: new AbortController().signal, session: () => session, apply: (action) => { session = liveReducer(session, action) }, isBudgetError: () => false, addSources,
      style: { key: 'apa7', known: true, origin: 'struka', confirmed: false, footnotes: false, numeric: false, pages: 'navod' },
    })
    expect(urls.filter((url) => url.includes('/api/sources/')).map((url) => url.split('/').pop())).toEqual(enters ? ['discover', 'fetch'] : ['discover'])
    expect(addSources).toHaveBeenCalledTimes(enters ? 1 : 0)
    // Novi izvor ide na kraj popisa: ključevi postojećih izvora ostaju isti.
    expect(next.sources.map((source) => source.id)).toEqual(enters ? [work.sources[0].id, found.id] : [work.sources[0].id])
    expect(session.chapters.c.text).toBe(enters ? text.replace(' [TREBA IZVOR]', ' (Novak, 2022)') : text)
  })

  it('uređeno ili prihvaćeno poglavlje ne prima popravak', () => {
    const base: LiveSession = { source: 'chat', phase: 'running', activeTaskId: null, error: null, tasks: [{ id: 'c', kind: 'chapter', title: 'Uvod', status: 'needs_decision', sectionId: 's' }], chapters: { c: { taskId: 'c', sectionId: 's', title: 'Uvod', text: 'Staro.', decision: 'pending', citations: { status: 'done', findings: [], counts: { total: 0, kriticno: 0, vazno: 0, sitno: 0, markers: 0 }, uncitedSources: [] } } } }
    const action = { type: 'source_repair_done' as const, taskId: 'c', base: 'Staro.', text: 'Novo.', findings: [], uncitedSources: [], log: { repairs: [], open: [], calls: 1, searches: 0 } }
    expect(liveReducer(base, action).chapters.c.text).toBe('Novo.')
    expect(liveReducer(liveReducer(base, { type: 'edit', taskId: 'c', text: 'Moje.' }), action).chapters.c.text).toBe('Moje.')
    expect(liveReducer(liveReducer(base, { type: 'accept', taskId: 'c' }), action).chapters.c.text).toBe('Staro.')
  })
})
