// Popis literature iz desetog testa: naslovi velikim slovima, svezak i stranice, ocjenski rad, poglavlje, arhiv i interval pouzdanosti.
import { describe, expect, it } from 'vitest'

import { referenceSegments, referenceText } from './reference-format'
import { sentenceCaseTitle, venueCase } from './reference-format-title'
import { citationKeyFor, renderCitationKeys } from './citation-keys'
import { citedReferenceList } from './reference-list'
import type { ManuscriptSourceV1 } from './types'

const src = (over: Partial<ManuscriptSourceV1>): ManuscriptSourceV1 => ({ id: 'x', title: 'Naslov rada', authors: 'Horvat, Ivan', year: '2016', type: 'article', verified: true, ...over })

describe('naslov velikim slovima', () => {
  it('postaje rečenični; kratice, imena iz sažetka i gradovi ostaju', () => {
    expect(sentenceCaseTitle('PREVENCIJA TLAČNOG VRIJEDA (DEKUBITUSA)')).toBe('Prevencija tlačnog vrijeda (dekubitusa)')
    expect(sentenceCaseTitle('WORKPLACE PRIVACY IN THE EU: THE IMPACT OF GDPR')).toBe('Workplace privacy in the EU: The impact of GDPR')
    expect(sentenceCaseTitle('MODEL BRADEN U PRAKSI', 'Ljestvica prema autorici, model Braden, koristi se često.')).toBe('Model Braden u praksi')
    expect(sentenceCaseTitle('ZDRAVLJE U HRVATSKOJ')).toBe('Zdravlje u Hrvatskoj')
    expect(sentenceCaseTitle('ODNOSI U HRVATSKOJ OBITELJI')).toBe('Odnosi u hrvatskoj obitelji')
  })
  it('redni broj i godina ne otvaraju novu rečenicu, a točka iza riječi da', () => {
    expect(sentenceCaseTitle('INFLACIJA U RH U RAZDOBLJU OD 2019. DO 2023. GODINE')).toBe('Inflacija u RH u razdoblju od 2019. do 2023. godine')
    expect(sentenceCaseTitle('NADZOR RADNIKA. PRAVNI OKVIR')).toBe('Nadzor radnika. Pravni okvir')
  })
  it('naziv časopisa: engleski s velikim slovima riječi, hrvatski rečenično, uobičajen i kratica nepromijenjeni', () => {
    expect(venueCase('AGORA INTERNATIONAL JOURNAL OF JURIDICAL SCIENCES')).toBe('Agora International Journal of Juridical Sciences')
    expect(venueCase('ZBORNIK RADOVA PRAVNOG FAKULTETA')).toBe('Zbornik radova pravnog fakulteta')
    for (const venue of ['Ekonomska misao i praksa', 'PLOS ONE', 'JAMA']) expect(venueCase(venue)).toBe(venue)
  })
  it('negativna kontrola: uobičajen naslov i kratica kao naslov ostaju kakvi jesu', () => {
    for (const title of ['ISO 15243:2017 Rolling bearings', 'Primjena GDPR-a u hrvatskom pravu', 'NATO']) expect(sentenceCaseTitle(title)).toBe(title)
  })
})

describe('svezak, broj i stranice', () => {
  const article = src({ venue: 'Acta Medica Croatica : Časopis Akademije medicinskih znanosti Hrvatske', volume: '67', issue: '1', pages: '29-33' })
  it('u svim stilovima, bez podnaslova časopisa', () => {
    expect(referenceText(article)).toBe('Horvat, Ivan (2016) Naslov rada. Acta Medica Croatica 67(1): 29–33.')
    expect(referenceText(article, { style: 'harvard' })).toContain('Acta Medica Croatica, 67(1), str. 29–33.')
    expect(referenceText(article, { style: 'chicago' })).toContain('Acta Medica Croatica 67 (1): 29–33.')
    expect(referenceText(article, { style: 'vancouver' })).toContain('Acta Medica Croatica. 2016;67(1):29–33.')
  })
  it('godina upisana uz svezak ne ponavlja se, a dvojni svezak ostaje', () => {
    expect(referenceText(src({ venue: 'Politika', volume: '54 (2025)', issue: '2', pages: '51-68' }))).toContain('Politika 54(2): 51–68.')
    expect(referenceText(src({ venue: 'Politika', volume: '54 (3)', pages: '51-68' }))).toContain('Politika 54 (3)')
  })
  it('nepoznato ostaje prazno, a broj članka nije stranica', () => {
    expect(referenceText({ ...article, volume: undefined, issue: undefined, pages: undefined })).toBe('Horvat, Ivan (2016) Naslov rada. Acta Medica Croatica.')
    expect(referenceText({ ...article, pages: '7302' }, { style: 'ieee' })).toContain('br. članka 7302')
    expect(referenceText(article, { style: 'ieee' })).toContain('str. 29–33')
  })
})

