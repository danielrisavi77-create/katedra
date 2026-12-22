import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { connectorsForDatabase } from './connectors'
import { core, normalizeCoreWork } from './connectors/core'
import { crossref, crossrefLookupDoi, normalizeCrossrefItem } from './connectors/crossref'
import { doaj, normalizeDoajResult } from './connectors/doaj'
import { europepmc, normalizeEpmcResult } from './connectors/europepmc'
import { hrcak } from './connectors/hrcak'
import { eurlex, eurlexCelexUrl } from './connectors/manual'
import { invertedIndexToText, normalizeOpenAlexWork, openalex, openalexOaByDoi } from './connectors/openalex'
import { normalizePubmedSummary, parseEfetchAbstracts, pubmed } from './connectors/pubmed'
import { normalizeS2Paper, semanticscholar } from './connectors/semanticscholar'
import { parseUnpaywall } from './connectors/unpaywall'
import { plainQuery } from './normalize'
import { testClient } from './testing'
import { candidateToManuscriptSource } from './types'
import { mergeCandidates } from './discover'

const dir = path.join(__dirname, '__fixtures__')
const json = (name: string) => JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
const text = (name: string) => readFileSync(path.join(dir, name), 'utf8')
const NOW = new Date('2026-12-11T10:00:00Z')

