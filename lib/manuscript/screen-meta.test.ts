import { describe, expect, it } from 'vitest'

import { compactAuthors, compactVenue, isScreenSourceType, SCREEN_TYPE_LABEL } from './screen-meta'

const person = (family: string) => ({ family, given: 'X' })

describe('sazeti autori za probir', () => {
  it('do tri prezimena bez dodatka; vise od tri dobiva "i sur." (hr) ili "et al." (ostali jezici)', () => {
    expect(compactAuthors([person('Horvat'), person('Kos')], 'hr', 100)).toBe('Horvat, Kos')
    expect(compactAuthors([person('A'), person('B'), person('C'), person('D')], 'hr', 100)).toBe('A, B, C i sur.')
    expect(compactAuthors([person('A'), person('B'), person('C'), person('D')], 'en', 100)).toBe('A, B, C et al.')
  })
  it('zapis iz rukopisa "Prezime, Ime; Prezime, Ime" daje prezimena, dvosmislen zapis ostaje cijel', () => {
    expect(compactAuthors('Moravcsik, Andrew; Schimmelfennig, Frank', 'en', 100)).toBe('Moravcsik, Schimmelfennig')
    expect(compactAuthors('Ivo Ivić', null, 100)).toBe('Ivo Ivić')
  })
  it('negativna kontrola: bez autora je prazan niz (ne izmisljeni autor), a predug zapis se skraci na granicu', () => {
    expect(compactAuthors([], 'hr', 100)).toBe('')
    expect(compactAuthors(undefined, 'hr', 100)).toBe('')
    expect(compactAuthors('   ', 'hr', 100)).toBe('')
    expect(compactAuthors([person('W'.repeat(300))], 'hr', 100).length).toBeLessThanOrEqual(100)
    expect(compactVenue(`  ${'V'.repeat(300)} `, 80).length).toBeLessThanOrEqual(80)
    expect(compactVenue(null, 80)).toBe('')
  })
  it('vrste: zatvoren popis, "other" nema oznaku', () => {
    expect(isScreenSourceType('legal')).toBe(true)
    expect(isScreenSourceType('knjiga')).toBe(false)
    expect(SCREEN_TYPE_LABEL.legal).toBe('pravni_akt')
    expect(SCREEN_TYPE_LABEL.other).toBeNull()
  })
})
