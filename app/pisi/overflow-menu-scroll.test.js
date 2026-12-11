import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

// Na niskim mobilnim ekranima (npr. 844x390) izbornik "•••" nosi i primarnu navigaciju,
// a tijelo stranice ne skrolira; izbornik mora sam skrolati da Alati i Izvezi DOCX ostanu dostupni.
it('izbornik "•••" je ograničen na visinu ekrana i skrolira', () => {
  const css = readFileSync(resolve(process.cwd(), 'app/pisi/pisi.css'), 'utf8')
  const rule = css.match(/\.pis-overflow-menu \{[^}]*\}/)?.[0] || ''
  expect(rule).toMatch(/max-height: calc\(100dvh - \d+px\)/)
  expect(rule).toMatch(/overflow-y: auto/)
})
