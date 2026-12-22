// Sedmi val, izvori (nalazi testa 9): web pogoci ne nestaju prije probira, sluzbeni izvori i knjige u kvotama, krivi autori, broj clanka
// umjesto stranice, isti propis dvaput, PDF web pogotka za puni tekst. Svaki popravak ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { referenceText } from '../../manuscript/reference-format'
import type { WebHit } from '../../manuscript/source-web'
import { resolvePaperSpec, type PaperSpec } from '../writing-engine/paper-spec'
import { EDITORS_NOTE, normalizeCrossrefItem } from './connectors/crossref'
import { CHAPTER_AUTHOR_NOTE, normalizeOpenAlexWork } from './connectors/openalex'
import { dedupeWorks, discoverSources, filtersFromSpec, isOfficialDocument, isReferenceWork, isSameWork, measureQuotas, mergeCandidates, screenItems, selectFromPool, type DiscoverPool, type RankedSource } from './discover'
import { ingestOpenFullText } from './fulltext'
import { belongsToWork } from './fulltext-quality'
import { isCorporateName, normalizeAuthor, reconcileAuthors, registryFirstPage, splitName } from './normalize'
import type { ScreenVerdict } from './screen'
import { testClient } from './testing'
import { candidateToManuscriptSource, type ProviderId, type SourceCandidate, type SourceConnector } from './types'
import { hitAuthors, institutionalAuthor, isPdfUrl, unverifiedWebCandidate } from './web-resolve'
import { validateWebSearchAnswer } from './web-search'

const NOW = new Date('2026-12-21T10:00:00Z')
const TOPIC = 'Društvene mreže i izborna participacija mladih u Hrvatskoj'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: TOPIC })
const hit = (over: Partial<WebHit> & { url: string; title: string }): WebHit => ({ authors: ['Horvat, Ana'], year: 2022, venue: null, doi: null, language: 'hr', type: 'clanak', why: '', ...over })
const ILISIN = hit({ url: 'https://primjer.hr/ilisin', title: 'Politika prema naraštajima: europski kontekst', authors: ['Ilišin, Vlasta'], year: 2003 })
const DZS = hit({ url: 'https://podaci.dzs.hr/2025/en/97122', title: 'Usage of ICT in households, 2025', authors: ['Državni zavod za statistiku'], venue: 'Državni zavod za statistiku', year: 2025, language: 'en', type: 'izvjestaj' })
const none = (id: ProviderId, candidates: SourceCandidate[] = []): SourceConnector => ({ id, label: id, async search() { return { candidates } } })
const ids: ProviderId[] = ['openalex', 'crossref', 'semanticscholar', 'pubmed', 'europepmc', 'core', 'doaj', 'hrcak']
const discover = (web: WebHit[], over: Partial<Parameters<typeof discoverSources>[0]> = {}) => discoverSources({ spec, topic: TOPIC, now: NOW, env: {}, http: testClient([]), connectors: Object.fromEntries(ids.map((id) => [id, none(id)])), web, ...over })

let n = 0
const mk = (type: RankedSource['type'], over: Partial<RankedSource> = {}): RankedSource => {
  n += 1
  const peerReviewed = type === 'article'
  return {
    id: `x:${n}`, doi: null, title: `Populizam ${n}`, authors: [{ family: `Autor${n}`, given: 'A' }], year: 2022, venue: null, type, url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed,
    retrievedAt: NOW.toISOString(), score: 0.5, relevance: 0.5, bucket: peerReviewed ? 'peerReviewed' : type === 'book' || type === 'chapter' ? 'books' : 'other', relevanceLevel: 'relevant', relevanceBasis: 'pojmovi', relevanceReason: 'Pogada temu.', headHit: true, ...over,
  }
}
const pool = (ranked: RankedSource[]): DiscoverPool => ({ ranked, coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['populizam'], rows: {} })
const quota = (over: Partial<PaperSpec['minSources']['mixCounts']>, books: number | null = null, total = 3): PaperSpec => ({ ...spec, minSources: { total, books, mixCounts: { primary: 0, peerReviewed: 0, books: 0, other: 0, ...over } }, researchPlan: { ...spec.researchPlan, inclusion: [] } })
const select = (s: PaperSpec, rows: Array<[RankedSource, ScreenVerdict]>) => selectFromPool(pool(rows.map(([r]) => r)), { spec: s, screening: { verdicts: new Map(rows.map(([r, v]) => [r.id, v])), reasons: new Map(rows.map(([r]) => [r.id, 'populizam: ključni pojam'])) } })

