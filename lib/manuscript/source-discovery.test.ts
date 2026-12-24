import { afterEach, describe, expect, it, vi } from 'vitest'

import type { EvidenceSourceRecord } from '../evidence/types'
import { createManuscript } from './model'
import { candidateToManuscriptSource, discoverRequestBody, fetchFullTexts, foundSources, FULLTEXT_BATCH, FULLTEXT_MAX_DOIS, FULLTEXT_RETRIES, FULLTEXT_RETRY_WAIT_MS, fullTextFailureSummary, fullTextTargets, newCandidates, requestDiscover, sourceVerdict, withCandidates, type SourceCandidate } from './source-discovery'

export function candidate(id: string, extra: Partial<SourceCandidate> = {}): SourceCandidate {
  return {
    id, title: `Naslov ${id}`, authors: [{ family: 'Vreese', given: 'Claes H. de' }], year: 2018, venue: 'Journal', type: 'article',
    doi: id.startsWith('doi:') ? id.slice(4) : null, url: null, oaPdfUrl: null, abstract: 'Sažetak.', language: 'en', citedBy: 1,
    provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00.000Z', ...extra,
  }
}

/** Rad za koji nijedan registar ne kaže je li otvoren (samo Crossref): i dalje se pokušava. */
const UNKNOWN = { provider: ['crossref' as const] }

const record = (sourceId: string): EvidenceSourceRecord => ({
  sourceId, fileName: 'x.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 10, ingestedAt: '2026-12-11T00:00:00.000Z',
  passages: [{ id: 'p1', sourceId, pageLabel: '3', pageKind: 'printed', passage: 1, text: 'Odlomak.', charStart: 0, charEnd: 8 }],
})

afterEach(() => foundSources.resetForTests())

describe('discover request from the autopilot', () => {
  it('sends topic, research question, discipline and work type; never a prompt', () => {
    const manuscript = createManuscript({ projectId: 'p1', title: 'Populizam u kampanji 2024.', workType: 'd' })
    const body = discoverRequestBody(manuscript, { question: 'Koliko populizma?', thesis: 'Teza.' })
    expect(body).toMatchObject({ projectId: 'p1', topic: 'Populizam u kampanji 2024.', workType: 'd', researchQuestion: 'Koliko populizma?', limit: 25 })
    expect(typeof body.discipline).toBe('string')
    expect(JSON.stringify(body)).not.toMatch(/system|messages|prompt/i)
  })

  it('sends profileId, unitId and program from the manuscript meta, and nothing when there is no profile', () => {
    const plain = createManuscript({ projectId: 'p1', title: 'Populizam u kampanji 2024.', workType: 'd' })
    expect(Object.keys(discoverRequestBody(plain))).not.toContain('profileId')
    const withMeta = { ...plain, meta: { ...plain.meta, profileId: 'efos-zavrsni', unitId: 'efos', program: 'Ekonomija' } }
    expect(discoverRequestBody(withMeta)).toMatchObject({ profileId: 'efos-zavrsni', unitId: 'efos', program: 'Ekonomija' })
  })

  it('falls back to the plan question when the work has no title', () => {
    const manuscript = createManuscript({ projectId: 'p1', title: '', workType: 'z' })
    expect(discoverRequestBody(manuscript, { question: 'Što je populizam?' }).topic).toBe('Što je populizam?')
  })

  it('parses the route answer and ignores malformed candidates', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ candidates: [candidate('doi:10.1000/a'), { id: 1 }], queries: ['populizam'], warnings: [], minSources: 15 }), { status: 200 }))
    const out = await requestDiscover(discoverRequestBody(createManuscript({ projectId: 'p1', title: 'Tema rada', workType: 'z' })), { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(out.candidates.map((c) => c.id)).toEqual(['doi:10.1000/a'])
    expect(out.minSources).toBe(15)
  })
})

