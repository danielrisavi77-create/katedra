import { describe, expect, it } from 'vitest'
import { legalActOf, legalCitationKey, legalReference, LEGAL_ACTS, NATIONAL_ACTS } from '../../academic/legal-source'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { discoverSources, filtersFromSpec, LEGAL_CATALOG_NOTE, passesFilters } from './discover'
import { catalogAct, LEGAL_CATALOG, legalActCandidates, legalCaseSuggestions } from './legal-catalog'
import { testClient } from './testing'
import type { ProviderId, SourceCandidate, SourceConnector } from './types'

const NOW = new Date('2026-12-20T10:00:00Z')
const TOPIC = 'Zaštita osobnih podataka zaposlenika prema Općoj uredbi o zaštiti podataka'
const QUESTION = 'Gdje su granice dopuštenog nadzora poslodavca nad zaposlenicima prema GDPR-u i hrvatskom Zakonu o radu?'
const keys = (text: string, discipline = 'pravo') => legalActCandidates(text, discipline, NOW).map((h) => h.candidate.id.replace('legal:', ''))

describe('katalog pravnih akata (pravo)', () => {
  it('tema GDPR i Zakon o radu daje OUZP, ZPOUZP, ZR i Povelju u bazen kao pravne izvore bez autora', () => {
    const hits = legalActCandidates(`${TOPIC} ${QUESTION}`, 'pravo', NOW)
    const ids = hits.map((h) => h.candidate.id)
    expect(ids).toEqual(expect.arrayContaining(['legal:OUZP', 'legal:ZPOUZP', 'legal:ZR', 'legal:Povelja']))
    const zr = hits.find((h) => h.candidate.id === 'legal:ZR')!
    expect(zr.candidate).toMatchObject({ type: 'legal', authors: [], title: 'Zakon o radu', year: 2014, provider: ['narodne-novine'], url: 'https://www.zakon.hr/z/307/zakon-o-radu' })
    expect(zr.candidate.venue).toContain('93/14')
    expect(zr.reason).toMatch(/^Primarni izvor/)
    const gdpr = hits.find((h) => h.candidate.id === 'legal:OUZP')!
    expect(gdpr.candidate).toMatchObject({ provider: ['eurlex'], url: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679' })
  })

  it('negativna kontrola: tema bez pravnog pojma ne dobiva akte', () => {
    expect(keys('Populizam na društvenim mrežama i izborna kampanja')).toEqual([])
    expect(keys('Metodologija istraživanja u sociologiji kulture')).toEqual([])
  })
  it('negativna kontrola: ne-pravna disciplina ne dobiva akte ni prijedloge sudske prakse', () => {
    expect(keys(`${TOPIC} ${QUESTION}`, 'drustvene')).toEqual([])
    expect(legalCaseSuggestions(`${TOPIC} ${QUESTION}`, 'drustvene')).toEqual([])
  })
  it('akt se bira po pojmu, ne po svemu: kazneno pravo ne povlaci Zakon o radu', () => {
    const found = keys('Nezakonito pribavljeni dokazi u kaznenom postupku')
    expect(found).toEqual(expect.arrayContaining(['ZKP']))
    expect(found).not.toContain('ZR')
    expect(found).not.toContain('OUZP')
  })

  it('svaki akt kataloga ima identitet u legal-source.ts i referencu s brojevima glasila; kratice su jedinstvene', () => {
    const all = [...LEGAL_ACTS, ...NATIONAL_ACTS]
    expect(new Set(all.map((a) => a.key)).size).toBe(all.length)
    for (const entry of LEGAL_CATALOG) {
      const act = catalogAct(entry)
      expect(act, entry.key).not.toBeNull()
      expect(legalReference({ title: act!.title, type: 'legal', year: String(act!.year) })).toContain(act!.journal)
      expect(legalCitationKey({ title: act!.title, type: 'legal' })).toBe(entry.key)
      expect(entry.url).toMatch(/^https:\/\/(www\.zakon\.hr\/z\/\d+\/|narodne-novine\.nn\.hr\/eli\/|eur-lex\.europa\.eu\/legal-content\/HR\/)/)
    }
    expect(LEGAL_CATALOG).toHaveLength(13)
  })
  it('zapis literature za propis: naslov (godina) glasilo bez stranica, GDPR i Povelja sa stranicama', () => {
    expect(legalReference({ title: 'Zakon o radu', type: 'legal' })).toBe('Zakon o radu (2014) Narodne novine 93/14, 127/17, 98/19, 151/22, 46/23, 64/23.')
    expect(legalReference({ title: 'x', type: 'legal', urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:12016P/TXT' })).toBe('Povelja Europske unije o temeljnim pravima (2016) Službeni list Europske unije C 202: 389–405.')
    expect(legalActOf({ title: 'x', urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679' })?.key).toBe('OUZP')
  })
})

describe('sudska praksa: samo ručni prijedlozi', () => {
  it('pravna tema o GDPR-u dobiva ESLJP, Sud EU i domaće sudove kao poveznice, uz imenovane predmete', () => {
    const manual = legalCaseSuggestions(`${TOPIC} ${QUESTION} Predmet Bărbulescu protiv Rumunjske i C-131/12.`, 'pravo')
    expect(manual.map((m) => new URL(m.manualLink).host)).toEqual(['hudoc.echr.coe.int', 'curia.europa.eu', 'sljeme.usud.hr', 'sudskapraksa.csp.vsrh.hr'])
    expect(manual[0].note).toContain('Bărbulescu protiv Rumunjske')
    expect(manual[1].note).toContain('C-131/12')
  })
  it('negativna kontrola: čisto domaća tema ne dobiva ESLJP ni Sud EU, a nikad ne izmišlja predmet', () => {
    const manual = legalCaseSuggestions('Zastara potraživanja iz ugovora o kupoprodaji', 'pravo')
    expect(manual.map((m) => new URL(m.manualLink).host)).toEqual(['sljeme.usud.hr', 'sudskapraksa.csp.vsrh.hr'])
    expect(manual.every((m) => !m.note.includes('Predmeti koje tema imenuje'))).toBe(true)
  })
})

describe('filtri za propise i presude', () => {
  const spec = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: TOPIC })
  const filters = filtersFromSpec(spec, NOW)
  const base: SourceCandidate = { id: 'legal:ZR', title: 'Zakon o radu', authors: [], year: 1990, venue: null, type: 'legal', doi: null, url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: null, provider: ['narodne-novine'], peerReviewed: false, retrievedAt: NOW.toISOString() }
  it('prozor od zadnjih godina i uvjet autora ne izbacuju propis; članak istog razdoblja ostaje izbačen', () => {
    expect(filters.yearFrom).not.toBeNull()
    expect(filters.requireAuthor).toBe(true)
    expect(passesFilters(base, filters)).toBe(true)
    expect(passesFilters({ ...base, type: 'article', authors: [{ family: 'A', given: 'B' }] }, filters)).toBe(false)
  })
  it('kriterij probira za pravo navodi da su zakon, uredba i presuda primarna građa izvan prozora', () => {
    expect(spec.researchPlan.inclusion.join(' ')).toMatch(/primarna građa.*prozor/)
  })
})

describe('bazen: propisi ulaze kroz discoverSources', () => {
  const fake = (id: ProviderId, results: SourceCandidate[]): SourceConnector => ({ id, label: id, async search() { return { candidates: results } } })
  const run = (discipline: 'pravo' | 'drustvene') => discoverSources({ spec: resolvePaperSpec({ discipline, workType: 'd', topic: TOPIC }), topic: TOPIC, researchQuestion: QUESTION, now: NOW, env: {}, limit: 25, connectors: { openalex: fake('openalex', []), crossref: fake('crossref', []) } })
  it('pravo: akti su odabrani kao primarni izvori, uz ručne prijedloge sudske prakse u pokrivenosti', async () => {
    const res = await run('pravo')
    const picked = res.candidates.filter((c) => c.id.startsWith('legal:'))
    expect(picked.map((c) => c.id)).toEqual(expect.arrayContaining(['legal:OUZP', 'legal:ZR']))
    expect(picked.every((c) => c.bucket === 'primary' && c.relevanceBasis === 'primarni')).toBe(true)
    expect(res.coverage.some((r) => r.status === 'manual' && r.database.startsWith('ESLJP'))).toBe(true)
  })
  it('negativna kontrola: ista tema u društvenim znanostima ne dobiva akte ni sudsku praksu', async () => {
    const res = await run('drustvene')
    expect(res.candidates.filter((c) => c.id.startsWith('legal:'))).toEqual([])
    expect(res.coverage.some((r) => r.database.startsWith('ESLJP') || r.database.startsWith('Propisi'))).toBe(false)
  })
})

describe('sluzbeni tekst akata se ne preuzima pri radu (zakon.hr zabranjuje robote, EUR-Lex WAF, NN i Cellar iz snimke)', () => {
  const spec = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: TOPIC })
  it('red pokrivenosti navodi razloge, a pretraga ne salje nijedan zahtjev prema zakon.hr, Narodnim novinama ni EUR-Lexu', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const http = testClient([{ match: '', body: { results: [], message: { items: [] } } }], {}, log)
    const res = await discoverSources({ spec, topic: TOPIC, researchQuestion: QUESTION, now: NOW, env: {}, http, classics: false, limit: 25 })
    const row = res.coverage.find((r) => r.database.startsWith('Propisi'))
    expect(row?.note).toBe(LEGAL_CATALOG_NOTE)
    expect(row?.note).toMatch(/zakon\.hr uvjetima zabranjuje/)
    expect(row?.note).toMatch(/lokator/)
    expect(res.candidates.some((c) => c.id.startsWith('legal:'))).toBe(true)
    // negativna kontrola: zahtjevi registrima radova postoje (log radi), ali nijedan ne ide prema izvorima akata
    expect(log.length).toBeGreaterThan(0)
    expect(log.filter((l) => /zakon\.hr|nn\.hr|eur-lex|publications\.europa/.test(l.url))).toEqual([])
  })
})

describe('nadzor komunikacije počiva na privatnosti i zaštiti podataka', () => {
  it('tema koja ne spominje privatnost dobiva Ustav, Opću uredbu, Povelju i Konvenciju', () => {
    const topic = 'Granice nadzora službene elektroničke pošte i interneta prema hrvatskom i europskom pravu. Smije li poslodavac nadzirati elektroničku komunikaciju radnika?'
    expect(keys(topic)).toEqual(expect.arrayContaining(['Ustav', 'ZR', 'ZPOUZP', 'OUZP', 'Povelja', 'EKLJP']))
    expect(legalCaseSuggestions(topic, 'pravo').map((s) => s.database)).toContain('ESLJP (HUDOC)')
  })

  it('negativna kontrola: nadzor koji nije nad ljudima ne povlači zaštitu podataka', () => {
    expect(keys('Nadzorni odbor dioničkog društva i nadzor poslovanja banaka')).toEqual(['ZTD'])
  })
})
