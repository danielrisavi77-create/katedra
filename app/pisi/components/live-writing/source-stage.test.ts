import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSourceRecord } from '../../../../lib/evidence/types'
import { createManuscript } from '../../../../lib/manuscript/model'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { candidateToManuscriptSource, foundSources, proposedConceptCache, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { runSourceStage, SCREEN_FAILED, serverRunEvidence } from './source-stage'
import { createSection } from '../../../../lib/manuscript/model'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../../../../lib/manuscript/server-autopilot'
import { screeningState, type SourceScreeningUpdate } from '../../../../lib/manuscript/source-verdict'
import { screenedSource, signedScreen } from '../../../../lib/server/sources/__fixtures__/signed-screen'

const c = (n: number): SourceCandidate => ({
  id: `doi:10.1000/t${n}`, title: `Izvor ${n}`, authors: [{ family: 'Horvat', given: 'Ana' }], year: 2020, venue: 'V', type: 'article', doi: `10.1000/t${n}`, url: null,
  oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 1, provider: ['crossref'], peerReviewed: true, retrievedAt: '',
})
const rec = (sourceId: string): EvidenceSourceRecord => ({
  sourceId, fileName: 'x.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 5, ingestedAt: '2026-12-11T00:00:00.000Z',
  passages: [{ id: 'a', sourceId, pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Tekst.', charStart: 0, charEnd: 6 }],
})

afterEach(() => { foundSources.resetForTests(); proposedConceptCache.resetForTests() })

/** Probir: model prihvaca svaki dani kandidat s razlogom (sirovi odgovor kao iz /api/chat). */
const screenAll = signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: 'da', razlog: 'teorijski okvir: tema rada' })) }))
const model = { proposeConcepts: async () => '{"pojmovi":[]}', screenSources: screenAll, updateSources: async () => true }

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
    const result = await runSourceStage({ manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, addSources: async () => true, evidenceStore, fetchImpl, ...model })
    expect(result.kind).toBe('ok')
    expect(fetched.sort()).toEqual(['10.1000/t1', '10.1000/t2', '10.1000/t3'])
    expect((await evidenceStore.list('p1')).map((r) => r.sourceId).sort()).toEqual(['doi:10.1000/t1', 'doi:10.1000/t2', 'doi:10.1000/t3'])
  })

  it('negative control: a source that already has stored passages is not fetched again', async () => {
    const { fetched, fetchImpl } = setup()
    const evidenceStore = createMemoryEvidenceStore()
    await evidenceStore.put('p1', rec('doi:10.1000/t1'))
    await runSourceStage({ manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, addSources: async () => true, evidenceStore, fetchImpl, ...model })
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
  const manuscript = { ...createManuscript({ projectId: 'p1', title: 'Turizam', workType: 'z' }), sources: [screenedSource(candidateToManuscriptSource(c(1)), 'Turizam')], sections }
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
    // Negativna kontrola: izvor bez presude probira za temu ne daje odlomke (Katedra ga ne koristi).
    expect(await serverRunEvidence(store, { ...manuscript, sources: [candidateToManuscriptSource(c(1))] }, null)).toEqual({})
    expect(await serverRunEvidence(store, { ...manuscript, title: 'Druga tema rada' }, null)).toEqual({})
  })

  it('poglavlje koje ne stane u granicu runa ide bez odlomaka, nikad s odrezanim dijelom', async () => {
    const store = createMemoryEvidenceStore()
    const text = 'Turizam u analizi donosi prihod.'
    await store.put('p1', record(text))
    // Granica za točno jedno poglavlje: prvo stane cijelo, drugo ne dobiva ništa (ne pola odlomka).
    const one = await serverRunEvidence(store, manuscript, null, new Set(), text.length)
    expect(one).toEqual({ 'sec-uvod': [expect.objectContaining({ text })] })
    expect(await serverRunEvidence(store, manuscript, null, new Set(), text.length - 1)).toEqual({})
    expect(SERVER_AUTOPILOT_EVIDENCE_CHARS).toBe(1_620_000)
  })
})


