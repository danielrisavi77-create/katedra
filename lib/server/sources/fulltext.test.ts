import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { assertPublicUrl, fetchOpenFullText, ingestOpenFullText, MAX_PDF_BYTES } from './fulltext'
import { createHttpClient, createThrottleState } from './http'
import { robotsAllows } from './robots'
import { testClient, type FakeRoute } from './testing'

const fx = (name: string) => readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8')
const PDF = buildPdf([{ paragraphs: [['Euroskepticism in Croatia'], ['Second paragraph of page one.']] }, { paragraphs: [['Page two text here.']] }], { labels: ['iv', '5'] })
const DOI = '10.1000/euro.1'
const ENV = { KATEDRA_CONTACT_EMAIL: 'kontakt@example.org' }

const uw: FakeRoute = { match: 'api.unpaywall.org', body: JSON.parse(fx('unpaywall.json')) }
const oaMiss: FakeRoute[] = [
  { match: 'api.openalex.org', body: { best_oa_location: null } },
  { match: 'europepmc/webservices', body: { resultList: { result: [] } } },
]
const pdfRoute: FakeRoute = { match: 'repo.example.org/files/euro1.pdf', body: PDF }
const robotsMissing: FakeRoute = { match: 'repo.example.org/robots.txt', status: 404, body: 'no' }