describe('web pogoci stizu do probira', () => {
  it('stariji rad i sluzbena statistika bez pojma teme idu na "mozda" i u pricuvu; isti takav rad iz registra ispada', async () => {
    const res = await discover([ILISIN, DZS])
    expect(res.maybe.map((c) => c.title).sort()).toEqual([ILISIN.title, DZS.title].sort())
    expect(res.reserve.map((c) => c.title).sort()).toEqual([ILISIN.title, DZS.title].sort())
    expect(res.candidates).toEqual([])
    expect(res.maybe.find((c) => c.year === 2003)?.relevanceReason).toContain('Stariji od vremenskog prozora')
    expect(res.webDropped).toBeUndefined()
    const registry: SourceCandidate = { ...unverifiedWebCandidate(ILISIN, NOW), id: 'openalex:W1', provider: ['openalex'] }
    const control = await discover([], { connectors: { ...Object.fromEntries(ids.map((id) => [id, none(id)])), openalex: none('openalex', [registry]) } })
    expect([...control.maybe, ...control.reserve, ...control.candidates]).toEqual([])
  })
  it('izuzece od curenja, zabranjen jezik i pravilo "bez autora" izbacuju pogodak, s razlogom u rezultatu i upozorenju', async () => {
    const res = await discover([ILISIN, { ...DZS, language: 'de' }, hit({ url: 'https://primjer.hr/a', title: 'Rad nepoznata autora', authors: [] })], { exclude: { titles: [ILISIN.title] } })
    expect([...res.maybe, ...res.reserve, ...res.candidates]).toEqual([])
    expect(res.webDropped?.map((d) => d.reason).sort()).toEqual(['jezik izvora (de) nije među dopuštenima', 'popis izuzeća (zaštita od curenja)', 'pravilo isključivanja: bez autora'])
    expect(res.warnings.join(' ')).toContain('Pogoci web pretrage koji nisu ušli na popis (3)')
  })
  it('ocjena "ne" ostavlja trag za web pogodak, a za obican kandidat registra ne', () => {
    const web = mk('report', { provider: ['web'] })
    const res = select(quota({}), [[web, 'no'], [mk('article'), 'no'], [mk('article'), 'yes']])
    expect(res.webDropped).toEqual([{ title: web.title, url: '', reason: 'ocjena "ne": populizam: ključni pojam' }])
  })
  it('probir uvijek dobiva web pogotke, i kad je popis pun', () => {
    const web = mk('report', { provider: ['web'], relevanceLevel: 'maybe', score: 0 })
    const list = pool([...Array.from({ length: 6 }, () => mk('article', { relevanceLevel: 'maybe' })), web, mk('report', { relevanceLevel: 'maybe', score: 0 })])
    expect(screenItems(list, 2).map((r) => r.id)).toEqual([list.ranked[0].id, list.ranked[1].id, web.id])
  })
})

