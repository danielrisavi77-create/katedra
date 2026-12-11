import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePaperSpec } from '../../server/writing-engine/paper-spec'
import type { DiscoverOptions, DiscoverResult } from '../../server/sources/discover'
import type { SourceCandidate } from '../../server/sources/types'
import { createFileProvider } from './datoteke'
import { runDiscoveryStep } from './discovery'

const TOPIC = 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024.'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: TOPIC })
const MIN = spec.minSources.total
const testCase = { id: 'pop', topic: TOPIC, researchQuestion: 'Koliko je populizma?' }
const cand = (i: number): SourceCandidate => ({ id: `doi:10.1/${i}`, title: `Populism ${i}`, authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', doi: `10.1/${i}`, url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00Z' })
const many = (n: number) => Array.from({ length: n }, (_, i) => cand(i))
const result = (list: SourceCandidate[], queries: string[] = ['populizam politicari']): DiscoverResult => ({ candidates: list as DiscoverResult['candidates'], coverage: [], mix: { target: { primary: 0, peerReviewed: 0, books: 0, other: 0 }, actual: { primary: 0, peerReviewed: 0, books: 0, other: 0 }, shortfall: { primary: 0, peerReviewed: 0, books: 0, other: 0 } }, queries, filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, meetsMinSources: list.length >= MIN, warnings: [], retrievedAt: '', excluded: [] })

function setup() {
  const out = mkdtempSync(path.join(tmpdir(), 'dis-'))
  const provider = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
  const answer = (text: string) => { mkdirSync(path.join(out, 'odgovori', 'pop'), { recursive: true }); writeFileSync(path.join(out, 'odgovori', 'pop', 'upiti.txt'), text) }
  return { out, provider, answer }
}

describe('korak otkrivanja izvora u datoteke-nacinu', () => {
  it('bez odgovora "upiti" slucaj ceka; zahtjev ide ulozi checks (Haiku), s ogradenom temom i malom granicom izlaza', async () => {
    const { out, provider } = setup()
    let discovered = 0
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => { discovered += 1; return result(many(MIN)) } })
    expect(step).toMatchObject({ status: 'ceka', pending: ['upiti'] })
    expect(discovered).toBe(0)
    const req = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', 'upiti.json'), 'utf8'))
    expect(req).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5', maxOutputTokens: 300 })
    expect(req.messages[0].content).toContain('<<<PODACI: tema>>>')
    expect(req.system).not.toBe('S')
  })

  it('s odgovorom model upiti ide u otkrivanje kroz kuku expand, uz istrazivacko pitanje', async () => {
    const { provider, answer } = setup()
    answer('{"hr":["populizam izbori","populizam retorika"],"en":["Mudde populism"]}')
    let seen: DiscoverOptions | null = null
    let expanded: unknown = null
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async (o) => { seen = o; expanded = await o.expand?.({ topic: o.topic, seeds: [], max: 5 }); return result(many(MIN)) } })
    expect(step).toMatchObject({ status: 'gotovo', origin: 'registri' })
    expect(seen!.researchQuestion).toBe('Koliko je populizma?')
    expect(expanded).toEqual(['populizam izbori', 'Mudde populism', 'populizam retorika'])
    expect((step as { modelStep?: { role: string } }).modelStep).toMatchObject({ step: 'upiti', role: 'checks', model: 'claude-haiku-5-5' })
  })

  it('premalo izvora staje slucaj s jasnim razlogom, ne ide dalje u plan', async () => {
    const { provider, answer } = setup()
    answer('{"hr":[],"en":[]}')
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result(many(MIN - 1), ['q1', 'q2']) })
    expect(step.status).toBe('ceka')
    expect((step as { reason: string }).reason).toContain(`premalo izvora: ${MIN - 1} od najmanje ${MIN}`)
    expect((step as { reason: string }).reason).toContain('q1 | q2')
  })

  it('0 kandidata (izvorni kvar) takoder staje; pad otkrivanja daje razlog', async () => {
    const { provider, answer } = setup()
    answer('smece bez JSON-a')
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result([]) })).toMatchObject({ status: 'ceka' })
    const failed = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => { throw new Error('mreza') } })
    expect((failed as { reason: string }).reason).toContain('otkrivanje nije uspjelo: mreza')
  })

  it('dostavljeni i predmemorirani izvori: dovoljno prolazi, premalo staje ili se predmemorija zanemaruje', async () => {
    const { provider, answer } = setup()
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: many(MIN), cached: null })).toMatchObject({ status: 'gotovo', origin: 'dostavljeno' })
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: many(MIN - 1), cached: null })).toMatchObject({ status: 'ceka' })
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: many(MIN) })).toMatchObject({ status: 'gotovo', origin: 'predmemorija' })
    answer('{"hr":[],"en":[]}')
    let called = 0
    const stale = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: [], discover: async () => { called += 1; return result(many(MIN)) } })
    expect(called).toBe(1)
    expect(stale).toMatchObject({ status: 'gotovo', origin: 'registri' })
  })
})