describe('candidates into the manuscript', () => {
  it('adds registry candidates with origin, abstract, venue and type, skipping duplicates by id, DOI or title', () => {
    const existing = [{ id: 's1', title: 'Naslov doi:10.1000/c', verified: true }, { id: 's2', title: 'Drugo', urlOrDoi: 'https://doi.org/10.1000/b', verified: false }]
    const merged = withCandidates(existing, [candidate('doi:10.1000/a'), candidate('doi:10.1000/b'), candidate('doi:10.1000/c'), candidate('doi:10.1000/a')])
    expect(merged.map((s) => s.id)).toEqual(['s1', 's2', 'doi:10.1000/a'])
    expect(merged[2]).toMatchObject({ origin: 'registry', verified: false, venue: 'Journal', type: 'article', abstract: 'Sažetak.', urlOrDoi: 'https://doi.org/10.1000/a' })
  })

  it('removed candidates stay out', () => {
    expect(newCandidates([candidate('doi:10.1000/a'), candidate('doi:10.1000/b')], [], new Set(['doi:10.1000/a'])).map((c) => c.id)).toEqual(['doi:10.1000/b'])
  })

  it('full text targets: only sources on the list with a DOI, open copies first, capped', () => {
    const list = [candidate('doi:10.1000/a', UNKNOWN), candidate('doi:10.1000/b', { oaPdfUrl: 'https://x.org/b.pdf' }), candidate('openalex:W1'), candidate('doi:10.1000/c')]
    expect(fullTextTargets(list, new Set(['doi:10.1000/a', 'doi:10.1000/b', 'openalex:W1'])).map((c) => c.id)).toEqual(['doi:10.1000/b', 'doi:10.1000/a'])
    expect(fullTextTargets(list, new Set(list.map((c) => c.id)), 1)).toHaveLength(1)
  })
})

describe('source threshold before writing', () => {
  it('never zero, never below the minimum when it is known', () => {
    expect(sourceVerdict(0, null)).toMatchObject({ ok: false })
    expect(sourceVerdict(0, 0)).toMatchObject({ ok: false })
    expect(sourceVerdict(14, 15)).toMatchObject({ ok: false, message: expect.stringContaining('14 od najmanje 15') })
    expect(sourceVerdict(15, 15)).toEqual({ ok: true, total: 15 })
    expect(sourceVerdict(3, null)).toEqual({ ok: true, total: 3 })
  })
})

