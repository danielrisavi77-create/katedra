// Knjige (nalaz testa engina 2026-12-20: profil FPZG trazi najmanje 3 knjige, a u radu ih je 0).
import { describe, expect, it } from 'vitest'
import { discoverSources } from './discover'
import { testClient } from './testing'
import { resolvePaperSpec } from '../writing-engine/paper-spec'

const NOW = new Date('2026-12-20T10:00:00Z')
const TOPIC = 'Populizam u komunikaciji političara na društvenim mrežama'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: TOPIC })
const bookWork = { id: 'https://openalex.org/W1', doi: null, title: 'Populism and social media: a handbook', display_name: 'Populism and social media: a handbook', publication_year: 2021, type: 'book', language: 'en', cited_by_count: 40,
  authorships: [{ author: { display_name: 'Ana Autor' } }], primary_location: { source: null, landing_page_url: null }, abstract_inverted_index: { Populism: [0], on: [1], social: [2], media: [3] } }

describe('pretraga knjiga', () => {
  it('OpenAlex dobiva filter vrste book|book-chapter, Crossref filter vrste knjige; knjiga ulazi u popis', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const http = testClient([
      { match: /api\.openalex\.org\/works.*type%3Abook/, body: { results: [bookWork] } },
      { match: 'api.openalex.org', body: { results: [] } },
      { match: 'api.crossref.org', body: { message: { items: [] } } },
    ], {}, log)
    const res = await discoverSources({ spec, topic: TOPIC, http, env: {}, now: NOW, classics: false })
    const urls = log.map((l) => decodeURIComponent(l.url))
    expect(urls.some((u) => /openalex\.org\/works\?.*type:book\|book-chapter/.test(u))).toBe(true)
    expect(urls.some((u) => /crossref\.org\/works\?.*type:book,type:monograph,type:edited-book,type:book-chapter/.test(u))).toBe(true)
    expect(res.coverage.some((r) => r.database === 'OpenAlex (knjige i poglavlja)' && r.hits === 1)).toBe(true)
    expect(res.candidates.some((c) => c.type === 'book')).toBe(true)
  })

  it('knjiga bez sazetka o glavnom pojmu teme ulazi u rad (ranije "mozda" jer nema drugog pojma), isti zapis kao clanak ne ulazi', async () => {
    const noAbstract = { ...bookWork, title: 'Populism: a handbook', display_name: 'Populism: a handbook', abstract_inverted_index: null }
    const run = (type: string) => discoverSources({ spec, topic: TOPIC, now: NOW, classics: false, env: {},
      http: testClient([{ match: /api\.openalex\.org\/works.*type%3Abook/, body: { results: [{ ...noAbstract, type }] } }, { match: 'api.openalex.org', body: { results: [] } }, { match: 'api.crossref.org', body: { message: { items: [] } } }]) })
    const asBook = await run('book')
    expect(asBook.candidates.map((c) => c.title)).toContain('Populism: a handbook')
    expect(asBook.candidates.find((c) => c.title === 'Populism: a handbook')).toMatchObject({ type: 'book', bucket: 'books' })
    const asArticle = await run('article')
    expect(asArticle.candidates.map((c) => c.title)).not.toContain('Populism: a handbook')
  })

  it('bez knjiga u registrima: jasno upozorenje; profil koji trazi knjige upozorava na manjak', async () => {
    const http = testClient([{ match: 'api.openalex.org', body: { results: [] } }, { match: 'api.crossref.org', body: { message: { items: [] } } }])
    const res = await discoverSources({ spec, topic: TOPIC, http, env: {}, now: NOW, classics: false })
    expect(res.warnings.join(' ')).toContain('Pretraga knjiga')
    const withMin = { ...spec, minSources: { ...spec.minSources, books: 3 } }
    const r2 = await discoverSources({ spec: withMin, topic: TOPIC, http, env: {}, now: NOW, classics: false })
    expect(r2.warnings.join(' ')).toMatch(/najmanje 3 knjige, a u popisu ih je 0/)
  })

  it('negativna kontrola: profil bez zahtjeva za knjige nema upozorenja o manjku, a spec bez knjiga ne trazi knjige', async () => {
    const http = testClient([{ match: 'api.openalex.org', body: { results: [] } }, { match: 'api.crossref.org', body: { message: { items: [] } } }])
    const noBooks = { ...spec, minSources: { ...spec.minSources, books: null }, sourceMix: { ...spec.sourceMix, books: 0 } }
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const res = await discoverSources({ spec: noBooks, topic: TOPIC, http: testClient([{ match: '', body: { results: [], message: { items: [] } } }], {}, log), env: {}, now: NOW, classics: false })
    expect(res.warnings.join(' ')).not.toMatch(/najmanje \d+ knjig/)
    expect(log.some((l) => decodeURIComponent(l.url).includes('type:book'))).toBe(false)
    void http
  })
})
