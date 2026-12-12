import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8')
const PAGES = ['app/privatnost/page.jsx', 'app/uvjeti/page.jsx', 'app/otkazi-pretplatu/page.jsx']

it('marks every legal page as a draft awaiting legal review', () => {
  expect(read('app/legal-draft-banner.jsx')).toContain('NACRT – čeka pravnu provjeru')
  for (const file of PAGES) {
    const source = read(file)
    expect(source).toContain('<LegalDraftBanner')
    expect(source).toContain('NACRT – čeka pravnu provjeru')
  }
})

it('keeps one h1, numbered h2 headings and a single main landmark on each legal page', () => {
  for (const file of PAGES) {
    const source = read(file)
    expect(source.match(/<h1[ >]/g)).toHaveLength(1)
    expect(source).toContain('<main className="legal-main"')
    expect(source).toMatch(/<h2[^>]*>1\./)
    const numbers = [...source.matchAll(/<h2[^>]*>(\d+)\./g)].map((m) => Number(m[1]))
    expect(numbers).toEqual(numbers.map((_, i) => i + 1))
  }
})

it('keeps company facts as placeholders and never invents them', () => {
  for (const file of ['app/privatnost/page.jsx', 'app/uvjeti/page.jsx', 'app/otkazi-pretplatu/page.jsx']) {
    const source = read(file)
    expect(source).toContain('[NAZIV TVRTKE]')
    expect(source).toContain('[ADRESA]')
  }
  expect(read('app/privatnost/page.jsx')).toContain('[OIB]')
})

it('describes the real processors and the 72-hour private storage in the privacy policy', () => {
  const source = read('app/privatnost/page.jsx')
  for (const term of ['Supabase', 'eu-central-1', 'Stripe', 'Anthropic', 'Lekta', '72 sata', 'localStorage', 'pristup', 'brisanje', 'prenosivost']) {
    expect(source).toContain(term)
  }
})

it('cancel page only links to the Stripe portal behind the billing flag and never activates billing', () => {
  const source = read('app/otkazi-pretplatu/page.jsx')
  expect(source).toContain('if (!isBillingRpcContractEnabled(env)) return null')
  expect(source).toContain('billing.stripe.com')
  expect(source).not.toMatch(/from ['"][^'"]*stripe/i)
  expect(source).not.toContain('/api/checkout')
  expect(source).not.toContain('fetch(')
})