describe('normalizacija po konektoru', () => {
  it('OpenAlex: DOI, autori, apstrakt iz inverznog indeksa, OA PDF, recenzija samo za casopis', () => {
    const [a, b, bad] = json('openalex.json').results
    const c = normalizeOpenAlexWork(a, NOW)!
    expect(c).toMatchObject({ id: 'doi:10.1000/euro.1', doi: '10.1000/euro.1', year: 2021, type: 'article', language: 'en', citedBy: 40, peerReviewed: true, oaPdfUrl: 'https://repo.example.org/files/euro1.pdf', provider: ['openalex'], retrievedAt: NOW.toISOString() })
    expect(c.authors).toEqual([{ family: 'Horvat', given: 'Ivan' }, { family: 'Kovač', given: 'Marija' }])
    expect(c.abstract).toBe('Euroskepticism in Croatia is studied')
    const preprint = normalizeOpenAlexWork(b, NOW)!
    expect(preprint).toMatchObject({ id: 'openalex:W222', type: 'preprint', peerReviewed: false, oaPdfUrl: null, doi: null })
    expect(normalizeOpenAlexWork(bad, NOW)).toBeNull()
    expect(invertedIndexToText(null)).toBeNull()
  })

  it('Crossref: DOI malim slovima, JATS ociscen, knjiga nije recenzirana, stavka bez DOI-ja odbacena', () => {
    const items = json('crossref.json').message.items
    const art = normalizeCrossrefItem(items[0], NOW)!
    expect(art).toMatchObject({ id: 'doi:10.1000/euro.1', year: 2021, venue: 'Croatian Political Science Review', peerReviewed: true, citedBy: 45 })
    expect(art.abstract).toBe('Euroskepticism in Croatia is studied with survey data.')
    expect(art.oaPdfUrl).toBeNull()
    expect(normalizeCrossrefItem(items[1], NOW)).toMatchObject({ type: 'book', peerReviewed: false, language: 'hr', year: 2019 })
    expect(normalizeCrossrefItem(items[2], NOW)).toBeNull()
  })

  // RP3 nalaz (RP8): FPZG pravilo stranice iz sažetka treba prvu stranicu članka iz registra.
  it('prva stranica članka: Crossref `page` i OpenAlex `biblio.first_page` idu u kandidata i u izvor rada', () => {
    const crossrefItem = normalizeCrossrefItem({ DOI: '10.1000/x', title: ['Naslov'], type: 'journal-article', page: '338-355' }, NOW)!
    expect(crossrefItem.firstPage).toBe('338')
    expect(candidateToManuscriptSource(crossrefItem).firstPage).toBe('338')
    expect(normalizeOpenAlexWork({ id: 'https://openalex.org/W1', title: 'Naslov', type: 'article', biblio: { first_page: '12', last_page: '30' } }, NOW)!.firstPage).toBe('12')
    // Broj clanka nije stranica (Kernell 2023: "prva str. 230704"); stari je test e-oznaku "e1234" krivo vodio kao stranicu.
    for (const [first_page, last_page] of [['230704', '230704'], ['101493', null], ['e1234', null], ['3791', null], ['3791', '3791']] as const) {
      expect('firstPage' in normalizeOpenAlexWork({ id: 'https://openalex.org/W1', title: 'Naslov', type: 'article', biblio: { first_page, last_page } }, NOW)!).toBe(false)
    }
    expect(normalizeOpenAlexWork({ id: 'https://openalex.org/W1', title: 'Naslov', type: 'article', biblio: { first_page: '3791', last_page: '3799' } }, NOW)!.firstPage).toBe('3791')
    // Negativne kontrole: bez stranice ili s nejasnim zapisom nema polja (ni u izvoru rada).
    const none = normalizeCrossrefItem({ DOI: '10.1000/y', title: ['Naslov'], type: 'journal-article', page: 'n/a' }, NOW)!
    expect('firstPage' in none).toBe(false)
    expect('firstPage' in candidateToManuscriptSource(none)).toBe(false)
    expect('firstPage' in normalizeOpenAlexWork({ id: 'https://openalex.org/W2', title: 'Naslov', type: 'article' }, NOW)!).toBe(false)
    // Spajanje istog rada iz dvaju registara zadržava prvu stranicu koju je dao bilo koji.
    expect(mergeCandidates(none, crossrefItem).firstPage).toBe('338')
  })

  it('Semantic Scholar: arXiv bez DOI-ja je preprint', () => {
    const [a, b] = json('semanticscholar.json').data
    expect(normalizeS2Paper(a, NOW)).toMatchObject({ id: 'doi:10.1000/euro.1', type: 'article', peerReviewed: true, oaPdfUrl: 'https://repo.example.org/files/euro1.pdf' })
    expect(normalizeS2Paper(b, NOW)).toMatchObject({ id: 'semanticscholar:arx9', type: 'preprint', peerReviewed: false })
  })

  it('PubMed: sazetak iz efetch XML-a s oznakama odjeljaka, autori "Prezime Inicijali"', () => {
    const abstracts = parseEfetchAbstracts(text('pubmed-efetch.xml'))
    expect(abstracts['111']).toBe('BACKGROUND: Vaccination matters. RESULTS: Attitudes are mixed & changing.')
    expect(abstracts['222']).toBeUndefined()
    const sums = json('pubmed-esummary.json').result
    const c = normalizePubmedSummary(sums['111'], abstracts['111'], NOW)!
    expect(c).toMatchObject({ id: 'doi:10.3325/cmj.2021.62.1', title: 'Vaccination attitudes in Croatia', year: 2021, language: 'en', peerReviewed: true, url: 'https://pubmed.ncbi.nlm.nih.gov/111/' })
    expect(c.authors).toEqual([{ family: 'Horvat', given: 'I' }, { family: 'Van Der Berg', given: 'JK' }])
    expect(normalizePubmedSummary(sums['222'], null, NOW)).toMatchObject({ id: 'pubmed:222', type: 'preprint', peerReviewed: false })
  })

  it('Europe PMC: PMC PDF samo kad je OA, preprint nije recenziran', () => {
    const [a, b] = json('europepmc.json').resultList.result
    expect(normalizeEpmcResult(a, NOW)).toMatchObject({ doi: '10.3325/cmj.2021.62.1', oaPdfUrl: 'https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC999&blobtype=pdf', abstract: 'Background Vaccination matters.', peerReviewed: true })
    expect(normalizeEpmcResult(b, NOW)).toMatchObject({ type: 'preprint', peerReviewed: false, oaPdfUrl: null })
  })

  it('CORE: nikad ne tvrdi recenziju; DOAJ: hr jezik, fulltext je url a ne PDF', () => {
    const c = normalizeCoreWork(json('core.json').results[0], NOW)!
    expect(c).toMatchObject({ oaPdfUrl: 'https://core.ac.uk/download/pdf/4242.pdf', peerReviewed: false, abstract: 'Core abstract', language: 'en' })
    const d = normalizeDoajResult(json('doaj.json').results[0], NOW)!
    expect(d).toMatchObject({ id: 'doi:10.20901/pm.57.1', language: 'hr', peerReviewed: true, oaPdfUrl: null, url: 'https://hrcak.srce.hr/clanak/1', year: 2020 })
  })

  it('Unpaywall: zatvoren pristup daje null', () => {
    expect(parseUnpaywall(json('unpaywall.json'))).toMatchObject({ pdfUrl: 'https://repo.example.org/files/euro1.pdf', license: 'cc-by', oaStatus: 'gold' })
    expect(parseUnpaywall(json('unpaywall-closed.json'))).toBeNull()
  })
})

