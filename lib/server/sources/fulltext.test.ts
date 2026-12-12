import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { assertPublicUrl, fetchOpenFullText, ingestOpenFullText, MAX_PDF_BYTES } from './fulltext'
import { createHttpClient, createThrottleState } from './http'
import { pdfUrlFromHtml } from './landing'
import { robotsAllows } from './robots'
import { testClient, type FakeRoute } from './testing'

const fx = (name: string) => readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8')
const PDF = buildPdf([{ paragraphs: [['Euroskepticism in Croatia'], ['Second paragraph of page one.']] }, { paragraphs: [['Page two text here.']] }], { labels: ['iv', '5'] })
// Pun tekst (>= MIN_FULLTEXT_CHARS): kraci PDF je za ingest naslovnica, ne tekst rada.
const LINE = 'Euroskepticism in Croatia is measured through party positions and public opinion surveys across waves.'
const lines = (n: number) => Array.from({ length: n }, () => LINE)
const LONG_PDF = buildPdf([{ paragraphs: [lines(24), ['Second paragraph of page one.']] }, { paragraphs: [lines(24)] }], { labels: ['iv', '5'] })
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
  const longRoute: FakeRoute = { ...pdfRoute, body: LONG_PDF }
  it('OA PDF postaje EvidenceSourceRecord s tiskanim oznakama (iv, 5) i stabilnim id-jem', async () => {
    const opts = { http: testClient([uw, ...oaMiss, robotsMissing, longRoute], ENV), env: ENV }
    const a = await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, opts)
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect(a.record.pageKind).toBe('printed')
    expect([...new Set(a.record.passages.map((p) => p.pageLabel))]).toEqual(['iv', '5'])
    expect(a.pagination).toBe('listed')
    expect(a.record.sourceId).toMatch(/^src_[0-9a-f]{10}$/)
    const b = await ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: 't' }, { ...opts, http: testClient([uw, ...oaMiss, robotsMissing, longRoute], ENV) })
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

