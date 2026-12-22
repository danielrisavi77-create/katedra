// @vitest-environment node
// Popravci iz desetog testa (t4 pravo, t5 psihologija, t6 strojarstvo, t7 sestrinstvo): službeni i temeljni izvori, knjige, upiti,
// podaci za popis literature. Uz svaki popravak negativna kontrola.
import { describe, expect, it } from 'vitest'

import type { WebHit } from '../../manuscript/source-web'
import { sourceProvenance } from '../../manuscript/source-provenance'
import { abstractExcerpt } from '../writing-engine/source-context'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { anchorLevel } from './classics'
import { bookQueries, conceptCoverage, conceptQueries, conceptVerdict, croatianQueries, topicConcepts, type ProposedConcept } from './concepts'
import { normalizeEpmcResult } from './connectors/europepmc'
import { normalizeOpenAlexWork } from './connectors/openalex'
import { coreCroatianTerms, coreEnglishTerms, findCoreLiterature } from './core-literature'
import { discoverSources, mergeCandidates } from './discover'
import { landingMetadata } from './landing'
import { alignAuthors, authorFromNames, baseCandidate, registryVolume, splitName } from './normalize'
import { testClient } from './testing'
import type { SourceCandidate } from './types'
import { doiFromUrl, judgmentCelex, resolveWebHit } from './web-resolve'

const NOW = new Date('2026-12-22T10:00:00Z')
const hit = (over: Partial<WebHit>): WebHit => ({ url: 'https://example.org/x', title: 'Naslov', authors: [], year: null, venue: null, doi: null, language: 'en', type: 'clanak', why: '', ...over })
const json = (body: object) => ({ body, headers: { 'content-type': 'application/json' } })
const NURSING = { topic: 'Sestrinska skrb i prevencija dekubitusa kod nepokretnih bolesnika na odjelima i u domovima za starije.', rq: 'Koje sestrinske intervencije sprječavaju nastanak dekubitusa kod nepokretnih bolesnika?' }
const NURSING_CONCEPTS: ProposedConcept[] = [
  { hr: 'prevencija dekubitusa', en: 'pressure ulcer prevention', strong: true }, { hr: 'sestrinska skrb', en: 'nursing care', strong: true }, { hr: 'nepokretni bolesnici', en: 'immobile patients', strong: false },
]
const PSYCHOLOGY = { topic: 'Odnos akademske prokrastinacije, samoregulacije učenja i akademskog uspjeha studenata u Hrvatskoj.', rq: 'Kakav je odnos između samoregulacije učenja i akademske prokrastinacije kod studenata?' }
const PSYCHOLOGY_CONCEPTS: ProposedConcept[] = [{ hr: 'akademska prokrastinacija', en: 'academic procrastination', strong: true }, { hr: 'samoregulacija učenja', en: 'self-regulated learning', strong: true }]

describe('izvor bez autora ne ispada prije nego što ga registar potvrdi', () => {
  it('naslov rezultata je naziv servisa: rad se nalazi po modelovu naslovu i godini', async () => {
    const http = testClient([
      { match: 'api.openalex.org', ...json({ results: [] }) },
      { match: 'api.crossref.org/works?', ...json({ message: { items: [{ DOI: '10.1016/j.ymssp.2010.07.017', type: 'journal-article', title: ['Rolling element bearing diagnostics—A tutorial'], author: [{ family: 'Randall', given: 'Robert B.' }, { family: 'Antoni', given: 'Jérôme' }], issued: { 'date-parts': [[2011]] }, volume: '25', issue: '2', page: '485-520', 'container-title': ['Mechanical Systems and Signal Processing'] }] } }) },
    ])
    const web = hit({ url: 'https://typeset.io/papers/x', title: 'scispace - formally typeset', altTitle: 'Rolling element bearing diagnostics—A tutorial', year: 2011 })
    const found = (await resolveWebHit(web, { http, env: {}, now: NOW, hrcakIndex: () => null })).candidate
    expect(found.authors.map((a) => a.family)).toEqual(['Randall', 'Antoni'])
    expect(found).toMatchObject({ volume: '25', pages: '485-520' })
    // Negativna kontrola: isti naslov bez drugog podudarnog podatka ne potvrđuje rad.
    const other = (await resolveWebHit({ ...web, year: 1999 }, { http, env: {}, now: NOW, hrcakIndex: () => null })).candidate
    expect(other.authors).toEqual([])
  })

  it('smjernica s ustanovom kao autorom: Europe PMC daje tijelo i izdavača', () => {
    const base = { id: '25340232', source: 'MED', pmid: '25340232', title: 'The Prevention and Management of Pressure Ulcers', pubYear: '2014', bookOrReportDetails: { publisher: 'NICE, London' } }
    const guideline = normalizeEpmcResult({ ...base, authorList: { author: [{ collectiveName: 'National Clinical Guideline Centre (UK)' }] } }, NOW)
    expect(guideline).toMatchObject({ type: 'report', venue: 'NICE, London', authors: [{ family: 'National Clinical Guideline Centre (UK)', given: '' }] })
    expect(normalizeEpmcResult(base, NOW)?.authors).toEqual([])
  })

  it('nastavak datoteke nije dio DOI-ja', () => {
    expect(doiFromUrl('https://link.springer.com/content/pdf/10.1007/978-1-4899-0227-6_4.pdf')).toBe('10.1007/978-1-4899-0227-6_4')
    expect(doiFromUrl('https://doi.org/10.1000/pdf.12')).toBe('10.1000/pdf.12')
  })
})

