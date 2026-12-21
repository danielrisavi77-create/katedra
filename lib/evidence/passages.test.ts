import { describe, expect, it } from 'vitest'

import { looksLikeIndex, looksLikeReferences, materialPassages, stitchLines } from './passages'
import { looksLikeHeading } from './text'
import type { EvidenceSourceRecord } from './types'

function record(pages: string[][]): EvidenceSourceRecord {
  const passages = pages.flatMap((texts, page) => texts.map((text, index) => ({ id: `p${page}-${index}`, sourceId: 's', pageLabel: String(page + 1), pageKind: 'physical' as const, passage: index + 1, text, charStart: 0, charEnd: text.length })))
  return { sourceId: 's', fileName: 's.pdf', pageCount: pages.length, pageKind: 'physical', hints: {}, passages, textChars: 0, ingestedAt: '2026-12-21T00:00:00.000Z' }
}

const BODY = 'The employer must inform the worker about the monitoring in advance, explain its purpose in clear language and keep the records only as long as needed.'
// Retci kakve daje PDF u kojem je svaki redak zaseban odlomak (test engina 2026-12-21, pravo).
const LINES = [
  'The most relevant case law of the Court is concerned with emails (Bărbulescu',
  'v. Romania), interception of telephone communications during criminal pro-',
  'ceedings and images recorded by hidden cameras in a supermarket.',
]

describe('retci PDF-a koji su postali zasebni odlomci', () => {
  it('spaja se u rečenicu s lokatorom prvog retka, pa opis presude više ne otpada kao naslov', () => {
    const out = materialPassages(record([[...LINES]]))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ pageLabel: '1', passage: 1 })
    expect(out[0].text).toContain('(Bărbulescu v. Romania)')
    expect(out[0].text).toContain('criminal proceedings and images')
    // Negativna kontrola: bez spajanja redak s imenom presude izgleda kao naslov i ispada.
    expect(looksLikeHeading(LINES[0])).toBe(true)
  })

  it('ne spaja preko stranice, naslova ni bilješke, a složene odlomke ne dira', () => {
    const long = `${BODY} ${BODY}`
    const source = record([[LINES[0]], [LINES[1], '4.2. The test developed in the case law', long, '62 Bărbulescu, para. 71.']])
    expect(stitchLines(source.passages).map((item) => item.text)).toEqual(source.passages.map((item) => item.text))
  })
})

describe('popis literature, kazalo i bilješke nisu građa', () => {
  const entry = (n: number) => `${n}. Autor${n}, A., Workplace privacy and monitoring of employees, Journal of Law, 2018`

  it('sve iza naslova popisa ispada, a sažetak iza popisa ostaje', () => {
    const summary = 'SUMMARY The paper analyses the monitoring of employees and the limits set by the case law of the Court.'
    const out = materialPassages(record([[BODY, `${BODY} Second.`], ['REFERENCES', entry(1), `${entry(2)}.`, `Surname, B. Monitoring of employees in the digital workplace and the right to privacy.`, summary]]))
    expect(out.map((item) => item.text)).toEqual([BODY, `${BODY} Second.`, summary])
  })

  it('naslov popisa u prvom dijelu izvora (sadržaj) ne briše tekst rada', () => {
    const out = materialPassages(record([['References'], [BODY, `${BODY} Second.`, `${BODY} Third.`]]))
    expect(out).toHaveLength(3)
  })

  it('popis po poglavlju u zborniku završava kad opet počne običan tekst', () => {
    const body = Array.from({ length: 16 }, (_, i) => `${BODY} Paragraph ${String.fromCharCode(97 + i)}.`)
    const out = materialPassages(record([[...body], ['REFERENCES', `${entry(1)}.`, ...body.map((text) => `Next: ${text}`)]]))
    expect(out.filter((item) => item.text.startsWith('Next:'))).toHaveLength(16)
  })

  it('unosi popisa i bilješke s navodima prepoznaju se i bez naslova; tekst s citatom presude ostaje', () => {
    expect(looksLikeReferences('Atkinson, J., Workplace Monitoring and the Right to Private Life at Work, Modern Law Review, Vol. 81, No. 4, 2018, pp. 688-700 3. Ball, K., Workplace surveillance, Labor History, Vol. 51, 2010, pp. 87-106')).toBe(true)
    expect(looksLikeReferences('24 Brassart Olsen, op. cit., note 23, at p. 236. See also Collins, Marassi, op. cit., note 23, at pp. 65-94.')).toBe(true)
    // Negativna kontrola: opis presude s brojem zahtjeva i datumom nije popis.
    expect(looksLikeReferences('U slučaju Bărbulescu protiv Rumunjske (Bărbulescu v. Romania, zahtjev br. 61496/08, Judgment 5.9.2017.) podnositelj je tvrdio da je odluka poslodavca o otkazu utemeljena na povredi njegove privatnosti.')).toBe(false)
  })

  it('sadržaj s točkicama i kazalo pojmova', () => {
    expect(looksLikeIndex('1. Uvod ........ 3 2. Pojam nadzora ........ 9')).toBe(true)
    expect(looksLikeIndex('nadzor, 12, 45; privola, 13, 78, 90; privatnost, 4, 8-10; videonadzor, 33, 34')).toBe(true)
    expect(looksLikeIndex('Prema člancima 5, 6 i 7 obrada mora biti zakonita, a rokovi su 30, 60 i 90 dana.')).toBe(false)
  })
})