describe('full text fetch', () => {
  it('batches DOIs by three, files records under the manuscript source id and counts failures', async () => {
    const calls: string[][] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const { dois } = JSON.parse(String(init.body)) as { dois: string[] }
      calls.push(dois)
      return new Response(JSON.stringify({ results: dois.map((doi) => (doi.endsWith('a') ? { doi, ok: true, record: record('src_x') } : { doi, ok: false, code: 'not_open_access' })) }), { status: 200 })
    })
    const out = await fetchFullTexts('p1', [candidate('doi:10.1000/a'), candidate('doi:10.1000/b'), candidate('doi:10.1000/c'), candidate('doi:10.1000/d')], { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(calls).toEqual([['10.1000/a', '10.1000/b', '10.1000/c'], ['10.1000/d']])
    expect(out.records.map((r) => r.sourceId)).toEqual(['doi:10.1000/a'])
    expect(out.records[0].passages[0].sourceId).toBe('doi:10.1000/a')
    expect(out.failed).toBe(3)
  })

  it('a web PDF without a DOI takes a slot by importance and is sent with its title; a source with neither is skipped', async () => {
    const web = candidate('web:azop.hr:1', { doi: null, title: 'Smjernice', type: 'report', webPdfUrl: 'https://azop.hr/s.pdf' })
    const far = Array.from({ length: 12 }, (_, i) => candidate(`doi:10.1000/f${i}`, UNKNOWN))
    const list = [candidate('doi:10.1000/a', UNKNOWN), candidate('web:x', { doi: null }), web]
    const all = new Set([...list, ...far].map((c) => c.id))
    expect(fullTextTargets(list, all).map((c) => c.id)).toEqual(['web:azop.hr:1', 'doi:10.1000/a'])
    // Službeni dokument s poznatom adresom ne čeka iza članaka nepoznate dostupnosti; obična web stranica iste važnosti čeka.
    expect(fullTextTargets([...far, web], all, 6)[0].id).toBe(web.id)
    expect(fullTextTargets([...far, { ...web, type: 'other' }], all, 6).map((c) => c.id)).not.toContain(web.id)
    const bodies: unknown[] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ results: [{ url: 'https://azop.hr/s.pdf', ok: true, record: record('src_x') }, { doi: '10.1000/a', ok: false, code: 'not_open_access' }] }), { status: 200 })
    })
    const out = await fetchFullTexts('p1', fullTextTargets(list, all), { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(bodies).toEqual([{ projectId: 'p1', dois: ['10.1000/a'], pdfs: [{ url: 'https://azop.hr/s.pdf', title: 'Smjernice', type: 'report' }] }])
    expect(out.records.map((r) => r.sourceId)).toEqual([web.id])
    expect(out.failures).toEqual([{ id: 'doi:10.1000/a', code: 'not_open_access' }])
  })

  it('a signed link from our search is sent back unchanged with title, type and DOI, and the record lands under the source id', async () => {
    const token = `kl1.abcdefgh.${'a'.repeat(43)}`
    const url = 'https://udruga.example.org/vodic'
    const page = candidate('web:u', { doi: null, type: 'report', provider: ['web'], readLink: { url, token } })
    const paper = candidate('doi:10.1000/p', { readLink: { url: 'https://izdavac.example/p', token } })
    const bodies: unknown[] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ results: [{ url, ok: true, record: record('src_x') }, { url: 'https://izdavac.example/p', ok: false, code: 'needs_student' }] }), { status: 200 })
    })
    const targets = fullTextTargets([page, paper], new Set([page.id, paper.id]))
    const out = await fetchFullTexts('p1', targets, { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(bodies).toEqual([{ projectId: 'p1', dois: [], links: expect.arrayContaining([{ url, token, title: page.title, type: 'report' }, { url: 'https://izdavac.example/p', token, title: paper.title, type: paper.type, doi: '10.1000/p' }]) }])
    expect(out.records.map((r) => r.sourceId)).toEqual([page.id])
    expect(out.failures).toEqual([{ id: paper.id, code: 'needs_student' }])
    expect(candidateToManuscriptSource(page)).not.toHaveProperty('readLink')
  })

  it('a refused call (rate limit) is waited out and repeated; what arrived stays and nothing is lost', async () => {
    let n = 0
    const waits: number[] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      n += 1
      if (n === 2 || n === 3) return new Response(JSON.stringify({ error: 'Previše dohvata' }), { status: 429 })
      const { dois } = JSON.parse(String(init.body)) as { dois: string[] }
      return new Response(JSON.stringify({ results: dois.map((doi) => ({ doi, ok: true, record: record('src') })) }), { status: 200 })
    })
    const out = await fetchFullTexts('p1', [candidate('doi:10.1000/a'), candidate('doi:10.1000/b'), candidate('doi:10.1000/c'), candidate('doi:10.1000/d')], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async (ms) => { waits.push(ms) } })
    expect(out).toMatchObject({ stoppedEarly: false, failed: 0 })
    expect(out.records).toHaveLength(4)
    expect(waits).toEqual([FULLTEXT_RETRY_WAIT_MS, FULLTEXT_RETRY_WAIT_MS])
  })

  it('negative control: a limit that never lifts (or any other server error) stops the fetch and keeps what arrived', async () => {
    let n = 0
    const waits: number[] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      n += 1
      if (n > 1) return new Response(JSON.stringify({ error: 'Previše dohvata' }), { status: 429 })
      const { dois } = JSON.parse(String(init.body)) as { dois: string[] }
      return new Response(JSON.stringify({ results: dois.map((doi) => ({ doi, ok: true, record: record('src') })) }), { status: 200 })
    })
    const targets = [candidate('doi:10.1000/a'), candidate('doi:10.1000/b'), candidate('doi:10.1000/c'), candidate('doi:10.1000/d')]
    const out = await fetchFullTexts('p1', targets, { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async (ms) => { waits.push(ms) } })
    expect(out).toMatchObject({ stoppedEarly: true, failed: 1 })
    expect(out.records).toHaveLength(3)
    expect(waits).toHaveLength(FULLTEXT_RETRIES)
    const broken = vi.fn(async () => new Response('{}', { status: 502 }))
    const outBroken = await fetchFullTexts('p1', targets, { fetchImpl: broken as unknown as typeof fetch, sleep: async () => { throw new Error('502 se ne ceka') } })
    expect(outBroken).toMatchObject({ stoppedEarly: true, failed: 4 })
  })

  it('failures carry the reason per source and sum up in a readable line', async () => {
    const codes: Record<string, string> = { '10.1000/a': 'not_open_access', '10.1000/b': 'robots_disallowed', '10.1000/c': 'not_open_access', '10.1000/d': 'ingest_failed' }
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const { dois } = JSON.parse(String(init.body)) as { dois: string[] }
      return new Response(JSON.stringify({ results: dois.filter((doi) => doi !== '10.1000/d').map((doi) => ({ doi, ok: false, code: codes[doi] })) }), { status: 200 })
    })
    const out = await fetchFullTexts('p1', ['a', 'b', 'c', 'd'].map((x) => candidate(`doi:10.1000/${x}`)), { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(out.failures).toEqual([
      { id: 'doi:10.1000/a', code: 'not_open_access' }, { id: 'doi:10.1000/b', code: 'robots_disallowed' },
      { id: 'doi:10.1000/c', code: 'not_open_access' }, { id: 'doi:10.1000/d', code: 'no_answer' },
    ])
    expect(fullTextFailureSummary(out.failures)).toBe('nema otvorene kopije: 2, bez odgovora poslužitelja: 1, stranica ne dopušta automatski dohvat (robots.txt): 1')
    expect(fullTextFailureSummary([])).toBe('')
  })

  it('production limit covers the benchmark and what the route allows: 15 DOIs are 8 calls', async () => {
    const { SOURCE_LIMITS } = await import('../server/sources/rate-limit')
    expect(FULLTEXT_MAX_DOIS).toBe(15)
    expect(Math.ceil(FULLTEXT_MAX_DOIS / FULLTEXT_BATCH)).toBeLessThanOrEqual(SOURCE_LIMITS.fetch.max)
  })
})

