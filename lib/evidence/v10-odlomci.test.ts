// Deseti val (out10, out11): dijelovi dokumenta, krhotine bez rečenica, prednost zaključka i obrazloženja većine.
import { describe, expect, it } from 'vitest'
import { documentParts, headingPart } from './document-parts'
import { orderForFocus, rankForFocus } from './focus'
import { looksLikeFragment, materialPassages } from './passages'
import { evidenceForSection } from './snapshot'
import type { EvidenceSourceRecord } from './types'

const record = (sourceId: string, texts: string[]): EvidenceSourceRecord => {
  let at = 0
  const passages = texts.map((text, index) => { const charStart = at; at += text.length + 2; return { id: `${sourceId}-${index}`, sourceId, pageLabel: null, pageKind: 'none' as const, passage: index + 1, text, charStart, charEnd: charStart + text.length } })
  return { sourceId, fileName: 'a.xml', pageCount: 0, pageKind: 'none', hints: {}, passages, textChars: at, ingestedAt: '2026-12-22T00:00:00.000Z' }
}
const listLike = (text: string) => /\b(?:19|20)\d{2}\b/.test(text)
const prose = (topic: string, n: number) => Array.from({ length: n }, (_, i) => `This part of the paper describes how the ${topic} is used in practice and what the staff should do when it does not work as planned, case ${String.fromCharCode(97 + i).repeat(3)}.`)

describe('dijelovi dokumenta po naslovima', () => {
  it('hrvatski i engleski naslovi, razmaknuta slova, naslov na početku odlomka', () => {
    expect(headingPart('5. ZAKLJUČAK')).toBe('zakljucak')
    expect(headingPart("A U T H O R S ' C O N C L U S I O N S")).toBe('zakljucak')
    expect(headingPart('7. CONCLUSION The literature review explores the methods.')).toBe('zakljucak')
    expect(headingPart('Zaključak Interdisciplinarni pristup smanjuje broj ozljeda.')).toBe('zakljucak')
    expect(headingPart('R E F E R E N C E S')).toBe('literatura')
    expect(headingPart('L I T E R A T U R A 1. Hančević J i sur. Prevencija.')).toBe('literatura')
    expect(headingPart('Characteristics of included studies')).toBe('aparat')
  })
  it('negativna kontrola: rečenica koja počinje istom riječi nije naslov', () => {
    expect(headingPart('Rezultati su pokazali da je broj prijatelja povezan s aktivnošću.')).toBeNull()
    expect(headingPart('Discussion of these cases continued for several years.')).toBeNull()
    expect(headingPart('The Government 2015 plan covers schools.')).toBeNull()
  })
  it('popis literature na trećini izvora i tablice uključenih studija nisu građa, zaključak jest', () => {
    const texts = ['Background', ...prose('ward', 2), "A U T H O R S ' C O N C L U S I O N S", ...prose('repositioning', 1), 'R E F E R E N C E S', ...Array.from({ length: 6 }, (_, i) => `Study ${i} 201${i} {published data only} A trial of beds. Journal 201${i}.`), 'C H A R A C T E R I S T I C S  O F  S T U D I E S'.replace(/ {2}/g, ' '), 'Methods Study design: randomised clinical trial', ...prose('trial', 6)]
    const out = materialPassages(record('s', texts))
    expect(out.map((item) => item.part)).toEqual(['uvod', 'uvod', 'zakljucak'])
  })
  it('zaglavlje tablice "References" ne guta ostatak rada', () => {
    const texts = ['References Data Operations Results Summary', ...prose('signal', 9)]
    expect(documentParts(texts, listLike).every((part) => part !== 'literatura')).toBe(true)
    // Isti naslov uz pravi popis otvara literaturu.
    expect(documentParts(['Sources', ...Array.from({ length: 8 }, (_, i) => `Author ${i} (201${i}). Title.`)], listLike)[3]).toBe('literatura')
  })
})