describe('upiti nose pojam, a ne opću riječ teme', () => {
  it('tema izvan rječnika: pojmovi modela umjesto "sestrinska" i "prevention"', () => {
    const c = topicConcepts(NURSING.topic, NURSING.rq, NURSING_CONCEPTS)
    expect(c.head?.hr).toBe('prevencija dekubitusa')
    const queries = [...conceptQueries(c).en, ...conceptQueries(c).hr, ...croatianQueries(c), ...bookQueries(c).en, ...bookQueries(c).hr]
    expect(queries).toContain('pressure ulcer prevention')
    for (const q of queries) expect(q.split(' ').length, q).toBeGreaterThan(1)
    // Negativna kontrola: bez prijedloga modela riječi teme ostaju jedini pojmovi.
    expect(croatianQueries(topicConcepts(NURSING.topic, NURSING.rq)).some((q) => !q.includes(' '))).toBe(true)
  })

  it('engleski rad s prijevodom modela broji se kao pogodak glavnog pojma, ali presudu daje probir', () => {
    const c = topicConcepts(NURSING.topic, NURSING.rq, NURSING_CONCEPTS)
    const work = { title: 'Support surfaces for pressure ulcer prevention', abstract: null }
    expect(conceptCoverage(work, c).head).toBe(true)
    expect(conceptVerdict(work, c)?.level).toBe('maybe')
    expect(conceptCoverage({ title: 'Hand eczema: prognosis and prevention', abstract: null }, c).head).toBe(false)
    expect(conceptVerdict({ title: 'Hand eczema: prognosis and prevention', abstract: null }, c)).toBeNull()
  })

  it('"odnos" nije pojam, a cijela pretraga ne šalje "Croatia", "odnos" ni hrvatske upite PubMedu', async () => {
    expect(topicConcepts(PSYCHOLOGY.topic, PSYCHOLOGY.rq, PSYCHOLOGY_CONCEPTS).groups.map((g) => g.hr)).not.toContain('odnos')
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: PSYCHOLOGY.topic, researchQuestion: PSYCHOLOGY.rq, profile: null, studyText: 'ffzg-psihologija-diplomski Psihologija' })
    const res = await discoverSources({ spec, topic: PSYCHOLOGY.topic, researchQuestion: PSYCHOLOGY.rq, proposedConcepts: PSYCHOLOGY_CONCEPTS, http: testClient([{ match: '', ...json({ results: [], message: { items: [] }, esearchresult: { idlist: [] } }) }]), env: {}, now: NOW })
    const asked = res.coverage.filter((r) => r.query && r.connector)
    expect(asked.length).toBeGreaterThan(5)
    for (const r of asked) expect(r.query, r.database).not.toMatch(/^(?:Croatia|odnos)$|\bOdnos\b/i)
    for (const r of asked.filter((r) => r.connector === 'pubmed')) expect(r.query).not.toMatch(/prokrastinacija|učenja/)
    expect(asked.some((r) => r.query === 'academic procrastination')).toBe(true)
  })
})

