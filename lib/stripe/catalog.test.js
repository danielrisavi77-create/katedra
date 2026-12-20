import { describe, expect, it } from 'vitest'

import { KATEDRA_PACKAGES, PURCHASE_WINDOW_DAYS, getKatedraPackage } from './catalog'

describe('Katedra Stripe catalog', () => {
  it('has one server-side price and token definition per package', () => {
    expect(Object.keys(KATEDRA_PACKAGES)).toEqual(['seminarski', 'zavrsni', 'diplomski', 'specijalisticki', 'doktorski'])
    for (const product of Object.values(KATEDRA_PACKAGES)) {
      expect(product.eur).toBeGreaterThan(0)
      expect(product.tokens).toBeGreaterThan(0)
      expect(product.workType).toBeTruthy()
    }
  })

  it('prices the specijalisticki and doktorski Pass per the owner decision of 2026-12-20', () => {
    expect(KATEDRA_PACKAGES.specijalisticki).toMatchObject({ eur: 200, tokens: 24_000_000, workType: 'specialist', productId: 'katedra_pass_specijalisticki' })
    expect(KATEDRA_PACKAGES.doktorski).toMatchObject({ eur: 500, tokens: 60_000_000, workType: 'doctoral', productId: 'katedra_pass_doktorski' })
    expect(PURCHASE_WINDOW_DAYS).toMatchObject({ specijalisticki: 365, doktorski: 730 })
    for (const key of Object.keys(KATEDRA_PACKAGES)) {
      expect(KATEDRA_PACKAGES[key].productId).toBe(`katedra_pass_${key}`)
      expect(PURCHASE_WINDOW_DAYS[key]).toBeGreaterThan(0)
    }
  })

  it('does not alias the existing packages to the new work types', () => {
    expect(KATEDRA_PACKAGES.diplomski.workType).toBe('graduate')
    expect(KATEDRA_PACKAGES.seminarski.workType).toBe('seminar')
    expect(KATEDRA_PACKAGES.zavrsni.workType).toBe('final')
  })

  it('rejects unknown products', () => {
    expect(getKatedraPackage('unknown')).toBeNull()
  })
})
