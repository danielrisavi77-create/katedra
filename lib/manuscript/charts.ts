// Grafikoni u rukopisu (Val 3): blok `dataChart` s natpisom, izvorom, vrstom i podacima u obliku tablice
// (prvi redak: oznaka i nazivi nizova; prvi stupac: kategorije). Brojke unosi student; prikaz crta kod
// (chartSvg), deterministički, bez modela. Word dobiva isti SVG uz PNG zamjenu (docx-document.ts).
//
// Tekstualni oblik (documentText) je jedan odlomak:
//   Grafikon (stupci): Natpis
//   | Godina | Udio |
//   | 2023 | 12,5 |
//   Izvor: DZS (2024)
import { colorsLine, INK, parseColors, seriesOf, takeColorsLine, type ColorsValue } from './palette'
import { hatch, marker, num, textLines, textWidth, wrapText } from './svg-text'
import { colorsField, normalizeRows, parsePastedTable, TABLE_LIMITS } from './tables'
import type { TiptapNode } from './types'

export const CHART_NODE = 'dataChart'
export type ChartKind = 'stupci' | 'linija'
export const CHART_KINDS: readonly ChartKind[] = ['stupci', 'linija']
export const CHART_LIMITS = { categories: 40, series: 6 } as const

export interface ChartData {
  caption: string
  source: string
  kind: ChartKind
  /** Prvi redak: oznaka kategorije i nazivi nizova; ostali: kategorija i vrijednosti. */
  rows: string[][]
  /** Iznimka od palete rada (palette.ts). */
  colors?: ColorsValue
}

export interface ChartSeries { name: string; values: Array<number | null> }

/** Broj u hrvatskom ili engleskom zapisu: "12,5", "1.234,5", "12.5", "−3", "12 %". */
export function parseNumber(value: string): number | null {
  let text = value.replace(/[\s\u00a0%]/g, '').replace(/[−–]/g, '-')
  if (!text || !/^-?[\d.,]+$/.test(text)) return null
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '')
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

/** Kategorije i nizovi; prazno kad nema nijednog niza s barem jednom brojkom. */
export function chartSeries(rows: readonly string[][]): { labels: string[]; series: ChartSeries[] } {
  const [header, ...body] = rows
  if (!header || header.length < 2 || !body.length) return { labels: [], series: [] }
  const data = body.slice(0, CHART_LIMITS.categories)
  const series = header.slice(1, 1 + CHART_LIMITS.series).map((name, index) => ({
    name: name || `Niz ${index + 1}`,
    values: data.map((row) => parseNumber(row[index + 1] ?? '')),
  })).filter((item) => item.values.some((value) => value !== null))
  return { labels: data.map((row) => row[0] ?? ''), series }
}

export function isChart(node: TiptapNode | null | undefined): boolean {
  return node?.type === CHART_NODE
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max)

export function chartData(node: TiptapNode | null | undefined): ChartData | null {
  if (!isChart(node)) return null
  const attrs = node?.attrs ?? {}
  const rows = Array.isArray(attrs.rows) ? normalizeRows(attrs.rows.filter(Array.isArray) as unknown[][]) : []
  if (!chartSeries(rows).series.length) return null
  const kind: ChartKind = attrs.kind === 'linija' ? 'linija' : 'stupci'
  return { caption: text(attrs.caption, TABLE_LIMITS.captionChars), source: text(attrs.source, TABLE_LIMITS.captionChars), kind, rows, ...colorsField(attrs.colors) }
}

export function chartNode(data: ChartData): TiptapNode {
  return { type: CHART_NODE, attrs: { caption: data.caption.trim(), source: data.source.trim(), kind: data.kind, rows: normalizeRows(data.rows), ...colorsField(data.colors) } }
}

