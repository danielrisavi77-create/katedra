// Zagrada s brojevima: redni broj izvora ili vrijednost. Primjeri su svi oblici s više brojeva iz probnih radova out11 do out13
// (pravo, psihologija, strojarstvo, sestrinstvo) i njihove općenite inačice.
import { describe, expect, it } from 'vitest'
import { citationKeyTag, parenthesizedNumbers, squareNumbers } from './citation-keys'
import { scanChapterCitations } from './citation-check'
import { citedReferenceList } from './reference-list'
import type { ManuscriptSourceV1 } from './types'

const source = (id: string, authors: string): ManuscriptSourceV1 => ({ id, title: `Djelo ${id}`, authors, year: '2020', type: 'article' } as ManuscriptSourceV1)
const SOURCES = ['Antić, A.', 'Babić, B.', 'Cindrić, C.', 'Dolić, D.', 'Erić, E.', 'Franić, F.', 'Grgić, G.', 'Horvat, H.', 'Ivić, I.', 'Jurić, J.', 'Kos, K.', 'Lovrić, L.'].map((name, i) => source(`s${i}`, name))
const found = (text: string, count?: number) => [...parenthesizedNumbers(text, count), ...squareNumbers(text, count)].map((item) => item.raw)

describe('brojevi u zagradi', () => {
  it.each([
    'Kod prvog ležaja (5,0079) odgovara udarima, a kod drugog (1,994) vrtnji.',
    'frekvencije kotrljajućeg tijela iz tablice 4 (1,994).',
    'prosjek viši za 0,214 (95 % IP [0,122; 0,306]).',
    'povezana pozitivno, r = 0,44, 95 % IP [0,31; 0,55], p < 0,001',
    'iznosila je 2,99 (SD = 0,86; 95 % IP [2,87; 3,12]), što je',
    'razliku, t (91,84) = -0,03, p = 0,973.',
    'razlika postoji, F (2, 45) = 3,12.',
    'u Šibeniku 18 (1–2): 97–108.',
    'omjer pada (5,3) uz veće opterećenje', 'udio je malen (0,35)', 'raspon [2,5; 3,5] mm', 'pad (10-3) u nizu',
    'opseg (3.248) riječi', 'debljina (5 mm)', 'godine (2019, 2020)',
  ])('nije citat: %s', (text) => { expect(found(text, 12)).toEqual([]) })

  it.each([
    ['potražiti u signalu [6, 8].', '[6, 8]'], ['i bez tahometra [8, 10].', '[8, 10]'], ['edukacija osoblja (6, 9), premda', '(6, 9)'],
    ['medicinsku rehabilitaciju (3, 4).', '(3, 4)'], ['o prehrani (7, 8).', '(7, 8)'], ['tvrdnja [7,11].', '[7,11]'], ['tvrdnja [5,3].', '[5,3]'], ['tvrdnja (3,4).', '(3,4)'],
    ['tvrdnja (1,2,3).', '(1,2,3)'], ['tvrdnja [2–5].', '[2–5]'], ['tvrdnja (1, 3–5; 9).', '(1, 3–5; 9)'], ['širina raspona [3].', '[3]'], ['tvrdnja [4, str. 12].', '[4, str. 12]'],
  ])('citat ostaje: %s', (text, raw) => { expect(found(text, 12)).toEqual([raw]) })

  it('broj izvan popisa i dalje se prijavljuje, i u nizu s razmakom', () => {
    expect(scanChapterCitations('Prva tvrdnja [99]. Druga tvrdnja [3, 40].', SOURCES).findings.filter((item) => item.problem === 'izvor_nije_na_popisu')).toHaveLength(2)
  })
})

describe('popis literature IEEE rada s decimalom u zagradi', () => {
  const [a, b, c] = SOURCES
  it('ostaje redom citiranja i bez necitiranih djela', () => {
    const list = citedReferenceList(`Tvrdnja ${citationKeyTag(c)}. Omjer drugog ležaja (1,994) i zahtjev (3) vrijede. Tvrdnja ${citationKeyTag(a)}.`, SOURCES, 'ieee')
    expect(list.legacyNumbers).toBe(false)
    expect(list.entries.map((item) => item.id)).toEqual([c.id, a.id])
    expect(list.omitted).toHaveLength(SOURCES.length - 2)
  })
  it('negativna kontrola: stari broj u obliku stila uz ključ zadržava cijeli popis', () => {
    expect(citedReferenceList(`Tvrdnja [3]. Tvrdnja ${citationKeyTag(b)}.`, SOURCES, 'ieee').legacyNumbers).toBe(true)
    expect(citedReferenceList(`Tvrdnja (3). Tvrdnja ${citationKeyTag(b)}.`, SOURCES, 'vancouver').legacyNumbers).toBe(true)
  })
})