describe('kvote: sluzbeni izvori, knjige, poglavlja, rjecnici', () => {
  it('prihvacen dokument sluzbene domene je sluzbeni izvor bez obzira na vrstu; clanak i ista vrsta na drugoj domeni nisu', () => {
    const dzs = mk('other', { url: 'https://podaci.dzs.hr/hr/podaci' })
    expect(isOfficialDocument(dzs)).toBe(true)
    expect(isOfficialDocument(mk('article', { url: 'https://podaci.dzs.hr/clanak', peerReviewed: false }))).toBe(false)
    expect(isOfficialDocument(mk('other', { url: 'https://dzs.hr.example.com/x' }))).toBe(false)
    const res = select(quota({ primary: 1 }), [[dzs, 'maybe'], [mk('article'), 'yes'], [mk('article'), 'yes'], [mk('article'), 'yes']])
    expect(res.quotas?.primary).toEqual({ need: 1, have: 1 })
    expect(select(quota({ primary: 1 }), [[dzs, 'no'], [mk('article'), 'yes'], [mk('article'), 'yes'], [mk('article'), 'yes']]).quotas?.primary.have).toBe(0)
  })
  it('poglavlja se navode uz knjige, ali ih ne zamjenjuju, ni za izricit zahtjev profila', () => {
    const chapters = [mk('chapter'), mk('chapter')]
    expect(measureQuotas(chapters, quota({ books: 2 }))).toMatchObject({ books: { need: 2, have: 0 }, chapters: 2, blocking: false, shortfalls: ['knjige 0 od 2, uz poglavlja u knjigama: 2 (omjer vrsta izvora za struku)'] })
    expect(measureQuotas(chapters, quota({}, 2))).toMatchObject({ profileBooks: { need: 2, have: 0 }, blocking: true })
    expect(measureQuotas([mk('book'), mk('book')], quota({}, 2))).toMatchObject({ chapters: 0, met: true })
  })
  it('monografija stize u probir i kad poglavlja vec pune skupinu', () => {
    const maybe = { relevanceLevel: 'maybe' as const }
    const book = mk('book', { ...maybe, score: 0 })
    const list = pool([...Array.from({ length: 4 }, () => mk('chapter', maybe)), book])
    expect(screenItems(list, 4, 1).map((r) => r.id)).toContain(book.id)
    expect(screenItems(list, 4, 0).map((r) => r.id)).not.toContain(book.id)
  })
  it('rjecnik je primarni izvor samo u jezicnoj temi; rad o rjecnicima nije rjecnik', () => {
    const dictionary = mk('book', { title: 'A dictionary of European anglicisms' })
    expect(isReferenceWork(mk('book', { title: 'Dictionary making: a handbook' }))).toBe(false)
    expect(isReferenceWork(mk('article', { title: 'Rječnik anglizama' }))).toBe(false)
    const language = { ...quota({ books: 1, primary: 1 }), sourceMixNote: 'lingvistika: primarni izvori su rječnici' }
    expect(measureQuotas([dictionary], language)).toMatchObject({ primary: { have: 1 }, books: { have: 0 } })
    expect(measureQuotas([dictionary], quota({ books: 1, primary: 1 }))).toMatchObject({ primary: { have: 0 }, books: { have: 1 } })
  })
})

