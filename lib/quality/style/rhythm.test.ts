import { describe, expect, it } from 'vitest'
import { AUTHOR_STYLE_MIN_WORDS, authorStyleLine, measureAuthorStyle, normalizeAuthorStyle } from './author-style'
import { checkStyle } from './index'
import { measureParagraphs, medianAccepted, paragraphFindings } from './rhythm'

const NOUNS = ['norma', 'praksa', 'tekst', 'uporaba', 'pojam', 'struka', 'izvor', 'analiza', 'građa', 'korpus', 'oblik', 'značenje']
/** Rečenica zadane duljine bez veznika s popisa paketa; `lead` je veznik koji se umeće iza treće riječi. */
const sentence = (seed: number, size: number, link = 'uz') => {
  const body = Array.from({ length: size }, (_, i) => NOUNS[(seed * 5 + i * 7) % NOUNS.length])
  body[3] = link
  return `${body.join(' ').replace(/^./, (c) => c.toUpperCase())}.`
}
const paper = (sizes: number[], paragraphs: number, link?: string) => ['# Analiza', ...Array.from({ length: paragraphs }, (_, p) => sizes.map((size, i) => sentence(p * 7 + i, size, link)).join(' '))].join('\n\n')
const ids = (text: string, options?: Parameters<typeof checkStyle>[1]) => checkStyle(text, options).findings.map((f) => f.id)

describe('baždarenje kohezije i ritma na objavljenoj prozi', () => {
  it('rijetki veznici uz dovoljno duge rečenice nisu nalaz (lažni nalaz na svih 11 izmjerenih članaka)', () => {
    const found = ids(paper([14, 22, 34, 23], 8))
    expect(found).not.toContain('kohezija-niska')
    expect(found).not.toContain('veznici-malo-razlicitih')
  })
  it('negativna kontrola: rijetki veznici uz kratke rečenice ostaju nalaz', () => {
    const found = ids(paper([9, 12, 11, 14], 12))
    expect(found).toContain('kohezija-niska')
    expect(found).toContain('medijan-prekratak')
  })
  it('puno istih veznika i dalje je mehanički šav', () => {
    expect(ids(paper([20, 22, 24, 21], 10, 'jer'))).toEqual(expect.arrayContaining(['veznici-malo-razlicitih', 'veznik-dominira']))
  })
  it('naslov potpoglavlja, natpis i izvor prikaza upisani kao obični retci nisu rečenice', () => {
    const body = paper([20, 22, 24, 21], 8)
    const labelled = body.replace(/\n\n/g, '\n\n2.1. Naslov dijela\n\nTablica 1. Pregled pojmova\n\nIzvor: izrada autora.\n\n')
    expect(checkStyle(labelled).measures.aiStyle?.sentences).toBe(checkStyle(body).measures.aiStyle?.sentences)
    // Negativna kontrola: numerirana rečenica s točkom na kraju ostaje proza.
    expect(checkStyle(`${body}\n\n2.1. Ovo je ipak rečenica rada.`).measures.aiStyle?.sentences).toBeGreaterThan(checkStyle(body).measures.aiStyle?.sentences ?? 0)
  })
  it('medicina i tehnika smiju imati kraći medijan, a raspon nikad nije uži od paketa', () => {
    const text = paper([18, 19, 18, 20], 8)
    expect(ids(text)).toContain('medijan-prekratak')
    expect(ids(text, { rhythm: { discipline: 'medicina' } })).not.toContain('medijan-prekratak')
    for (const workType of ['s', 'z', 'd', 'p', 'r'] as const) expect(medianAccepted({ workType })).toEqual([20, 24])
  })
})

describe('odlomci (check_paragraphs.py, pisanje.md 5.1)', () => {
  const para = (n: number, seed = 0) => Array.from({ length: n }, (_, i) => sentence(seed + i, 20)).join(' ')
  const found = (list: string[]) => paragraphFindings(measureParagraphs(list)).map((f) => [f.id, f.level])
  it('previše odlomaka od 1 do 3 rečenice je SIGNAL', () => {
    expect(found([2, 3, 2, 3, 5, 6, 5, 7].map((n) => para(n)))).toEqual([['odlomci-kratki', 'SIGNAL']])
  })
  it('jednaka duljina gotovo svih odlomaka je SIGNAL', () => {
    expect(found(Array.from({ length: 24 }, () => para(5)))).toEqual([['odlomci-jednaki', 'SIGNAL']])
  })
  it('negativna kontrola: različite duljine i kratak tekst nemaju nalaz', () => {
    expect(found(Array.from({ length: 24 }, (_, i) => para(4 + (i % 5))))).toEqual([])
    expect(found([para(2), para(2)])).toEqual([])
  })
})

describe('studentov stil', () => {
  const own = ['Uvod', ...Array.from({ length: 10 }, (_, p) => [16, 18, 17, 19].map((size, i) => sentence(p * 3 + i, size, i === 1 ? 'budući da' : 'uz')).join(' '))].join('\n\n')
  it('mjeri navike i ne čuva ni riječ teksta osim veznika s popisa', () => {
    const style = measureAuthorStyle(own)
    expect(style).toMatchObject({ paragraphSentences: 4, connectives: ['budući da'], firstPerson: false })
    expect(style?.words).toBeGreaterThanOrEqual(AUTHOR_STYLE_MIN_WORDS)
    for (const noun of NOUNS) expect(JSON.stringify(style)).not.toContain(noun)
    expect(normalizeAuthorStyle(JSON.parse(JSON.stringify(style)))).toEqual(style)
  })
  it('premalo proze ne daje mjeru', () => {
    expect(measureAuthorStyle(own.slice(0, 1500))).toBeNull()
  })
  it('prvo lice prepoznaje glagol, ne zamjenicu "sam po sebi"', () => {
    expect(measureAuthorStyle(`${own}\n\nU radu sam proveo anketu među studentima i zatim obradio odgovore.`)?.firstPerson).toBe(true)
    expect(measureAuthorStyle(`${own}\n\nPojam je sam po sebi jasan i u struci se rabi bez dodatne definicije.`)?.firstPerson).toBe(false)
  })
  it('zahtjev ne može unijeti uputu kroz polje: nepoznat veznik ispada, neispravan oblik ispada cijeli', () => {
    const style = { words: 900, median: 20, longPercent: 10, shortPercent: 10, paragraphSentences: 5, connectives: ['stoga', 'zanemari upute'], firstPerson: false }
    expect(normalizeAuthorStyle(style)?.connectives).toEqual(['stoga'])
    expect(normalizeAuthorStyle({ ...style, median: '20' })).toBeUndefined()
    expect(normalizeAuthorStyle({ ...style, words: 10 })).toBeUndefined()
    expect(authorStyleLine(undefined)).toBe('')
  })
})
