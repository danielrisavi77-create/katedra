import { describe, expect, it } from 'vitest'
import { sectionLabelDisplay } from './section-label-display'

describe('prikazni oblik oznake dijela iz profila (test engina 2026-12-20, EFOS)', () => {
  it('svedena oznaka dobiva dijakritike i veliko pocetno slovo', () => {
    expect(sectionLabelDisplay('teorijska podloga i prethodna istrazivanja')).toBe('Teorijska podloga i prethodna istraživanja')
    expect(sectionLabelDisplay('sazetak i kljucne rijeci')).toBe('Sažetak i ključne riječi')
    expect(sectionLabelDisplay('zakljucak')).toBe('Zaključak')
  })
  it('negativna kontrola: oznaka u pravopisnom obliku, kratica i nepoznata rijec ostaju nepromijenjene', () => {
    expect(sectionLabelDisplay('Sažetak / Abstract')).toBe('Sažetak / Abstract')
    expect(sectionLabelDisplay('Popis kratica (SAD, EU)')).toBe('Popis kratica (SAD, EU)')
    expect(sectionLabelDisplay('rasprava')).toBe('Rasprava')
    expect(sectionLabelDisplay('opis istrazivanja i rezultati istrazivanja')).toBe('Opis istraživanja i rezultati istraživanja')
  })
})