export function chartText(data: ChartData): string {
  return [
    `Grafikon (${data.kind}): ${data.caption}`.trimEnd(),
    ...data.rows.map((row) => `| ${row.map((value) => value.replace(/\|/g, '/')).join(' | ')} |`),
    `Izvor: ${data.source}`.trimEnd(),
    ...colorsLine(data.colors),
  ].join('\n')
}

export function parseChartText(paragraph: string): TiptapNode | null {
  const { lines, colors } = takeColorsLine(paragraph.split('\n').map((line) => line.trim()).filter(Boolean))
  const head = /^Grafikon(?: \d+\.?)? \((stupci|linija)\):\s*(.*)$/.exec(lines[0] ?? '')
  if (!head || lines.length < 3 || !/^(?:Izvor|Source):/.test(lines[lines.length - 1])) return null
  const body = lines.slice(1, -1)
  if (!body.every((line) => line.startsWith('|'))) return null
  const node = chartNode({ caption: head[2], source: lines[lines.length - 1].replace(/^(?:Izvor|Source):\s*/, ''), kind: head[1] as ChartKind, rows: parsePastedTable(body.filter((line) => !/^[\s|:-]+$/.test(line)).join('\n')), ...colorsField(colors) })
  return chartData(node) ? node : null
}

export function isValidChartNode(value: Record<string, unknown>): boolean {
  if (value.content !== undefined) return false
  const attrs = value.attrs as Record<string, unknown> | undefined
  if (!attrs || typeof attrs !== 'object' || (attrs.kind !== 'stupci' && attrs.kind !== 'linija')) return false
  const { caption, source, rows, colors } = attrs
  if (colors !== undefined && colors !== null && parseColors(colors) === null) return false
  if (typeof caption !== 'string' || caption.length > TABLE_LIMITS.captionChars) return false
  if (typeof source !== 'string' || source.length > TABLE_LIMITS.captionChars) return false
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > TABLE_LIMITS.rows) return false
  return rows.every((row) => Array.isArray(row) && row.length > 0 && row.length <= TABLE_LIMITS.columns
    && row.every((item) => typeof item === 'string' && item.length <= TABLE_LIMITS.cellChars))
}

// ---------------------------------------------------------------- crtanje

export const CHART_SIZE = { width: 640, height: 360 } as const
/** Sivi tonovi i uzorci crta: grafikon ostaje čitljiv i u crno-bijelom ispisu. */
const SHADES = ['#222222', '#7a7a7a', '#b5b5b5', '#4d4d4d', '#9a9a9a', '#d0d0d0']
const DASHES = ['', '6 3', '2 3', '10 4', '4 2 1 2', '1 2']

const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Hrvatski zapis broja na osi: decimalni zarez, bez nepotrebnih decimala. */
export function formatAxisNumber(value: number, language?: 'en'): string {
  const rounded = Math.round(value * 1000) / 1000
  return rounded.toLocaleString(language === 'en' ? 'en-GB' : 'hr-HR', { maximumFractionDigits: 3 })
}

/** "Lijepi" koraci osi (1, 2, 5 × 10^n) koji pokrivaju raspon s nulom. */
export function niceScale(min: number, max: number, ticks = 5): { min: number; max: number; step: number } {
  const low = Math.min(0, min)
  const high = Math.max(0, max)
  const span = high - low || Math.abs(high) || 1
  const raw = span / ticks
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw) ?? 10 * power
  return { min: Math.floor(low / step) * step, max: Math.ceil(high / step) * step || step, step }
}