describe('autori', () => {
  it('ustanova ostaje cijela i u popisu literature; osoba se razdvaja', () => {
    for (const body of ['Agencija za zaštitu osobnih podataka', 'Friedrich Ebert Stiftung', 'Ministère de la Culture', 'Državni zavod za statistiku']) {
      expect(splitName(body)).toEqual({ family: body, given: '' })
      const source = candidateToManuscriptSource({ ...mk('report'), title: 'Naslov', authors: [splitName(body)] })
      expect(referenceText(source)).toMatch(new RegExp(`^${body} \\(2022\\)`))
    }
    expect(splitName('Vlada Novak')).toEqual({ family: 'Novak', given: 'Vlada' })
    expect(isCorporateName('Ivana Erceg Ćurić')).toBe(false)
  })
  it('autor jednak nazivu tijela u pogotku nije osoba; kratice se ne citaju kao ime i prezime', () => {
    expect(hitAuthors({ authors: ['OSCE ODIHR'], venue: 'OSCE ODIHR' })).toEqual([{ family: 'OSCE/ODIHR', given: '' }])
    expect(hitAuthors({ authors: ['Europski parlament'], venue: 'Europski parlament' })).toEqual([{ family: 'Europski parlament', given: '' }])
    expect(hitAuthors({ authors: ['Ana Horvat'], venue: 'Hrčak' })).toEqual([{ family: 'Horvat', given: 'Ana' }])
  })
  it('izvjesce bez autora dobiva tijelo samo kad domena nosi njegovo ime', () => {
    const fes = { url: 'https://collections.fes.de/x', authors: [], venue: 'Friedrich Ebert Stiftung', type: 'izvjestaj' as const }
    expect(institutionalAuthor(fes)).toBe('Friedrich Ebert Stiftung')
    expect(institutionalAuthor({ ...fes, url: 'https://blog.example.com/x' })).toBeNull()
  })
  it('dvostruko prezime iz izvora sa zarezom ima prednost pred pogodjenim; druge rijeci imena ne mijenjaju autora', () => {
    const guessed = [splitName('Ivana Erceg Ćurić')]
    expect(guessed[0].family).toBe('Ćurić')
    expect(reconcileAuthors(guessed, [splitName('Erceg Ćurić, Ivana')])).toEqual([{ family: 'Erceg Ćurić', given: 'Ivana' }])
    expect(reconcileAuthors(guessed, [splitName('Erceg Ćurić, Marija')])).toEqual(guessed)
    expect(reconcileAuthors(guessed, [{ family: 'Ivana Erceg Ćurić', given: '' }])).toEqual(guessed)
  })
  it('prezimena velikim slovima postaju obicna; inicijali, kratice ustanova i obicna imena ostaju', () => {
    expect(normalizeAuthor({ family: 'CHESLEY', given: 'PAULA' })).toEqual({ family: 'Chesley', given: 'Paula' })
    expect(normalizeAuthor({ family: 'LAKSMAN-HUNTLEY', given: 'Myrna' })).toEqual({ family: 'Laksman-Huntley', given: 'Myrna' })
    expect(normalizeAuthor({ family: 'GLAVAN', given: 'Ljubica MILANOVIĆ' })).toEqual({ family: 'Milanović Glavan', given: 'Ljubica' })
    expect(normalizeAuthor({ family: 'OECD', given: '' })).toEqual({ family: 'OECD', given: '' })
    expect(normalizeAuthor({ family: 'Kannan', given: 'P.K.' })).toEqual({ family: 'Kannan', given: 'P.K.' })
  })
  const POELL = { id: 'https://openalex.org/W1', doi: 'https://doi.org/10.4324/9781315764832', title: 'Društvene mreže', publication_year: 2020, type: 'book', authorships: [{ author: { display_name: 'Thomas Poell' } }], biblio: { first_page: '67', last_page: '87' } }
  const EDITED = { DOI: '10.4324/9781315764832', title: ['Društvene mreže'], type: 'monograph', issued: { 'date-parts': [[2020]] }, editor: [{ given: 'Daniel', family: 'Trottier' }, { given: 'Christian', family: 'Fuchs' }] }
  it('zapis knjige sa stranicama poglavlja nosi napomenu; urednici iz Crossrefa ga ispravljaju, i kad je autor samo jedan', () => {
    const wrong = normalizeOpenAlexWork(POELL, NOW)!
    expect(wrong.registryNote).toBe(CHAPTER_AUTHOR_NOTE)
    expect(wrong.firstPage).toBeUndefined()
    expect(normalizeOpenAlexWork({ ...POELL, biblio: { first_page: '1', last_page: '300' } }, NOW)!.registryNote).toBeUndefined()
    const edited = normalizeCrossrefItem({ ...EDITED, editor: EDITED.editor.slice(0, 1) }, NOW)!
    expect(mergeCandidates(wrong, edited)).toMatchObject({ authors: [{ family: 'Trottier', given: 'Daniel' }], registryNote: EDITORS_NOTE })
    expect(normalizeCrossrefItem({ ...EDITED, author: [{ given: 'Ana', family: 'Horvat' }] }, NOW)).toMatchObject({ authors: [{ family: 'Horvat', given: 'Ana' }] })
  })
  it('pretraga provjerava autora takve knjige u Crossrefu; bez odgovora ostaje napomena za provjeru', async () => {
    const run = (http: ReturnType<typeof testClient>) => discover([], { http, connectors: { ...Object.fromEntries(ids.map((id) => [id, none(id)])), openalex: none('openalex', [normalizeOpenAlexWork(POELL, NOW)!]) } })
    const find = (res: Awaited<ReturnType<typeof run>>) => [...res.candidates, ...res.maybe, ...res.reserve].find((c) => c.doi === '10.4324/9781315764832')
    expect(find(await run(testClient([{ match: 'api.crossref.org/works/10.4324', body: { message: EDITED } }])))).toMatchObject({ authors: [{ family: 'Trottier' }, { family: 'Fuchs' }], registryNote: EDITORS_NOTE })
    expect(find(await run(testClient([])))).toMatchObject({ authors: [{ family: 'Poell' }], registryNote: CHAPTER_AUTHOR_NOTE })
  })
})