describe('probir modelom u koraku izvora (0 % nerelevantnih izvora)', () => {
  const fresh = createManuscript({ projectId: 'p2', title: 'Intergovernmentalizam i ZVSP', workType: 'z' })
  function discover(reserve: SourceCandidate[] = []) {
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      if (url === '/api/sources/discover') { bodies.push(body); return new Response(JSON.stringify({ candidates: [c(1), c(2), c(3)], reserve, concepts: ['intergovernmentalizam'], maybe: [], queries: [], warnings: [], minSources: 2 }), { status: 200 }) }
      return new Response(JSON.stringify({ results: [] }), { status: 200 })
    })
    return { bodies, fetchImpl: fetchImpl as unknown as typeof fetch }
  }
  const verdicts = (map: Record<string, string>) => signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: map[item.id] ?? 'da', razlog: 'teorijski okvir: intergovernmentalizam' })) }))
  const stage = (over: Partial<Parameters<typeof runSourceStage>[0]> & { fetchImpl: typeof fetch }) => {
    const added: string[] = []
    const result = runSourceStage({ manuscript: fresh, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
      addSources: async (sources) => { added.push(...sources.map((s) => s.id)); return true }, ...model, ...over })
    return { result, added }
  }

  it('u rad ulazi samo "da" s razlogom; "ne" i "mozda" ne ulaze, pricuva s "da" popunjava mjesto', async () => {
    const { fetchImpl } = discover([c(4)])
    const { result, added } = stage({ fetchImpl, screenSources: verdicts({ 'doi:10.1000/t2': 'ne', 'doi:10.1000/t3': 'mozda' }) })
    expect((await result).kind).toBe('ok')
    expect(added).toEqual(['doi:10.1000/t1', 'doi:10.1000/t4'])
    expect(foundSources.get('p2').maybe?.map((m) => m.id)).toContain('doi:10.1000/t3')
  })

  it('negativna kontrola: pad probira ili necitljiv odgovor znaci da nijedan izvor ne ulazi i autopilot staje', async () => {
    for (const screenSources of [async () => { throw new Error('502') }, signedScreen(async () => 'Svi izvori su relevantni.'), async () => ({ raw: '{"ocjene":[]}', frame: null })]) {
      const { fetchImpl } = discover()
      const { result, added } = stage({ fetchImpl, screenSources })
      expect(await result).toMatchObject({ kind: 'pause', message: SCREEN_FAILED })
      expect(added).toEqual([])
    }
  })

  it('pojmovi teme: jedan naplaceni prijedlog po projektu, temi i pitanju; idu u pretragu registara', async () => {
    const propose = vi.fn(async () => '{"pojmovi":[{"hr":"intergovernmentalizam","en":"intergovernmentalism","jak":true}]}')
    for (let i = 0; i < 2; i += 1) {
      const { fetchImpl, bodies } = discover()
      await stage({ fetchImpl, proposeConcepts: propose }).result
      expect(bodies[0].concepts).toEqual([{ hr: 'intergovernmentalizam', en: 'intergovernmentalism', strong: true }])
    }
    expect(propose).toHaveBeenCalledTimes(1)
  })

  it('pad prijedloga pojmova ne zaustavlja pretragu: vrijedi rjecnik, probir i dalje odlucuje', async () => {
    const { fetchImpl, bodies } = discover()
    const { result, added } = stage({ fetchImpl, proposeConcepts: async () => { throw new Error('503') } })
    const out = await result
    expect(out.kind).toBe('ok')
    expect(bodies[0].concepts).toBeUndefined()
    expect(added).toHaveLength(3)
    if (out.kind === 'ok') expect(out.note).toContain('rječnik struke')
  })
})

