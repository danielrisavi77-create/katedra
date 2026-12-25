import { describe, expect, it } from 'vitest'

import { lintReport } from '../language'
import { scanChapterCitations } from '../manuscript/citation-check'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { EU_TREATIES, eurlexUrl } from '../server/sources/primary'
import { citationKeyOf, introducedActs, isAuthorlessLegal, LEGAL_ACTS, legalCitationKey, legalInTextExample, legalReference, matchesLegalKey } from './legal-source'

// Izvor kakav dolazi iz kataloga ugovora (primary.ts treatyCandidates -> izvor rada): bez autora, vrsta legal.
const TEU: ManuscriptSourceV1 = { id: 'eurlex:12016M/TXT', title: 'Ugovor o Europskoj uniji (pročišćena verzija)', year: '2016', type: 'legal', venue: 'SL C 202, 7.6.2016.', urlOrDoi: eurlexUrl('12016M/TXT'), verified: true }
const TFEU: ManuscriptSourceV1 = { ...TEU, id: 'eurlex:12016E/TXT', title: 'Ugovor o funkcioniranju Europske unije (pročišćena verzija)', urlOrDoi: eurlexUrl('12016E/TXT') }
const ARTICLE: ManuscriptSourceV1 = { id: 'a1', title: 'Intergovernmentalism and the CFSP', authors: 'Sjursen, Helene', year: '2011', type: 'article', verified: true }

describe('pravni izvori bez autora: ključ, lokator i popis literature (glas_fpzg.md §3)', () => {
  it('ugovor iz kataloga dobiva kraticu kao ključ i FPZG jedinicu popisa', () => {
    expect(citationKeyOf(TEU)).toBe('UEU')
    expect(citationKeyOf(TFEU)).toBe('UFEU')
    expect(legalInTextExample(TEU)).toBe('(UEU, 2016: čl. N)')
    expect(legalReference(TEU)).toBe('Ugovor o Europskoj uniji (pročišćena verzija) (2016) Službeni list Europske unije C 202: 13–45.')
    expect(legalReference(TFEU)).toBe('Ugovor o funkcioniranju Europske unije (pročišćena verzija) (2016) Službeni list Europske unije C 202: 47–199.')
  })

  it('benchmark runda 3: jedinica popisa i glasilo iz kataloga prolaze lint bez grešaka (raspon en crticom, datum s razmacima)', () => {
    for (const act of LEGAL_ACTS) expect(lintReport(legalReference({ ...TEU, title: act.title, urlOrDoi: eurlexUrl(act.celex) }) ?? '').bySeverity.greska).toBe(0)
    for (const treaty of EU_TREATIES) expect(lintReport(treaty.oj).bySeverity.greska).toBe(0)
  })
  it('negativna kontrola: stari zapis (spojnica u rasponu, datum bez razmaka) lint prijavljuje', () => {
    expect(lintReport('Službeni list Europske unije C 202: 13-45.').byRule['raspon-spojnica']).toBe(1)
    expect(lintReport('SL C 202, 7.6.2016.').byRule['datum-razmaci']).toBe(1)
  })

  it('akt se prepoznaje i po naslovu kad poveznica nema CELEX', () => {
    expect(legalCitationKey({ title: 'Ugovor o Europskoj uniji', year: '2016', type: 'legal' })).toBe('UEU')
  })

  it('nepoznati pravni izvor: ključ je naslov bez dodatka, popis iz metapodataka', () => {
    const decision = { title: 'Strateški kompas za sigurnost i obranu (dokument Vijeća)', year: '2022', type: 'legal', venue: 'Vijeće EU' }
    expect(legalCitationKey(decision)).toBe('Strateški kompas za sigurnost i obranu')
    expect(legalReference(decision)).toBe('Strateški kompas za sigurnost i obranu (dokument Vijeća) (2022) Vijeće EU.')
  })

  it('negativna kontrola: izvor s autorom nije pravni izvor bez autora i zadržava prezime', () => {
    expect(isAuthorlessLegal(ARTICLE)).toBe(false)
    expect(legalReference(ARTICLE)).toBeNull()
    expect(citationKeyOf(ARTICLE)).toBe('Sjursen')
    expect(citationKeyOf({ title: 'Neki naslov', type: 'article' })).toBeNull()
  })

  it('kratica jednog akta ne odgovara drugom aktu', () => {
    expect(matchesLegalKey('UEU', TEU)).toBe(true)
    expect(matchesLegalKey('ueu', TEU)).toBe(true)
    expect(matchesLegalKey('Ugovor o Europskoj uniji', TEU)).toBe(true)
    expect(matchesLegalKey('UFEU', TEU)).toBe(false)
    expect(matchesLegalKey('Ugovor', TEU)).toBe(false)
  })

  it('katalog ugovora (primary.ts) i tablica akata ne smiju se razići', () => {
    for (const treaty of EU_TREATIES) {
      const act = LEGAL_ACTS.find((item) => item.celex === treaty.celex)
      expect(act, treaty.celex).toBeDefined()
      expect(act?.title).toBe(treaty.title.hr)
      expect(act?.year).toBe(treaty.year)
    }
  })
})

