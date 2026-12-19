// Grafikoni u rukopisu (Val 3): blok `dataChart` s natpisom, izvorom, vrstom i podacima u obliku tablice
// (prvi redak: oznaka i nazivi nizova; prvi stupac: kategorije). Brojke unosi student; prikaz crta kod
// (chartSvg), deterministički, bez modela. Word dobiva isti SVG uz PNG zamjenu (docx-document.ts).
//
// Tekstualni oblik (documentText) je jedan odlomak:
//   Grafikon (stupci): Natpis
//   | Godina | Udio |
//   | 2023 | 12,5 |
//   Izvor: DZS (2024)
import { normalizeRows, parsePastedTable, TABLE_LIMITS } from './tables'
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
  return { caption: text(attrs.caption, TABLE_LIMITS.captionChars), source: text(attrs.source, TABLE_LIMITS.captionChars), kind, rows }
}

export function chartNode(data: ChartData): TiptapNode {
  return { type: CHART_NODE, attrs: { caption: data.caption.trim(), source: data.source.trim(), kind: data.kind, rows: normalizeRows(data.rows) } }
}

export function chartText(data: ChartData): string {
  return [
    `Grafikon (${data.kind}): ${data.caption}`.trimEnd(),
    ...data.rows.map((row) => `| ${row.map((value) => value.replace(/\|/g, '/')).join(' | ')} |`),
    `Izvor: ${data.source}`.trimEnd(),
  ].join('\n')
}

export function parseChartText(paragraph: string): TiptapNode | null {
  const lines = paragraph.split('\n').map((line) => line.trim()).filter(Boolean)
  const head = /^Grafikon \((stupci|linija)\):\s*(.*)$/.exec(lines[0] ?? '')
  if (!head || lines.length < 3 || !/^Izvor:/.test(lines[lines.length - 1])) return null
  const body = lines.slice(1, -1)
  if (!body.every((line) => line.startsWith('|'))) return null
  const node = chartNode({ caption: head[2], source: lines[lines.length - 1].replace(/^Izvor:\s*/, ''), kind: head[1] as ChartKind, rows: parsePastedTable(body.join('\n')) })
  return chartData(node) ? node : null
}

export function isValidChartNode(value: Record<string, unknown>): boolean {
  if (value.content !== undefined) return false
  const attrs = value.attrs as Record<string, unknown> | undefined
  if (!attrs || typeof attrs !== 'object' || (attrs.kind !== 'stupci' && attrs.kind !== 'linija')) return false
  const { caption, source, rows } = attrs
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
export function formatAxisNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000
  return rounded.toLocaleString('hr-HR', { maximumFractionDigits: 3 })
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

/**
 * SVG grafikona iz podataka. Čista funkcija: isti ulaz daje isti SVG, pa ga testovi čitaju kao tekst.
 * Prazne ćelije su rupe (stupac izostaje, linija se prekida); kod ne izmišlja vrijednosti.
 */
export function chartSvg(data: ChartData, options: { font?: string } = {}): string {
  const { width, height } = CHART_SIZE
  const font = esc(options.font || 'Times New Roman')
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
    parts.push(`<text x="${left - 6}" y="${(ty + 4).toFixed(1)}" text-anchor="end" fill="#333333">${esc(formatAxisNumber(tick))}</text>`)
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