/** Opis grafikona riječima za Word i čitače zaslona: vrsta, nizovi i sve vrijednosti dok ih nema previše. */
export function chartAlt(data: ChartData, language?: 'en'): string {
  const { labels, series } = chartSeries(data.rows)
  const values = series.map((item) => `${item.name}: ${item.values.map((value, index) => `${labels[index]} ${value === null ? (language === 'en' ? 'no data' : 'bez podatka') : formatAxisNumber(value, language)}`).join(', ')}`).join('; ')
  if (language === 'en') return `${data.kind === 'stupci' ? 'Bar' : 'Line'} chart. ${labels.length * series.length <= 24 ? values : `Series: ${series.map((item) => item.name).join(', ')}; categories from ${labels[0]} to ${labels[labels.length - 1]}`}.`
  return `${data.kind === 'stupci' ? 'Stupčasti' : 'Linijski'} grafikon. ${labels.length * series.length <= 24 ? values : `Nizovi: ${series.map((item) => item.name).join(', ')}; kategorije od ${labels[0]} do ${labels[labels.length - 1]}`}.`
}

/**
 * Grafikon u boji: uz boju svaki niz ima i uzorak (stupci) ili oblik točke i crtu (linija), a kad ima mjesta i ispisanu
 * vrijednost, pa se nizovi razlikuju i u crno-bijelom ispisu (grafikoni.md: boja ne smije biti jedini nositelj informacije).
 */
function colorChartSvg(data: ChartData, colors: readonly string[], font: string, language?: 'en'): string {
  const { width, height } = CHART_SIZE
  const { labels, series } = chartSeries(data.rows)
  const values = series.flatMap((item) => item.values).filter((value): value is number => value !== null)
  const scale = niceScale(Math.min(...values), Math.max(...values))
  const ticks: number[] = []
  for (let tick = scale.min; tick <= scale.max + scale.step / 2; tick += scale.step) ticks.push(tick)
  const left = Math.max(40, ...ticks.map((tick) => textWidth(formatAxisNumber(tick, language), 12) + 14))
  const right = 12
  const plotW = width - left - right
  const band = plotW / Math.max(1, labels.length)
  const every = Math.max(1, Math.ceil(34 / band))
  const names = labels.map((label, index) => (index % every ? [] : wrapText(label, band * every - 6, 12, 3)))
  const labelH = Math.max(1, ...names.map((lines) => lines.length)) * 14 + 8
  // Legenda: stavke redom, u novi red kad ponestane mjesta.
  const legend: Array<{ x: number; row: number; name: string }> = []
  if (series.length > 1) {
    let x = left
    let row = 0
    for (const item of series) {
      const name = wrapText(item.name, 230, 12, 1)[0] ?? ''
      const itemW = 30 + textWidth(name, 12) + 18
      if (x > left && x + itemW > width - right + 18) { x = left; row += 1 }
      legend.push({ x, row, name })
      x += itemW
    }
  }
  const legendH = legend.length ? (legend[legend.length - 1].row + 1) * 20 + 6 : 0
  const top = 20
  const plotH = height - top - labelH - legendH - 6
  const y = (value: number) => top + plotH - ((value - scale.min) / (scale.max - scale.min)) * plotH
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${font}" font-size="12">`, `<rect width="${width}" height="${height}" fill="#ffffff"/>`]
  for (const tick of ticks) {
    if (Math.abs(tick) > scale.step / 2) parts.push(`<line x1="${num(left)}" x2="${width - right}" y1="${num(y(tick))}" y2="${num(y(tick))}" stroke="#e7e4de"/>`)
    parts.push(textLines([formatAxisNumber(tick, language)], left - 7, y(tick) + 4, { size: 12, fill: INK, anchor: 'end' }))
  }
  names.forEach((lines, index) => parts.push(textLines(lines, left + band * (index + 0.5), top + plotH + 17, { size: 12, fill: INK, anchor: 'middle', leading: 14 })))

  // Bijela podloga ispod brojke: crta mreže ne smije prolaziti kroz vrijednost.
  const valueText = (value: number, x: number, at: number) => {
    const w = textWidth(formatAxisNumber(value, language), 11) + 2
    return `<rect x="${num(x - w / 2)}" y="${num(at - 9)}" width="${num(w)}" height="11" fill="#ffffff"/>${valueLabel(value, x, at)}`
  }
  const valueLabel = (value: number, x: number, at: number) => textLines([formatAxisNumber(value, language)], x, at, { size: 11, fill: INK, anchor: 'middle' })
  const stroke = (s: number) => `stroke="${colors[s]}" stroke-width="2.2"${DASHES[s] ? ` stroke-dasharray="${DASHES[s]}"` : ''}`
  if (data.kind === 'stupci') {
    const groupW = Math.min(band * 0.78, series.length * 70)
    const barW = groupW / series.length
    const widest = Math.max(...values.map((value) => textWidth(formatAxisNumber(value, language), 11)))
    series.forEach((item, s) => item.values.forEach((value, index) => {
      if (value === null) return
      const x = left + band * index + (band - groupW) / 2 + barW * s
      const from = Math.min(y(0), y(value))
      const barH = Math.abs(y(0) - y(value))
      const inner = Math.max(1, barW - 2)
      parts.push(`<rect x="${num(x)}" y="${num(from)}" width="${num(inner)}" height="${num(barH)}" fill="${colors[s]}"/>`)
      if (series.length > 1) parts.push(hatch(s, x, from, inner, barH))
      if (widest <= barW + 2) parts.push(valueText(value, x + inner / 2, value >= 0 ? from - 5 : from + barH + 12))
    }))
  } else {
    const labelled = series.length === 1 && band >= 34
    series.forEach((item, s) => {
      let path = ''
      let open = false
      const points: string[] = []
      item.values.forEach((value, index) => {
        if (value === null) { open = false; return }
        const [px, py] = [left + band * (index + 0.5), y(value)]
        path += `${open ? 'L' : 'M'}${num(px)},${num(py)}`
        open = true
        points.push(marker(s, px, py, colors[s]))
        if (labelled) points.push(valueText(value, px, py - 9))
      })
      parts.push(`<path d="${path}" fill="none" ${stroke(s)}/>`, ...points)
    })
  }
  parts.push(`<line x1="${num(left)}" x2="${width - right}" y1="${num(y(0))}" y2="${num(y(0))}" stroke="${INK}"/>`)
  parts.push(`<line x1="${num(left)}" x2="${num(left)}" y1="${top}" y2="${num(top + plotH)}" stroke="${INK}"/>`)
  legend.forEach((item, s) => {
    const at = height - legendH + 12 + item.row * 20
    parts.push(data.kind === 'stupci'
      ? `<rect x="${num(item.x)}" y="${num(at - 11)}" width="22" height="14" fill="${colors[s]}"/>${hatch(s, item.x, at - 11, 22, 14)}`
      : `<line x1="${num(item.x)}" x2="${num(item.x + 24)}" y1="${num(at - 4)}" y2="${num(at - 4)}" ${stroke(s)}/>${marker(s, item.x + 12, at - 4, colors[s])}`)
    parts.push(textLines([item.name], item.x + 29, at, { size: 12, fill: INK }))
  })
  parts.push('</svg>')
  return parts.join('')
}

