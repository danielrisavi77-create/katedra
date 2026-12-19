import { describe, expect, it } from 'vitest'

import { normalizeProfileWriting, profileWritingRules } from './profile-hint'

describe('pravila za pisanje iz Lektinog profila', () => {
  const full = { keywords: { min: 3, max: 5 }, abstractMaxWords: { hr: 300, en: 250 }, bilingualAbstract: true, headingMaxLevel: 4, quoteLocator: true, accessDate: true, displaySources: true, language: 'en', legalFootnotes: true, footnotesInWordCount: true, captions: { table: 'above', figure: 'below' } }

  it('ispravan writing prolazi, neispravna polja ispadaju', () => {
    expect(normalizeProfileWriting(full)).toEqual(full)
    expect(normalizeProfileWriting({ keywords: { min: 0, max: '5' }, headingMaxLevel: 12, quoteLocator: 'da', language: 'engleski', captions: { table: 'gore' }, nepoznato: 1 })).toBeUndefined()
    expect(normalizeProfileWriting(null)).toBeUndefined()
    expect(normalizeProfileWriting([1])).toBeUndefined()
  })

  it('sažetak dobiva ključne riječi i duljinu, tijelo pravila teksta, citata i prikaza', () => {
    const writing = normalizeProfileWriting(full)
    expect(profileWritingRules(writing, 'sazetak')).toEqual(['ključnih riječi 3 do 5', 'sažetak najviše 300 riječi', 'Summary najviše 250 riječi', 'sažetak i na engleskom (Summary)'])
    expect(profileWritingRules(writing, 'tijelo')).toEqual(['jezik rada: engleski', 'numeracija naslova najviše 4 razine', 'citat i preuzeta tvrdnja nose stranicu izvora', 'mrežni izvor s datumom pristupa', 'svaka tablica i slika ima redak izvora', 'natpis tablice iznad tablice', 'natpis slike ispod slike', 'pravni izvori citiraju se u fusnotama', 'fusnote se ubrajaju u opseg rada'])
    expect(profileWritingRules(writing)).toHaveLength(13)
  })

  it('bez pravila nema izraza; hrvatski jezik se ne navodi', () => {
    expect(profileWritingRules(undefined)).toEqual([])
    expect(profileWritingRules({ language: 'hr', keywords: { max: 5 } }, 'tijelo')).toEqual([])
    expect(profileWritingRules({ keywords: { max: 5 } }, 'sazetak')).toEqual(['najviše 5 ključnih riječi'])
  })
})
