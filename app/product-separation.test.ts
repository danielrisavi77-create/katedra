import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// Odluka vlasnika 24. 12. 2026. (PRODUCT_CONSTITUTION.md, "Smjer proizvoda"): Katedra i Ductura su
// odvojeni proizvodi. Kod koji ide u aplikaciju ne spominje ni ne povezuje Ducturu.
const SELF = path.join('app', 'product-separation.test.ts')
const mentionsOtherProduct = (text: string) => /ductur|ductus/i.test(text)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(file)
    return /\.(?:[jt]sx?|mjs|css|html|json)$/.test(entry.name) && file !== SELF ? [file] : []
  })
}

describe('odvojenost od Ducture', () => {
  it('prepoznaje spomen drugog proizvoda (negativna kontrola)', () => {
    expect(mentionsOtherProduct('Kako to Ductura rješava')).toBe(true)
    expect(mentionsOtherProduct('Katedra i Lekta')).toBe(false)
  })

  it('aplikacija ne spominje Ducturu', () => {
    const files = ['app', 'lib', 'public'].flatMap(sourceFiles)
    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((file) => mentionsOtherProduct(readFileSync(file, 'utf8')))).toEqual([])
  })

  it('stranica i pristup demonstraciji ne postoje', () => {
    expect(existsSync('app/demo')).toBe(false)
    expect(existsSync('app/api/demo')).toBe(false)
  })
})
