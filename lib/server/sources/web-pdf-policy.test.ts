// PDF web pogotka: adresa od klijenta je nepouzdana. SSRF pokusaji, preusmjeravanja, izricita odbijanja registra politika izvora i
// pripadnost teksta djelu; svaka zabrana ima kontrolu koja pokazuje da ista postavka s dopustenom adresom prolazi.
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { ingestOpenFullText, type FullTextOptions } from './fulltext'
import { createHttpClient, createThrottleState } from './http'
import { parseFetchRequest } from './request'
import { createGuardedFetch } from './safe-fetch'
import { testClient, type FakeRoute } from './testing'
import { isClientPdfAllowed, registerRefusal } from './web-pdf-policy'

const TITLE = 'Smjernice o nadzoru radnika na radnom mjestu'
const pdf = (first: string) => { const lines = [first, ...Array.from({ length: 30 }, () => 'Poslodavac obradu podataka temelji na zakonu i jasnoj obavijesti svakoj osobi.')]; return buildPdf([{ paragraphs: [lines] }, { paragraphs: [lines] }], { labels: ['1', '2'] }) }
const URL_OK = 'https://azop.hr/s.pdf'
const noRobots: FakeRoute = { match: '/robots.txt', status: 404, body: '' }
const redirect = (to: string): FakeRoute => ({ match: URL_OK, status: 302, headers: { location: to }, body: '' })
type Log = Array<{ url: string; headers: Record<string, string> }>
const ingest = (routes: FakeRoute[], over: { url?: string; title?: string; log?: Log } & Partial<FullTextOptions> = {}) => {
  const { url = URL_OK, title = TITLE, log = [], ...options } = over
  return ingestOpenFullText({ doi: null, oaPdfUrl: null, title, type: 'report', webPdfUrl: url }, { env: {}, trustCandidateUrl: false, clientWebPdf: true, http: testClient(routes, {}, log), ...options })
}