describe('nalazi pregleda PR-a 134', () => {
  const fresh = createManuscript({ projectId: 'p3', title: 'Intergovernmentalizam i ZVSP', workType: 'z' })
  function route(payload: Record<string, unknown>) {
    const fetched: string[] = []
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { dois?: string[] }
      if (url === '/api/sources/discover') return new Response(JSON.stringify({ queries: [], warnings: [], minSources: 2, concepts: ['intergovernmentalizam'], maybe: [], reserve: [], ...payload }), { status: 200 })
      fetched.push(...(body.dois ?? []))
      return new Response(JSON.stringify({ results: [] }), { status: 200 })
    })
    return { fetched, fetchImpl: fetchImpl as unknown as typeof fetch }
  }
  const verdicts = (map: Record<string, string>) => signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: map[item.id] ?? 'da', razlog: 'teorijski okvir: intergovernmentalizam' })) }))
  const run = (manuscript: typeof fresh, fetchImpl: typeof fetch, screenSources: Parameters<typeof runSourceStage>[0]['screenSources']) => runSourceStage({
    manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
    addSources: async () => true, updateSources: async () => true, fetchImpl, proposeConcepts: async () => '{"pojmovi":[]}', screenSources,
  })

  it('izvor koji je model odbio ("ne") ne vraca se na "mozda" iz popisa registra', async () => {
    // t4 je i u pricuvi i u found.maybe (relevantan bez glavnog pojma); model ga odbija.
    const { fetchImpl } = route({ candidates: [c(1), c(2)], reserve: [c(4)], maybe: [c(4), c(5)] })
    expect((await run(fresh, fetchImpl, verdicts({ 'doi:10.1000/t4': 'ne' }))).kind).toBe('ok')
    const maybe = foundSources.get('p3').maybe?.map((m) => m.id) ?? []
    expect(maybe).not.toContain('doi:10.1000/t4')
    // Negativna kontrola: neodbijeni izvor iz popisa registra ostaje na "mozda".
    expect(maybe).toContain('doi:10.1000/t5')
  })

  it('izvor iz pricuve koji je raniji pokusaj spremio dobiva ponovni dohvat punog teksta', async () => {
    const earlier = { ...fresh, sources: [candidateToManuscriptSource(c(2))] }
    const { fetched, fetchImpl } = route({ candidates: [c(1)], reserve: [c(2)] })
    expect((await run(earlier, fetchImpl, verdicts({}))).kind).toBe('ok')
    expect(fetched.sort()).toEqual(['10.1000/t1', '10.1000/t2'])
    // Negativna kontrola: izvor iz pricuve koji nije u radu (model ga nije pustio) se ne dohvaca.
    const second = route({ candidates: [c(1), c(3)], reserve: [c(6)] })
    foundSources.resetForTests()
    await run(fresh, second.fetchImpl, verdicts({ 'doi:10.1000/t6': 'ne' }))
    expect(second.fetched).not.toContain('10.1000/t6')
  })
})

describe('stari rukopisi: probir izvora u radu prije plana (zahtjev vlasnika 3)', () => {
  const title = 'Intergovernmentalizam i ZVSP'
  const old = {
    ...createManuscript({ projectId: 'p4', title, workType: 'z' }),
    sources: [
      candidateToManuscriptSource(c(1)),
      candidateToManuscriptSource({ ...c(2), title: 'Monetarna politika ESB-a' }),
      { id: 'source-moj', title: 'Moje bilješke o kuhanju', origin: 'student' as const, verified: false },
      candidateToManuscriptSource({ ...c(3), title: 'Neocijenjen rad' }),
    ],
  }
  const answer = signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).filter((item) => item.id !== 'doi:10.1000/t3').map((item) => ({
    id: item.id,
    ocjena: item.id === 'doi:10.1000/t1' ? 'da' : 'ne',
    razlog: item.id === 'doi:10.1000/t1' ? 'teorijski okvir: intergovernmentalizam' : 'tema nije vanjska politika EU',
  })) }))
  const noDiscover = vi.fn(async () => new Response(JSON.stringify({ candidates: [], reserve: [], concepts: [], maybe: [], queries: [], warnings: [], minSources: 1 }), { status: 200 })) as unknown as typeof fetch

  it('izvor iz registra s "ne" izlazi iz rada uz imenovano objašnjenje; studentov ostaje blokiran; "da" ostaje', async () => {
    const updates: SourceScreeningUpdate[] = []
    const calls: SourceScreenSnapshot[] = []
    const result = await runSourceStage({
      manuscript: old, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
      addSources: async () => true, updateSources: async (update) => { updates.push(update); return true }, fetchImpl: noDiscover,
      proposeConcepts: async () => '{"pojmovi":[]}', screenSources: async (snapshot) => { calls.push(snapshot); return answer(snapshot) },
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // Jedan naplaćen poziv za sve neprovjerene izvore; tema je naslov rada, porijeklo studentova izvora ide u potpis.
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ topic: title })
    expect(calls[0].candidates?.find((item) => item.id === 'source-moj')).toMatchObject({ origin: 'student' })
    expect(updates).toEqual([expect.objectContaining({ remove: ['doi:10.1000/t2'] })])
    expect(Object.keys(updates[0].screenings).sort()).toEqual(['doi:10.1000/t1', 'source-moj'])
    expect(result.manuscript.sources.map((s) => s.id)).toEqual(['doi:10.1000/t1', 'source-moj', 'doi:10.1000/t3'])
    expect(result.manuscript.sources.map((s) => screeningState(s, title))).toEqual(['admitted', 'blocked', 'unscreened'])
    // Nikad tiho: bilješka imenuje uklonjeni i blokirani izvor s razlogom i neocijenjeni broj.
    expect(result.note).toContain('„Monetarna politika ESB-a" (tema nije vanjska politika EU)')
    expect(result.note).toContain('„Moje bilješke o kuhanju"')
    expect(result.note).toContain('1 izvor nije ocijenjen')
  })

  it('negativna kontrola: pad probira ne uklanja ništa, izvori ostaju neprovjereni i korak staje s objašnjenjem', async () => {
    const updates: SourceScreeningUpdate[] = []
    const result = await runSourceStage({
      manuscript: old, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
      addSources: async () => true, updateSources: async (update) => { updates.push(update); return true }, fetchImpl: noDiscover,
      proposeConcepts: async () => '{"pojmovi":[]}', screenSources: async () => { throw new Error('502') },
    })
    expect(result.kind).toBe('pause')
    expect(updates).toEqual([])
    if (result.kind === 'pause') expect(result.message).toContain('neprovjereni izvori ne koriste')
  })

  it('prekid tijekom drugog poziva sprema presude prvog, već plaćenog poziva (nalaz pregleda PR-a 137)', async () => {
    const many = { ...old, sources: Array.from({ length: 41 }, (_, i) => candidateToManuscriptSource({ ...c(100 + i), title: `Intergovernmentalizam ${i}` })) }
    const controller = new AbortController()
    const updates: SourceScreeningUpdate[] = []
    let calls = 0
    const screenAllDa = signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: 'da', razlog: 'teorijski okvir: intergovernmentalizam' })) }))
    const result = await runSourceStage({
      manuscript: many, plan: null, signal: controller.signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
      addSources: async () => true, updateSources: async (update) => { updates.push(update); return true }, fetchImpl: noDiscover,
      proposeConcepts: async () => '{"pojmovi":[]}',
      screenSources: async (snapshot) => {
        calls += 1
        if (calls === 2) { controller.abort(); throw new DOMException('aborted', 'AbortError') }
        return screenAllDa(snapshot)
      },
    })
    expect(result.kind).toBe('aborted')
    expect(calls).toBe(2)
    expect(updates).toHaveLength(1)
    expect(Object.keys(updates[0].screenings)).toHaveLength(40)
  })

  it('izvori s valjanom presudom za istu temu se ne naplaćuju ponovno; promjena naslova traži novi probir', async () => {
    const screened = { ...old, sources: [screenedSource(candidateToManuscriptSource(c(1)), title)] }
    const calls: SourceScreenSnapshot[] = []
    const stageFor = (manuscript: typeof screened) => runSourceStage({
      manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(),
      addSources: async () => true, updateSources: async () => true, fetchImpl: noDiscover,
      proposeConcepts: async () => '{"pojmovi":[]}', screenSources: async (snapshot) => { calls.push(snapshot); return answer(snapshot) },
    })
    expect((await stageFor(screened)).kind).toBe('ok')
    expect(calls).toHaveLength(0)
    await stageFor({ ...screened, title: 'Migracije i tržište rada' })
    expect(calls).toHaveLength(1)
  })
})

