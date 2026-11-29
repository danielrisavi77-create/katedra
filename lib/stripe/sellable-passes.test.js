import { describe, expect, it } from 'vitest'
import { getSellablePasses, isPassSellable, parseSellablePasses } from './sellable-passes'

describe('sellable passes allowlist', () => {
  it('defaults to nothing sellable', () => {
    expect(getSellablePasses({})).toEqual([])
    expect(getSellablePasses({ KATEDRA_SELLABLE_PASSES: '' })).toEqual([])
    expect(isPassSellable('seminarski', {})).toBe(false)
  })
  it('parses, trims, dedupes and drops unknown keys', () => {
    expect(parseSellablePasses(' Seminarski, zavrsni ,seminarski,bogus,__proto__,')).toEqual(['seminarski', 'zavrsni'])
    expect(isPassSellable('zavrsni', { KATEDRA_SELLABLE_PASSES: 'seminarski,zavrsni' })).toBe(true)
    expect(isPassSellable('diplomski', { KATEDRA_SELLABLE_PASSES: 'seminarski,zavrsni' })).toBe(false)
    expect(isPassSellable(undefined, { KATEDRA_SELLABLE_PASSES: 'seminarski' })).toBe(false)
  })
})