describe('vrsta izvora', () => {
  it('ocjenski rad ima vrstu i ustanovu, a arhiv nije časopis', () => {
    expect(referenceText(src({ type: 'thesis', venue: 'Završni rad, Sveučilište Sjever' }), { style: 'apa' })).toBe('Horvat, I. (2016). Naslov rada [Završni rad, Sveučilište Sjever].')
    expect(referenceText(src({ type: 'thesis', venue: 'CROSBI - Croatian Scientific Bibliography (CroRIS)' }))).toBe('Horvat, Ivan (2016) Naslov rada. Ocjenski rad.')
    expect(referenceText(src({ type: 'thesis', venue: 'University North Digital Repository (University North)' }))).toContain('Ocjenski rad, University North.')
    expect(referenceText(src({ venue: 'Sigurnost' }))).not.toContain('Ocjenski rad')
  })
  it('poglavlje navodi knjigu kurzivom i stranice; izdavač zbirke e-knjiga nije naslov knjige', () => {
    const chapter = src({ type: 'chapter', venue: 'Procrastination and Task Avoidance', pages: '71-96' })
    expect(referenceText(chapter, { style: 'apa' })).toContain('U Procrastination and Task Avoidance (str. 71–96).')
    expect(referenceSegments(chapter).find((s) => s.italic)?.text).toBe('Procrastination and Task Avoidance')
    expect(referenceText({ ...chapter, venue: 'Springer eBooks' })).not.toContain('Springer')
  })
})

describe('službena pravila FPZG-a', () => {
  it('članak, poglavlje, ocjenski rad i naslov slovima izvornika', () => {
    const style = { style: 'fpzg' }
    expect(referenceText(src({ authors: 'Prpić, Ivan', year: '2001', title: 'Napomena o shvaćanju suverena', venue: 'Politička misao', volume: '38', issue: '1', pages: '5-11' }), style)).toBe('Prpić, Ivan (2001) Napomena o shvaćanju suverena. Politička misao 38(1): 5-11.')
    expect(referenceText(src({ type: 'chapter', venue: 'Hrvatska politika', pages: '101–131' }), style)).toContain('U: Hrvatska politika (str. 101-131).')
    const full = src({ type: 'chapter', venue: 'Hrvatska politika', pages: '101–131', bookEditors: 'Perić, Iva; Lang, Otto', publisher: 'Izmišljena naklada', place: 'Split' })
    expect(referenceText(full, style)).toBe('Horvat, Ivan (2016) Naslov rada. U: Perić, Iva i Lang, Otto (ur) Hrvatska politika (str. 101-131). Split: Izmišljena naklada.')
    expect(referenceText({ ...full, place: undefined, bookEditors: undefined }, style)).toBe('Horvat, Ivan (2016) Naslov rada. U: Hrvatska politika (str. 101-131). Izmišljena naklada.')
    expect(referenceText({ ...full, publisher: undefined }, style)).not.toContain('Split')
    expect(referenceText(full, { style: 'apa' })).not.toContain('Perić')
    expect(referenceText(src({ type: 'thesis', venue: 'Diplomski rad, Fakultet političkih znanosti' }), style)).toBe('Horvat, Ivan (2016) Naslov rada (neobjavljen diplomski rad). Fakultet političkih znanosti.')
    expect(referenceText(src({ title: 'POVIJEST I POLITIKA' }), style)).toContain('POVIJEST I POLITIKA')
    expect(referenceText(src({ authors: 'Anić, Vladimir; Silić, Josip', type: 'book', venue: 'Školska knjiga', place: 'Zagreb' }), style)).toBe('Anić, Vladimir i Silić, Josip (2016) Naslov rada. Zagreb: Školska knjiga.')
    expect(referenceText(src({ authors: 'Babić, Stjepan; Ham, Sanda; Moguš, Milan', type: 'book', venue: 'Školska knjiga' }), style)).toBe('Babić, Stjepan i dr. (2016) Naslov rada. Školska knjiga.')
    expect(referenceText(src({ authors: 'Marsh, David; Stoker, Gerry', type: 'book', notes: 'Zbornik: navedene osobe su urednici (Crossref), a ne autori poglavlja.' }), style)).toContain('Marsh, David i Stoker, Gerry (ur) (2016)')
    expect(referenceText(src({ type: 'web', urlOrDoi: 'https://example.hr/a', retrievedAt: '2026-12-22T10:00:00Z' }), style)).toContain('https://example.hr/a Pristupljeno 22. prosinca 2026.')
    // Negativna kontrola: zadani stil bez izričitog FPZG-a sređuje naslov velikim slovima.
    expect(referenceText(src({ title: 'POVIJEST I POLITIKA' }))).toContain('Povijest i politika')
  })
})