describe('provjera citata prepoznaje pravni izvor po kratici', () => {
  const problems = (text: string, sources: ManuscriptSourceV1[]) => scanChapterCitations(text, sources).findings.filter((f) => f.problem === 'izvor_nije_na_popisu')

  it('(UEU, 2016: čl. 24) je izvor s popisa i povezan je s citatom', () => {
    const text = 'Zajedničku vanjsku i sigurnosnu politiku utvrđuju Europsko vijeće i Vijeće odlučujući jednoglasno (UEU, 2016: čl. 24).'
    expect(problems(text, [TEU, ARTICLE])).toEqual([])
    // Necitiran ostaje samo članak (jedan od dva izvora), ugovor je povezan s citatom.
    expect(scanChapterCitations(text, [TEU, ARTICLE]).uncitedSources).toEqual([expect.stringContaining('Sjursen')])
  })

  it('narativni oblik s člankom: UEU (2016: čl. 31)', () => {
    expect(problems('Kako propisuje UEU (2016: čl. 31), odluke se donose jednoglasno.', [TEU])).toEqual([])
  })

  it('negativna kontrola: (UFEU, 2016) bez UFEU na popisu ostaje izvor_nije_na_popisu, ne pada na UEU', () => {
    expect(problems('Mjere ograničavanja donosi Vijeće (UFEU, 2016: čl. 215).', [TEU, ARTICLE])).toHaveLength(1)
    // Puni naziv drugog ugovora dijeli riječ "Ugovor" s UEU-om: prije je jedna riječ naslova bila dovoljna za vezu.
    expect(problems('Mjere ograničavanja donosi Vijeće (Ugovor o funkcioniranju Europske unije, 2016: čl. 215).', [TEU, ARTICLE])).toHaveLength(1)
  })

  it('negativna kontrola: kriva godina uz kraticu daje razliku u godini', () => {
    const found = problems('Odluke se donose jednoglasno (UEU, 2009: čl. 31).', [TEU])
    expect(found).toHaveLength(1)
    expect(found[0].note).toContain('2016')
  })
})

describe('propis uveden punim nazivom u rečenici', () => {
  const amendment = { title: 'Zakon o izmjenama i dopunama Zakona o izborima zastupnika u Hrvatski sabor', type: 'legal', year: '2015', venue: 'Narodne novine' }
  const basic = { title: 'Zakon o izborima zastupnika u Hrvatski sabor', type: 'legal', year: '1999', venue: 'Narodne novine' }
  const indexes = (text: string, sources = [basic, amendment]) => introducedActs(text, sources).map((item) => item.index)

  it('sklonjen naziv sa zagradom glasila ili kratice je navod baš tog propisa', () => {
    expect(indexes('Glas je uveden Zakonom o izmjenama i dopunama Zakona o izborima zastupnika u Hrvatski sabor (NN [PROVJERI NN BR.]; u nastavku: ZID).')).toEqual([1])
    expect(indexes('Prema Zakonu o izborima zastupnika u Hrvatski sabor (u nastavku: ZIZ) prag je 5 %.')).toEqual([0])
  })

  it('negativna kontrola: naziv bez uvodne zagrade, drugi propis i zagrada s datumom nisu navod', () => {
    const labour = [{ title: 'Zakon o radu', type: 'legal', year: '2014', venue: 'Narodne novine' }]
    expect(indexes('Zakon o radu pomoraca (NN 1/20) uređuje plovidbu.', labour)).toEqual([])
    expect(indexes('Zakon o radu često se mijenja.', labour)).toEqual([])
    expect(indexes('Zakon o radu (iz 2014.) često se mijenja.', labour)).toEqual([])
    expect(indexes('Zakon o radu (NN 93/14) uređuje radni odnos.', labour)).toEqual([0])
  })
})