describe('temeljne knjige i pregledni radovi', () => {
  const concepts = topicConcepts(PSYCHOLOGY.topic, PSYCHOLOGY.rq, PSYCHOLOGY_CONCEPTS)

  it('traže se po naslovu, poredane po citiranosti, bez granice godine; kvar jednog upita ne ruši ostale', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const http = testClient([
      { match: 'type%3Areview', status: 500, body: '' },
      { match: 'type%3Abook', ...json({ results: [
        { id: 'https://openalex.org/W1', title: 'Self-Regulated Learning and Academic Achievement', type: 'book', publication_year: 1989, cited_by_count: 1486, authorships: [{ author: { display_name: 'Barry J. Zimmerman' } }] },
        { id: 'https://openalex.org/W2', title: 'Zbornik bez urednika', type: 'book', publication_year: 2020, authorships: [] },
      ] }) },
    ], {}, log)
    const rows = await findCoreLiterature({ ctx: { http, env: {}, limit: 25, yearFrom: 2016, now: NOW }, concepts, discipline: 'drustvene', topic: PSYCHOLOGY.topic, books: true })
    expect(rows.filter((r) => r.error).length).toBeGreaterThan(0)
    expect(rows.flatMap((r) => r.hits).map((h) => h.candidate.title)).toContain('Self-Regulated Learning and Academic Achievement')
    expect(rows.flatMap((r) => r.hits).map((h) => h.candidate.title)).not.toContain('Zbornik bez urednika')
    expect(log.every((l) => l.url.includes('title.search') && l.url.includes('cited_by_count%3Adesc') && !l.url.includes('from_publication_date'))).toBe(true)
  })

  it('stara temeljna knjiga prolazi prozor godina i ide u bazen; ista knjiga iz opće pretrage bez tog dokaza ne', async () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: PSYCHOLOGY.topic, researchQuestion: PSYCHOLOGY.rq, studyText: 'ffzg-psihologija-diplomski Psihologija' })
    const book = { id: 'https://openalex.org/W1', title: 'Academic Procrastination and Its Treatment', type: 'book', publication_year: 1995, cited_by_count: 900, authorships: [{ author: { display_name: 'Joseph Ferrari' } }] }
    const run = async (match: string) => {
      const http = testClient([{ match, ...json({ results: [book] }) }, { match: '', ...json({ results: [], message: { items: [] }, esearchresult: { idlist: [] } }) }])
      const res = await discoverSources({ spec, topic: PSYCHOLOGY.topic, researchQuestion: PSYCHOLOGY.rq, proposedConcepts: PSYCHOLOGY_CONCEPTS, http, env: {}, now: NOW, classics: false, filters: { yearFrom: 2016 } })
      return [...res.candidates, ...res.maybe, ...res.reserve].map((c) => c.title)
    }
    expect(await run('title.search')).toContain(book.title)
    expect(await run('/works?search=')).not.toContain(book.title)
  })

  it('pojmovi: engleski oblici glavnog i ostalih, hrvatski udžbenik područja samo za pravo', () => {
    expect(coreEnglishTerms(concepts)).toEqual(['academic procrastination', 'self-regulated learning'])
    const law = topicConcepts('Granice nadzora poslodavca nad zaposlenicima nakon GDPR-a')
    expect(coreCroatianTerms(law, 'pravo', 'nadzor poslodavca nad zaposlenicima GDPR')).toEqual(['radni odnosi', 'zaštita osobnih podataka'])
    expect(coreCroatianTerms(law, 'ekonomija', 'nadzor poslodavca nad zaposlenicima GDPR')).not.toContain('radni odnosi')
  })

  it('zajednički citirana metaanaliza sa širim pojmom u naslovu je sidro višeg praga, rad druge teme nije', () => {
    expect(anchorLevel({ title: 'The nature of procrastination: A meta-analytic and theoretical review' }, concepts)).toBe('region')
    expect(anchorLevel({ title: 'Attention-deficit disorder in adults' }, concepts)).toBeNull()
  })
})

