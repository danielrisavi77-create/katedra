import { beforeEach, describe, expect, it } from 'vitest'
import { reserveSourceRequest, resetSourceLimitsForTests, SOURCE_LIMITS, sourceBucketCountForTests } from './rate-limit'

beforeEach(() => resetSourceLimitsForTests())

describe('ogranicenje izvora po instanci', () => {
  it('globalni strop istodobnih dohvata vrijedi za sve korisnike zajedno', () => {
    const held = Array.from({ length: SOURCE_LIMITS.fetch.globalMaxActive }, (_, i) => reserveSourceRequest('fetch', `u${i}`, 0))
    expect(held.every((r) => r.allowed)).toBe(true)
    expect(reserveSourceRequest('fetch', 'novi', 0)).toEqual({ allowed: false, reason: 'busy' })
    // Negativna kontrola: nakon oslobadanja jednog mjesta novi korisnik prolazi.
    const first = held[0]
    if (first.allowed) first.release()
    first.allowed && first.release() // dvostruko oslobadanje ne smije osloboditi tude mjesto
    expect(reserveSourceRequest('fetch', 'novi', 0).allowed).toBe(true)
    expect(reserveSourceRequest('fetch', 'treci', 0)).toEqual({ allowed: false, reason: 'busy' })
  })

  it('zahtjev aktivan preko granice prozora ne ostavlja korisnika trajno blokiranog', () => {
    const w = SOURCE_LIMITS.fetch.windowMs
    const first = reserveSourceRequest('fetch', 'u1', 0)
    expect(first.allowed).toBe(true)
    // Drugi poziv u novom prozoru dok je prvi jos aktivan: odbijen zbog istodobnosti.
    expect(reserveSourceRequest('fetch', 'u1', w + 1)).toEqual({ allowed: false, reason: 'concurrency' })
    if (first.allowed) first.release()
    expect(reserveSourceRequest('fetch', 'u1', w + 2).allowed).toBe(true)
  })

  it('istekle neaktivne kante se brisu, mapa ne raste bez granice', () => {
    for (let i = 0; i < 10_050; i += 1) {
      const r = reserveSourceRequest('discover', `u${i}`, 0)
      if (r.allowed) r.release()
    }
    expect(sourceBucketCountForTests()).toBeGreaterThanOrEqual(10_000)
    reserveSourceRequest('discover', 'kasni', SOURCE_LIMITS.discover.windowMs + 1)
    expect(sourceBucketCountForTests()).toBe(1)
  })
})