describe('sve otvorene kopije, stranice repozitorija i druga verzija rada', () => {
  const longPdf = (labels: string[]) => buildPdf([{ paragraphs: [lines(24)] }, { paragraphs: [lines(24)] }], { labels })
  const oaLoc = (url: string, version: string | null, extra: Record<string, unknown> = {}) => ({ is_oa: true, pdf_url: url, landing_page_url: url, license: null, version, ...extra })
  const openalex = (locations: unknown[]): FakeRoute => ({ match: 'api.openalex.org', body: { best_oa_location: locations[0] ?? null, locations } })
  const open = (host: string): FakeRoute => ({ match: `${host}/robots.txt`, status: 404, body: '' })
  const candidate = { doi: DOI, oaPdfUrl: null, title: 't' }

  it('izdavacev PDF iza 403: probava se autorova kopija u repozitoriju, a na istom hostu nema drugih pokusaja', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const routes = [
      openalex([oaLoc('https://publisher.example.com/pdf/a.pdf', 'publishedVersion'), oaLoc('https://publisher.example.com/pdf/b.pdf', 'publishedVersion'), oaLoc('https://eprints.example.ac.uk/1/a.pdf', 'acceptedVersion')]),
      open('publisher.example.com'), open('eprints.example.ac.uk'),
      { match: 'publisher.example.com/pdf', status: 403, body: 'Forbidden' },
      { match: 'eprints.example.ac.uk/1/a.pdf', body: longPdf(['1', '2']) },
    ] as FakeRoute[]
    const res = await fetchOpenFullText(candidate, { http: testClient(routes, {}, log), env: {} })
    expect(res).toMatchObject({ ok: true, location: { via: 'openalex', version: 'acceptedVersion' } })
    expect(log.filter((l) => l.url.includes('publisher.example.com/pdf'))).toHaveLength(1)
    // Negativna kontrola: kad je repozitorij jedina kopija, 403 ostaje neuspjeh (nema zaobilazenja).
    const only = await fetchOpenFullText(candidate, { http: testClient([openalex([oaLoc('https://publisher.example.com/pdf/a.pdf', 'publishedVersion')]), open('publisher.example.com'), { match: 'publisher.example.com/pdf', status: 403, body: 'x' }]), env: {} })
    expect(only).toMatchObject({ ok: false, code: 'fetch_failed' })
  })

  it('odbijanje (403) se pripisuje hostu koji je stvarno odbio, i preko citation_pdf_url i preko preusmjeravanja', async () => {
    const html = (pdf: string): FakeRoute => ({ match: 'repo-a.example.org/rec/1', body: `<meta name="citation_pdf_url" content="${pdf}">`, headers: { 'content-type': 'text/html' } })
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const viaMeta = [
      openalex([{ is_oa: true, landing_page_url: 'https://repo-a.example.org/rec/1', version: 'acceptedVersion' }, oaLoc('https://cdn-b.example.net/b2.pdf', 'submittedVersion'), oaLoc('https://repo-a.example.org/files/a2.pdf', 'submittedVersion')]),
      open('repo-a.example.org'), open('cdn-b.example.net'),
      html('https://cdn-b.example.net/b1.pdf'),
      { match: 'cdn-b.example.net', status: 403, body: 'x' },
      { match: 'repo-a.example.org/files/a2.pdf', body: longPdf(['1', '2']) },
    ] as FakeRoute[]
    const res = await fetchOpenFullText(candidate, { http: testClient(viaMeta, {}, log), env: {} })
    // A nije odbio, pa njegova druga kopija vrijedi; B jest, pa se b2.pdf ne trazi.
    expect(res).toMatchObject({ ok: true, location: { url: 'https://repo-a.example.org/files/a2.pdf' } })
    expect(log.filter((l) => l.url.includes('cdn-b.example.net') && l.url.endsWith('.pdf')).map((l) => l.url)).toEqual(['https://cdn-b.example.net/b1.pdf'])
    // Preusmjeravanje: kopija na A preusmjerava na B koji odbija; druga kopija na B se ne trazi.
    const log2: Array<{ url: string; headers: Record<string, string> }> = []
    const viaRedirect = [
      openalex([oaLoc('https://repo-a.example.org/dl/1', 'acceptedVersion'), oaLoc('https://cdn-b.example.net/other.pdf', 'acceptedVersion')]),
      open('repo-a.example.org'), open('cdn-b.example.net'),
      { match: 'repo-a.example.org/dl/1', status: 302, headers: { location: 'https://cdn-b.example.net/real.pdf' }, body: '' },
      { match: 'cdn-b.example.net', status: 403, body: 'x' },
    ] as FakeRoute[]
    const res2 = await fetchOpenFullText(candidate, { http: testClient(viaRedirect, {}, log2), env: {} })
    expect(res2.ok).toBe(false)
    expect(log2.some((l) => l.url.includes('other.pdf'))).toBe(false)
  })

  it('izdavacka verzija ide prije prihvacenog rukopisa, a preprint zadnji, neovisno o redoslijedu registra', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const routes = [openalex([oaLoc('https://wp.example.org/wp.pdf', 'submittedVersion'), oaLoc('https://repo.example.org/am.pdf', 'acceptedVersion'), oaLoc('https://pub.example.org/vor.pdf', 'publishedVersion')]), open('wp.example.org'), open('repo.example.org'), open('pub.example.org'), { match: 'pdf', status: 404, body: '' }] as FakeRoute[]
    await fetchOpenFullText(candidate, { http: testClient(routes, {}, log), env: {} })
    expect(log.filter((l) => l.url.endsWith('.pdf')).map((l) => new URL(l.url).hostname)).toEqual(['pub.example.org', 'repo.example.org', 'wp.example.org'])
  })

  it('Accept nije samo "application/pdf": repozitoriji s pregovaranjem o sadrzaju inace vrate 404', async () => {
    const strict = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('robots.txt')) return new Response('', { status: 404 })
      if (url.includes('api.openalex.org')) return new Response(JSON.stringify({ best_oa_location: oaLoc('https://eprints.example.ac.uk/1/a.pdf', 'acceptedVersion') }), { headers: { 'content-type': 'application/json' } })
      const accept = String((init?.headers as Record<string, string>).accept)
      return accept === 'application/pdf' ? new Response('nema', { status: 404 }) : new Response(longPdf(['1', '2']) as BodyInit, { headers: { 'content-type': 'application/pdf' } })
    }) as typeof fetch
    const http = createHttpClient({ fetchImpl: strict, env: {}, intervals: { download: 0, openalex: 0, robots: 0 }, throttleState: createThrottleState() })
    expect((await fetchOpenFullText(candidate, { http, env: {} })).ok).toBe(true)
  })

  it('stranica repozitorija: PDF se cita iz citation_pdf_url, uz robots.txt i ogranicenje na jedan skok', async () => {
    const page = (content: string) => `<html><head><meta name="citation_title" content="x"><meta content="${content}" name="citation_pdf_url"></head></html>`
    const base = [openalex([{ is_oa: true, pdf_url: null, landing_page_url: 'https://zenodo.example.org/records/1', version: null }]), open('zenodo.example.org')] as FakeRoute[]
    const html = (content: string): FakeRoute => ({ match: 'zenodo.example.org/records/1', body: page(content), headers: { 'content-type': 'text/html; charset=utf-8' } })
    const ok = await fetchOpenFullText(candidate, { http: testClient([{ match: 'files/a.pdf', body: longPdf(['1', '2']) }, ...base, html('https://zenodo.example.org/records/1/files/a.pdf?download=1&amp;x=2')]), env: {} })
    expect(ok.ok).toBe(true)
    // Negativne kontrole: stranica bez oznake, oznaka na PDF koji robots.txt zabranjuje, i HTML umjesto PDF-a nakon skoka.
    expect(await fetchOpenFullText(candidate, { http: testClient([...base, { match: 'zenodo.example.org/records/1', body: '<html>nista</html>', headers: { 'content-type': 'text/html' } }]), env: {} })).toMatchObject({ ok: false, code: 'wrong_content_type' })
    const blocked = await fetchOpenFullText(candidate, { http: testClient([openalex([{ is_oa: true, landing_page_url: 'https://zenodo.example.org/records/1' }]), { match: 'zenodo.example.org/robots.txt', body: 'User-agent: *\nDisallow: /files/' }, html('https://zenodo.example.org/files/a.pdf'), { match: 'files/a.pdf', body: longPdf(['1', '2']) }]), env: {} })
    expect(blocked).toMatchObject({ ok: false, code: 'robots_disallowed' })
    const twice = await fetchOpenFullText(candidate, { http: testClient([...base, html('https://zenodo.example.org/records/2'), { match: 'records/2', body: page('https://zenodo.example.org/records/3'), headers: { 'content-type': 'text/html' } }]), env: {} })
    expect(twice).toMatchObject({ ok: false, code: 'wrong_content_type' })
  })

  it('naslovnica od jedne stranice nije tekst rada: ingest prelazi na iduci repozitorij; kad je jedina, javlja incomplete', async () => {
    const cover = buildPdf([{ paragraphs: [['European Review'], ['Additional services for European Review']] }])
    const routes = (locs: unknown[]) => [openalex(locs), open('umk.example.pl'), open('zenodo.example.org'), { match: 'umk.example.pl', body: cover }, { match: 'zenodo.example.org', body: longPdf(['1', '2']) }] as FakeRoute[]
    const both = await ingestOpenFullText(candidate, { http: testClient(routes([oaLoc('https://umk.example.pl/a.pdf', 'submittedVersion'), oaLoc('https://zenodo.example.org/b.pdf', 'submittedVersion')])), env: {} })
    expect(both).toMatchObject({ ok: true, location: { url: 'https://zenodo.example.org/b.pdf' } })
    const only = await ingestOpenFullText(candidate, { http: testClient(routes([oaLoc('https://umk.example.pl/a.pdf', 'submittedVersion')])), env: {} })
    expect(only).toMatchObject({ ok: false, code: 'incomplete' })
  })

  it('druga verzija rada (radna verzija, preprint): odlomci bez paginacije; izdavacka verzija i isti slog zadrzavaju stranice', async () => {
    const ingest = async (version: string | null, labels: string[], firstPage?: string) => {
      const res = await ingestOpenFullText({ ...candidate, firstPage }, { http: testClient([openalex([oaLoc('https://repo.example.org/a.pdf', version)]), open('repo.example.org'), { match: 'a.pdf', body: longPdf(labels) }]), env: {} })
      if (res.ok === false) throw new Error(res.code)
      return res
    }
    const wp = await ingest('submittedVersion', ['1', '2'], '433')
    expect(wp.pagination).toBe('dropped')
    expect(wp.record.pageKind).toBe('none')
    expect(new Set(wp.record.passages.map((p) => `${p.pageLabel}/${p.pageKind}`))).toEqual(new Set(['null/none']))
    expect(wp.record.passages.length).toBeGreaterThan(0)
    // Lokator "odl. N" mora ostati jedinstven kad nema stranica: brojevi odlomaka idu kroz cijeli izvor, ne po stranici.
    expect(wp.record.passages.map((p) => p.passage)).toEqual(wp.record.passages.map((_, i) => i + 1))
    // Negativna kontrola: s paginacijom broj odlomka vrijedi po stranici (dvije stranice, oba pocinju od 1).
    const kept = await ingest('publishedVersion', ['1', '2'], '433')
    expect(kept.record.passages.filter((p) => p.passage === 1).length).toBeGreaterThan(1)
    // Negativne kontrole: ista oznaka stranice kao u casopisu ili izdavacka verzija ostaju s paginacijom.
    expect((await ingest('submittedVersion', ['433', '434'], '433')).pagination).toBe('listed')
    expect((await ingest('publishedVersion', ['1', '2'], '433')).pagination).toBe('listed')
    expect((await ingest(null, ['443', '444'])).pagination).toBe('listed')
    expect((await ingest(null, ['1', '2'])).pagination).toBe('dropped')
    expect((await ingest('acceptedVersion', ['1', '2'], '433')).record.passages.every((p) => p.pageLabel === null)).toBe(true)
  })

  it('Unpaywall oa_locations: probaju se sve kopije, ne samo best_oa_location', async () => {
    const uwMany: FakeRoute = { match: 'api.unpaywall.org', body: { is_oa: true, oa_status: 'green', best_oa_location: { url_for_pdf: 'https://a.example.org/x.pdf', url: 'https://a.example.org/x', version: 'publishedVersion' }, oa_locations: [{ url_for_pdf: 'https://a.example.org/x.pdf', version: 'publishedVersion' }, { url_for_pdf: 'https://b.example.org/y.pdf', url: 'https://b.example.org/y', version: 'acceptedVersion', license: 'cc-by' }] } }
    const res = await fetchOpenFullText(candidate, { http: testClient([uwMany, ...oaMiss, open('a.example.org'), open('b.example.org'), { match: 'a.example.org/x.pdf', status: 500, body: 'x' }, { match: 'b.example.org/y.pdf', body: longPdf(['1', '2']) }], ENV), env: ENV })
    expect(res).toMatchObject({ ok: true, location: { via: 'unpaywall', url: 'https://b.example.org/y.pdf', license: 'cc-by', oaStatus: 'green' } })
  })
})

describe('pdfUrlFromHtml', () => {
  it('cita citation_pdf_url (bilo koji redoslijed atributa, relativna adresa, entiteti) i ignorira ostalo', () => {
    expect(pdfUrlFromHtml('<meta name="citation_pdf_url" content="/files/a.pdf?x=1&amp;y=2">', 'https://r.example.org/rec/1')).toBe('https://r.example.org/files/a.pdf?x=1&y=2')
    expect(pdfUrlFromHtml("<meta content='https://c.example.org/a.pdf' name='citation_pdf_url'/>", 'https://r.example.org/')).toBe('https://c.example.org/a.pdf')
    expect(pdfUrlFromHtml('<meta name="citation_title" content="x.pdf">', 'https://r.example.org/')).toBeNull()
    expect(pdfUrlFromHtml('<meta name="citation_pdf_url" content="javascript:alert(1)">', 'https://r.example.org/')).toBeNull()
    expect(pdfUrlFromHtml('', 'https://r.example.org/')).toBeNull()
  })
})