describe('podaci za popis literature', () => {
  const PAGE = '<meta name="citation_title" content="Prevencija"/><meta name="citation_author" content="Sedmak, Dijana"/><meta name="citation_volume" content="67"/><meta name="citation_issue" content="1"/><meta name="citation_firstpage" content="29"/><meta name="citation_lastpage" content="33"/>'

  it('stranica Hrčka daje svezak, broj i stranice; bez oznaka polja ostaju prazna', () => {
    expect(landingMetadata(PAGE, 'https://hrcak.srce.hr/clanak/1')).toMatchObject({ volume: '67', issue: '1', pages: '29-33', firstPage: '29' })
    expect(landingMetadata('<meta name="citation_title" content="X"/>', 'https://hrcak.srce.hr/clanak/1')).toMatchObject({ volume: null, issue: null, pages: null })
    expect(registryVolume('Volume 11')).toBe('11')
    expect(registryVolume('Suplement 1')).toBe('Suplement 1')
  })

  it('pri spajanju vrijedi stranica časopisa, a ne krivo prepisan svezak registra', () => {
    const c = (provider: SourceCandidate['provider'], over: Partial<SourceCandidate>) => ({ ...baseCandidate(provider[0], 'x', NOW, { title: 'Determinants', doi: '10.5559/di.24.1.03', ...over }), provider })
    const registry = c(['crossref'], { venue: 'Drustvena istrazivanja', volume: '4', issue: '1', pages: '47-67' })
    const page = c(['web', 'web-landing'], { venue: 'Društvena istraživanja', volume: '24', issue: '1', pages: '47-67' })
    expect(mergeCandidates(registry, page)).toMatchObject({ volume: '24', venue: 'Društvena istraživanja' })
    // Negativna kontrola: stranica bez podataka ne briše podatke registra.
    expect(mergeCandidates(registry, c(['web', 'web-landing'], {}))).toMatchObject({ volume: '4', pages: '47-67' })
  })

  it('arhiv nije časopis: ocjenski rad dobiva vrstu i ustanovu, sažetak sa skupa naziv skupa', () => {
    const base = { id: 'https://openalex.org/W1', title: 'Rad', publication_year: 2020 }
    const crosbi = { display_name: 'CROSBI - Croatian Scientific Bibliography (CroRIS)', type: 'repository' }
    expect(normalizeOpenAlexWork({ ...base, type: 'dissertation', primary_location: { source: crosbi, raw_type: 'info:eu-repo/semantics/bachelorThesis' }, authorships: [{ author: { display_name: 'Ana Horvat' }, raw_affiliation_strings: ['FAKULTET STROJARSTVA I BRODOGRADNJE, SVEUČILIŠTE U ZAGREBU'] }] }, NOW)?.venue).toBe('Završni rad, Fakultet strojarstva i brodogradnje, Sveučilište u Zagrebu')
    expect(normalizeOpenAlexWork({ ...base, type: 'dissertation', primary_location: { source: crosbi } }, NOW)?.venue).toBeNull()
    expect(normalizeOpenAlexWork({ ...base, type: 'conference-abstract', primary_location: { source: crosbi }, locations: [{ source: crosbi }, { source: { display_name: 'Dani psihologije', type: 'conference' } }] }, NOW)).toMatchObject({ type: 'conference', venue: 'Dani psihologije' })
    expect(normalizeOpenAlexWork({ ...base, type: 'article', primary_location: { source: { display_name: 'Sigurnost', type: 'journal' } } }, NOW)?.venue).toBe('Sigurnost')
  })

  it('zbirka e-knjiga je izdavač knjige, a uz poglavlje ne govori ništa', () => {
    const work = (type: string) => normalizeOpenAlexWork({ id: 'https://openalex.org/W1', title: 'Rad', type, primary_location: { source: { display_name: 'Routledge eBooks', type: 'ebook platform' } } }, NOW)?.venue
    expect(work('book')).toBe('Routledge')
    expect(work('book-chapter')).toBeNull()
  })

  it('prezime: puni oblik iz zapisa koji ga navodi zasebno, dodatak "ml." uz ime; drugi autor ne mijenja ništa', () => {
    expect(alignAuthors([{ family: 'Černja', given: 'Iva' }], [{ family: 'Černja Rajter', given: 'Iva' }])).toEqual([{ family: 'Černja Rajter', given: 'Iva' }])
    expect(alignAuthors([{ family: 'Černja', given: 'Iva' }], [{ family: 'Horvat', given: 'Iva' }])).toEqual([{ family: 'Černja', given: 'Iva' }])
    expect(authorFromNames('Iva Černja', 'Iva Černja Rajter')).toEqual({ family: 'Černja Rajter', given: 'Iva' })
    expect(authorFromNames('ml. Matešić Krunoslav', 'Krunoslav, ml. Matešić')).toEqual({ family: 'Matešić', given: 'Krunoslav, ml.' })
    expect(authorFromNames('Iva Černja', 'I. Černja, Zagreb')).toEqual({ family: 'Černja', given: 'Iva' })
    expect(splitName('Krunoslav, ml. Matešić')).toEqual({ family: 'Matešić', given: 'Krunoslav, ml.' })
    expect(splitName('Matešić, Krunoslav')).toEqual({ family: 'Matešić', given: 'Krunoslav' })
  })

  it('pogreška u prezimenu na stranici: vrijedi zapis pod kojim registar vodi deset puta više radova', async () => {
    const page = PAGE.replace('Prevencija', 'Izazovi novih tehnologija').replace('Sedmak, Dijana', 'Bodiroga-Vukobar, Nada')
    const run = async (works: number) => {
      const authors = json({ results: [{ display_name: 'Nada Bodiroga-Vukobrat', works_count: works }, { display_name: 'Nada Bodiroga-Vukobar', works_count: 1 }] })
      const http = testClient([{ match: 'robots.txt', body: '' }, { match: '/clanak/80372', body: page, headers: { 'content-type': 'text/html' } }, { match: 'api.openalex.org/authors', ...authors }])
      return (await resolveWebHit(hit({ url: 'https://hrcak.srce.hr/file/80372', title: 'Izazovi novih tehnologija', authors: ['Bodiroga Vukobrat, N.'], language: 'hr' }), { http, env: {}, now: NOW, hrcakIndex: () => null })).candidate.authors
    }
    expect(await run(112)).toEqual([{ family: 'Bodiroga-Vukobrat', given: 'Nada' }])
    expect(await run(3)).toEqual([{ family: 'Bodiroga-Vukobar', given: 'Nada' }])
  })

  it('presuda Suda EU dobiva ECLI iz Cellara; bez zapisa ostaje bez njega', async () => {
    expect(judgmentCelex('A protiv B, C-34/21')).toBe('62021CJ0034')
    expect(judgmentCelex('Bărbulescu v. Romania, Application no. 61496/08')).toBeNull()
    const web = hit({ url: 'https://example.org/c.pdf', title: 'Hauptpersonalrat, C-34/21', type: 'pravni_akt', venue: 'Sud Europske unije', year: 2023 })
    const run = async (body: string) => (await resolveWebHit(web, { http: testClient([{ match: 'resource/celex/62021CJ0034', body }]), env: {}, now: NOW, hrcakIndex: () => null })).candidate.venue
    expect(await run('<VALUE>ECLI:EU:C:2023:270</VALUE>')).toBe('Sud Europske unije, ECLI:EU:C:2023:270')
    expect(await run('<x/>')).toBe('Sud Europske unije')
  })
})

describe('što pisac vidi o izvoru', () => {
  it('izvadak sažetka zadržava nalaz da veze nema i kad je kratak', () => {
    const text = 'Cilj istraživanja bio je ispitati odnos prokrastinacije i uspjeha kod studenata. Rezultati pokazuju da je veći stupanj odgađanja povezan s lošijim uspjehom, ali vrijedi i suprotno, što znači da studenti koji manje odgađaju postižu bolji uspjeh. Prokrastinacija nije ostvarila značajnu prediktorsku ulogu u objašnjavanju uspjeha. Pokazalo se da je prokrastinacija povezana s neuroticizmom.'
    expect(abstractExcerpt(text, 160)).toContain('nije ostvarila značajnu prediktorsku ulogu')
    expect(abstractExcerpt(text.replace('nije ostvarila značajnu prediktorsku ulogu', 'spominje se u uvodu'), 160)).not.toContain('spominje se')
  })

  it('propis iz kataloga nije studentov prilog', () => {
    expect(sourceProvenance({ id: 'legal:ZR', origin: 'registry' })).toBe('catalog')
    expect(sourceProvenance({ id: 'legal:ZR', origin: 'student' })).toBe('student')
  })
})
