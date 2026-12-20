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
})
