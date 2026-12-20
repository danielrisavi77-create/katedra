import { describe, expect, it } from 'vitest'
import { getSellablePasses, isPassSellable, parseSellablePasses } from './sellable-passes'

describe('sellable passes allowlist', () => {
  it('defaults to nothing sellable', () => {
    expect(getSellablePasses({})).toEqual([])
    expect(getSellablePasses({ KATEDRA_SELLABLE_PASSES: '' })).toEqual([])
    expect(isPassSellable('seminarski', {})).toBe(false)
  })
  it('novi Passovi su prepoznati kao kljucevi, ali ostaju nekupljivi dok ih env izricito ne ukljuci', () => {
    expect(isPassSellable('specijalisticki', {})).toBe(false)
    expect(isPassSellable('doktorski', {})).toBe(false)
    expect(isPassSellable('doktorski', { KATEDRA_SELLABLE_PASSES: 'seminarski,zavrsni,diplomski,specijalisticki' })).toBe(false)
    expect(parseSellablePasses('specijalisticki, doktorski')).toEqual(['specijalisticki', 'doktorski'])
    expect(isPassSellable('doktorski', { KATEDRA_SELLABLE_PASSES: 'doktorski' })).toBe(true)
  })
  it('parses, trims, dedupes and drops unknown keys', () => {
    expect(parseSellablePasses(' Seminarski, zavrsni ,seminarski,bogus,__proto__,')).toEqual(['seminarski', 'zavrsni'])
    expect(isPassSellable('zavrsni', { KATEDRA_SELLABLE_PASSES: 'seminarski,zavrsni' })).toBe(true)
    expect(isPassSellable('diplomski', { KATEDRA_SELLABLE_PASSES: 'seminarski,zavrsni' })).toBe(false)
    expect(isPassSellable(undefined, { KATEDRA_SELLABLE_PASSES: 'seminarski' })).toBe(false)
  })
})