describe('naslov iz naziva datoteke i broj clanka', () => {
  it('naslov PDF-a iz naziva datoteke ustupa naslovu djela; pravi naslov rezultata i dalje ima prednost', () => {
    const url = 'https://www.culture.gouv.fr/content/Rapport_celf_2024_EN-LIGNE.pdf'
    const title = (search: string) => validateWebSearchAnswer(JSON.stringify({ kandidati: [{ url, naslov: 'Rapport annuel de la Commission', vrsta: 'izvjestaj' }] }), new Map([['culture.gouv.fr/content/Rapport_celf_2024_EN-LIGNE.pdf', { url, title: search, pageAge: null }]]), NOW).hits[0].title
    expect(title('Rapport celf 2024 EN LIGNE')).toBe('Rapport annuel de la Commission')
    expect(title('First Release')).toBe('Rapport annuel de la Commission')
    expect(title('Sasvim drugi dokument')).toBe('Sasvim drugi dokument')
  })
  it('broj clanka nije prva stranica', () => {
    for (const [first, last] of [['230704', '230704'], ['101493', null], ['e004206', null], ['17', '17']] as const) expect(registryFirstPage(first, last)).toBeNull()
    expect(registryFirstPage('210', '230')).toBe('210')
    expect(registryFirstPage('S12', 'S20')).toBe('S12')
  })
})

describe('isti propis pod dva zapisa', () => {
  const act = (title: string, venue: string, over: Partial<RankedSource> = {}) => mk('legal', { title, venue, authors: [], year: 2018, provider: ['narodne-novine'], ...over })
  const NAME = 'Zakon o provedbi Opće uredbe o zaštiti podataka'
  it('katalog i web pogodak su jedan akt, ostaje katalog; kad je katalog odbijen, ostaje web', () => {
    const catalog = act(NAME, 'Narodne novine 42/18')
    const web = act(`${NAME} (NN 42/2018)`, 'Narodne novine', { provider: ['web'], url: 'https://narodne-novine.nn.hr/eli/sluzbeni/2018/42/805' })
    expect(dedupeWorks([web, catalog]).map((c) => c.id)).toEqual([catalog.id])
    expect(dedupeWorks([web, catalog], new Map([[web.id, 'yes'], [catalog.id, 'maybe']])).map((c) => c.id)).toEqual([catalog.id])
    expect(dedupeWorks([web, catalog], new Map([[web.id, 'yes'], [catalog.id, 'no']])).map((c) => c.id)).toEqual([web.id])
  })
  it('negativne kontrole: stari zakon istog naziva, zakon o izmjenama i druga uredba su drugi akti', () => {
    const zr = act('Zakon o radu', 'Narodne novine 93/14, 151/22', { year: 2014 })
    expect(isSameWork(zr, act('Zakon o radu', 'Narodne novine 149/09', { year: 2009 }))).toBe(false)
    expect(isSameWork(zr, act('Zakon o izmjenama i dopunama Zakona o radu', 'Narodne novine 151/22', { year: 2022 }))).toBe(false)
    expect(isSameWork(act('Uredba (EU) 2016/679 o zaštiti pojedinaca', 'SL L 119'), act('Uredba (EU) 2016/680 o zaštiti pojedinaca', 'SL L 119'))).toBe(false)
    expect(isSameWork(act('Uredba (EU) 2016/679 o zaštiti pojedinaca', 'SL L 119'), act('Uredba (EU) 2016/679 (GDPR)', 'EUR-Lex'))).toBe(true)
  })
})