describe('krhotine bez rečenica', () => {
  it('imena i ustanove, retci tablice, formula, rizik pristranosti, jedinica popisa', () => {
    expect(looksLikeFragment('Katrin Balzer, PhD Professor, University of Lübeck, Nursing Research Unit, Germany Dan Berlowitz, MD, MPH Professor, Boston University School of Medicine')).toBe(true)
    expect(looksLikeFragment('Obrazovanjem 75 433 Organizacijom kulturnih manifestacija 73 421 Ljudskim pravima 49 283 Sportom i temama povezanima sa sportom 38 219')).toBe(true)
    expect(looksLikeFragment('For a signal x(t), the generalized Fourier transform (GFT) is defined as [32]: where the kernel depends on time only.')).toBe(true)
    expect(looksLikeFragment('Low risk Quote: "the next morning the researcher was unaware of which method had been used"')).toBe(true)
    expect(looksLikeFragment('Catania 2007 Catania K, James P, Moran M. PUPPI: The pressure ulcer prevention protocol interventions. American Journal of Nursing 2007; 107(4):44-52.')).toBe(true)
  })
  it('negativna kontrola: nalaz s brojkama, preporuka smjernice i popis postupaka ostaju', () => {
    expect(looksLikeFragment('Utvrđena je značajna povezanost između akademske prokrastinacije i neuroticizma kod studenata (r = 0,277, p < 0,01), a savjesni studenti manje odgađaju obveze.')).toBe(false)
    expect(looksLikeFragment('5.1 Reposition all individuals with or at risk of pressure injuries on an individualized schedule, unless contraindicated. B1 ↑↑')).toBe(false)
    expect(looksLikeFragment('• redovito održavanje higijene kože, spriječiti suhoću kože (korištenjem hidratantnih krema, masti, losiona) • pregled kože 2 x dnevno • promjena položaja tijela.')).toBe(false)
  })
})

describe('odabir', () => {
  const FINDING = 'There is currently insufficient evidence to recommend one repositioning schedule over another for patients at risk.'
  const INTRO = 'Repositioning of patients is a task for nurses, and patients need repositioning; patients and repositioning differ between homes.'
  it('zaključak izvora vodi, a uvodni odlomak ga ne istiskuje', () => {
    const lead = (heading: string) => evidenceForSection({ records: [record('g', ['Background', INTRO, heading, FINDING])], sourceIds: ['g'], planned: ['g'], maxPassages: 1, focus: { title: 'Repositioning of patients', role: 'rasprava' } })[0].text
    expect(lead('Conclusions')).toBe(FINDING)
    // Negativna kontrola: isti tekst bez naslova zaključka nema prednost.
    expect(lead('Study setting')).toBe(INTRO)
  })
  it('planirani izvor bez zajedničkih riječi ipak daje zaključak', () => {
    const out = evidenceForSection({ records: [record('a', ['Conclusions', FINDING]), record('b', [INTRO.replace(/Repositioning/g, 'Okretanje')])], sourceIds: ['a', 'b'], focus: { title: 'Xyz' }, parts: [{ title: 'Qwertz', planned: ['a'] }] })
    expect(out.map((item) => item.text)).toContain(FINDING)
  })
  it('sudska odluka: obrazloženje većine ispred izdvojenog mišljenja, koje nosi oznaku', () => {
    const MAJORITY = 'The domestic authorities should treat the following factors as relevant when an employer monitors correspondence of an employee.'
    const DISSENT = 'We respectfully disagree that the employer who monitors correspondence of an employee must give notice, and monitoring of correspondence is lawful.'
    const ruling = record('p', ['THE LAW', '2. The Court’s assessment', MAJORITY, 'FOR THESE REASONS, THE COURT', 'JOINT DISSENTING OPINION OF JUDGES A AND B', DISSENT])
    const material = materialPassages(ruling)
    expect(material.map((item) => item.part)).toEqual(['obrazlozenje', 'izdvojeno'])
    expect(rankForFocus({ title: 'Employer monitors correspondence' }, material)[0].passage.text).toBe(MAJORITY)
    const snapshots = evidenceForSection({ records: [ruling], sourceIds: ['p'], focus: { title: 'Employer monitors correspondence' } })
    expect(snapshots.find((item) => item.text.endsWith(DISSENT))?.part).toBe('izdvojeno')
    expect(orderForFocus({ title: 'Employer monitors correspondence' }, [...snapshots].reverse(), new Set(), 5)[0].text).toBe(MAJORITY)
  })
})
