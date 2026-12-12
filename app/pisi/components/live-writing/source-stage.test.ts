import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSourceRecord } from '../../../../lib/evidence/types'
import { createManuscript } from '../../../../lib/manuscript/model'
import { candidateToManuscriptSource, foundSources, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { runSourceStage, serverRunEvidence } from './source-stage'
import { createSection } from '../../../../lib/manuscript/model'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../../../../lib/manuscript/server-autopilot'

const c = (n: number): SourceCandidate => ({
  id: `doi:10.1000/t${n}`, title: `Izvor ${n}`, authors: [{ family: 'Horvat', given: 'Ana' }], year: 2020, venue: 'V', type: 'article', doi: `10.1000/t${n}`, url: null,
  oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 1, provider: ['openalex'], peerReviewed: true, retrievedAt: '',
})
const rec = (sourceId: string): EvidenceSourceRecord => ({
  sourceId, fileName: 'x.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 5, ingestedAt: '2026-12-11T00:00:00.000Z',
  passages: [{ id: 'a', sourceId, pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Tekst.', charStart: 0, charEnd: 6 }],
})

afterEach(() => foundSources.resetForTests())

function setup() {
  const fetched: string[] = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { dois?: string[] }
    if (url === '/api/sources/discover') return new Response(JSON.stringify({ candidates: [c(1), c(2), c(3)], queries: [], warnings: [], minSources: 2 }), { status: 200 })
    fetched.push(...(body.dois ?? []))
    return new Response(JSON.stringify({ results: (body.dois ?? []).map((doi) => ({ doi, ok: true, record: rec('src') })) }), { status: 200 })
  })
  return { fetched, fetchImpl: fetchImpl as unknown as typeof fetch }
}

describe('source stage on a retry', () => {
  // Raniji pokušaj je spremio izvor 1 pa stao (premalo izvora) prije dohvata punog teksta.
  const manuscript = { ...createManuscript({ projectId: 'p1', title: 'Tema rada', workType: 'z' }), sources: [candidateToManuscriptSource(c(1))] }

  it('fetches full text also for sources saved by an earlier attempt', async () => {
    const { fetched, fetchImpl } = setup()
    const evidenceStore = createMemoryEvidenceStore()
    const result = await runSourceStage({ manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, addSources: async () => true, evidenceStore, fetchImpl })
    expect(result.kind).toBe('ok')
    expect(fetched.sort()).toEqual(['10.1000/t1', '10.1000/t2', '10.1000/t3'])
    expect((await evidenceStore.list('p1')).map((r) => r.sourceId).sort()).toEqual(['doi:10.1000/t1', 'doi:10.1000/t2', 'doi:10.1000/t3'])
  })

  it('negative control: a source that already has stored passages is not fetched again', async () => {
    const { fetched, fetchImpl } = setup()
    const evidenceStore = createMemoryEvidenceStore()
    await evidenceStore.put('p1', rec('doi:10.1000/t1'))
    await runSourceStage({ manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, addSources: async () => true, evidenceStore, fetchImpl })
    expect(fetched.sort()).toEqual(['10.1000/t2', '10.1000/t3'])
  })
})

describe('odlomci za pisanje na serveru', () => {
  const sourceId = 'doi:10.1000/t1'
  const sections = [
    { ...createSection({ title: '1. Uvod', kind: 'chapter', order: 1 }), id: 'sec-uvod' },
    { ...createSection({ title: '2. Analiza turizma', kind: 'chapter', order: 2 }), id: 'sec-analiza' },
    { ...createSection({ title: 'Sažetak', kind: 'frontmatter', order: 0 }), id: 'sec-sazetak' },
  ]
  const manuscript = { ...createManuscript({ projectId: 'p1', title: 'Turizam', workType: 'z' }), sources: [candidateToManuscriptSource(c(1))], sections }
  const record = (text: string): EvidenceSourceRecord => ({ ...rec(sourceId), passages: [{ id: 'a', sourceId, pageLabel: '3', pageKind: 'printed', passage: 1, text, charStart: 0, charEnd: text.length }] })

  it('daje isti izbor kao poglavlje u pregledniku za svako poglavlje koje run piše, bez sažetka i preskočenih', async () => {
    const store = createMemoryEvidenceStore()
    await store.put('p1', record('Turizam u analizi donosi prihod.'))
    const all = await serverRunEvidence(store, manuscript, null)
    expect(Object.keys(all)).toEqual(['sec-uvod', 'sec-analiza'])
    expect(all['sec-analiza'][0]).toMatchObject({ sourceId, text: 'Turizam u analizi donosi prihod.' })
    expect(Object.keys(await serverRunEvidence(store, manuscript, null, new Set(['sec-uvod'])))).toEqual(['sec-analiza'])
    // Negativna kontrola: bez spremljenog punog teksta nema odlomaka ni ključa.
    expect(await serverRunEvidence(createMemoryEvidenceStore(), manuscript, null)).toEqual({})
  })

  it('poglavlje koje ne stane u granicu runa ide bez odlomaka, nikad s odrezanim dijelom', async () => {
    const store = createMemoryEvidenceStore()
    const text = 'Turizam u analizi donosi prihod.'
    await store.put('p1', record(text))
    // Granica za točno jedno poglavlje: prvo stane cijelo, drugo ne dobiva ništa (ne pola odlomka).
    const one = await serverRunEvidence(store, manuscript, null, new Set(), text.length)
    expect(one).toEqual({ 'sec-uvod': [expect.objectContaining({ text })] })
    expect(await serverRunEvidence(store, manuscript, null, new Set(), text.length - 1)).toEqual({})
    expect(SERVER_AUTOPILOT_EVIDENCE_CHARS).toBe(1_080_000)
  })
})

