// Korak izvora s web pretragom modelom: pogoci idu ruti otkrivanja (koja ih potvrduje u registrima), a u rad ulaze samo
// kroz isti probir modelom kao kandidati registara (pravilo vlasnika: 0 % nerelevantnih izvora). Pad web pretrage nije
// kraj koraka: registri traze sami.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources, proposedConceptCache, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { WEB_SEARCH_FAILED_NOTE, type WebHit } from '../../../../lib/manuscript/source-web'
import type { ManuscriptSourceV1 } from '../../../../lib/manuscript/types'
import { signedScreen } from '../../../../lib/server/sources/__fixtures__/signed-screen'
import { runSourceStage } from './source-stage'

afterEach(() => { foundSources.resetForTests(); proposedConceptCache.resetForTests() })

const TOPIC = 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike EU'
const webHit: WebHit = { url: 'https://hrcak.srce.hr/clanak/312345', title: 'Intergovernmentalizam i ZVSP', authors: ['Špehar, Hrvoje'], year: 2021, venue: 'Politička misao', doi: null, language: 'hr', type: 'clanak', why: 'teorijski okvir' }
const cand = (id: string, title: string, provider: SourceCandidate['provider']): SourceCandidate => ({
  id, title, authors: [{ family: 'Horvat', given: 'Ana' }], year: 2021, venue: 'V', type: 'article', doi: null, url: null, oaPdfUrl: null, abstract: null,
  language: 'hr', citedBy: 0, provider, peerReviewed: true, retrievedAt: '',
})
const fromWeb = cand('hrcak:312345', 'Intergovernmentalizam i ZVSP', ['web', 'hrcak'])
const fromRegistry = cand('openalex:W1', 'Member states in CFSP', ['openalex'])

function setup(searchWeb?: (s: SourceScreenSnapshot) => Promise<string>, screen?: (s: SourceScreenSnapshot) => Promise<string>) {
  const discoverBodies: Array<Record<string, unknown>> = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    if (url === '/api/sources/discover') {
      discoverBodies.push(body)
      const web = Array.isArray(body.web) && body.web.length
      return new Response(JSON.stringify({ candidates: web ? [fromWeb, fromRegistry] : [fromRegistry], reserve: [], maybe: [], concepts: ['intergovernmentalizam'], queries: [], warnings: [], minSources: 1 }), { status: 200 })
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200 })
  }) as unknown as typeof fetch
  const added: ManuscriptSourceV1[] = []
  const screened: SourceScreenSnapshot[] = []
  const run = () => runSourceStage({
    manuscript: createManuscript({ projectId: 'p-web', title: TOPIC, workType: 'd' }), plan: null, signal: new AbortController().signal, graceMs: 0,
    setActivity: () => {}, addSources: async (sources) => { added.push(...sources); return true }, evidenceStore: createMemoryEvidenceStore(), fetchImpl,
    proposeConcepts: async () => '{"pojmovi":[]}',
    screenSources: async (s) => { screened.push(s); return signedScreen(screen ?? (async () => JSON.stringify({ ocjene: (s.candidates ?? []).map((c) => ({ id: c.id, ocjena: 'da', razlog: 'teorijski okvir: tema rada' })) })))(s) },
    ...(searchWeb ? { searchWeb } : {}),
  })
  return { run, discoverBodies, added, screened }
}

const webAnswer = async () => JSON.stringify({ hits: [webHit], rejected: 1, searches: 2, queries: ['intergovernmentalizam site:hrcak.srce.hr'] })

describe('korak izvora s web pretragom', () => {
  it('salje provjerene pogotke ruti otkrivanja, a web izvor ulazi u rad tek nakon "da" probira', async () => {
    const { run, discoverBodies, added, screened } = setup(webAnswer)
    const result = await run()
    expect(result.kind).toBe('ok')
    expect(discoverBodies[0].web).toEqual([webHit])
    expect(screened[0].candidates?.map((c) => c.id)).toContain('hrcak:312345')
    expect(added.map((s) => s.id)).toContain('hrcak:312345')
    if (result.kind === 'ok') expect(result.note).toContain('Web pretraga: 1 pogodak iz 2 pretrage')
  })

  it('probir je i dalje obvezan: "ne" za web izvor znaci da ne ulazi u rad', async () => {
    const reject = async (s: SourceScreenSnapshot) => JSON.stringify({ ocjene: (s.candidates ?? []).map((c) => ({ id: c.id, ocjena: c.id === 'hrcak:312345' ? 'ne' : 'da', razlog: 'teorijski okvir: tema rada' })) })
    const { run, added } = setup(webAnswer, reject)
    await run()
    expect(added.map((s) => s.id)).not.toContain('hrcak:312345')
    expect(added.map((s) => s.id)).toContain('openalex:W1')
  })

  it('pad probira: nijedan izvor (ni web) ne ulazi u rad', async () => {
    const { run, added } = setup(webAnswer, async () => { throw new Error('402') })
    const result = await run()
    expect(result.kind).toBe('pause')
    expect(added).toEqual([])
  })

  it('pad web pretrage: registri traze sami, student vidi napomenu (pricuvni put)', async () => {
    const { run, discoverBodies, added } = setup(async () => { throw new Error('503') })
    const result = await run()
    expect(discoverBodies[0]).not.toHaveProperty('web')
    expect(added.map((s) => s.id)).toEqual(['openalex:W1'])
    if (result.kind === 'ok') expect(result.note).toContain(WEB_SEARCH_FAILED_NOTE)
  })

  it('negativna kontrola: bez koraka web pretrage tijelo nema pogodaka i web izvora nema', async () => {
    const { run, discoverBodies, added } = setup()
    await run()
    expect(discoverBodies[0]).not.toHaveProperty('web')
    expect(added.map((s) => s.id)).not.toContain('hrcak:312345')
  })
})
