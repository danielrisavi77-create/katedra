import { describe, expect, it } from 'vitest'

import { citationKeys, numberTokens, placeholderMarkers, quickRatio, realQuickRatio, similarityRatio, verifyRewrite } from './verify-rewrite'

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

// Dio B: brzina na dugim poglavljima. Predizbor (difflib real_quick_ratio i quick_ratio) i tipizirani retci ne smiju
// promijeniti ishod: omjer je isti kao prije, a granice nikad nisu ispod omjera.
/** Prijašnja izvedba omjera (mape po retku), kao proročište. */
function referenceRatio(a: string, b: string): number {
  const length = a.length + b.length
  if (!length) return 1
  const matched = (aLo: number, aHi: number, bLo: number, bHi: number): number => {
    let bestI = aLo
    let bestJ = bLo
    let bestSize = 0
    let previous = new Map<number, number>()
    for (let i = aLo; i < aHi; i += 1) {
      const next = new Map<number, number>()
      for (let j = bLo; j < bHi; j += 1) {
        if (a[i] !== b[j]) continue
        const size = (previous.get(j - 1) ?? 0) + 1
        next.set(j, size)
        if (size > bestSize) { bestI = i - size + 1; bestJ = j - size + 1; bestSize = size }
      }
      previous = next
    }
    if (!bestSize) return 0
    return bestSize + matched(aLo, bestI, bLo, bestJ) + matched(bestI + bestSize, aHi, bestJ + bestSize, bHi)
  }
  return (2 * matched(0, a.length, 0, b.length)) / length
}

function randomText(seed: number, length: number, alphabet = 'abcde ščž'): string {
  let x = seed
  let out = ''
  for (let i = 0; i < length; i += 1) { x = (x * 1103515245 + 12345) % 2147483648; out += alphabet[x % alphabet.length] }
  return out
}

describe('verify-rewrite na dugim poglavljima', () => {
  it('omjer je isti kao prijašnja izvedba, a quick_ratio i real_quick_ratio su njegove gornje granice', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const a = randomText(seed, seed % 60)
      const b = randomText(seed * 7 + 3, (seed * 13) % 70)
      const ratio = similarityRatio(a, b)
      expect(ratio).toBeCloseTo(referenceRatio(a, b), 12)
      expect(quickRatio(a, b)).toBeGreaterThanOrEqual(ratio - 1e-12)
      expect(realQuickRatio(a, b)).toBeGreaterThanOrEqual(quickRatio(a, b) - 1e-12)
    }
    // Negativna kontrola: premetnuti znakovi imaju puni quick_ratio, a pravi omjer je niži (granica, ne omjer).
    expect(quickRatio('abcdef', 'fedcba')).toBe(1)
    expect(similarityRatio('abcdef', 'fedcba')).toBeLessThan(1)
    expect(realQuickRatio('ab', 'abcd')).toBeCloseTo(4 / 6)
  })

  it('izmijenjene i izgubljene rečenice ostaju iste uz predizbor', () => {
    const before = 'Prva rečenica govori o potpori građana. Druga rečenica govori o povjerenju u institucije. Treća je potpuno drugačija.'
    const after = 'Prva rečenica govori o potpori svih građana. Druga rečenica govori o povjerenju prema institucijama. Nešto sasvim novo stoji ovdje.'
    const report = verifyRewrite(before, after, { mode: 'geometrija' })
    const sentences = report.findings.find((finding) => finding.check === 'recenice')
    expect(sentences?.message).toContain('2 izmijenjenih, 1 izgubljenih')
    expect(sentences?.details.join(' ')).toContain('IZGUBLJENA: Treća je potpuno drugačija.')
  })
})

