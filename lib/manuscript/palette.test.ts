import { describe, expect, it } from 'vitest'

import { checkSeries, contrast, effectiveColors, effectiveTableLook, initialDisplayStyle, LEGACY_COLORS, MONO_COLORS, MONO_SERIES, normalizeHex, PALETTE_LIMITS, paletteFingerprint, paletteFromKey, parseColors, parseDisplayStyle, READY_PALETTES, rememberPalette, repairSeries, seriesOf, tableColors, textOn, tint, unseenPalette } from './palette'
import { validateManuscriptBackup } from './backup-validation'
import { migrateLegacyProject } from './migration'

describe('palete prikaza', () => {
  it('10.000 nasumičnih paleta: nijedna ispod praga čitljivosti, ni u tablici ni u dijagramu', () => {
    const failed: string[] = []
    const distinct = new Set<string>()
    for (let index = 0; index < 10_000; index += 1) {
      const series = paletteFromKey(`svojstvo-${index}`)
      distinct.add(series.join())
      const table = tableColors(series)
      const readable = series.length === 6 && !checkSeries(series).length
        && contrast(table.header, table.headerText) >= PALETTE_LIMITS.textContrast
        && contrast(table.band, '#111111') >= PALETTE_LIMITS.textContrast
        && series.every((color) => contrast(tint(color, 0.1), '#111111') >= PALETTE_LIMITS.textContrast && contrast(color, textOn(color)) >= PALETTE_LIMITS.textContrast)
      if (!readable) failed.push(series.join())
    }
    expect(failed).toEqual([])
    expect(distinct.size).toBe(10_000)
  }, 180_000)

  it('negativna kontrola: provjera hvata presvijetle, preslične, i boje jednake daltonistu ili pisaču', () => {
    const kinds = (series: string[]) => new Set(checkSeries(series).map((issue) => issue.kind))
    expect(kinds(['#f5e960', '#111111'])).toEqual(new Set(['papir']))
    expect(kinds(['#1f4e79', '#1f4f7a'])).toContain('vid')
    // Crvena i zelena iste svjetline: puni vid ih razlikuje, deuteranopija i crno-bijeli ispis ne.
    const redGreen = kinds(['#b0413e', '#5c7a29'])
    expect(redGreen).not.toContain('vid')
    expect(redGreen).toContain('ispis')
    expect(checkSeries(['#711426', '#98938b', '#1c2052'])).toEqual([])
  })

  it('gotove i crno-bijela paleta prolaze istu provjeru', () => {
    for (const item of READY_PALETTES) expect(checkSeries(seriesOf(item.colors) ?? []), item.name).toEqual([])
    expect(checkSeries(MONO_SERIES)).toEqual([])
  })

  it('popravak vlastitih boja uvijek prolazi, a dobre boje ne dira', () => {
    const good = READY_PALETTES[1].colors.split(',')
    expect(repairSeries(good)).toEqual(good)
    for (const bad of [Array(6).fill('#ffffff'), Array(6).fill('#000000'), ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'], ['#777777', '#787878', '#ff0000', '#fe0000', '#00aa00', '#00ab00']]) {
      const fixed = repairSeries(bad)
      expect(fixed).toHaveLength(6)
      expect(checkSeries(fixed)).toEqual([])
    }
  })

  it('isti rad uvijek ista paleta, drugi rad druga, a već viđena se ne nudi', () => {
    expect(initialDisplayStyle('rad-1')).toEqual(initialDisplayStyle('rad-1'))
    expect(initialDisplayStyle('rad-1').colors).not.toBe(initialDisplayStyle('rad-2').colors)
    let seen: string[] = []
    for (let index = 0; index < 150; index += 1) {
      const next = unseenPalette(`klik-${index}`, seen)
      expect(seen).not.toContain(next.fingerprint)
      seen = rememberPalette(seen, next.colors)
    }
    expect(seen).toHaveLength(150)
    // Isti ključ uz viđenu paletu daje drugu.
    const first = unseenPalette('isti', [])
    expect(unseenPalette('isti', [first.fingerprint]).colors).not.toBe(first.colors)
    expect(paletteFingerprint(first.colors)).toBe(first.fingerprint)
  })

  it('prednost: pravilo fakulteta, iznimka prikaza, izgled rada, dosadašnji izgled', () => {
    const [a, b] = READY_PALETTES.map((item) => item.colors)
    const style = { colors: a, tableLook: 'obojeno' as const }
    const rule = { mono: true, tableLook: 'crte' as const, text: '' }
    expect(effectiveColors({ own: b, style, rule })).toBe(MONO_COLORS)
    expect(effectiveColors({ own: b, style })).toBe(b)
    expect(effectiveColors({ style })).toBe(a)
    expect(effectiveColors({})).toBe(LEGACY_COLORS)
    expect(effectiveTableLook(a, style, rule)).toBe('crte')
    expect(effectiveTableLook(LEGACY_COLORS)).toBe('mreza')
  })

  it('zapis boja iz snimke: samo poznat oblik, ostalo ispada', () => {
    expect(normalizeHex('ABC')).toBe('#aabbcc')
    for (const bad of ['red', '#12', '#111111,#222222', 'url(x)', '', null, 5]) expect(parseColors(bad)).toBeNull()
    expect(parseDisplayStyle({ colors: 'sivo', tableLook: 'x', seen: ['a1b2c3', '<b>'] })).toEqual({ colors: 'sivo', tableLook: 'obojeno', seen: ['a1b2c3'] })
    expect(parseDisplayStyle({ colors: 'crveno' })).toBeUndefined()
  })

  it('novi rad dobiva paletu iz ID-a; stari bez nje ostaje siv, a oštećen zapis ne ruši rukopis', () => {
    const fresh = migrateLegacyProject({ manifest: { projectId: 'rad-1', workType: 'd' } })
    expect(fresh.meta.displayStyle).toEqual(initialDisplayStyle('rad-1'))
    const read = (displayStyle?: unknown) => {
      const result = validateManuscriptBackup(JSON.parse(JSON.stringify({ ...fresh, meta: { displayStyle } })), 'rad-1')
      return result.ok ? result.value.meta.displayStyle : 'odbijeno'
    }
    expect(read()).toBeUndefined()
    expect(read(fresh.meta.displayStyle)).toEqual(fresh.meta.displayStyle)
    expect(read({ colors: '#zzz' })).toBeUndefined()
  })
})
