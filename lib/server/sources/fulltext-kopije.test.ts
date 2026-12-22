// Otvorene kopije bez izravnog PDF-a: Europe PMC XML, repozitoriji DSpace 7 i Ured za publikacije EU (uzroci neuspjeha iz testa engina, prosinac 2026.).
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { jatsText } from './connectors/jats'
import { ingestOpenFullText, type FullTextOptions } from './fulltext'
import { cellarDocument, dspaceItem, dspacePdfUuid } from './landing'
import { testClient, type FakeRoute } from './testing'

const DOI = '10.1000/turnout.1'
const TITLE = 'Social networks and voter turnout'
const LINE = 'Social networks and voter turnout are linked because voting spreads between friends in every observed wave.'
const PDF = buildPdf([{ paragraphs: [[TITLE], Array.from({ length: 50 }, () => LINE)] }])
const LONG = LINE.repeat(50)
const UUID = '60863795-85cf-475f-93ba-d12e825fd8c0'
const FILE = 'e7fd9f16-786d-41a5-8e48-a77461545be1'
const html = { 'content-type': 'text/html' }
const xmlType = { 'content-type': 'application/xml' }

type Log = Array<{ url: string; headers: Record<string, string> }>
const registry = (locations: object[], epmc: object[] = []): FakeRoute[] => [
  { match: 'api.openalex.org', body: { best_oa_location: null, locations } },
  { match: 'webservices/rest/search', body: { resultList: { result: epmc } } },
]
const landing = (landing_page_url: string, version = 'publishedVersion') => ({ is_oa: true, pdf_url: null, landing_page_url, version })
const run = (routes: FakeRoute[], log: Log = [], options: Partial<FullTextOptions> = {}) =>
  ingestOpenFullText({ doi: DOI, oaPdfUrl: null, title: TITLE }, { http: testClient(routes, {}, log), env: {}, ...options })
const noRobots: FakeRoute = { match: '/robots.txt', status: 404, body: '' }

const article = (body: string, title = TITLE) => `<?xml version="1.0"?><!DOCTYPE article><article><front><article-meta><article-id pub-id-type="doi">10.9/other</article-id><title-group><article-title>${title}</article-title></title-group>
<contrib-group><contrib><name><surname>Kernell</surname><given-names>Georgia</given-names></name></contrib></contrib-group><abstract><p>Abstract text.</p></abstract></article-meta></front>
<body>${body}</body><back><ref-list><ref>Riker 1968 popis literature</ref></ref-list></back><sub-article><body><p>Reviewer report.</p></body></sub-article></article>`
const SECTION = `<sec><label>1<x>. </x></label><title>Introduction</title><p>Voting is <italic>contagious</italic> [<xref>1</xref>] &amp; social.<sup><xref>2</xref></sup></p><table-wrap><p>9 9 9</p></table-wrap><p>${LONG}</p></sec>`
const EPMC = { id: '1', source: 'MED', doi: DOI, pmcid: 'PMC10582593', title: TITLE, pubYear: '2023', isOpenAccess: 'Y' }

describe('Europe PMC XML umjesto PDF-a', () => {
  it('odlomci su naslov, autori, sažetak i tijelo; literatura, tablice i recenzije ne ulaze', () => {
    const got = jatsText(article(SECTION))
    expect(got?.text.split('\n\n').slice(0, 6)).toEqual([TITLE, 'Georgia Kernell', 'DOI: 10.9/other', 'Abstract text.', '1. Introduction', 'Voting is contagious [1] & social.'])
    expect(got?.text).not.toMatch(/popis literature|Reviewer|9 9 9/)
    expect(jatsText(article(''))).toBeNull()
    expect(jatsText('<html><body><p>x</p></body></html>')).toBeNull()
  })

  it('PDF iza zastite (403): čita se XML istog rada, bez stranica', async () => {
    const got = await run([...registry([], [EPMC]), { match: 'ptpmcrender', status: 403, body: 'x' }, { match: 'PMC10582593/fullTextXML', body: article(SECTION), headers: xmlType }])
    expect(got).toMatchObject({ ok: true, pagination: 'dropped', location: { via: 'europepmc', format: 'jats' } })
    if (got.ok) expect(got.record.passages.every((p) => p.pageLabel === null)).toBe(true)
  })

  it('negativne kontrole: rad izvan otvorenog podskupa, samo sažetak i XML drugog rada', async () => {
    const log: Log = []
    const xml = (body: string): FakeRoute => ({ match: 'fullTextXML', body, headers: xmlType })
    expect(await run([...registry([], [{ ...EPMC, isOpenAccess: 'N' }]), xml(article(SECTION))], log)).toMatchObject({ ok: false, code: 'not_open_access' })
    expect(log.some((l) => l.url.includes('fullTextXML'))).toBe(false)
    const only = [{ ...EPMC, fullTextUrlList: { fullTextUrl: [] } }]
    const codes = async (body: string) => { const got = await run([...registry([], only), { match: 'ptpmcrender', status: 403, body: 'x' }, xml(body)]); return got.ok === false ? got.attempts.map((a) => a.failure) : [] }
    expect(await codes(article('<p>Kratko.</p>'))).toContain('incomplete')
    expect(await codes(article(`<p>${'Something else entirely about fisheries. '.repeat(150)}</p>`, 'Fisheries policy in Norway'))).toContain('wrong_work')
  })
})