describe('found sources store', () => {
  it('review window ends on skip', async () => {
    let done = false
    const wait = foundSources.waitReview('p1', 60_000).then(() => { done = true })
    foundSources.skip('p1')
    await wait
    expect(done).toBe(true)
  })

  it('exclude and include notify subscribers', () => {
    const listener = vi.fn()
    const off = foundSources.subscribe(listener)
    foundSources.exclude('p1', 'doi:a')
    expect(foundSources.get('p1').excluded).toEqual(['doi:a'])
    foundSources.exclude('p1', 'doi:a', false)
    expect(foundSources.get('p1').excluded).toEqual([])
    expect(listener).toHaveBeenCalledTimes(2)
    off()
  })
})

describe('probir: bibliografski podaci kandidata', () => {
  it('snapshot nosi sazete autore, izdanje, vrstu, DOI i jezik; kandidat bez njih ih nema (nista izmisljeno)', async () => {
    const { screenSnapshot } = await import('./source-discovery')
    const full = candidate('doi:10.1/a', { authors: ['A', 'B', 'C', 'D'].map((family) => ({ family, given: 'X' })), venue: 'JCMS', language: 'hr' })
    const bare = candidate('openalex:W1', { authors: [], venue: null, doi: null, language: null, type: 'other' })
    const [a, b] = screenSnapshot({ topic: 'tema tema', concepts: [], candidates: [full, bare] }).candidates ?? []
    expect(a).toMatchObject({ authors: 'A, B, C i sur.', venue: 'JCMS', type: 'article', doi: true, language: 'hr' })
    expect(b).not.toHaveProperty('authors')
    expect(b).not.toHaveProperty('venue')
    expect(b).not.toHaveProperty('doi')
    expect(b).not.toHaveProperty('language')
  })
})

