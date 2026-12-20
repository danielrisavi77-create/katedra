import { describe, expect, it } from 'vitest'

import { extractNumbers } from './text'

describe('extractNumbers', () => {
  it('mjesoviti separatori ne rekurziraju i normaliziraju hr/en zapis', () => {
    expect(extractNumbers('iznos 1.234,56 eura')).toEqual(['1234.56'])
    expect(extractNumbers('amount 1,234.56 euros')).toEqual(['1234.56'])
    expect(extractNumbers('1.2.3,4')).toEqual(['1', '2', '3', '4'])
  })
})

describe('naslovi i rezanje odlomaka (nalaz testa engina 2026-12-20)', () => {
  it('naslovi i zaglavlja nisu dokaz, recenice jesu', async () => {
    const { looksLikeHeading } = await import('./text')
    for (const h of ['UVOD', "I9.1 '5. Anglicismes adjectivaux'", '5. Anglicismes adjectivaux', '1. Introduction.', 'Digitalni marketing u malim poduzećima: usporedba', '123', 'POGLAVLJE 2. METODA I UZORAK', '']) expect(looksLikeHeading(h), h).toBe(true)
    for (const s of ['Anglicisms are frequent in the daily press and their number has grown significantly.', 'Rezultati pokazuju da je udio anglicizama porastao.', 'Koliko je ispitanika odgovorilo? Njih 124 od 200, što je 62 posto uzorka.']) expect(looksLikeHeading(s), s).toBe(false)
  })
  it('rezanje ne lomi rijec: "significantly dec…" nikad, a kratki tekst ostaje cijel', async () => {
    const { clipAtWord } = await import('./text')
    const text = `${'The number of anglicisms in the press increased '.repeat(3)}significantly declining afterwards in later years of the corpus and beyond.`
    const clipped = clipAtWord(text, 150)
    expect(clipped.endsWith('…')).toBe(true)
    expect(text.startsWith(clipped.slice(0, -1))).toBe(true)
    const body = clipped.slice(0, -1)
    expect(text[body.length] === ' ' || text[body.length] === undefined || /[.!?]$/.test(body)).toBe(true)
    expect(clipped.length).toBeLessThanOrEqual(150)
    // negativna kontrola: obicno rezanje na 149 znakova prelama rijec, a clipAtWord ne
    expect(text[149]).not.toBe(' ')
    expect(/\s/.test(text[149]) || /[a-z]$/.test(text.slice(0, 149))).toBe(true)
    expect(clipped.slice(0, -1)).not.toBe(text.slice(0, 149))
    expect(clipAtWord('Kratak tekst.', 700)).toBe('Kratak tekst.')
  })

  it('reze na kraju recenice, ne usred misli (test engina 2026-12-20: "... has not significantly…")', async () => {
    const { clipAtWord } = await import('./text')
    const first = 'According to Keating et al. (2017), political science studies have taken an interest in youth engagement through social media, looking at how youth search for information and share political opinions.'
    const second = 'Although there are signs that the political use of social media affects offline political involvement, the difference in voter turnout between younger and older persons has not significantly changed in Germany, the United States, Switzerland or Japan.'
    const text = `${first} ${second}`
    const clipped = clipAtWord(text, 300)
    // druga recenica ne stane cijela: ostaje samo prva, s kraticom "et al." koja ne lomi recenicu
    expect(clipped).toBe(`${first}…`)
    expect(clipped).not.toContain('has not significantly')
    // negativna kontrola: kad druga recenica stane, ostaje cijela
    expect(clipAtWord(text, text.length + 1)).toBe(text)
    expect(clipAtWord(text, text.length - 1)).toBe(`${first}…`)
  })
  it('kratica, inicijal i redni broj ne zavrsavaju recenicu; recenica dulja od granice reze se na rijeci', async () => {
    const { clipAtWord } = await import('./text')
    const text = 'Vidi J. Smith i sur. o tome, npr. u 2. poglavlju, gdje autori tvrde da se udio anglicizama u dnevnom tisku povecao i da se ta promjena nastavlja kroz vise razdoblja uzorka bez naznaka usporavanja.'
    const clipped = clipAtWord(text, 90)
    expect(clipped.endsWith('…')).toBe(true)
    expect(text.startsWith(clipped.slice(0, -1))).toBe(true)
    expect(clipped.length).toBeLessThanOrEqual(90)
    expect(clipped).not.toMatch(/(?:npr|al|J)\.…$/)
  })
})