describe('puni tekst PDF-a web pogotka', () => {
  const PDF = 'https://primjer.org/rad.pdf'
  it('poveznicu dobiva sluzbeni dokument i izvor ocijenjen "da"; "mozda" s druge domene i zapis registra ne', () => {
    const web = (type: RankedSource['type'], url: string) => mk(type, { provider: ['web'], url })
    const rows: Array<[RankedSource, ScreenVerdict]> = [[web('report', 'https://azop.hr/s.pdf'), 'maybe'], [web('legal', PDF), 'yes'], [web('thesis', 'https://primjer.org/b.pdf'), 'maybe'], [mk('article', { url: 'https://primjer.org/c.pdf' }), 'yes']]
    const res = select(quota({}, null, 4), rows)
    expect(res.candidates).toHaveLength(4)
    expect(res.candidates.flatMap((c) => c.webPdfUrl ?? []).sort()).toEqual(['https://azop.hr/s.pdf', PDF])
    expect(isPdfUrl('https://primjer.org/stranica')).toBe(false)
  })
  it('PDF članka u Hrčku bez DOI-ja ulazi među pokušaje; s DOI-jem ga nalaze registri, a tuđa ili sitnija adresa nije Hrčkov PDF', () => {
    const hrcak = (over: Partial<RankedSource>) => mk('article', { provider: ['web', 'web-landing'], url: 'https://hrcak.srce.hr/clanak/427112', oaPdfUrl: 'https://hrcak.srce.hr/file/427112', ...over })
    const pdfs = (over: Partial<RankedSource>) => select(quota({}, null, 1), [[hrcak(over), 'maybe']]).candidates.flatMap((c) => c.webPdfUrl ?? [])
    expect(pdfs({ doi: null })).toEqual(['https://hrcak.srce.hr/file/427112'])
    expect(pdfs({ doi: '10.1234/abc' })).toEqual([])
    expect(pdfs({ doi: null, oaPdfUrl: 'https://hrcak.srce.hr.primjer.org/file/427112' })).toEqual([])
    expect(pdfs({ doi: null, oaPdfUrl: null })).toEqual([])
  })
  it('u aplikaciji (bez ocjene na posluzitelju) poveznicu dobiva samo sluzbeni PDF koji registar politika ne odbija', async () => {
    const report = (url: string, title: string) => hit({ url, title, type: 'izvjestaj' })
    const res = await discover([report('https://azop.hr/s.pdf', 'Prvi dokument'), report('https://podaci.dzs.hr/s.pdf', 'Drugi dokument'), report('https://primjer.org/s.pdf', 'Treci dokument')])
    for (const list of [res.maybe, res.reserve]) {
      expect(list).toHaveLength(3)
      expect(list.flatMap((c) => c.webPdfUrl ?? [])).toEqual(['https://azop.hr/s.pdf'])
    }
  })
  const TITLE = 'Smjernice o nadzoru radnika na radnom mjestu'
  const lines = [TITLE, ...Array.from({ length: 30 }, () => 'Poslodavac obradu podataka radnika temelji na zakonu i jasnoj obavijesti radniku.')]
  const ingest = (type: SourceCandidate['type'], webPdfUrl?: string) => ingestOpenFullText({ doi: null, oaPdfUrl: null, title: TITLE, type, ...(webPdfUrl ? { webPdfUrl } : {}) }, {
    env: {}, http: testClient([{ match: 'primjer.org/robots.txt', status: 404, body: '' }, { match: 'rad.pdf', body: buildPdf([{ paragraphs: [lines] }, { paragraphs: [lines] }], { labels: ['1', '2'] }) }]), trustCandidateUrl: false,
  })
  it('izvjesce se cita s vlastitim stranicama; bez poveznice nema dohvata, a kratak PDF uz knjigu (silabus) nije knjiga', async () => {
    const got = await ingest('report', PDF)
    expect(got).toMatchObject({ ok: true, location: { via: 'web' }, pagination: 'listed' })
    expect(await ingest('report')).toMatchObject({ ok: false, code: 'not_open_access' })
    expect(await ingest('book', PDF)).toMatchObject({ ok: false, code: 'wrong_work' })
  })
  it('presuda na drugom jeziku prepoznaje se po broju predmeta; druga presuda ne', () => {
    const text = (body: string) => ({ passages: [{ text: body }] }) as never
    expect(belongsToWork(text('CASE OF BĂRBULESCU v. ROMANIA (Application no. 61496/08)'), { title: 'Bărbulescu protiv Rumunjske, br. 61496/08' })).toBe(true)
    expect(belongsToWork(text('CASE OF LIBERT v. FRANCE (Application no. 588/13)'), { title: 'Bărbulescu protiv Rumunjske, br. 61496/08' })).toBe(false)
  })
})
