// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSourceRecord } from '../../../../lib/evidence/types'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { FoundSourcesPanel } from '../sources/found-sources-panel'
import { json, kindOfTask, screenStream, streamOf, TEST_SOURCE, useApprovedPlan, type TaskBody } from './test-fetch'
import { useChatLiveWriting } from './use-chat-live-writing'

const PLAN = `<!-- PLAN:JSON -->{"thesis":"Turizam raste.","question":"Koliko turizam donosi prihoda?","perspectives":[{"label":"A","position":"a","why":"zašto a"},{"label":"B","position":"b","why":"zašto b"}],"chapters":[
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi o prihodu od turizma.","subchapters":[{"title":"Prihod","words":1200,"content":"Prihod od turizma.","sources":["I1"],"additionalSources":["[D] studija prihoda"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`

const fixed: ManuscriptV1 = createManuscript({ projectId: 'p1', title: 'Turizam i prihod', workType: 'z' })
const fetchMock = vi.fn()
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); foundSources.resetForTests() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function candidate(n: number): SourceCandidate {
  return {
    id: `doi:10.1000/t${n}`, title: `Turizam i prihod ${n}`, authors: [{ family: 'Horvat', given: 'Ana' }], year: 2020, venue: 'Acta Turistica', type: 'article',
    doi: `10.1000/t${n}`, url: null, oaPdfUrl: n === 1 ? 'https://example.org/t1.pdf' : null, abstract: `Sažetak ${n}.`, language: 'hr', citedBy: 3,
    provider: ['crossref'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00.000Z',
  }
}

const PASSAGE = 'Prihod od turizma u Hrvatskoj čini gotovo petinu BDP-a, a analiza pokazuje rast prihoda nakon 2015.'
const record: EvidenceSourceRecord = {
  sourceId: 'src_server', fileName: 'x.pdf', pageCount: 12, pageKind: 'printed', hints: {}, textChars: PASSAGE.length, ingestedAt: '2026-12-11T00:00:00.000Z',
  passages: [{ id: 'p1', sourceId: 'src_server', pageLabel: '7', pageKind: 'printed', passage: 2, text: PASSAGE, charStart: 0, charEnd: PASSAGE.length }],
}

type Sent = { url: string; body: Record<string, unknown> }

/** Probir: zadano model prihvaca svakog kandidata s razlogom; `screen` zadaje ocjenu po id-u (ili 'error'). */
function screenAnswer(task: TaskBody, screen?: Record<string, 'da' | 'mozda' | 'ne'>): string {
  const items = ((task.context.sourceScreen as { candidates?: Array<{ id: string }> } | undefined)?.candidates ?? [])
  return JSON.stringify({ ocjene: items.map((item) => ({ id: item.id, ocjena: screen?.[item.id] ?? 'da', razlog: 'analiza: prihod od turizma' })) })
}

function route(options: { candidates?: SourceCandidate[]; reserve?: SourceCandidate[]; minSources?: number; discoverStatus?: number; plan?: string; screen?: Record<string, 'da' | 'mozda' | 'ne'>; screenStatus?: number } = {}) {
  const sent: Sent[] = []
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    sent.push({ url, body })
    if (url === '/api/sources/discover') {
      if (options.discoverStatus) return json(options.discoverStatus, { error: 'Pretraga izvora trenutno nije dostupna.' })
      return json(200, { candidates: options.candidates ?? [candidate(1), candidate(2), candidate(3)], reserve: options.reserve ?? [], concepts: ['turizam'], queries: ['turizam prihod'], warnings: [], minSources: options.minSources ?? 2, projectId: 'p1' })
    }
    if (url === '/api/sources/fetch') {
      const dois = body.dois as string[]
      return json(200, { projectId: 'p1', results: dois.map((doi) => (doi === '10.1000/t1' ? { doi, ok: true, record } : { doi, ok: false, code: 'not_open_access' })) })
    }
    const task = body as unknown as TaskBody
    if (task.task.kind === 'source_concepts') return streamOf('{"pojmovi":[]}')
    if (task.task.kind === 'source_screen') return options.screenStatus ? json(options.screenStatus, { error: 'Ova AI mogućnost nije otključana za ovaj projekt.', reason: 'pass_required' }) : screenStream(task, screenAnswer(task, options.screen))
    const kind = kindOfTask(task.task.kind)
    if (kind === 'plan') return streamOf(options.plan ?? PLAN)
    if (kind === 'check') return streamOf('<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->')
    if (kind === 'audit') return streamOf('<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->')
    return streamOf('Tekst.')
  })
  return sent
}

