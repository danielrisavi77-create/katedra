import { describe, expect, it } from 'vitest'

import { citationKeys, numberTokens, placeholderMarkers, similarityRatio, verifyRewrite } from './verify-rewrite'

const BEFORE = [
  '2.1. Stavovi građana',
  'Građani podržavaju socijalnu Europu (Horvat, 2020). Potpora je u uzorku od 1200 ispitanika uvjetna [PROVJERI STR.].',
  'Razlike su umjerene, a 41,5 % ispitanika je neodlučno [TREBA IZVOR].',
].join('\n\n')

const blocking = (before: string, after: string, options = {}) => verifyRewrite(before, after, { mode: 'stil', headings: ['2.1. Stavovi građana'], ...options }).findings.filter((item) => item.level === 'x').map((item) => item.check)

describe('verify-rewrite (port verify_rewrite.py usporedi)', () => {
  it('čisti baseline: stilsko preoblikovanje koje čuva brojke, citate, oznake i naslove je sigurno', () => {
    const after = BEFORE.replace('Građani podržavaju socijalnu Europu', 'Građani socijalnu Europu podržavaju')
    const report = verifyRewrite(BEFORE, after, { mode: 'stil', headings: ['2.1. Stavovi građana'] })
    expect(report).toMatchObject({ safe: true, blocking: 0 })
    expect(report.findings.find((item) => item.check === 'recenice')?.level).toBe('info')
  })

  it.each([
    ['izgubljena brojka', BEFORE.replace('1200 ', ''), 'brojke'],
    ['izgubljen citat', BEFORE.replace(' (Horvat, 2020)', ''), 'citati'],
    ['izgubljena oznaka', BEFORE.replace(' [TREBA IZVOR]', ''), 'oznake'],
    ['izmijenjen naslov', BEFORE.replace('2.1. Stavovi građana', '2.1. Stavovi javnosti'), 'markeri'],
    ['spojeni odlomci', BEFORE.replace('uvjetna [PROVJERI STR.].\n\n', 'uvjetna [PROVJERI STR.]. '), 'odlomci'],
  ])('negativna kontrola: %s blokira', (_label, after, check) => {
    expect(blocking(BEFORE, after)).toContain(check)
  })

  it('multiskup, ne skup: dvostruka brojka mora ostati dvostruka', () => {
    expect(numberTokens('12 i 12.').get('12')).toBe(2)
    expect(blocking('Bilo je 12 i 12 slučajeva.', 'Bilo je 12 slučajeva.')).toContain('brojke')
  })

  it('namjerna izmjena brojke uz razlog ne blokira, a neobjašnjena i dalje blokira', () => {
    const after = BEFORE.replace('1200', '1210')
    expect(blocking(BEFORE, after, { intended: { 1200: 'ispravak po izvoru', 1210: 'ispravak po izvoru' } })).toEqual([])
    expect(blocking(BEFORE, after, { intended: { 1200: 'ispravak po izvoru' } })).toContain('brojke')
  })

  it('umetanje veznih riječi radi metrike blokira (audit Znahor C3)', () => {
    const before = 'Potpora raste. Povjerenje pada. Razlike ostaju. Skupine se razlikuju.'
    const after = 'Naime, potpora raste. Dakle, povjerenje pada. Stoga, razlike ostaju. Nadalje, skupine se razlikuju.'
    expect(blocking(before, after)).toContain('vezna')
  })

  it('pod geometrijom izgubljena rečenica blokira, pod stilom je informacija', () => {
    const before = 'Prva rečenica o potpori. Druga rečenica o povjerenju institucija.'
    const after = 'Prva rečenica o potpori.'
    expect(verifyRewrite(before, after, { mode: 'geometrija' }).findings.find((item) => item.check === 'recenice')?.level).toBe('x')
    expect(verifyRewrite(before, after, { mode: 'stil' }).findings.find((item) => item.check === 'recenice')?.level).toBe('info')
  })

  it('numerički dijalekt citata kaže otvoreno da nije prenesen; brojevi citata ostaju u multiskupu brojki', () => {
    expect(citationKeys('Tekst [3].', 'ieee')).toBeNull()
    const report = verifyRewrite('Tvrdnja [3].', 'Tvrdnja.', { mode: 'stil', citationStyle: 'ieee' })
    expect(report.findings.find((item) => item.check === 'citati')?.level).toBe('info')
    expect(report.safe).toBe(false)
  })

  it('pomoćne mjere: oznake i omjer sličnosti kao difflib', () => {
    expect([...placeholderMarkers('a [TREBA IZVOR] b [PROVJERI STR.] c [TREBA IZVOR]').entries()]).toEqual([['[TREBA IZVOR]', 2], ['[PROVJERI STR.]', 1]])
    expect(similarityRatio('abcd', 'bcde')).toBeCloseTo(0.75)
    expect(similarityRatio('', '')).toBe(1)
  })
})
