import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const appDirectory = resolve(process.cwd(), 'app')

describe('dark theme style contracts', () => {
  it('keeps the global dark palette later than legacy skin palettes', () => {
    const styles = readFileSync(resolve(appDirectory, 'katedra-scoped.css'), 'utf8')

    expect(styles.lastIndexOf("html[data-theme='dark'] .katedra-page[data-skin]")).toBeGreaterThan(
      styles.lastIndexOf('.katedra-page[data-skin="kreda"]'),
    )
  })

  it('uses an accessible foreground token for manuscript accent controls', () => {
    const styles = readFileSync(resolve(appDirectory, 'pisi', 'pisi.css'), 'utf8')

    expect(styles).toContain('--pis-on-accent: #18202f')
    expect(styles).toContain('.pis-export-button')
    expect(styles).toContain('color: var(--pis-on-accent)')
  })

  it('shares the mentor workspace tokens across light and dark global themes', () => {
    const styles = readFileSync(resolve(appDirectory, 'pisi', 'pisi.css'), 'utf8')

    expect(styles).toContain('--pis-bg: #f1f0ec')
    expect(styles).toContain("html[data-theme='dark']")
    expect(styles).toContain('--pis-bg: #0d1118')
    expect(styles).toContain('--pis-workspace-nav-width: 178px')
    expect(styles).toContain('--pis-content-max: 1240px')
  })
})

// Jedan proizvod: naslovnica, prijava, račun, /pisi i studio čitaju iste plohe. Vrijednosti se računaju iz datoteka.
describe('shared desk palette', () => {
  const read = (...path) => readFileSync(resolve(appDirectory, ...path), 'utf8')
  const tokens = (css, block) => {
    const start = css.indexOf(block)
    const body = css.slice(start, css.indexOf('}', start))
    return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim().toLowerCase()]))
  }
  const globals = read('globals.css')
  const pisi = read('pisi', 'pisi.css')
  const scoped = read('katedra-scoped.css')
  const themes = {
    light: { desk: tokens(globals, ':root {'), pis: tokens(pisi, ':root {'), scoped: tokens(scoped, '.katedra-page{') },
    dark: { desk: tokens(globals, "html[data-theme='dark'] {"), pis: tokens(pisi, "html[data-theme='dark'] {"), scoped: tokens(scoped, "html[data-theme='dark'] .katedra-page,") },
  }
  const luminance = (hex) => {
    const channel = (index) => { const value = parseInt(hex.slice(index, index + 2), 16) / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  }
  const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05) }

  it.each(['light', 'dark'])('uses the same surfaces on every route (%s)', (theme) => {
    const { desk, pis, scoped: page } = themes[theme]
    expect([pis['--pis-bg'], page['--bg']]).toEqual([desk['--desk-bg'], desk['--desk-bg']])
    expect([pis['--pis-paper'], page['--card']]).toEqual([desk['--desk-panel'], desk['--desk-panel']])
    expect([pis['--pis-ink'], page['--txt']]).toEqual([desk['--desk-ink'], desk['--desk-ink']])
    expect([pis['--pis-muted'], page['--mut']]).toEqual([desk['--desk-soft'], desk['--desk-soft']])
  })

  it.each(['light', 'dark'])('keeps text on every surface at WCAG AA contrast (%s)', (theme) => {
    const { desk } = themes[theme]
    for (const surface of ['--desk-bg', '--desk-panel', '--desk-tint', '--desk-deep']) {
      for (const text of ['--desk-ink', '--desk-soft']) expect(contrast(desk[text], desk[surface]), `${text} na ${surface}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(desk['--desk-top-soft'], desk['--desk-top'])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(desk['--desk-accent'], desk['--desk-panel'])).toBeGreaterThanOrEqual(4.5)
    // Negativna kontrola: linija nije boja teksta.
    expect(contrast(desk['--desk-line'], desk['--desk-panel'])).toBeLessThan(4.5)
  })
})
