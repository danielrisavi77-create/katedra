import { describe, expect, it } from 'vitest'

import { authorsToCheck, normalizeAuthorList } from '../academic/author-names'
import { isInflectedName } from '../academic/name-fold'
import { normalizeCrossrefItem } from '../server/sources/connectors/crossref'
import { reconcileAuthors } from '../server/sources/normalize'
import { citationUsage, splitSentences } from './citation-check'
import { referenceText } from './reference-format'
import type { ManuscriptSourceV1 } from './types'

const izvor = (authors: string | undefined, year: string, extra: Partial<ManuscriptSourceV1> = {}): ManuscriptSourceV1 => ({ id: `${authors}${year}${extra.title ?? ''}`, title: 'Naslov djela', authors, year, verified: true, ...extra })
const citira = (text: string, sources: ManuscriptSourceV1[]) => citationUsage(text, sources)

describe('narativni citat i rezanje rečenica', () => {
  const klassen = [izvor('Klassen, Robert M.; Krawchuk, Lindsey L.; Rajani, Sukaina', '2007')]
  it.each(['Klassen i sur. (2007)', 'Klassen i dr. (2007, str. 4)', 'Klassen et al. (2007)', 'Klassen i suradnici (2007: 12)', 'Usp. Klassen i sur. (2007, str. [PROVJERI STR.])', 'Prema Klassen, R. M. i sur. (2007)', 'Rezultat Klassena i sur. (2007)'])('%s', (citat) => {
    expect(citira(`Prva rečenica. ${citat} nalaze vezu. Treća rečenica.`, klassen)).toMatchObject({ cited: [0], unmatched: [] })
  })
  it('kratica ispred velikog slova i dalje smije završiti rečenicu', () => {
    expect(splitSentences('To navode Klassen i sur. Drugi autori to osporavaju.')).toHaveLength(2)
    expect(splitSentences('Prema čl. 5. i str. 12 vrijedi isto. Dalje.')).toHaveLength(2)
  })
  it('skupina autora bez izvora na popisu prijavljuje se, događaj s godinom ne', () => {
    expect(citira('Nepoznati i sur. (2007) tvrde suprotno. Hrvatska (2013) ulazi u Uniju.', klassen).unmatched).toEqual(['Nepoznati i sur. (2007)'])
  })
  it('sekundarni navod vodi na nositelja, a krivi prvi autor nije isti rad', () => {
    expect(citira('Tvrdnja (Humbley, 1974, str. 52, prema Klassen i sur., 2007).', klassen)).toMatchObject({ cited: [0], unmatched: [] })
    expect(citira('Tvrdnja (Nepoznat i Krawchuk, 2007).', klassen)).toMatchObject({ cited: [], unmatched: ['(Nepoznat i Krawchuk, 2007)'] })
  })
  it('dva djela istog autora iz iste godine: u popis idu oba, uz oznaku', () => {
    const dva = [izvor('Dabo-Denegri, Ljuba', '1998', { title: 'Prvo' }), izvor('Dabo-Denegri, Ljuba', '1998', { title: 'Drugo' })]
    expect(citira('Opis daje Dabo-Denegri (1998).', dva)).toMatchObject({ cited: [0, 1], ambiguous: [[0, 1]] })
  })
})

describe('crtice, slova i padeži', () => {
  it.each(['Živčić\u2013Bećirević', 'Živčić\u2010Bećirević', 'Živčić\u2011Bećirević', 'Živčić - Bećirević'])('%s je isto prezime', (family) => {
    expect(citira('Tvrdnja (Živčić-Bećirević i sur., 2015). Zivcic-Becirevic (2015) isto.', [izvor(`${family}, Ivanka; Ažić, Sanja`, '2015')])).toMatchObject({ cited: [0], unmatched: [] })
  })
  it('sklonidba', () => {
    expect([['keatinga', 'keating'], ['varge', 'varga'], ['nikolovskog', 'nikolovski']].every(([word, family]) => isInflectedName(word, family))).toBe(true)
    expect(isInflectedName('horvatic', 'horvat')).toBe(false)
  })
})

describe('fusnota sa suautorima', () => {
  const sources = [izvor('Suder, Seili', '', { title: 'Protection of employee privacy' }), izvor('Suder, Seili; Siibak, Andra', '2022', { title: 'Proportionate response' }), izvor('Horvat, Ana', '2019', { title: 'Nadzor' })]
  it('točka sa zarezom među prezimenima je jedan rad', () => {
    expect(citira('Tvrdnja.^[Suder; Siibak, Proportionate Response, 2022, str. 3.] Druga.^[X protiv Y, br. 62617/00, prema Suder; Siibak, Proportionate response, 2022.]', sources)).toMatchObject({ cited: [1], unmatched: [] })
  })
  it('negativna kontrola: dva potpuna navoda ostaju dva izvora', () => {
    expect(citira('Tvrdnja.^[Suder, Proportionate response, 2022; Horvat, Nadzor, 2019.]', sources).cited).toEqual([1, 2])
  })
})