describe('adresa koju salje klijent', () => {
  it.each([
    'http://azop.hr/s.pdf', 'https://localhost/s.pdf', 'https://169.254.169.254/latest/meta-data', 'http://169.254.169.254/latest/meta-data', 'https://127.0.0.1/s.pdf', 'https://2130706433/s.pdf', 'https://[::1]/s.pdf',
    'https://primjer.org/s.pdf', 'https://azop.hr.example.com/s.pdf', 'https://evilazop.hr/s.pdf', 'https://azop.hr@primjer.org/s.pdf', 'https://korisnik:lozinka@azop.hr/s.pdf', 'https://azop.hr:8443/s.pdf', 'file:///etc/passwd', 'nije adresa',
  ])('odbija %s bez ijednog zahtjeva', async (url) => {
    expect(isClientPdfAllowed(url)).toBe(false)
    const log: Log = []
    expect(await ingest([noRobots, { match: /./, body: pdf(TITLE) }], { url, log })).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(log).toEqual([])
  })
  it('kontrola: PDF sluzbenog tijela se cita', async () => {
    expect(isClientPdfAllowed(URL_OK)).toBe(true)
    expect(await ingest([noRobots, { match: 's.pdf', body: pdf(TITLE) }])).toMatchObject({ ok: true, location: { via: 'web' } })
  })
  it.each(['https://169.254.169.254/tajna.pdf', 'https://localhost/tajna.pdf', 'http://azop.hr/tajna.pdf', 'https://primjer.org/tajna.pdf'])('preusmjeravanje na %s se ne slijedi', async (to) => {
    const log: Log = []
    expect(await ingest([noRobots, redirect(to), { match: 'tajna.pdf', body: pdf(TITLE) }], { log })).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(log.some((entry) => entry.url.includes('tajna.pdf'))).toBe(false)
  })
  it('kontrola: preusmjeravanje na drugu sluzbenu domenu prolazi, a na javnu izvan popisa prolazi samo kad adresu nije poslao klijent', async () => {
    const file: FakeRoute = { match: 'tajna.pdf', body: pdf(TITLE) }
    expect(await ingest([noRobots, redirect('https://mdu.gov.hr/tajna.pdf'), file])).toMatchObject({ ok: true })
    expect(await ingest([noRobots, redirect('https://primjer.org/tajna.pdf'), file], { clientWebPdf: false })).toMatchObject({ ok: true })
    expect(await ingest([noRobots, redirect('https://169.254.169.254/tajna.pdf'), file], { clientWebPdf: false })).toMatchObject({ ok: false, code: 'forbidden_url' })
  })
  it('ni robots.txt ni citation_pdf_url ne vode izvan popisa', async () => {
    const log: Log = []
    await ingest([{ match: 'azop.hr/robots.txt', status: 302, headers: { location: 'https://primjer.org/r' }, body: '' }, { match: /./, body: pdf(TITLE) }], { log })
    expect(log.map((entry) => entry.url)).toEqual(['https://azop.hr/robots.txt'])
    const page: FakeRoute = { match: URL_OK, headers: { 'content-type': 'text/html' }, body: '<meta name="citation_pdf_url" content="https://primjer.org/x.pdf">' }
    const second: Log = []
    expect(await ingest([noRobots, page, { match: 'x.pdf', body: pdf(TITLE) }], { log: second })).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(second.some((entry) => entry.url.includes('primjer.org'))).toBe(false)
  })
  it('sluzbena domena koja se razrjesava u privatnu adresu odbija se pri spajanju', async () => {
    const asked: string[] = []
    const http = createHttpClient({ env: {}, throttleState: createThrottleState(), fetchImpl: createGuardedFetch({ resolve: async (host) => { asked.push(host); return [{ address: '169.254.169.254', family: 4 }] } }) })
    expect((await ingest([], { http })).ok).toBe(false)
    expect(asked).toEqual(['azop.hr'])
    await expect(http.getBytes(URL_OK)).rejects.toMatchObject({ code: 'forbidden_url' })
  })
  it('robots.txt, velicina i vrsta sadrzaja vrijede i ovdje', async () => {
    const file: FakeRoute = { match: 's.pdf', body: pdf(TITLE) }
    expect(await ingest([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /' }, file])).toMatchObject({ ok: false, code: 'robots_disallowed' })
    expect(await ingest([noRobots, file], { maxBytes: 100 })).toMatchObject({ ok: false, code: 'too_large' })
    expect(await ingest([noRobots, { match: 's.pdf', headers: { 'content-type': 'application/json' }, body: '{}' }])).toMatchObject({ ok: false, code: 'wrong_content_type' })
  })
  it('tekst drugog djela i naslov po kojem se pripadnost ne moze provjeriti odbijaju se', async () => {
    const other: FakeRoute = { match: 's.pdf', body: pdf('Godisnji izvjestaj o proracunu') }
    expect(await ingest([noRobots, other])).toMatchObject({ ok: false, code: 'wrong_work' })
    expect(await ingest([noRobots, { match: 's.pdf', body: pdf(TITLE) }], { title: 'Vodič' })).toMatchObject({ ok: false, code: 'wrong_work' })
  })
})

describe('PDF članka u Hrčku', () => {
  const FILE = 'https://hrcak.srce.hr/file/324788'
  const file: FakeRoute = { match: '/file/324788', body: pdf(TITLE) }
  it('cita se datoteka članka, uz stvarna pravila robots.txt', async () => {
    expect(isClientPdfAllowed(FILE)).toBe(true)
    expect(await ingest([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /pretraga*' }, file], { url: FILE })).toMatchObject({ ok: true, location: { via: 'web' } })
  })
  it.each(['https://hrcak.srce.hr/robots.txt', 'http://hrcak.srce.hr/file/1', 'https://hrcak.srce.hr/pretraga?q=x', 'https://hrcak.srce.hr/file/1?x=1', 'https://hrcak.srce.hr/file/1/../../pretraga', 'https://hrcak.srce.hr/clanak/1', 'https://dabar.srce.hr/file/1', 'https://x.hrcak.srce.hr/file/1', 'https://hrcak.srce.hr.evil.example/file/1', 'https://hrcak.srce.hr:8443/file/1'])('odbija %s bez zahtjeva', async (url) => {
    const log: Log = []
    expect(isClientPdfAllowed(url)).toBe(false)
    expect(await ingest([noRobots, { match: /./, body: pdf(TITLE) }], { url, log })).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(log).toEqual([])
  })
  it('zabrana u robots.txt i tekst drugog djela odbijaju se', async () => {
    expect(await ingest([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /' }, file], { url: FILE })).toMatchObject({ ok: false, code: 'robots_disallowed' })
    expect(await ingest([noRobots, { match: '/file/324788', body: pdf('Godisnji izvjestaj o proracunu') }], { url: FILE })).toMatchObject({ ok: false, code: 'wrong_work' })
  })
})

describe('registar politika izvora', () => {
  it('izricito odbijanje vrijedi za svakoga, i kad adresu nije poslao klijent; nespomenut host nije odbijen', async () => {
    for (const url of ['https://podaci.dzs.hr/x.pdf', 'https://novi-web.dzs.hr/x.pdf', 'https://www.hnb.hr/x.pdf', 'https://eur-lex.europa.eu/x.pdf', 'https://www.tportal.hr/x.pdf']) {
      expect(registerRefusal(new URL(url)), url).not.toBeNull()
      expect(isClientPdfAllowed(url), url).toBe(false)
    }
    const log: Log = []
    expect(await ingest([noRobots, { match: /./, body: pdf(TITLE) }], { url: 'https://podaci.dzs.hr/x.pdf', clientWebPdf: false, log })).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(log).toEqual([])
    for (const url of ['https://vlada.gov.hr/x.pdf', URL_OK, 'https://primjer.org/x.pdf']) expect(registerRefusal(new URL(url)), url).toBeNull()
  })
})

describe('zahtjev za PDF', () => {
  const parse = (extra: object) => parseFetchRequest({ projectId: 'p1', ...extra })
  it('PDF i DOI dijele istu granicu; oblik se provjerava', () => {
    expect(parse({ dois: ['10.1000/a'], pdfs: [{ url: URL_OK, title: TITLE, type: 'report', trust: true }] })).toEqual({ ok: true, value: { projectId: 'p1', dois: ['10.1000/a'], works: [], pdfs: [{ url: URL_OK, title: TITLE, type: 'report' }], links: [] } })
    expect(parse({ pdfs: [{ url: URL_OK, title: TITLE, type: 'izmisljeno' }] })).toMatchObject({ ok: true, value: { dois: [], pdfs: [{ url: URL_OK, title: TITLE }] } })
    const one = { url: URL_OK, title: TITLE }
    for (const bad of [{ dois: ['10.1000/a', '10.1000/b', '10.1000/c'], pdfs: [one] }, { pdfs: [] }, { pdfs: 'x' }, { pdfs: [{ url: URL_OK }] }, { pdfs: [{ title: TITLE }] }, { pdfs: [null] }]) expect(parse(bad).ok).toBe(false)
  })
})