describe('probir za rad koji traži više od 40 izvora', () => {
  const manuscript = createManuscript({ projectId: 'p1', title: 'Rehabilitacija nakon moždanog udara', workType: 'p' })
  const run = async (count: number, minSources: number, fail = 99) => {
    const sizes: number[] = []
    const fetchImpl = vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/sources/discover'
      ? { candidates: Array.from({ length: count }, (_, index) => c(index + 1)), queries: [], warnings: [], minSources }
      : { results: [] }), { status: 200 }))
    let added = 0
    const result = await runSourceStage({
      manuscript, plan: null, signal: new AbortController().signal, graceMs: 0, setActivity: () => {}, evidenceStore: createMemoryEvidenceStore(), fetchImpl: fetchImpl as unknown as typeof fetch, ...model,
      addSources: async (sources) => { added = sources.length; return true },
      screenSources: async (snapshot) => {
        sizes.push(snapshot.candidates?.length ?? 0)
        if (sizes.length === fail) throw new Error('pad')
        return screenAll(snapshot)
      },
    })
    return { result, sizes, added }
  }

  it('nastavlja probir dok minimum nije dosegnut', async () => {
    const { result, sizes, added } = await run(47, 45)
    expect(sizes).toEqual([40, 7])
    expect(added).toBe(47)
    expect(result.kind).toBe('ok')
  })

  it('negativna kontrola: kad je 40 dovoljno, drugi naplaćeni probir se ne šalje', async () => {
    expect((await run(47, 30)).sizes).toEqual([40])
  })

  it('pad drugog probira čuva prihvaćene izvore i pošteno javlja manjak', async () => {
    const { result, added } = await run(47, 45, 2)
    expect(added).toBe(40)
    expect(result).toMatchObject({ kind: 'pause', message: expect.stringContaining('Imam 40 od najmanje 45') })
  })
})
