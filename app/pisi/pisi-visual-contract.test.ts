import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'app/pisi/pisi.css'), 'utf8')
const shell = readFileSync(resolve(process.cwd(), 'app/pisi/components/workspace-shell.tsx'), 'utf8')
const navigation = readFileSync(resolve(process.cwd(), 'app/pisi/components/workspace-navigation.tsx'), 'utf8')
const passDialog = readFileSync(resolve(process.cwd(), 'app/pisi/components/pass-dialog.tsx'), 'utf8')

it('defines explicit dark-mode contrast for interactive manuscript surfaces', () => {
  expect(css).toContain("html[data-theme='dark'] .pis-proposal textarea")
  expect(css).toContain("html[data-theme='dark'] .pis-section-controls select")
  expect(css).toContain("html[data-theme='dark'] .pis-save-state[data-state='saved']")
})

it('announces save and metadata sync changes to assistive technology', () => {
  expect(`${shell}\n${navigation}`).toContain('aria-live="polite"')
  expect(`${shell}\n${navigation}`).toContain('role="status"')
})

it('keeps nonessential motion disabled for reduced-motion users', () => {
  expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  expect(css).toContain('.pis-drawer-backdrop')
  expect(css).toContain('.pis-proposal')
})

it('defines the editorial desktop and mobile navigation contract', () => {
  expect(css).toContain('.pis-mobile-overflow')
  expect(css).toContain('env(safe-area-inset-bottom)')
  expect(css).toContain('.pis-topbar button:focus-visible')
  expect(css).toContain('.pis-mobile-nav button:focus-visible')
  expect(css).toContain("html[data-theme='dark'] .pis-overflow-menu")
  expect(css).toContain("html[data-theme='dark'] .pis-export-button")
})

it('defines the quiet manuscript composition contract', () => {
  expect(css).toContain('.pis-section-heading')
  expect(css).toContain('.pis-formatbar')
  expect(css).toContain('top: 0')
  expect(css).toContain('.pis-save-state .pis-save-label')
})

it('constrains the desktop action zone so account controls cannot overflow', () => {
  expect(css).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr)')
  expect(css).toContain('.pis-desktop-account { flex: 0 1 auto; min-width: 0; max-width: min(520px, 46vw); }')
  expect(css).toContain('.pis-desktop-account .pis-account { min-width: 0; display: block; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }')
  expect(css).toContain('.pis-account-group .pis-pass-status { flex: 0 0 auto; }')
})

it('defines the paid project lock confirmation surface', () => {
  expect(passDialog).toContain('lockConfirmation: true')
  expect(passDialog).toContain('pis-pass-warning')
  expect(css).toContain('.pis-pass-summary')
  expect(css).toContain('.pis-pass-warning')
  expect(css).toContain("html[data-theme='dark'] .pis-pass-warning")
})

it('defines project navigation alongside the existing agentic workspace surfaces', () => {
  expect(shell).toContain('data-workspace-view={view}')
  expect(shell).toContain('ProjectNavigation')
  expect(navigation).toContain('Dodatne radnje')
  expect(css).toContain('.pis-agentic-dashboard-grid')
  expect(css).toContain('.pis-intervention-grid')
  expect(css).toContain('.pis-review-actions')
  expect(css).toContain("html[data-theme='dark'] .pis-project-nav")
})

it('defines the hybrid workspace surface and navigation tokens', () => {
  expect(css).toContain('--pis-workspace-nav-width')
  expect(css).toContain('--pis-content-max')
  expect(css).toContain('.pis-project-nav')
  expect(css).toContain("html[data-theme='dark'] .pis-project-nav")
})

it('keeps the mobile project home independently scrollable above the safe area', () => {
  expect(css).toMatch(/@media \(max-width: 900px\) \{[\s\S]*?\.pis-project-home-main \{[^}]*height: calc\(100vh - 112px - env\(safe-area-inset-bottom\)\);[^}]*max-height: calc\(100vh - 112px - env\(safe-area-inset-bottom\)\);[^}]*overflow-y: auto;[^}]*padding: 32px 20px calc\(90px \+ env\(safe-area-inset-bottom\)\);/)
})