describe('fetchOpenFullText: samo zakonito otvoren pristup', () => {
  it('Unpaywall OA PDF: vraca bajtove i biljezi licencu, status i verziju', async () => {
    const res = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), env: ENV, now: new Date('2026-12-11T10:00:00Z') })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.location).toMatchObject({ via: 'unpaywall', license: 'cc-by', oaStatus: 'gold', version: 'publishedVersion' })
    expect(res.bytes.byteLength).toBe(PDF.byteLength)
    expect(res.retrievedAt).toBe('2026-12-11T10:00:00.000Z')
  })

  it('zatvoren pristup (nigdje OA) = not_open_access, bez ikakvog pokusaja preuzimanja', async () => {
    const res = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, {
      http: testClient([{ match: 'api.unpaywall.org', body: JSON.parse(fx('unpaywall-closed.json')) }, ...oaMiss], ENV), env: ENV,
    })
    expect(res).toMatchObject({ ok: false, code: 'not_open_access', attempts: [] })
  })

  it('bez DOI-ja i bez OA adrese nema dohvata', async () => {
    expect(await fetchOpenFullText({ doi: null, oaPdfUrl: null, title: 't' }, { http: testClient([]), env: {} })).toMatchObject({ ok: false, code: 'not_open_access' })
  })

  it('odbija prevelik PDF (zaglavlje i tok) i krivi content-type ili krivi sadrzaj', async () => {
    const big = { ...pdfRoute, headers: { 'content-length': String(MAX_PDF_BYTES + 1) } }
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, big], ENV), env: ENV })).toMatchObject({ ok: false, code: 'too_large' })
    const streamed = new Uint8Array(1024)
    streamed.set(new TextEncoder().encode('%PDF-1.4'))
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, { ...pdfRoute, body: streamed }], ENV), env: ENV, maxBytes: 512 })).toMatchObject({ ok: false, code: 'too_large' })
    const html = { ...pdfRoute, body: '<html>paywall</html>', headers: { 'content-type': 'text/html' } }
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, html], ENV), env: ENV })).toMatchObject({ ok: false, code: 'wrong_content_type' })
    const liar = { ...pdfRoute, body: '<html>not a pdf</html>', headers: { 'content-type': 'application/pdf' } }
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, liar], ENV), env: ENV })).toMatchObject({ ok: false, code: 'wrong_content_type' })
  })

  it('poštuje robots.txt izvan API domena; 5xx na robots.txt znaci ne dohvacaj', async () => {
    const blocked: FakeRoute = { match: 'repo.example.org/robots.txt', body: 'User-agent: *\nDisallow: /files/' }
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, blocked, pdfRoute], ENV), env: ENV })).toMatchObject({ ok: false, code: 'robots_disallowed' })
    const down: FakeRoute = { match: 'repo.example.org/robots.txt', status: 503, body: 'x' }
    expect(await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, down, pdfRoute], ENV), env: ENV })).toMatchObject({ ok: false, code: 'robots_disallowed' })
  })

  it('robots.txt vrijedi i za odrediste preusmjeravanja (isti host drugi put, drugi host)', async () => {
    const robots: FakeRoute = { match: 'repo.example.org/robots.txt', body: 'User-agent: *\nDisallow: /private/' }
    const hop: FakeRoute = { match: 'repo.example.org/files/euro1.pdf', status: 302, headers: { location: 'https://repo.example.org/private/paper.pdf' }, body: '' }
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const res = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robots, hop, { match: 'repo.example.org/private/paper.pdf', body: PDF }], ENV, log), env: ENV })
    expect(res).toMatchObject({ ok: false, code: 'robots_disallowed' })
    expect(log.some((l) => l.url.includes('/private/paper.pdf'))).toBe(false)
    const cross: FakeRoute = { ...hop, headers: { location: 'https://mirror.example.net/paper.pdf' } }
    const res2 = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, cross, { match: 'mirror.example.net/robots.txt', body: 'User-agent: *\nDisallow: /' }, { match: 'mirror.example.net/paper.pdf', body: PDF }], ENV), env: ENV })
    expect(res2).toMatchObject({ ok: false, code: 'robots_disallowed' })
    // Negativna kontrola: odrediste koje robots dopusta se preuzima.
    const res3 = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, cross, { match: 'mirror.example.net/robots.txt', status: 404, body: '' }, { match: 'mirror.example.net/paper.pdf', body: PDF }], ENV), env: ENV })
    expect(res3.ok).toBe(true)
  })

  it('europepmc.org (API domena) ne trazi robots.txt', async () => {
    const epmc: FakeRoute = { match: 'europepmc/webservices', body: { resultList: { result: [{ id: '1', source: 'MED', doi: '10.3325/x', pmcid: 'PMC9', title: 'T', pubYear: '2021', isOpenAccess: 'Y' }] } } }
    const res = await fetchOpenFullText({ doi: '10.3325/x', oaPdfUrl: null, title: 't' }, { http: testClient([{ match: 'api.openalex.org', body: { best_oa_location: null } }, epmc, { match: 'ptpmcrender.fcgi', body: PDF }], {}), env: {} })
    expect(res).toMatchObject({ ok: true, location: { via: 'europepmc' } })
  })

  it('Europe PMC: prvi pogodak s drugim DOI-jem nije puni tekst trazenog rada', async () => {
    const other: FakeRoute = { match: 'europepmc/webservices', body: { resultList: { result: [{ id: '2', source: 'MED', doi: '10.3325/drugi', pmcid: 'PMC8', title: 'Drugi', pubYear: '2021', isOpenAccess: 'Y' }] } } }
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const res = await fetchOpenFullText({ doi: '10.3325/x', oaPdfUrl: null, title: 't' }, { http: testClient([{ match: 'api.openalex.org', body: { best_oa_location: null } }, other, { match: 'ptpmcrender.fcgi', body: PDF }], {}, log), env: {} })
    expect(res).toMatchObject({ ok: false, code: 'not_open_access' })
    expect(log.some((l) => l.url.includes('ptpmcrender'))).toBe(false)
  })

  it('rok (deadline): nakon roka nema novih preuzimanja', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    let t = 0
    const res = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, {
      http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV, log), env: ENV, deadline: 500, clock: () => t,
    })
    expect(res).toMatchObject({ ok: false, code: 'deadline' })
    expect(log.some((l) => l.url.includes('euro1.pdf'))).toBe(false)
    t = 0
    const ok = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), env: ENV, deadline: 60_000, clock: () => t })
    expect(ok.ok).toBe(true)
  })

  it('trustCandidateUrl=false ignorira adresu koju je dao klijent', async () => {
    const evil = 'https://evil.example/x.pdf'
    const res = await fetchOpenFullText({ doi: null, oaPdfUrl: evil, title: 't' }, { http: testClient([{ match: 'evil.example', body: PDF }]), env: {}, trustCandidateUrl: false })
    expect(res).toMatchObject({ ok: false, code: 'not_open_access' })
  })

  it('SSRF: privatne adrese, lokalni hostovi i vrata su zabranjeni, takoder nakon preusmjeravanja', async () => {
    for (const bad of ['http://localhost/a.pdf', 'http://127.0.0.1/a.pdf', 'http://10.0.0.5/a.pdf', 'http://169.254.169.254/latest', 'http://192.168.1.2/a', 'https://intranet/a', 'https://x.example:8443/a', 'http://[::1]/a', 'https://u:p@x.example/a']) {
      expect(() => assertPublicUrl(new URL(bad)), bad).toThrow()
    }
    expect(() => assertPublicUrl(new URL('https://repo.example.org/a.pdf'))).not.toThrow()
    const redirect: FakeRoute = { match: 'repo.example.org/files', status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' }, body: '' }
    const res = await fetchOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, redirect], ENV), env: ENV })
    expect(res).toMatchObject({ ok: false, code: 'forbidden_url' })
  })
})

describe('robots.txt', () => {
  it('najdulje pravilo pobjeduje, Allow pri izjednacenju, grupa katedra ima prednost', () => {
    const txt = fx('robots-open.txt')
    expect(robotsAllows(txt, '/private/secret.pdf')).toBe(false)
    expect(robotsAllows(txt, '/private/public.pdf')).toBe(true)
    expect(robotsAllows(txt, '/open/a.pdf')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /\n\nUser-agent: katedra\nAllow: /', '/x')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /*.pdf$', '/a.pdf')).toBe(false)
    expect(robotsAllows('', '/a')).toBe(true)
  })
})

