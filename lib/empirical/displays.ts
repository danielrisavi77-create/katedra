// Prikazi iz podataka (WP-P1, docs/product/EMPIRIJSKI_MODUL.md E7): tablice i grafikoni nastaju ISKLJUČIVO iz knjige izračuna.
// Svaka brojčana ćelija i svaka točka grafikona nosi `ledgerId`; tekst broja izvodi se iz `value` knjige i pravila prikaza
// (hrvatski zapis: decimalni zarez, točka kao separator tisućica, razmak ispred %), nikad iz ručno upisane brojke.
// Natpis je "Tablica N." / "Grafikon N." IZNAD prikaza, redak "Izvor: ..." ISPOD (konvencije katedra-pkg: pisanje_dokument.md,
// glas_fpzg.md §4). Granica prema Lekti: ovdje je samo SADRŽAJ (tekst natpisa, brojke, SVG podaci); SEQ polja, stil natpisa i
// popise prikaza provjerava i slaže Lekta. Provjere zbrojeva su provjere sadržaja (kao `lib/quality/numbers/tables.ts`), ne
// ocjena forme dokumenta.
// Prikaz prima redove knjige izračuna (`StatsLedgerEntry`, WP-L1, lib/empirical/ledger.ts). Tekst ćelije nastaje iz `value` i
// decimala stupca (pravilo prikaza tablice), ne iz polja `display` retka.

import type { StatsLedgerEntry } from './ledger'
import { displayedSharesSum } from './stats/descriptive'

// ---------- knjiga i zapis brojeva ----------

export type LedgerInput = readonly StatsLedgerEntry[] | ReadonlyMap<string, StatsLedgerEntry>

function ledgerMap(ledger: LedgerInput): ReadonlyMap<string, StatsLedgerEntry> {
  if (ledger instanceof Map) return ledger
  const m = new Map<string, StatsLedgerEntry>()
  for (const e of ledger as readonly StatsLedgerEntry[]) {
    if (m.has(e.id)) throw new RangeError(`displays: dvostruki id u knjizi izračuna: ${e.id}`)
    m.set(e.id, e)
  }
  return m
}

function lookup(m: ReadonlyMap<string, StatsLedgerEntry>, id: string, where: string): StatsLedgerEntry {
  const e = m.get(id)
  if (!e) throw new RangeError(`displays: ${where} upućuje na ledgerId koji ne postoji u knjizi izračuna: ${id}`)
  if (!Number.isFinite(e.value)) throw new RangeError(`displays: ${where}: vrijednost za ${id} nije konačan broj`)
  return e
}

/** Zaokruživanje "pola od nule" na `decimals` decimala (bez binarnih artefakata tipa 1,005). */
export function roundHalfAway(value: number, decimals: number): number {
  const sign = value < 0 ? -1 : 1
  const shifted = Number(`${Math.abs(value)}e${decimals}`)
  const r = Math.round(shifted + Number.EPSILON * shifted)
  return sign * Number(`${r}e-${decimals}`)
}

