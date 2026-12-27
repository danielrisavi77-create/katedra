// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { KATEDRA_PACKAGES, PURCHASE_WINDOW_DAYS } from '../lib/stripe/catalog'
import { hasProductCapability } from '../lib/product/capabilities'
import { PassDialog } from './pisi/components/pass-dialog'
import Landing from './page'

vi.mock('./landing-motion', () => ({ default: () => null }))
vi.mock('./landing-mobile', () => ({ default: () => null }))
vi.mock('./theme-toggle', () => ({ ThemeToggle: () => null }))
afterEach(cleanup)

it.each([
  ['s','seminarski',['basic_plan','source_suggestions','section_writing','mentor_review']],
  ['z','zavrsni',['methodology','source_suggestions','section_writing','mentor_review','defense_simulator']],
  ['d','diplomski',['research_design','source_suggestions','section_writing','multiple_reviews','defense_simulator']],
])('ponuda i sažetak kupnje odgovaraju katalogu za %s', (type, key, required) => {
  const pkg = KATEDRA_PACKAGES[key]
  const price = pkg.eur.toFixed(2).replace('.', ',') + ' €'
  const name = pkg.name.replace(/^Katedra /, '')
  const landing = render(<Landing />)
  const card = landing.container.querySelector(`a[href="/pisi?tip=${type}"]`)
  expect(card.textContent).toContain(name)
  expect(card.textContent).toContain(price)
  expect(card.textContent).toContain('Vrijedi ' + PURCHASE_WINDOW_DAYS[key] + ' dana')
  landing.unmount()
  const dialog = render(<PassDialog open workType={type} projectId="pilot" sellablePasses={[key]} onClose={vi.fn()} />)
  expect(dialog.container.textContent).toContain(name)
  expect(dialog.container.textContent).toContain(price)
  for (const capability of required) expect(hasProductCapability(key, capability), capability).toBe(true)
})