describe('HTTP klijent', () => {
  it('razmak po konektoru dijele svi klijenti procesa (klijent se stvara po zahtjevu)', async () => {
    const mk = (state?: ReturnType<typeof createThrottleState>) => {
      const waits: number[] = []
      const client = createHttpClient({
        fetchImpl: (async () => new Response('{}')) as typeof fetch,
        env: {}, intervals: { 'test-shared': 500 }, now: () => 1000, sleep: async (ms) => { waits.push(ms) }, throttleState: state,
      })
      return { client, waits }
    }
    const a = mk()
    const b = mk()
    await a.client.getJson('https://api.example.org/a', { limiter: 'test-shared' })
    await b.client.getJson('https://api.example.org/b', { limiter: 'test-shared' })
    expect(b.waits).toEqual([500])
    // Negativna kontrola: odvojeno stanje po klijentu (stari kod) ne ceka.
    const c = mk(createThrottleState())
    const d = mk(createThrottleState())
    await c.client.getJson('https://api.example.org/a', { limiter: 'test-shared' })
    await d.client.getJson('https://api.example.org/b', { limiter: 'test-shared' })
    expect(d.waits).toEqual([])
  })
  it('timeout vrijedi i za sporo tijelo odgovora (ne samo do zaglavlja)', async () => {
    const slow = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('%PDF-'))
          init?.signal?.addEventListener('abort', () => controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        },
      })
      return new Response(body, { headers: { 'content-type': 'application/pdf' } })
    }) as typeof fetch
    const client = createHttpClient({ fetchImpl: slow, env: {}, intervals: { download: 0 }, throttleState: createThrottleState() })
    await expect(client.getBytes('https://repo.example.org/slow.pdf', { timeoutMs: 50 })).rejects.toMatchObject({ code: 'timeout' })
    // Negativna kontrola: tijelo koje zavrsi na vrijeme prolazi.
    const fast = createHttpClient({ fetchImpl: (async () => new Response('%PDF-1.4')) as typeof fetch, env: {}, throttleState: createThrottleState() })
    await expect(fast.getBytes('https://repo.example.org/fast.pdf', { timeoutMs: 50 })).resolves.toMatchObject({ contentType: expect.any(String) })
  })
  it('razmak izmedu poziva istog konektora (rate limit) i uljudan User-Agent', async () => {
    const waits: number[] = []
    let t = 1000
    const http = createHttpClient({
      fetchImpl: (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as typeof fetch,
      env: ENV, intervals: { crossref: 500 }, now: () => t, throttleState: createThrottleState(), sleep: async (ms) => { waits.push(ms); t += ms },
    })
    await http.getJson('https://api.crossref.org/a', { limiter: 'crossref' })
    await http.getJson('https://api.crossref.org/b', { limiter: 'crossref' })
    expect(waits).toEqual([500])
    expect(http.userAgent).toContain('mailto:kontakt@example.org')
  })
  it('JSON preko ogranicenja velicine i HTTP greske bacaju kontrolirane kodove', async () => {
    const http = testClient([{ match: 'big', body: JSON.stringify({ a: 'x'.repeat(3000) }) }, { match: 'limited', status: 429, body: 'slow' }])
    await expect(http.getJson('https://x.example/big', { maxBytes: 1000 })).rejects.toMatchObject({ code: 'too_large' })
    await expect(http.getJson('https://x.example/limited')).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('ingestOpenFullText: odlomci s tiskanim oznakama stranica', () => {
  it('OA PDF postaje EvidenceSourceRecord s tiskanim oznakama (iv, 5) i stabilnim id-jem', async () => {
    const opts = { http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), env: ENV }
    const a = await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, opts)
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect(a.record.pageKind).toBe('printed')
    expect(a.record.passages.map((p) => p.pageLabel)).toEqual(['iv', 'iv', '5'])
    expect(a.record.sourceId).toMatch(/^src_[0-9a-f]{10}$/)
    const b = await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { ...opts, http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV) })
    expect(b.ok && b.record.sourceId).toBe(a.record.sourceId)
  })
  it('preopsezan tekst ili previse stranica iz niti daju kontroliranu gresku', async () => {
    const base = { http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), env: ENV }
    expect(await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { ...base, extractPdf: async () => ({ tooMuchText: true }) })).toMatchObject({ ok: false, code: 'ingest_failed' })
    expect(await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { ...base, http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), extractPdf: async () => ({ tooManyPages: true }) })).toMatchObject({ ok: false, code: 'ingest_failed' })
    expect(await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { ...base, http: testClient([uw, ...oaMiss, robotsMissing, pdfRoute], ENV), extractPdf: async () => { throw new Error('worker exit') } })).toMatchObject({ ok: false, code: 'unreadable' })
  })
  it('PDF bez teksta daje unreadable, ne rusi', async () => {
    const empty = { ...pdfRoute, body: new TextEncoder().encode('%PDF-1.4\ngarbage') }
    const res = await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { http: testClient([uw, ...oaMiss, robotsMissing, empty], ENV), env: ENV })
    expect(res).toMatchObject({ ok: false, code: 'unreadable' })
  })
})
