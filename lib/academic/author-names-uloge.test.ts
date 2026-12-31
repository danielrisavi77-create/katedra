import { describe, expect, it } from 'vitest'
import { normalizeAuthorList } from './author-names'

describe('funkcija upisana kao autor', () => {
  it('izbacuje funkciju i adresu, a imena ostaju', () => {
    expect(normalizeAuthorList('Research Student, MITWPU School of Management (PG) Pune, India; Jahagirdar, Renu; Bankar, Swati; Programme Head-HR, Research Guide, MITWPU School of Management'))
      .toBe('Jahagirdar, Renu; Bankar, Swati')
  })
  it('ne prazni popis kad drugih autora nema', () => {
    expect(normalizeAuthorList('Research Scholar, Pune; PhD Student, Pune')).toContain('Research Scholar')
  })
})