describe('puni tekst po relevantnosti (test engina 2026-12-20)', () => {
  const doi = (n: number, extra: Partial<SourceCandidate> = {}) => candidate(`doi:10.1000/r${n}`, { ...UNKNOWN, ...extra })
  it('nerelevantan izvor s otvorenom kopijom daleko niže na popisu ne istiskuje ključne izvore nepoznate dostupnosti', () => {
    const list = [...Array.from({ length: 10 }, (_, i) => doi(i)), doi(20, { oaPdfUrl: 'https://x.org/far.pdf' })]
    const picked = fullTextTargets(list, new Set(list.map((c) => c.id)), 6).map((c) => c.id)
    expect(picked).not.toContain('doi:10.1000/r20')
    expect(picked).toEqual(['doi:10.1000/r0', 'doi:10.1000/r1', 'doi:10.1000/r2', 'doi:10.1000/r3', 'doi:10.1000/r4', 'doi:10.1000/r5'])
  })
  it('negativna kontrola: otvorena kopija blizu vrha i dalje ide prva', () => {
    const list = [doi(1), doi(2), doi(3, { oaPdfUrl: 'https://x.org/3.pdf' })]
    expect(fullTextTargets(list, new Set(list.map((c) => c.id)), 6)[0].id).toBe('doi:10.1000/r3')
  })
})

describe('zatvoreni izvori i djela bez DOI-ja (test engina 2026-12-22)', () => {
  const ids = (list: SourceCandidate[], max?: number) => fullTextTargets(list, new Set(list.map((c) => c.id)), max).map((c) => c.id)

  it('izvor koji je OpenAlex vratio kao zatvoren ne troši pokušaj; otvorena kopija iz drugog registra i nepoznata dostupnost ga vraćaju', () => {
    const closed = candidate('doi:10.1000/z')
    const other = candidate('doi:10.1000/s', { provider: ['openalex', 'semanticscholar'], oaPdfUrl: 'https://repo.example.org/s.pdf' })
    const hrcak = candidate('doi:10.1000/h', { provider: ['openalex', 'hrcak'] })
    expect(ids([closed, candidate('doi:10.1000/n', UNKNOWN), other, hrcak], 3).sort()).toEqual(['doi:10.1000/h', 'doi:10.1000/n', 'doi:10.1000/s'])
    expect(ids([closed])).toEqual([])
  })

  it('službeni PDF web pogotka zadržava mjesto i kad je OpenAlex zapis zatvoren', () => {
    expect(ids([candidate('web:azop.hr:1', { doi: null, provider: ['web', 'openalex'], webPdfUrl: 'https://azop.hr/s.pdf' })])).toEqual(['web:azop.hr:1'])
  })

  it('djelo bez DOI-ja ide s OpenAlex ID-om, bez adrese repozitorija, a zapis se vraća pod id-om izvora', async () => {
    const thesis = candidate('openalex:W2605989063', { openAccess: true, oaPdfUrl: 'https://repozitorij.example.org/a.pdf', url: 'https://repozitorij.example.org/a' })
    const odd = candidate('openalex:W1/../x', { openAccess: true })
    const targets = fullTextTargets([thesis, odd], new Set([thesis.id, odd.id]))
    expect(targets.map((c) => c.id)).toEqual([thesis.id])
    const bodies: string[] = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body))
      return new Response(JSON.stringify({ results: [{ openalex: 'W2605989063', ok: true, record: record('src_x') }] }), { status: 200 })
    })
    const out = await fetchFullTexts('p1', targets, { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(JSON.parse(bodies[0])).toEqual({ projectId: 'p1', dois: [], works: ['W2605989063'] })
    expect(bodies[0]).not.toContain('repozitorij')
    expect(out.records.map((r) => r.sourceId)).toEqual([thesis.id])
  })
})