/**
 * SVG grafikona iz podataka. Bez `colors` crta dosadašnji sivi izgled, isti kao prije uvođenja paleta. Čista funkcija: isti ulaz daje isti SVG, pa ga testovi čitaju kao tekst.
 * Prazne ćelije su rupe (stupac izostaje, linija se prekida); kod ne izmišlja vrijednosti.
 */
export function chartSvg(data: ChartData, options: { font?: string; colors?: ColorsValue | null; language?: 'en' } = {}): string {
  const { width, height } = CHART_SIZE
  const font = esc(options.font || 'Times New Roman')
  const language = options.language
  const palette = seriesOf(options.colors)
  if (palette && chartSeries(data.rows).series.length) return colorChartSvg(data, palette, font, options.language)
  const { labels, series } = chartSeries(data.rows)
  const values = series.flatMap((item) => item.values).filter((value): value is number => value !== null)
  const scale = niceScale(values.length ? Math.min(...values) : 0, values.length ? Math.max(...values) : 1)
  const legend = series.length > 1
  const left = 56
  const right = 16
  const top = 16
  const bottom = legend ? 76 : 48
  const plotW = width - left - right
  const plotH = height - top - bottom
  const y = (value: number) => top + plotH - ((value - scale.min) / (scale.max - scale.min)) * plotH
  const band = plotW / Math.max(1, labels.length)
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${font}" font-size="12">`, `<rect width="${width}" height="${height}" fill="#ffffff"/>`]

  for (let tick = scale.min; tick <= scale.max + scale.step / 2; tick += scale.step) {
    const ty = y(tick)
    parts.push(`<line x1="${left}" x2="${width - right}" y1="${ty.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="#e2e2e2"/>`)
    parts.push(`<text x="${left - 6}" y="${(ty + 4).toFixed(1)}" text-anchor="end" fill="#333333">${esc(formatAxisNumber(tick, language))}</text>`)
  }
  parts.push(`<line x1="${left}" x2="${width - right}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#333333"/>`)
  parts.push(`<line x1="${left}" x2="${left}" y1="${top}" y2="${top + plotH}" stroke="#333333"/>`)

  const labelStep = Math.max(1, Math.ceil(labels.length / 12))
  labels.forEach((label, index) => {
    if (index % labelStep) return
    const cx = left + band * index + band / 2
    const short = label.length > 14 ? `${label.slice(0, 13)}…` : label
    parts.push(`<text x="${cx.toFixed(1)}" y="${top + plotH + 18}" text-anchor="middle" fill="#333333">${esc(short)}</text>`)
  })

  if (data.kind === 'stupci') {
    const groupW = band * 0.8
    const barW = groupW / Math.max(1, series.length)
    series.forEach((item, s) => {
      item.values.forEach((value, index) => {
        if (value === null) return
        const x = left + band * index + (band - groupW) / 2 + barW * s
        const y0 = y(0)
        const y1 = y(value)
        parts.push(`<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.max(1, barW - 1).toFixed(1)}" height="${Math.abs(y0 - y1).toFixed(1)}" fill="${SHADES[s % SHADES.length]}"/>`)
      })
    })
  } else {
    series.forEach((item, s) => {
      const color = SHADES[s % SHADES.length]
      const dash = DASHES[s % DASHES.length]
      let path = ''
      item.values.forEach((value, index) => {
        if (value === null) { path += ' '; return }
        const point = `${(left + band * index + band / 2).toFixed(1)},${y(value).toFixed(1)}`
        path += path.endsWith(' ') || !path ? ` M${point}` : ` L${point}`
        parts.push(`<circle cx="${point.split(',')[0]}" cy="${point.split(',')[1]}" r="3" fill="${color}"/>`)
      })
      parts.push(`<path d="${path.trim()}" fill="none" stroke="${color}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`)
    })
  }

  if (legend) {
    const ly = height - 22
    const itemW = plotW / series.length
    series.forEach((item, s) => {
      const lx = left + itemW * s
      parts.push(data.kind === 'stupci'
        ? `<rect x="${lx.toFixed(1)}" y="${ly - 9}" width="12" height="12" fill="${SHADES[s % SHADES.length]}"/>`
        : `<line x1="${lx.toFixed(1)}" x2="${(lx + 18).toFixed(1)}" y1="${ly - 3}" y2="${ly - 3}" stroke="${SHADES[s % SHADES.length]}" stroke-width="2"${DASHES[s % DASHES.length] ? ` stroke-dasharray="${DASHES[s % DASHES.length]}"` : ''}/>`)
      parts.push(`<text x="${(lx + 24).toFixed(1)}" y="${ly + 1}" fill="#333333">${esc(item.name.length > 24 ? `${item.name.slice(0, 23)}…` : item.name)}</text>`)
    })
  }
  parts.push('</svg>')
  return parts.join('')
}