describe('konektori: zahtjevi i odgovori (bez mreze)', () => {
  const ctxFor = (routes: Parameters<typeof testClient>[0], env: Record<string, string> = {}, log: Array<{ url: string; headers: Record<string, string> }> = []) => ({ http: testClient(routes, env, log), env, limit: 10, yearFrom: 2016, now: NOW })

  it('OpenAlex salje kontakt e-postu, filter godine i uljudan User-Agent', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const res = await openalex.search('euroskepticizam AND Hrvatska', ctxFor([{ match: 'api.openalex.org/works', body: json('openalex.json') }], { KATEDRA_CONTACT_EMAIL: 'kontakt@example.org' }, log))
    expect(res.candidates).toHaveLength(2)
    expect(log[0].url).toContain('mailto=kontakt%40example.org')
    expect(log[0].url).toContain('from_publication_date%3A2016-01-01')
    expect(log[0].url).not.toContain('AND')
    expect(log[0].headers['user-agent']).toContain('mailto:kontakt@example.org')
  })

  it('OpenAlex API kljuc (obvezan od 2026.) ide u zaglavlje, nikad u URL', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const env = { OPENALEX_API_KEY: 'xxxxxxxx' }
    await openalex.search('euro', ctxFor([{ match: 'api.openalex.org/works', body: json('openalex.json') }], env, log))
    await openalexOaByDoi(testClient([{ match: 'api.openalex.org/works/doi', body: { best_oa_location: null } }], env, log), '10.1000/a', env)
    expect(log).toHaveLength(2)
    for (const entry of log) {
      expect(entry.headers.authorization).toBe('Bearer xxxxxxxx')
      expect(entry.url).not.toContain('xxxxxxxx')
    }
  })

  it('Crossref: pretraga i provjera DOI-ja (404 daje null)', async () => {
    const res = await crossref.search('euro', ctxFor([{ match: 'api.crossref.org/works?', body: json('crossref.json') }]))
    expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1000/euro.1', 'doi:10.1000/book.7'])
    const http = testClient([{ match: '/works/10.1000%2Feuro.1', body: { message: json('crossref.json').message.items[0] } }])
    expect((await crossrefLookupDoi(http, '10.1000/euro.1', {}))?.id).toBe('doi:10.1000/euro.1')
    expect(await crossrefLookupDoi(http, '10.9999/nepostojeci', {})).toBeNull()
  })

  it('Crossref: select ne trazi nepostojece polje `language` (API bi odgovorio 400 select-not-available)', async () => {
    // Snimljen odgovor stvarnog API-ja za select=...,language,... (HTTP 400, "validation-failure").
    const reject = { status: 400, body: { status: 'failed', 'message-type': 'validation-failure', message: [{ type: 'select-not-available', value: 'language' }] } }
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const routes = [{ match: /select=[^&]*language/, ...reject }, { match: 'api.crossref.org/works?', body: json('crossref.json') }]
    const res = await crossref.search('populizam društvene mreže', ctxFor(routes, {}, log))
    expect(res.candidates.length).toBeGreaterThan(0)
    expect(decodeURIComponent(log[0].url)).not.toMatch(/select=[^&]*language/)
    // Negativna kontrola: upit sa starim selectom stvarno pada na http_error.
    await expect(ctxFor(routes, {}, []).http.getJson('https://api.crossref.org/works?select=DOI,language', { limiter: 'crossref' })).rejects.toMatchObject({ code: 'http_error' })
  })

  it('Semantic Scholar salje kljuc samo kad postoji', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    await semanticscholar.search('euro', ctxFor([{ match: 'semanticscholar.org', body: json('semanticscholar.json') }], { SEMANTIC_SCHOLAR_API_KEY: 'k1' }, log))
    expect(log[0].headers['x-api-key']).toBe('k1')
    const log2: Array<{ url: string; headers: Record<string, string> }> = []
    await semanticscholar.search('euro', ctxFor([{ match: 'semanticscholar.org', body: json('semanticscholar.json') }], {}, log2))
    expect(log2[0].headers['x-api-key']).toBeUndefined()
  })

  it('PubMed: esearch -> esummary -> efetch, booleov upit ostaje', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const res = await pubmed.search('vaccin* AND Croatia', ctxFor([
      { match: 'esearch.fcgi', body: json('pubmed-esearch.json') },
      { match: 'esummary.fcgi', body: json('pubmed-esummary.json') },
      { match: 'efetch.fcgi', body: text('pubmed-efetch.xml') },
    ], {}, log))
    expect(res.candidates).toHaveLength(2)
    expect(res.candidates[0].abstract).toContain('Vaccination matters')
    expect(log[0].url).toContain('term=vaccin*+AND+Croatia')
  })

  it('Europe PMC, CORE (kljuc u zaglavlju) i DOAJ vracaju kandidate', async () => {
    expect((await europepmc.search('vaccin', ctxFor([{ match: 'europepmc/webservices', body: json('europepmc.json') }]))).candidates).toHaveLength(2)
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    expect((await core.search('euro', ctxFor([{ match: 'api.core.ac.uk', body: json('core.json') }], { CORE_API_KEY: 'ck' }, log))).candidates).toHaveLength(1)
    expect(log[0].headers.authorization).toBe('Bearer ck')
    expect((await doaj.search('euro AND hrvatska', ctxFor([{ match: 'doaj.org/api/search/articles/', body: json('doaj.json') }]))).candidates).toHaveLength(1)
  })

  it('rucni konektori ne vracaju kandidate nego poveznicu', async () => {
    const ctx = ctxFor([])
    // Bez lokalnog indeksa Hrčak vraća samo poveznicu (indeks: connectors/hrcak.test.ts).
    const h = await hrcak.search('euroskepticizam', { ...ctx, env: { KATEDRA_HRCAK_INDEX: '/nema/indeksa.json.gz' } })
    expect(h.candidates).toEqual([])
    expect(h.manualLink).toContain('hrcak.srce.hr')
    expect((await eurlex.search('GDPR AND zaštita', ctx)).manualLink).toContain('text=GDPR%20za%C5%A1tita')
    expect(eurlexCelexUrl('32016R0679')).toBe('https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679')
    expect(eurlexCelexUrl('../x')).toBeNull()
  })

  it('ime baze iz plana vodi na konektore; nepoznate i institucijske baze nemaju konektor', () => {
    expect(connectorsForDatabase('Crossref i OpenAlex')).toEqual(['crossref', 'openalex'])
    expect(connectorsForDatabase('DOAJ i Semantic Scholar')).toEqual(['semanticscholar', 'doaj'])
    expect(connectorsForDatabase('PubMed i MEDLINE')).toEqual(['pubmed'])
    expect(connectorsForDatabase('PubMed Central')).toEqual(['europepmc'])
    expect(connectorsForDatabase('Hrčak')).toEqual(['hrcak'])
    expect(connectorsForDatabase('Narodne novine')).toEqual(['narodne-novine'])
    expect(connectorsForDatabase('Scopus')).toEqual([])
    expect(connectorsForDatabase('katalog NSK')).toEqual([])
    expect(plainQuery('a* AND "b c" OR (d)')).toBe('a b c d')
  })
})