const bundles = (files: object[]) => ({ _embedded: { bundles: [
  { name: 'TEXT', _embedded: { bitstreams: { _embedded: { bitstreams: [{ uuid: UUID, name: 'rad.pdf.txt' }] } } } },
  { name: 'ORIGINAL', _embedded: { bitstreams: { _embedded: { bitstreams: files } } } },
] } })
const dspace = (extra: FakeRoute[] = []): FakeRoute[] => [
  ...extra, noRobots,
  { match: '/server/api/pid/find', body: { uuid: UUID } },
  { match: `/items/${UUID}/bundles`, body: bundles([{ uuid: FILE, name: 'rad.pdf', sizeBytes: 10 }]) },
  { match: `/bitstreams/${FILE}/content`, body: PDF },
  { match: 'repo.example.org/handle/10251/220245', body: '<html><ds-app></ds-app></html>', headers: html },
]
const HANDLE = 'https://repo.example.org/handle/10251/220245'

describe('repozitorij DSpace 7 (stranica bez poveznica)', () => {
  it('PDF se nalazi preko javnog REST servisa; stranice rukopisa ne postaju stranice časopisa', async () => {
    expect(await run([...registry([landing(HANDLE)]), ...dspace()])).toMatchObject({ ok: true, pagination: 'dropped', location: { version: null } })
  })

  it('spora stranica zapisa: servis se pita i kad stranica istekne', async () => {
    const client = testClient([...registry([landing(HANDLE)]), ...dspace()])
    const slow = { ...client, getBytes: async (url: string, o: Parameters<typeof client.getBytes>[1]) => {
      if (url !== HANDLE) return client.getBytes(url, o)
      await o?.beforeHop?.(new URL(url))
      throw Object.assign(new Error('Isteklo vrijeme zahtjeva.'), { code: 'timeout' })
    } }
    expect(await run([], [], { http: slow })).toMatchObject({ ok: true })
  })

  it('negativne kontrole: robots.txt brani servis, datoteka je zatvorena (401), host nije DSpace 7', async () => {
    const log: Log = []
    const attempts = async (extra: FakeRoute[], l: Log = []) => { const got = await run([...registry([landing(HANDLE)]), ...dspace(extra)], l); return got.ok === false ? got.code : 'ok' }
    expect(await attempts([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /server/' }], log)).toBe('robots_disallowed')
    expect(log.some((l) => l.url.includes('/server/api'))).toBe(false)
    expect(await attempts([{ match: '/content', status: 401, body: 'x' }])).toBe('fetch_failed')
    expect(await attempts([{ match: '/server/api', status: 404, body: 'x' }])).toBe('wrong_content_type')
    expect(await attempts([{ match: '/server/api', body: '<html></html>', headers: html }])).toBe('wrong_content_type')
  })

  it('prepoznaje samo zapise i uzima samo PDF iz izvornih datoteka koji stane u granicu', () => {
    expect(dspaceItem(`https://r.org/entities/publication/${UUID}`)).toMatchObject({ origin: 'https://r.org', uuid: UUID })
    expect(dspaceItem('https://r.org/search?query=handle/1/2')).toBeNull()
    expect(dspacePdfUuid(bundles([{ uuid: UUID, name: 'velik.pdf', sizeBytes: 99 }, { uuid: FILE, name: 'rad.PDF', sizeBytes: 5 }]), 10)).toBe(FILE)
    expect(dspacePdfUuid(bundles([{ uuid: FILE, name: 'podaci.xlsx' }]), 10)).toBeNull()
    expect(dspacePdfUuid({ status: 500 }, 10)).toBeNull()
  })
})

describe('Ured za publikacije EU', () => {
  const page = `https://op.europa.eu/en/publication-detail/-/publication/${UUID}/language-en`
  const work = `publications.europa.eu/resource/cellar/${UUID}`
  const opPage: FakeRoute = { match: 'op.europa.eu/en/publication-detail', body: '<html></html>', headers: html }

  it('PDF se traži od Cellara; popis više datoteka (HTTP 300) vodi na prvu', async () => {
    const log: Log = []
    expect(await run([...registry([landing(page)]), noRobots, opPage, { match: work, body: PDF }], log)).toMatchObject({ ok: true })
    expect(log.find((l) => l.url.includes(work))?.headers).toMatchObject({ accept: 'application/pdf', 'accept-language': 'en' })
    expect(await run([...registry([landing(page)]), noRobots, opPage, { match: `${work}.0001.01/DOC_1`, body: PDF }, { match: work, status: 300, body: '<html></html>', headers: html }])).toMatchObject({ ok: true })
  })

  it('negativne kontrole: robots.txt Cellara vrijedi, a druge stranice nisu publikacije', async () => {
    expect(await run([...registry([landing(page)]), { match: 'publications.europa.eu/robots.txt', body: 'User-agent: *\nDisallow: /' }, noRobots, opPage, { match: work, body: PDF }])).toMatchObject({ ok: false, code: 'robots_disallowed' })
    expect(cellarDocument(`https://op.europa.eu.evil.example/en/publication-detail/-/publication/${UUID}`)).toBeNull()
    expect(cellarDocument('https://op.europa.eu/en/home')).toBeNull()
  })
})

describe('ista datoteka iza dvije adrese registra', () => {
  it('odbijena datoteka ne preuzima se ponovno, a druga datoteka da', async () => {
    const via = (path: string) => ({ is_oa: true, pdf_url: `https://repo.example.org/${path}`, version: 'publishedVersion' })
    const hop = (path: string, to: string): FakeRoute => ({ match: `repo.example.org/${path}`, status: 302, headers: { location: `https://repo.example.org/${to}` }, body: '' })
    const count = async (second: string) => {
      const log: Log = []
      await run([...registry([via('a'), via('b')]), noRobots, hop('a', 'file1.pdf'), hop('b', second), { match: /file\d\.pdf/, body: PDF }], log, { extractPdf: async () => ({ tooManyPages: true }) })
      return log.filter((l) => /file\d\.pdf/.test(l.url)).length
    }
    expect(await count('file1.pdf')).toBe(1)
    expect(await count('file2.pdf')).toBe(2)
  })
})

describe('djelo bez DOI-ja (OpenAlex ID)', () => {
  const work = (extra: FakeRoute[], id: string, log: Log = [], options: Partial<FullTextOptions> = {}) => ingestOpenFullText({ doi: null, openalexId: id, oaPdfUrl: null, title: '' }, { http: testClient([...extra, { match: 'api.openalex.org/works/W77', body: { title: TITLE, authorships: [], locations: [{ is_oa: true, pdf_url: 'https://repo.example.org/a.pdf', version: null }] } }, noRobots, { match: 'a.pdf', body: PDF }], {}, log), env: {}, ...options })

  it('lokaciju i naslov za provjeru pripadnosti daje registar', async () => {
    const log: Log = []
    expect(await work([], 'W77', log)).toMatchObject({ ok: true, location: { via: 'openalex' } })
    expect(log.filter((l) => l.url.startsWith('https://api.openalex.org/works/W77?'))).toHaveLength(2)
  })

  it('negativne kontrole: robots.txt, privatna adresa iz registra, PDF drugog rada i neispravan ID', async () => {
    expect(await work([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /' }], 'W77')).toMatchObject({ ok: false, code: 'robots_disallowed' })
    expect(await work([{ match: 'api.openalex.org', body: { locations: [{ is_oa: true, pdf_url: 'http://169.254.169.254/latest' }] } }], 'W77')).toMatchObject({ ok: false, code: 'forbidden_url' })
    expect(await work([{ match: 'a.pdf', body: buildPdf([{ paragraphs: [['Fisheries policy in Norway'], Array.from({ length: 50 }, () => 'Something else entirely about cod quotas and the northern fleet in the winter season.')] }]) }], 'W77')).toMatchObject({ ok: false, code: 'wrong_work' })
    const log: Log = []
    expect(await work([], 'W77/../../authors/A1', log)).toMatchObject({ ok: false, code: 'not_open_access' })
    expect(log).toEqual([])
  })
})