describe('autori iz registara', () => {
  it('ispravlja samo uz jasan dokaz, ostalo označava', () => {
    expect(normalizeAuthorList('Kurtović, Ana; Anita, Idžanović')).toBe('Kurtović, Ana; Idžanović, Anita')
    expect(reconcileAuthors([{ family: 'Marija Bašić', given: 'Ana' }], [{ family: 'Bašić', given: 'Ana Marija' }])).toEqual([{ family: 'Bašić', given: 'Ana Marija' }])
    expect(reconcileAuthors([{ family: 'Ćurić', given: 'Ivana Erceg' }], [{ family: 'Erceg Ćurić', given: 'Ivana' }])[0].family).toBe('Erceg Ćurić')
    expect(normalizeAuthorList('Tao, Xue; Lie-qin, Wang')).toBe('Tao, Xue; Lie-qin, Wang')
    expect(authorsToCheck('Tao, Xue; Lie-qin, Wang; Marija Bašić, Ana')).toHaveLength(2)
    expect(authorsToCheck('Horvat, Ivan; Wang, Li; Bušljeta Kardum, Rona')).toEqual([])
  })
  it('ustanova autora uz osobe otpada, ustanova kao autor ostaje cijela', () => {
    expect(normalizeAuthorList('University of Kragujevac, Faculty of Law, Serbia; Urdarević, Bojan')).toBe('Urdarević, Bojan')
    for (const kept of ['Ministarstvo znanosti, obrazovanja i mladih', 'European Commission; Horvat, Ana', 'Odjel za psihologiju, Hrvatsko katoličko sveučilište, Zagreb']) expect(normalizeAuthorList(kept)).toBe(kept)
  })
  it('Crossref: ustanova upisana kao drugi "prvi" autor nije autor; svezak, broj i stranice se čuvaju', () => {
    const item = { DOI: '10.5559/di.24.1.03', title: ['T'], type: 'journal-article', volume: '24', issue: '1', page: '47-67', author: [{ name: 'Filozofski fakultet, Rijeka', sequence: 'first' }, { family: 'Živčić-Bećirević', given: 'Ivanka', sequence: 'first' }] }
    expect(normalizeCrossrefItem(item, new Date(0))).toMatchObject({ authors: [{ family: 'Živčić-Bećirević' }], volume: '24', issue: '1', pages: '47-67' })
    const body = { ...item, author: [{ name: 'Institut za javno zdravstvo', sequence: 'first' }, { family: 'Horvat', given: 'Ana', sequence: 'additional' }] }
    expect(normalizeCrossrefItem(body, new Date(0))?.authors).toHaveLength(2)
  })
})

describe('zapis u popisu', () => {
  const rad = izvor('Munoz, Nancy; Schols, Jos M. G. A.', '2020', { title: 'The role of nutrition', venue: 'Advances in Skin &amp; Wound Care', type: 'article', urlOrDoi: '10.1097/x', volume: '33', issue: '3', pages: '123-136' })
  it('APA 7: inicijali, svezak, broj, stranice, DOI', () => {
    expect(referenceText(rad, { style: 'apa7' })).toBe('Munoz, N., & Schols, J. M. G. A. (2020). The role of nutrition. Advances in Skin & Wound Care, 33(3), 123\u2013136. https://doi.org/10.1097/x')
  })
  it('Vancouver: inicijali bez točaka, godina;svezak(broj):stranice', () => {
    expect(referenceText(rad, { style: 'vancouver' })).toContain('Munoz N, Schols JMGA. The role of nutrition. Advances in Skin & Wound Care. 2020;33(3):123\u2013136.')
  })
  it('bez podataka nema izmišljenih polja, a FPZG zapis ima svezak, broj i stranice po službenim pravilima', () => {
    const { volume: _v, issue: _i, pages: _p, ...bare } = rad
    expect(referenceText(bare, { style: 'apa7' })).toContain('Advances in Skin & Wound Care. https')
    // Prije je FPZG zapis bio bez sveska. Službena Pravila navođenja bibliografskih jedinica i citatnica na FPZG-u, "članak u časopisu":
    // "Politička misao 38(1): 5-11." (fpzg.unizg.hr/images/50442907/Pravila_navodenja_bibliografskih_jedinica_i_citatnica_na_Fakultetu_politickih_znanosti.pdf).
    expect(referenceText(rad, { style: 'fpzg' })).toContain('Advances in Skin & Wound Care 33(3): 123-136. https')
    expect(referenceText(bare, { style: 'fpzg' })).toContain('Advances in Skin & Wound Care. https')
  })
})