it('defines exact light and dark values for the mentor workspace tokens', () => {
  const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const dark = css.match(/html\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const lightTokens = {
    '--pis-bg': '#f1f0ec',
    '--pis-paper': '#ffffff',
    '--pis-paper-deep': '#f6f5f1',
    '--pis-ink': '#18202f',
    '--pis-muted': '#5d6371',
    '--pis-line': '#e2e0d9',
    '--pis-line-strong': '#cfccc3',
    '--pis-blue': '#18202f',
    '--pis-blue-dark': '#18202f',
    '--pis-yellow': '#a8441f',
  }
  const darkTokens = {
    '--pis-bg': '#0d1118',
    '--pis-paper': '#1a212d',
    '--pis-paper-deep': '#1f2734',
    '--pis-ink': '#f1eee7',
    '--pis-muted': '#a9b0bf',
    '--pis-line': '#2d3747',
    '--pis-line-strong': '#46536a',
    '--pis-blue': '#f1eee7',
    '--pis-blue-dark': '#f1eee7',
    '--pis-yellow': '#eda27f',
  }

  for (const [token, value] of Object.entries(lightTokens)) expect(root).toContain(`${token}: ${value}`)
  for (const [token, value] of Object.entries(darkTokens)) expect(dark).toContain(`${token}: ${value}`)
})

it('keeps exact focus, radius, content-width, and reduced-motion contracts', () => {
  expect(css).toMatch(/\.pis-primary-button:focus-visible,[\s\S]*?box-shadow:\s*var\(--pis-focus-ring\)/)
  expect(css).toMatch(/\.pis-surface\s*\{[^}]*border-radius:\s*18px/)
  expect(css).toMatch(/\.pis-primary-button,\s*\.pis-secondary-button\s*\{[^}]*border-radius:\s*12px/)
  expect(css).toContain('.pis-project-home { width: min(var(--pis-content-max), 100%);')
  expect(css.match(/html\[data-theme='dark'\] \.pis-project-nav/g)).toHaveLength(1)

  const reducedMotion = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*)\n\}/)?.[1] ?? ''
  expect(reducedMotion).toMatch(
    /\.pis-drawer-backdrop,\s*\.pis-proposal,\s*\.pis-agentic-dashboard,\s*\.pis-checkout-notice,\s*\.pis-primary-button,\s*\.pis-secondary-button,\s*\.pis-project-nav button,\s*\.pis-writing-frame,\s*\.pis-assistant\s*\{\s*transition:\s*none;\s*animation:\s*none;\s*\}/,
  )
})

it('keeps the section heading and its word count in separate grid columns so they cannot overlap', () => {
  expect(css).toContain('.pis-paper .pis-section-heading { display: grid; grid-template-columns: minmax(0, 1fr) auto;')
  expect(css).not.toMatch(/\.pis-section-heading span \{[^}]*position: absolute/)
})

it('caps the project home title to three lines and scales long titles down', () => {
  expect(css).toContain('-webkit-line-clamp: 3')
  expect(css).toContain(".pis-project-home-header h1[data-long='true']")
})

it('stupci uređivača sidre skrivene elemente, pa stranica ne postaje viša od zaslona', () => {
  expect(css).toMatch(/\.pis-editor-column, \.pis-assistant-column \{ position: relative; \}/)
})

it('ploča za spremanje na račun nije odrezana trakom, a Pass ostaje vidljiv', () => {
  const rule = /\.pis-desktop-account \{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(rule).toContain('min-width: 0')
  expect(rule).not.toContain('overflow')
  expect(css).toMatch(/\.pis-account-group \.pis-pass-status \{ flex: 0 0 auto; \}/)
})

it('popis poglavlja ima vlastitu podlogu i pomicanje (na mobitelu stoji preko teksta)', () => {
  // Spajanje grana jednom je odvojilo selektor od pravila: redak je ostao, a popis je bio proziran.
  const rule = /\.pis-outline-column,\s*\.pis-assistant-column \{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(rule).toContain('overflow-y: auto')
  expect(rule).toContain('background: var(--pis-paper)')
})

it('tekst ne prolazi iznad ljepljive trake uređivača: pomak je jednak gornjem razmaku stupca', () => {
  const padding = /\.pis-editor-column \{ overflow-y: auto; padding: (\d+)px/.exec(css)?.[1]
  expect(padding).toBeTruthy()
  expect(css).toContain(`.pis-formatbar { position: sticky; top: -${padding}px;`)
})

it('opis načina rada ima svoj redak, a ne stupac strelice', () => {
  expect(css).toMatch(/\.pis-mode-options small \{ grid-column: 2;/)
})

it('naslov projekta ima redak dovoljno visok za slova s repom, a poveznice u napomenama se vide', () => {
  const rule = /\.pis-project-home-header h1 \{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(rule).toContain('overflow: hidden')
  expect(Number(/line-height: ([\d.]+)/.exec(rule)?.[1])).toBeGreaterThanOrEqual(1.3)
  expect(css).toMatch(/\.pis-catalog-note a,\s*\.pis-boundary-note a \{[^}]*text-decoration: underline/)
})