describe('citat u tekstu po pravilima FPZG-a', () => {
  it('od trećeg autora "i dr", a provjera ga veže s izvorom; ostali stilovi ostaju na tri prezimena', () => {
    const three = src({ id: 'b', authors: 'Babić, Stjepan; Ham, Sanda; Moguš, Milan', year: '2008' })
    const text = `Tvrdnja [@${citationKeyFor(three)}].`
    expect(renderCitationKeys(text, [three], new Map(), 'fpzg')).toBe('Tvrdnja (Babić i dr, 2008).')
    expect(renderCitationKeys(text, [three], new Map(), 'apa')).toBe('Tvrdnja (Babić, Ham i Moguš, 2008).')
    expect(citedReferenceList('Tvrdnja (Babić i dr, 2008: 12).', [three], 'fpzg')).toMatchObject({ missing: [], omitted: [] })
  })
})

describe('interval pouzdanosti nije brojčani citat', () => {
  const lib = [src({ id: 'm', authors: 'Matthes, Jörg', year: '2022' }), src({ id: 'a', authors: 'Allcott, Hunt', year: '2020' }), src({ id: 'z', authors: 'Zelić, Ana', year: '2019' })]
  const text = 'Povezanost je pozitivna, r = 0,44, 95 % IP [0,31; 0,55] (Matthes, 2022; Allcott, 2020). Prosjek je viši (95 % IP [1,12; 2,30]).'
  it('popis po APA-i ostaje abecedan, bez brojeva i bez necitiranih djela', () => {
    const list = citedReferenceList(text, lib, 'apa')
    expect(list).toMatchObject({ numbered: false, legacyNumbers: false })
    expect(list.entries.map((s) => s.id)).toEqual(['a', 'm'])
    expect(list.omitted.map((s) => s.id)).toEqual(['z'])
  })
  it('negativna kontrola: pravi brojčani citati i dalje čuvaju redoslijed knjižnice', () => {
    expect(citedReferenceList('Prema [1; 2] i [3].', lib, 'ieee')).toMatchObject({ numbered: true, legacyNumbers: true })
  })
})

describe('sažetak s kongresa u svesku časopisa', () => {
  const talk = src({ type: 'conference', title: 'Stres studenata', venue: 'Izmišljena psihijatrija', volume: '64', issue: 'S1', pages: '460' })
  it('navodi se sa sveskom i brojem u svakom stilu, a ne kao prilog u zborniku', () => {
    for (const style of ['apa', 'harvard', 'chicago', 'vancouver', 'ieee', 'fpzg']) {
      const text = referenceText(talk, { style })
      expect(text, style).toMatch(/64.*S1.*460/)
      expect(text, style).not.toMatch(/\bU:? /)
    }
  })
  it('negativna kontrola: prilog u zborniku ostaje prilog, i kad zbornik ima svezak', () => {
    expect(referenceText({ ...talk, volume: undefined, issue: undefined, venue: 'Zbornik skupa' }, { style: 'apa' })).toContain('U Zbornik skupa (str. 460)')
    expect(referenceText({ ...talk, venue: 'Proceedings of the Invented Conference' }, { style: 'apa' })).toContain('U Proceedings of the Invented Conference')
  })
})
