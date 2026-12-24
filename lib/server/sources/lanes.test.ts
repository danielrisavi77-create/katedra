// @vitest-environment node
// Rok aplikacije (40 s): spori registar ne drži ostale, preskočeno je zapisano, a najvrjedniji izvori stižu do probira.
import { describe, expect, it } from 'vitest'

import { screenSnapshot } from '../../manuscript/source-discovery'
import { discoverSources, screenReserve, type RankedSource } from './discover'
import { createHttpClient, createThrottleState, withHardDeadline } from './http'
import { incompleteWarning, LATE_NOTE, runLanes, type PlannedQuery } from './lanes'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { fakeFetch } from './testing'
import type { ProviderId } from './types'

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const query = (connector: ProviderId, name: string, priority: number, run: () => Promise<void>): PlannedQuery => ({ row: { database: connector, connector, query: name, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }, priority, candidates: [], run: async () => { await run(); return { candidates: [] } } })

describe('trake registara', () => {
  it('OpenAlex završi i kad Crossref kasni; upit koji ne stigne na red zapisan je kao preskočen', async () => {
    const done: string[] = []
    const plan = [query('crossref', 'c2', 2, async () => { done.push('c2') }), query('crossref', 'c1', 1, async () => { await wait(60); done.push('c1') }), query('openalex', 'o1', 1, async () => { done.push('o1') })]
    await runLanes(plan, { env: {}, closesAt: Date.now() + 25 })
    expect(done).toEqual(['o1', 'c1'])
    expect(plan[0].row).toMatchObject({ status: 'skipped', note: LATE_NOTE })
    expect(incompleteWarning(plan.map((p) => p.row))).toContain('1 od 3 upita nije poslano (crossref: 1)')
  })
  it('negativna kontrola: bez roka ništa nije preskočeno i nema upozorenja', async () => {
    const plan = [query('crossref', 'c1', 1, () => wait(5)), query('crossref', 'c2', 2, () => wait(5))]
    await runLanes(plan, { env: {} })
    expect(incompleteWarning(plan.map((p) => p.row))).toBeNull()
  })
})

describe('HTTP klijent', () => {
  it('Crossref bez e-pošte prima jedan zahtjev odjednom, s njom tri; OpenAlex nema tu granicu', async () => {
    const peak = async (limiter: string, env: Record<string, string | undefined>) => {
      let now = 0; let max = 0
      const http = createHttpClient({ env, throttleState: createThrottleState(), intervals: { crossref: 0, openalex: 0 }, fetchImpl: (async () => { now += 1; max = Math.max(max, now); await wait(5); now -= 1; return new Response('{}') }) as typeof fetch })
      await Promise.all(Array.from({ length: 5 }, () => http.getJson('https://example.org', { limiter })))
      return max
    }
    expect(await peak('crossref', {})).toBe(1)
    expect(await peak('crossref', { KATEDRA_CONTACT_EMAIL: 'kontakt@example.org' })).toBe(3)
    expect(await peak('openalex', {})).toBe(5)
  })
  it('krajnji rok prekida zahtjev koji bi trajao dulje, a zahtjev na vrijeme prolazi', async () => {
    const http = createHttpClient({ env: {}, throttleState: createThrottleState(), fetchImpl: (async (_u: unknown, init?: RequestInit) => { await new Promise((resolve, reject) => { setTimeout(resolve, 80); init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' }))) }); return new Response('{}') }) as typeof fetch })
    const near = Date.now() + 20
    await expect(withHardDeadline(http, () => near).getJson('https://example.org')).rejects.toMatchObject({ code: 'timeout' })
    const far = Date.now() + 5_000
    await expect(withHardDeadline(http, () => far).getJson('https://example.org')).resolves.toEqual({})
  })
})

describe('istekao rok nije tih', () => {
  it('pretraga pred istekom roka javlja da je nepotpuna; ista bez roka ne', async () => {
    const topic = 'Populizam na društvenim mrežama'
    const run = (deadlineMs?: number) => discoverSources({ spec: resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic }), topic, env: {}, http: createHttpClient({ env: {}, throttleState: createThrottleState(), intervals: { crossref: 0, openalex: 0, pubmed: 0, hrcak: 0 }, fetchImpl: (async (...a: Parameters<typeof fetch>) => { await wait(4); return fakeFetch([{ match: '', body: { results: [], message: { items: [] } } }])(...a) }) as typeof fetch }), ...(deadlineMs !== undefined ? { deadlineMs } : {}) })
    expect((await run(6)).warnings.join(' ')).toContain('Pretraga je nepotpuna')
    expect((await run()).warnings.join(' ')).not.toContain('Pretraga je nepotpuna')
  })
})

describe('probir u aplikaciji prima ono što kvota traži', () => {
  let n = 0
  const mk = (over: Partial<RankedSource>): RankedSource => { n += 1; return { id: `x:${n}`, title: `Rad ${n}`, authors: [], year: 2020, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '', score: 1, relevance: 1, bucket: 'peerReviewed', relevanceLevel: 'maybe', ...over } }
  it('knjige i web pogoci slabijeg ranga ulaze prije repa odabira, a propis ne ispada', () => {
    const picked = [...Array.from({ length: 34 }, () => mk({ relevanceLevel: 'relevant' })), mk({ type: 'legal', id: 'legal:ZR', relevanceLevel: 'relevant' })]
    const rest = [...Array.from({ length: 20 }, () => mk({})), ...Array.from({ length: 6 }, () => mk({ type: 'book', score: 0.1 })), mk({ provider: ['web'], score: 0.1 })]
    const reserve = screenReserve(rest, picked, { books: 4, primary: 0 })
    const ids = screenSnapshot({ topic: 'Tema rada', concepts: [], candidates: picked, reserve }).candidates!.map((c) => c.id)
    expect(ids).toHaveLength(40)
    expect(ids.filter((id) => rest.some((r) => r.id === id && r.type === 'book'))).toHaveLength(6)
    expect(ids).toContain(rest[rest.length - 1].id)
    expect(ids).toContain('legal:ZR')
    // Negativna kontrola: bez kvote knjiga slabija knjiga nema prednost.
    expect(screenReserve(rest, picked, { books: 0, primary: 0 }).filter((r) => r.type === 'book' && r.screenFirst)).toHaveLength(0)
  })
})