const drafts = (sent: Sent[]) => sent.filter((call) => call.url.startsWith('/api/chat') && (call.body.task as { kind: string }).kind === 'chapter_draft').map((call) => call.body as unknown as TaskBody)

function hook(extra: { onAddSources?: (sources: ManuscriptSourceV1[], projectId: string) => Promise<boolean>; sourceGraceMs?: number } = {}) {
  const added: ManuscriptSourceV1[][] = []
  const evidenceStore = createMemoryEvidenceStore()
  const rendered = renderHook(() => useApprovedPlan(useChatLiveWriting({
    sourceGraceMs: extra.sourceGraceMs ?? 0, manuscript: fixed, signedIn: true, sourceDiscovery: true, evidenceStore,
    onAccept: async () => true, onApplyPlan: async () => true,
    onAddSources: extra.onAddSources ?? (async (sources) => { added.push(sources); return true }),
  })))
  return { ...rendered, added, evidenceStore }
}

describe('autopilot source stage', () => {
  it('adds registry sources before the plan, reads open full text and sends passages as evidence to chapter drafts', async () => {
    const sent = route()
    const { result, added, evidenceStore } = hook()
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })

    // Izvori prije plana: pretraga ide iz naslova rada (plana jos nema), a plan vidi otkrivene izvore.
    const discover = sent.find((call) => call.url === '/api/sources/discover')
    expect(discover?.body).toMatchObject({ projectId: 'p1', topic: 'Turizam i prihod', workType: 'z' })
    expect(discover?.body).not.toHaveProperty('researchQuestion')
    const planCall = sent.findIndex((call) => (call.body as { task?: { kind?: string } }).task?.kind === 'plan')
    expect(planCall).toBeGreaterThan(sent.findIndex((call) => call.url === '/api/sources/fetch'))
    const planManuscript = (sent[planCall].body as { context: { manuscript: { sources: Array<{ id: string }> } } }).context.manuscript
    expect(planManuscript.sources.map((source) => source.id)).toEqual(['doi:10.1000/t1', 'doi:10.1000/t2', 'doi:10.1000/t3'])
    expect(added).toHaveLength(1)
    expect(added[0].map((source) => source.id)).toEqual(['doi:10.1000/t1', 'doi:10.1000/t2', 'doi:10.1000/t3'])
    expect(added[0][0]).toMatchObject({ origin: 'registry', venue: 'Acta Turistica', type: 'article', abstract: 'Sažetak 1.', verified: false })
    // Puni tekst: samo DOI, nikad adresa koju bira klijent; odlomci spremljeni pod id-om izvora iz rada.
    const fetchCalls = sent.filter((call) => call.url === '/api/sources/fetch')
    expect(fetchCalls.flatMap((call) => call.body.dois as string[])).toEqual(['10.1000/t1', '10.1000/t2', '10.1000/t3'])
    expect(JSON.stringify(fetchCalls)).not.toContain('example.org')
    expect((await evidenceStore.list('p1')).map((r) => r.sourceId)).toEqual(['doi:10.1000/t1'])

    const sourcesTask = result.current.session.tasks.find((task) => task.kind === 'sources')
    expect(sourcesTask?.status).toBe('done')
    expect(sourcesTask?.activity).toContain('Puni tekst pročitan za 1 od 3')

    const analysis = drafts(sent).find((draft) => draft.context.manuscript.sections.find((section) => section.id === draft.task.sectionId)?.title.includes('Analiza'))
    expect(analysis?.context.evidence).toEqual([{ sourceId: 'doi:10.1000/t1', pageLabel: '7', pageKind: 'printed', passage: 2, text: PASSAGE }])
    expect((analysis?.context.manuscript as unknown as { sources: Array<{ id: string; origin?: string }> }).sources.map((source) => source.origin)).toEqual(['registry', 'registry', 'registry'])
  }, 15000)

  it('pauses with a clear message and never writes when there are fewer sources than the minimum', async () => {
    const sent = route({ candidates: [candidate(1)], minSources: 15 })
    const { result } = hook()
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.kind === 'sources')?.status).toBe('error'), { timeout: 8000 })
    expect(result.current.session.error?.message).toContain('1 od najmanje 15')
    expect(drafts(sent)).toHaveLength(0)
  }, 15000)

  it('never writes with zero sources, also when the search fails', async () => {
    const sent = route({ discoverStatus: 502 })
    const { result, added } = hook()
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.kind === 'sources')?.status).toBe('error'), { timeout: 8000 })
    expect(result.current.session.error?.message).toContain('Nema nijednog izvora')
    expect(added).toHaveLength(0)
    expect(drafts(sent)).toHaveLength(0)
  }, 15000)

  it('model screening decides: a source the model rejects never enters the work, and the screening request carries only registry data', async () => {
    const sent = route({ screen: { 'doi:10.1000/t2': 'ne' } })
    const { result, added } = hook()
    act(() => result.current.start())
    await waitFor(() => expect(added.length).toBeGreaterThan(0), { timeout: 8000 })
    expect(added[0].map((source) => source.id)).toEqual(['doi:10.1000/t1', 'doi:10.1000/t3'])
    const screenCall = sent.find((call) => call.url.startsWith('/api/chat') && (call.body.task as { kind: string }).kind === 'source_screen')
    const data = (screenCall?.body.context as { sourceScreen?: { candidates?: Array<Record<string, unknown>> } }).sourceScreen
    expect(data?.candidates?.map((item) => item.id)).toEqual(['doi:10.1000/t1', 'doi:10.1000/t2', 'doi:10.1000/t3'])
    expect(Object.keys(data?.candidates?.[0] ?? {}).sort()).toEqual(['abstract', 'authors', 'citedBy', 'doi', 'id', 'language', 'title', 'type', 'venue', 'year'])
    expect(data?.candidates?.[0]).toMatchObject({ authors: 'Horvat', venue: 'Acta Turistica', type: 'article', doi: true })
    act(() => result.current.stop())
  }, 15000)

  it('negative control: screening refused for billing stops the run with the pass offer and adds no source', async () => {
    const sent = route({ screenStatus: 402 })
    const onNeedPass = vi.fn()
    const added: ManuscriptSourceV1[][] = []
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({
      sourceGraceMs: 0, manuscript: fixed, signedIn: true, sourceDiscovery: true, evidenceStore: createMemoryEvidenceStore(), onNeedPass,
      onAccept: async () => true, onApplyPlan: async () => true, onAddSources: async (sources) => { added.push(sources); return true },
    })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.kind === 'sources')?.status).toBe('error'), { timeout: 8000 })
    expect(onNeedPass).toHaveBeenCalled()
    expect(added).toHaveLength(0)
    expect(drafts(sent)).toHaveLength(0)
  }, 15000)

  it('a source the student removes in the review window stays out of the work and its passages never reach the model', async () => {
    // Analiza imenuje samo I3, a nakon uklanjanja ostaju dva izvora: dio nema građe iako je plan bio odobren s izvorom.
    const sent = route({ plan: PLAN.replace('"sources":["I1"]', '"sources":["I3"]') })
    const { result, added } = hook({ sourceGraceMs: 60_000 })
    act(() => result.current.start())
    await waitFor(() => expect(foundSources.get('p1').phase).toBe('review'), { timeout: 8000 })
    render(<FoundSourcesPanel manuscript={fixed} variant="studio" />)
    fireEvent.click(screen.getByRole('button', { name: 'Ukloni izvor Turizam i prihod 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Nastavi s ovim izvorima' }))
    // Bez odlomaka i bez izvora imenovanih u planu analiza nema građe: staje prije pisanja (treba autora), a uvod se piše.
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.title.includes('Analiza'))?.status).toBe('error'), { timeout: 8000 })
    expect(result.current.session.error?.message).toContain('Treba autora')
    expect(added[0].map((source) => source.id)).toEqual(['doi:10.1000/t2', 'doi:10.1000/t3'])
    expect(sent.filter((call) => call.url === '/api/sources/fetch').flatMap((call) => call.body.dois as string[])).not.toContain('10.1000/t1')
    expect(drafts(sent).length).toBeGreaterThan(0)
    expect(drafts(sent).every((draft) => !draft.context.evidence)).toBe(true)
  }, 15000)

  it('negative control: without sourceDiscovery the stage only reads the list (no registry calls)', async () => {
    // Studentov izvor sa sažetkom, planiran za analizu (I1): bez ikakve građe tijelo rada ne bi se pisalo.
    const sent = route()
    const own = { ...fixed, sources: [TEST_SOURCE] }
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: own, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(sent.some((call) => call.url.startsWith('/api/sources'))).toBe(false)
  }, 15000)
})