/** Hrvatski zapis broja: 1.234,5 (točka tisućice od 1000, zarez decimale); minus je "-"; nula nikad "-0". */
export function formatHr(value: number, decimals: number): string {
  if (!Number.isFinite(value)) throw new RangeError('formatHr: broj mora biti konačan')
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) throw new RangeError('formatHr: decimale 0 do 10')
  let r = roundHalfAway(value, decimals)
  if (r === 0) r = 0
  const [int, frac] = Math.abs(r).toFixed(decimals).split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${r < 0 ? '-' : ''}${grouped}${frac ? `,${frac}` : ''}`
}

/** Broj s jedinicom: "%" ide s razmakom ("12,3 %"), ostale jedinice nakon razmaka. */
export function formatWithUnit(value: number, decimals: number, unit?: string | null): string {
  const n = formatHr(value, decimals)
  return unit ? `${n} ${unit}` : n
}

/** p-vrijednost: "< 0,001" ispod praga, inače tri decimale (npr. "0,032"). */
export function formatP(p: number): string {
  if (!(p >= 0 && p <= 1)) throw new RangeError('formatP: p mora biti u [0, 1]')
  return p < 0.001 ? '< 0,001' : formatHr(p, 3)
}

const HR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
/** ISO datum u hrvatski zapis "12. 12. 2026." */
export function formatDateHr(iso: string): string {
  const m = HR_DATE.exec(iso)
  if (!m) throw new RangeError(`formatDateHr: očekivan ISO datum GGGG-MM-DD, dobiveno "${iso}"`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) throw new RangeError(`formatDateHr: nepostojeći datum "${iso}"`)
  return `${d}. ${mo}. ${y}.`
}

// ---------- izvor ----------

export interface SourceRef {
  /** Npr. "Eurostat". */
  name: string
  /** Npr. "nama_10_gdp". */
  dataset?: string
  /** ISO datum preuzimanja. */
  retrievedAt?: string
}

export type SourceSpec =
  /** "Izvor: autorov izračun prema ..." (vlastiti izračun nad navedenim podacima). */
  | { kind: 'own_calculation'; basedOn: readonly SourceRef[] }
  /** "Izvor: ..." (podaci preneseni bez vlastite obrade, npr. izravno iz izvora). */
  | { kind: 'external'; sources: readonly SourceRef[] }

export function sourceLine(spec: SourceSpec): string {
  const refs = spec.kind === 'own_calculation' ? spec.basedOn : spec.sources
  if (!refs.length) throw new RangeError('displays: izvor je obavezan (barem jedan)')
  const parts = refs.map((r) => {
    if (!r.name.trim()) throw new RangeError('displays: izvor mora imati naziv')
    const bits = [r.name.trim(), ...(r.dataset?.trim() ? [r.dataset.trim()] : []), ...(r.retrievedAt ? [`preuzeto ${formatDateHr(r.retrievedAt)}`] : [])]
    return bits.join(', ')
  })
  const text = parts.join('; ')
  const prefix = spec.kind === 'own_calculation' ? 'Izvor: autorov izračun prema ' : 'Izvor: '
  return `${prefix}${text}${text.endsWith('.') ? '' : '.'}`
}

// ---------- nalazi i zajednički dijelovi ----------

export interface DisplayFinding {
  severity: 'error' | 'warning'
  code: 'ukupno_ne_zbraja' | 'udjeli_ne_daju_100'
  message: string
}

// ---------- tablica ----------

export interface TableColumn {
  header: string
  /** Decimale prikaza (pravilo prikaza). Zadano 0. */
  decimals?: number
  /** Jedinica u ćeliji, npr. "%". */
  unit?: string
  /** Stupac su udjeli koji moraju dati 100 (provjera zbroja PRIKAZANIH vrijednosti). */
  sumsTo100?: boolean
}

export type CellRef =
  | { ledgerId: string }
  /** Vrijednost se ne može izračunati: ćelija kaže "n/d" i nosi razlog; broj se ne procjenjuje. */
  | { unavailable: string }

export interface TableRowSpec {
  label: string
  cells: readonly CellRef[]
  /** Redak "Ukupno": njegov zbroj se provjerava naspram redaka podataka (ledgerId mora postojati u knjizi). */
  total?: boolean
}

export interface TableSpec {
  title: string
  /** Zaglavlje prvog (opisnog) stupca. */
  labelHeader: string
  columns: readonly TableColumn[]
  rows: readonly TableRowSpec[]
  source: SourceSpec
  /** Napomena ispod izvora (npr. "n = 120"); tekst, ne brojke izvan knjige. */
  note?: string
}

export interface DisplayCell {
  kind: 'label' | 'number' | 'unavailable'
  text: string
  /** `null` samo za oznake i "n/d". */
  ledgerId: string | null
  value: number | null
  /** Razlog za "n/d". */
  reason?: string
}

export interface DisplayTable {
  kind: 'table'
  number: number
  caption: string
  header: string[]
  rows: { total: boolean; cells: DisplayCell[] }[]
  source: string
  note: string | null
  /** Svi ledgerId iz prikaza (jedinstveni, redom pojavljivanja). */
  ledgerIds: string[]
  findings: DisplayFinding[]
  decisions: string[]
}

export function buildTable(spec: TableSpec, ledger: LedgerInput, number: number): DisplayTable {
  const m = ledgerMap(ledger)
  if (!Number.isInteger(number) || number < 1) throw new RangeError('buildTable: broj tablice mora biti prirodan broj')
  if (!spec.title.trim()) throw new RangeError('buildTable: naslov je obavezan')
  if (!spec.rows.length || !spec.columns.length) throw new RangeError('buildTable: potreban je barem jedan redak i stupac')
  const where = `Tablica ${number}`
  const header = [spec.labelHeader, ...spec.columns.map((c) => c.header)]
  const rows = spec.rows.map((r) => {
    if (r.cells.length !== spec.columns.length) throw new RangeError(`${where}, redak "${r.label}": ${r.cells.length} ćelija, ${spec.columns.length} stupaca`)
    const cells: DisplayCell[] = [{ kind: 'label', text: r.label, ledgerId: null, value: null }]
    r.cells.forEach((c, j) => {
      const col = spec.columns[j]
      if ('unavailable' in c) {
        if (!c.unavailable.trim()) throw new RangeError(`${where}: "n/d" mora imati razlog`)
        cells.push({ kind: 'unavailable', text: 'n/d', ledgerId: null, value: null, reason: c.unavailable })
        return
      }
      const e = lookup(m, c.ledgerId, `${where}, redak "${r.label}"`)
      cells.push({ kind: 'number', text: formatWithUnit(e.value, col.decimals ?? 0, col.unit), ledgerId: e.id, value: e.value })
    })
    return { total: !!r.total, cells }
  })

  const findings: DisplayFinding[] = []
  const decisions: string[] = ['brojevi su iz knjige izračuna (ledgerId po ćeliji); tekst broja nastaje iz vrijednosti i pravila prikaza, ne upisuje se ručno', 'zaokruživanje "pola od nule" na deklarirani broj decimala po stupcu; hrvatski zapis (zarez decimale, točka tisućica)']
  const dataRows = rows.filter((r) => !r.total)
  const totalRow = rows.find((r) => r.total)
  spec.columns.forEach((col, j) => {
    const dec = col.decimals ?? 0
    const vals = dataRows.map((r) => r.cells[j + 1].value).filter((v): v is number => v !== null)
    if (col.sumsTo100 && vals.length) {
      const { displayedSum, ok } = displayedSharesSum(vals, dec)
      const tol = 0.6
      if (Math.abs(displayedSum - 100) > tol) findings.push({ severity: 'error', code: 'udjeli_ne_daju_100', message: `Tablica ${number}, "${col.header}": prikazani udjeli zbrajaju ${formatHr(displayedSum, dec)}, ne 100` })
      else if (!ok) {
        findings.push({ severity: 'warning', code: 'udjeli_ne_daju_100', message: `Tablica ${number}, "${col.header}": prikazani udjeli zbrajaju ${formatHr(displayedSum, dec)} zbog zaokruživanja` })
        decisions.push(`stupac "${col.header}": zbroj prikazanih udjela je ${formatHr(displayedSum, dec)} (zaokruživanje), vrijednosti se ne prepravljaju`)
      }
    }
    if (totalRow && vals.length && totalRow.cells[j + 1].value !== null) {
      const shownSum = vals.reduce((a, v) => a + roundHalfAway(v, dec), 0)
      const shownTotal = roundHalfAway(totalRow.cells[j + 1].value as number, dec)
      const diff = Math.abs(shownSum - shownTotal)
      const rounding = 0.5 * 10 ** -dec * vals.length
      if (diff > rounding + 1e-9) findings.push({ severity: 'error', code: 'ukupno_ne_zbraja', message: `Tablica ${number}, "${col.header}": redak Ukupno ${formatHr(shownTotal, dec)}, zbroj redaka ${formatHr(shownSum, dec)}` })
      else if (diff > 1e-9) {
        findings.push({ severity: 'warning', code: 'ukupno_ne_zbraja', message: `Tablica ${number}, "${col.header}": zbroj prikazanih redaka ${formatHr(shownSum, dec)} razlikuje se od Ukupno ${formatHr(shownTotal, dec)} zbog zaokruživanja` })
        decisions.push(`stupac "${col.header}": Ukupno se razlikuje od zbroja prikazanih redaka zbog zaokruživanja; ukupno je iz knjige, ne zbroj prikazanih`)
      }
    }
  })
  if (rows.some((r) => r.cells.some((c) => c.kind === 'unavailable'))) decisions.push('ćelije "n/d": vrijednost se ne može izračunati, razlog je zapisan; procjena se ne upisuje')

  const ledgerIds = [...new Set(rows.flatMap((r) => r.cells.map((c) => c.ledgerId).filter((x): x is string => x !== null)))]
  return { kind: 'table', number, caption: `Tablica ${number}. ${spec.title.trim()}`, header, rows, source: sourceLine(spec.source), note: spec.note?.trim() || null, ledgerIds, findings, decisions }
}

const escapeMd = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** Rukopisni oblik (natpis iznad, markdown tablica, "Izvor:" ispod), isti ugovor kao `elementsFromMarkdown` i `checkTables`. */
export function tableToMarkdown(t: DisplayTable): string {
  const head = `| ${t.header.map(escapeMd).join(' | ')} |`
  const sep = `| ${t.header.map(() => '---').join(' | ')} |`
  const body = t.rows.map((r) => `| ${r.cells.map((c) => escapeMd(c.text)).join(' | ')} |`)
  return [t.caption, '', head, sep, ...body, '', t.source, ...(t.note ? [t.note] : [])].join('\n')
}

// ---------- grafikon ----------

export type ChartType = 'bar' | 'line' | 'scatter'

export interface ChartPointSpec {
  /** Oznaka kategorije (bar, line); za scatter se ne koristi. */
  label?: string
  /** Samo scatter: x iz knjige. */
  xLedgerId?: string
  yLedgerId: string
}

export interface ChartSpec {
  type: ChartType
  title: string
  xLabel: string
  yLabel: string
  yDecimals?: number
  yUnit?: string
  series: readonly { name: string; points: readonly ChartPointSpec[] }[]
  source: SourceSpec
  width?: number
  height?: number
}

export interface ChartDatum {
  series: string
  label: string | null
  x: number | null
  y: number
  xLedgerId: string | null
  yLedgerId: string
}

export interface DisplayChart {
  kind: 'chart'
  number: number
  type: ChartType
  caption: string
  source: string
  /** Podaci grafikona (svaka točka s ledgerId); SVG je samo crtež tih podataka. */
  data: ChartDatum[]
  svg: string
  altText: string
  ledgerIds: string[]
  findings: DisplayFinding[]
  decisions: string[]
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const r2 = (v: number): string => String(Math.round(v * 100) / 100)

/** "Lijepi" koraci osi (1, 2, 5 x 10^n); vraća granice i korak. */
export function niceScale(min: number, max: number, targetTicks = 5): { min: number; max: number; step: number; decimals: number } {
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1
    min -= pad
    max += pad
  }
  const range = max - min
  const raw = range / Math.max(1, targetTicks)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const f = raw / mag
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag
  const lo = Math.floor(min / step + 1e-9) * step
  const hi = Math.ceil(max / step - 1e-9) * step
  return { min: lo, max: hi, step, decimals: Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))) }
}

const FILLS = ['#1f2937', '#9ca3af', '#4b5563', '#d1d5db']
const DASH = ['', '6 3', '2 3', '8 3 2 3']

export function buildChart(spec: ChartSpec, ledger: LedgerInput, number: number): DisplayChart {
  const m = ledgerMap(ledger)
  if (!Number.isInteger(number) || number < 1) throw new RangeError('buildChart: broj grafikona mora biti prirodan broj')
  if (!spec.title.trim()) throw new RangeError('buildChart: naslov je obavezan')
  if (!spec.series.length || spec.series.some((s) => !s.points.length)) throw new RangeError('buildChart: potrebna je barem jedna serija s točkama')
  const where = `Grafikon ${number}`
  if (new Set(spec.series.map((x) => x.name)).size !== spec.series.length) throw new RangeError(`${where}: imena serija moraju biti jedinstvena`)
  const yDec = spec.yDecimals ?? 0
  const data: ChartDatum[] = []
  for (const s of spec.series) {
    for (const p of s.points) {
      const y = lookup(m, p.yLedgerId, `${where}, serija "${s.name}"`)
      if (spec.type === 'scatter') {
        if (!p.xLedgerId) throw new RangeError(`${where}: scatter točka mora imati xLedgerId`)
        const x = lookup(m, p.xLedgerId, `${where}, serija "${s.name}"`)
        data.push({ series: s.name, label: p.label ?? null, x: x.value, y: y.value, xLedgerId: x.id, yLedgerId: y.id })
      } else {
        if (!p.label?.trim()) throw new RangeError(`${where}: točka serije "${s.name}" mora imati oznaku kategorije`)
        data.push({ series: s.name, label: p.label, x: null, y: y.value, xLedgerId: null, yLedgerId: y.id })
      }
    }
  }
  const W = spec.width ?? 640
  const H = spec.height ?? 400
  const ml = 70
  const mr = 20
  const mt = 20
  const mb = spec.type === 'scatter' ? 60 : 70 + (spec.series.length > 1 ? 20 : 0)
  const pw = W - ml - mr
  const ph = H - mt - mb
  const ys = data.map((d) => d.y)
  const yScale = niceScale(spec.type === 'bar' ? Math.min(0, ...ys) : Math.min(...ys), spec.type === 'bar' ? Math.max(0, ...ys) : Math.max(...ys))
  const yPix = (v: number): number => mt + ph - ((v - yScale.min) / (yScale.max - yScale.min)) * ph
  const tickDec = Math.max(yDec, yScale.decimals)
  const parts: string[] = []
  // osi i oznake (tick tekst je mjerilo osi izvedeno iz raspona podataka, ne tvrdnja o podatku)
  for (let v = yScale.min; v <= yScale.max + yScale.step / 2; v += yScale.step) {
    const y = yPix(v)
    parts.push(`<line x1="${ml}" x2="${ml + pw}" y1="${r2(y)}" y2="${r2(y)}" stroke="#e5e7eb"/>`)
    parts.push(`<text data-role="tick" x="${ml - 6}" y="${r2(y + 4)}" text-anchor="end" font-size="11">${esc(formatHr(roundHalfAway(v, 10), tickDec))}</text>`)
  }
  parts.push(`<line x1="${ml}" x2="${ml}" y1="${mt}" y2="${mt + ph}" stroke="#111827"/>`)
  parts.push(`<line x1="${ml}" x2="${ml + pw}" y1="${r2(yPix(Math.max(yScale.min, Math.min(0, yScale.max))))}" y2="${r2(yPix(Math.max(yScale.min, Math.min(0, yScale.max))))}" stroke="#111827"/>`)

  const seriesNames = spec.series.map((s) => s.name)
  if (spec.type === 'scatter') {
    const xs = data.map((d) => d.x as number)
    const xScale = niceScale(Math.min(...xs), Math.max(...xs))
    const xPix = (v: number): number => ml + ((v - xScale.min) / (xScale.max - xScale.min)) * pw
    for (let v = xScale.min; v <= xScale.max + xScale.step / 2; v += xScale.step) {
      parts.push(`<text data-role="tick" x="${r2(xPix(v))}" y="${mt + ph + 16}" text-anchor="middle" font-size="11">${esc(formatHr(roundHalfAway(v, 10), xScale.decimals))}</text>`)
    }
    data.forEach((d) => {
      const si = seriesNames.indexOf(d.series)
      parts.push(`<circle data-ledger-id="${esc(d.yLedgerId)}" data-x-ledger-id="${esc(d.xLedgerId as string)}" cx="${r2(xPix(d.x as number))}" cy="${r2(yPix(d.y))}" r="4" fill="${FILLS[si % FILLS.length]}"/>`)
    })
  } else {
    const cats = [...new Set(data.map((d) => d.label as string))]
    const band = pw / cats.length
    cats.forEach((c, i) => parts.push(`<text data-role="category" x="${r2(ml + band * (i + 0.5))}" y="${mt + ph + 16}" text-anchor="middle" font-size="11">${esc(c)}</text>`))
    if (spec.type === 'bar') {
      const bw = (band * 0.8) / spec.series.length
      const zero = yPix(0)
      data.forEach((d) => {
        const si = seriesNames.indexOf(d.series)
        const ci = cats.indexOf(d.label as string)
        const x = ml + band * ci + band * 0.1 + bw * si
        const y = yPix(d.y)
        parts.push(`<rect data-ledger-id="${esc(d.yLedgerId)}" x="${r2(x)}" y="${r2(Math.min(y, zero))}" width="${r2(bw)}" height="${r2(Math.abs(zero - y))}" fill="${FILLS[si % FILLS.length]}"/>`)
        parts.push(`<text data-ledger-id="${esc(d.yLedgerId)}" x="${r2(x + bw / 2)}" y="${r2(d.y >= 0 ? y - 4 : y + 12)}" text-anchor="middle" font-size="10">${esc(formatWithUnit(d.y, yDec, spec.yUnit))}</text>`)
      })
    } else {
      spec.series.forEach((s, si) => {
        const pts = data.filter((d) => d.series === s.name).map((d) => ({ d, x: ml + band * (cats.indexOf(d.label as string) + 0.5), y: yPix(d.y) }))
        parts.push(`<polyline fill="none" stroke="${FILLS[si % FILLS.length]}" stroke-width="2"${DASH[si % DASH.length] ? ` stroke-dasharray="${DASH[si % DASH.length]}"` : ''} points="${pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}"/>`)
        pts.forEach((p) => {
          parts.push(`<circle data-ledger-id="${esc(p.d.yLedgerId)}" cx="${r2(p.x)}" cy="${r2(p.y)}" r="3.5" fill="${FILLS[si % FILLS.length]}"/>`)
          parts.push(`<text data-ledger-id="${esc(p.d.yLedgerId)}" x="${r2(p.x)}" y="${r2(p.y - 8)}" text-anchor="middle" font-size="10">${esc(formatWithUnit(p.d.y, yDec, spec.yUnit))}</text>`)
        })
      })
    }
  }
  parts.push(`<text data-role="axis-title" x="${r2(ml + pw / 2)}" y="${H - (spec.series.length > 1 && spec.type !== 'scatter' ? 28 : 8)}" text-anchor="middle" font-size="12">${esc(spec.xLabel)}</text>`)
  parts.push(`<text data-role="axis-title" transform="rotate(-90)" x="${-r2(mt + ph / 2)}" y="16" text-anchor="middle" font-size="12">${esc(spec.yLabel)}</text>`)
  if (spec.series.length > 1) {
    spec.series.forEach((s, si) => {
      const lx = ml + si * 150
      parts.push(`<rect x="${lx}" y="${H - 18}" width="10" height="10" fill="${FILLS[si % FILLS.length]}"/>`)
      parts.push(`<text data-role="legend" x="${lx + 14}" y="${H - 9}" font-size="11">${esc(s.name)}</text>`)
    })
  }
  const caption = `Grafikon ${number}. ${spec.title.trim()}`
  const altText = `${caption}. ${spec.type === 'bar' ? 'Stupčasti' : spec.type === 'line' ? 'Linijski' : 'Raspršeni'} grafikon, serije: ${seriesNames.join(', ')}; os x: ${spec.xLabel}; os y: ${spec.yLabel}.`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(altText)}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Times New Roman, serif"><title>${esc(caption)}</title><rect width="${W}" height="${H}" fill="#ffffff"/>${parts.join('')}</svg>`
  const ledgerIds = [...new Set(data.flatMap((d) => [d.yLedgerId, ...(d.xLedgerId ? [d.xLedgerId] : [])]))]
  const decisions = [
    'točke grafikona su iz knjige izračuna (ledgerId po točki); oznake vrijednosti nastaju iz vrijednosti i pravila prikaza',
    'brojke na osima su mjerilo izvedeno iz raspona podataka ("lijepi" koraci 1, 2, 5), ne tvrdnja o podatku',
    spec.type === 'bar' ? 'stupčasti grafikon: os y uključuje nulu' : 'os y se prilagođava rasponu podataka; nula nije nužno prikazana',
    'crno-bijela paleta (sive nijanse, isprekidani uzorci linija) radi čitljivosti u ispisu',
  ]
  return { kind: 'chart', number, type: spec.type, caption, source: sourceLine(spec.source), data, svg, altText, ledgerIds, findings: [], decisions }
}

// ---------- skup prikaza ----------

export type DisplaySpec = ({ display: 'table' } & TableSpec) | ({ display: 'chart' } & ChartSpec)
export type Display = DisplayTable | DisplayChart

/** Numerira zasebno tablice i grafikone redom pojavljivanja (1, 2, 3...). Numeraciju u dokumentu (SEQ) slaže Lekta. */
export function buildDisplays(specs: readonly DisplaySpec[], ledger: LedgerInput): Display[] {
  const m = ledgerMap(ledger)
  let t = 0
  let g = 0
  return specs.map((s) => {
    if (s.display === 'table') {
      const { display: _d, ...rest } = s
      void _d
      return buildTable(rest, m, ++t)
    }
    const { display: _d, ...rest } = s
    void _d
    return buildChart(rest, m, ++g)
  })
}
