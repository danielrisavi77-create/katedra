import { describe, expect, it } from 'vitest'

import {
  KATEDRA_PASS_PRODUCT_IDS,
  KATEDRA_PASS_WORK_TYPES,
  katedraPassProductFilter,
  katedraPassProductId,
} from './katedra-pass-catalog.js'
import { KATEDRA_PACKAGES } from './stripe/catalog'

describe('katedra pass catalog', () => {
  it('svaki paket iz Stripe kataloga ima product id u popisu i obratno', () => {
    expect(KATEDRA_PASS_PRODUCT_IDS).toEqual(Object.values(KATEDRA_PACKAGES).map((pkg) => pkg.productId))
    for (const key of Object.keys(KATEDRA_PACKAGES)) expect(katedraPassProductId(key)).toBe(`katedra_pass_${key}`)
  })

  it('negativna kontrola: nepoznat kljuc nema product id', () => {
    expect(katedraPassProductId('doktorat')).toBeNull()
    expect(katedraPassProductId('')).toBeNull()
    expect(katedraPassProductId(undefined)).toBeNull()
  })

  it('naslijedeni redovi bez product_id ostaju ogranicheni na tri stara paketa', () => {
    expect(KATEDRA_PASS_WORK_TYPES).toEqual(['seminarski', 'zavrsni', 'diplomski'])
    const filter = katedraPassProductFilter()
    expect(filter).toContain('katedra_pass_specijalisticki')
    expect(filter).toContain('katedra_pass_doktorski')
    expect(filter).toContain('work_type.in.(seminarski,zavrsni,diplomski)')
  })
})
