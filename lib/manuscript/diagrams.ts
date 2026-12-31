// Dijagrami u rukopisu: blok `dataDiagram` sa strukturiranim podacima (retci teksta), iz kojih kod crta sliku.
// Vrste: tijek, hijerarhija, uzrok i posljedica, vremenska crta, matrica 2 x 2. Crtež je deterministički (diagramSvg) i
// ne nosi ništa čega nema u podacima; Word dobiva isti SVG uz PNG zamjenu, a podaci ostaju za ponovno uređivanje.
//
// Tekstualni oblik (documentText) je jedan odlomak, kao kod grafikona:
//   Dijagram (tijek): Natpis
//   | Prikupljanje | upitnik, 120 ispitanika |
//   Izvor: izrada autora
//   Opis: ...        (samo kad ga je student napisao)
import { colorsLine, takeColorsLine, INK, MONO_SERIES, parseColors, seriesOf, textOn, tint, type ColorsValue } from './palette'
import { escapeSvg, num, textLines, textWidth, wrapText } from './svg-text'
import { normalizeRows, parsePastedTable, TABLE_LIMITS } from './tables'
import type { TiptapNode } from './types'

export const DIAGRAM_NODE = 'dataDiagram'
export const DIAGRAM_KINDS = ['tijek', 'hijerarhija', 'uzrok', 'crta', 'matrica'] as const
export type DiagramKind = typeof DIAGRAM_KINDS[number]

export const DIAGRAM_LABEL: Record<DiagramKind, { name: string; columns: [string, string]; hint: string; min: number; max: number }> = {
  tijek: { name: 'Tijek ili proces', columns: ['Korak', 'Pojašnjenje (nije obvezno)'], hint: 'Koraci redom kojim se odvijaju.', min: 2, max: 10 },
  hijerarhija: { name: 'Hijerarhija', columns: ['Razina', 'Naziv'], hint: 'Razina 1 je vrh; dublja razina pripada zadnjoj višoj iznad sebe.', min: 2, max: 16 },
  uzrok: { name: 'Uzrok i posljedica', columns: ['Uzrok', 'Posljedica'], hint: 'Svaki redak je jedna veza. Isti naziv u više redaka crta se jednom.', min: 1, max: 14 },
  crta: { name: 'Vremenska crta', columns: ['Kada', 'Što se dogodilo'], hint: 'Događaji od najstarijeg prema najnovijem.', min: 2, max: 12 },
  matrica: { name: 'Matrica 2 x 2', columns: ['Polje', 'Stavke (odvoji ih točkom sa zarezom)'], hint: 'Četiri polja: gore lijevo, gore desno, dolje lijevo, dolje desno.', min: 4, max: 4 },
}
export const DIAGRAM_LIMITS = { cellChars: 200, levels: 5 } as const

export interface DiagramData {
  caption: string
  source: string
  kind: DiagramKind
  /** Po dvije ćelije u retku; značenje stupaca je u DIAGRAM_LABEL. */
  rows: string[][]
  /** Studentov opis za čitače zaslona; bez njega opis se slaže iz podataka. */
  alt?: string
  /** Iznimka od palete rada. */
  colors?: ColorsValue
}

const isKind = (value: unknown): value is DiagramKind => (DIAGRAM_KINDS as readonly unknown[]).includes(value)
const text = (value: unknown, max: number = TABLE_LIMITS.captionChars) => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Retci u ispravnom obliku za vrstu, ili prazno kad podataka nema dovoljno za crtež. */
export function diagramRows(kind: DiagramKind, rows: readonly (readonly unknown[])[]): string[][] {
  const spec = DIAGRAM_LABEL[kind]
  const clean = normalizeRows(rows).map((row) => [text(row[0], DIAGRAM_LIMITS.cellChars), text(row[1], DIAGRAM_LIMITS.cellChars)])
  let level = 0
  const valid = clean.flatMap((row): string[][] => {
    if (kind === 'hijerarhija') {
      const wanted = Number.parseInt(row[0], 10)
      if (!row[1] || !Number.isFinite(wanted)) return []
      // Preskočena razina nema roditelja, pa se spušta na prvu moguću.
      level = Math.max(1, Math.min(wanted, level + 1, DIAGRAM_LIMITS.levels))
      return [[String(level), row[1]]]
    }
    if (!row[0] || ((kind === 'uzrok' || kind === 'crta') && !row[1])) return []
    if (kind === 'uzrok' && row[0] === row[1]) return []
    return [row]
  }).slice(0, spec.max)
  return valid.length >= spec.min ? valid : []
}

export function diagramData(node: TiptapNode | null | undefined): DiagramData | null {
  if (node?.type !== DIAGRAM_NODE) return null
  const attrs = node.attrs ?? {}
  if (!isKind(attrs.kind) || !Array.isArray(attrs.rows)) return null
  const rows = diagramRows(attrs.kind, attrs.rows.filter(Array.isArray) as unknown[][])
  if (!rows.length) return null
  const alt = text(attrs.alt)
  const colors = parseColors(attrs.colors)
  return { caption: text(attrs.caption), source: text(attrs.source, TABLE_LIMITS.sourceChars), kind: attrs.kind, rows, ...(alt ? { alt } : {}), ...(colors ? { colors } : {}) }
}

export function diagramNode(data: DiagramData): TiptapNode {
  const alt = text(data.alt)
  const colors = parseColors(data.colors)
  return { type: DIAGRAM_NODE, attrs: { caption: data.caption.trim(), source: data.source.trim(), kind: data.kind, rows: normalizeRows(data.rows), ...(alt ? { alt } : {}), ...(colors ? { colors } : {}) } }
}

export function diagramText(data: DiagramData): string {
  return [
    `Dijagram (${data.kind}): ${data.caption}`.trimEnd(),
    ...data.rows.map((row) => `| ${row.map((value) => value.replace(/\|/g, '/')).join(' | ')} |`),
    `Izvor: ${data.source}`.trimEnd(),
    ...(data.alt ? [`Opis: ${data.alt}`] : []),
    ...colorsLine(data.colors),
  ].join('\n')
}

/** Model ponekad doda zaglavlje i crtu ispod njega ("| Korak | Opis |", "|---|---|"); u dijagramu bi postali korak. */
function withoutHeaderRow(lines: readonly string[]): string[] {
  const at = lines.findIndex((line) => /^[\s|:-]+$/.test(line))
  return at < 0 ? [...lines] : lines.filter((_, index) => index !== at && !(at === 1 && index === 0))
}

export function parseDiagramText(paragraph: string): TiptapNode | null {
  const { lines, colors } = takeColorsLine(paragraph.split('\n').map((line) => line.trim()).filter(Boolean))
  const head = /^Dijagram(?: \d+\.?)? \((tijek|hijerarhija|uzrok|crta|matrica)\):\s*(.*)$/.exec(lines[0] ?? '')
  if (!head) return null
  const alt = /^Opis:\s*(.*)$/.exec(lines[lines.length - 1])?.[1]
  const rest = alt === undefined ? lines : lines.slice(0, -1)
  const source = /^(?:Izvor|Source):\s*(.*)$/.exec(rest[rest.length - 1])
  const body = rest.slice(1, -1)
  if (!source || !body.length || !body.every((line) => line.startsWith('|'))) return null
  const node = diagramNode({ caption: head[2], source: source[1], kind: head[1] as DiagramKind, rows: parsePastedTable(withoutHeaderRow(body).join('\n')), alt, colors: colors ?? undefined })
  return diagramData(node) ? node : null
}

export function isValidDiagramNode(value: Record<string, unknown>): boolean {
  if (value.content !== undefined) return false
  const attrs = value.attrs as Record<string, unknown> | undefined
  if (!attrs || typeof attrs !== 'object' || !isKind(attrs.kind)) return false
  const { caption, source, rows, alt, colors } = attrs
  if (typeof caption !== 'string' || caption.length > TABLE_LIMITS.captionChars) return false
  if (typeof source !== 'string' || source.length > TABLE_LIMITS.sourceChars) return false
  if (alt !== undefined && alt !== null && (typeof alt !== 'string' || alt.length > TABLE_LIMITS.captionChars)) return false
  if (colors !== undefined && colors !== null && parseColors(colors) === null) return false
  if (!Array.isArray(rows) || !rows.length || rows.length > TABLE_LIMITS.rows) return false
  return rows.every((row) => Array.isArray(row) && row.length > 0 && row.length <= TABLE_LIMITS.columns
    && row.every((item) => typeof item === 'string' && item.length <= TABLE_LIMITS.cellChars))
}

/** Opis dijagrama riječima: studentov ako ga je napisao, inače svi podaci redom (za Word i čitače zaslona). */
export function diagramAlt(data: DiagramData, language?: 'en'): string {
  if (data.alt) return data.alt
  const pair = ([a, b]: string[]) => (b ? `${a}: ${b}` : a)
  const list = data.rows
  if (language === 'en') {
    switch (data.kind) {
      case 'tijek': return `Flowchart. Steps in order: ${list.map((row, index) => `${index + 1}. ${pair(row)}`).join('; ')}.`
      case 'hijerarhija': return `Hierarchy. ${list.map((row) => `Level ${row[0]}: ${row[1]}`).join('; ')}.`
      case 'uzrok': return `Causes and effects. ${list.map((row) => `${row[0]} leads to: ${row[1]}`).join('; ')}.`
      case 'crta': return `Timeline. ${list.map(pair).join('; ')}.`
      case 'matrica': return `2 x 2 matrix. ${list.map(pair).join('. ')}.`
    }
  }
  switch (data.kind) {
    case 'tijek': return `Dijagram tijeka. Koraci redom: ${list.map((row, index) => `${index + 1}. ${pair(row)}`).join('; ')}.`
    case 'hijerarhija': return `Hijerarhija. ${list.map((row) => `Razina ${row[0]}: ${row[1]}`).join('; ')}.`
    case 'uzrok': return `Uzroci i posljedice. ${list.map((row) => `${row[0]} vodi do: ${row[1]}`).join('; ')}.`
    case 'crta': return `Vremenska crta. ${list.map(pair).join('; ')}.`
    case 'matrica': return `Matrica 2 x 2. ${list.map(pair).join('. ')}.`
  }
}

// ---------------------------------------------------------------- crtanje

const WIDTH = 640
const SIZE = 13
const LEADING = 16
const PAD = 10

interface Theme { series: readonly string[]; line: string }
interface Drawing { height: number; parts: string[] }
interface Box { x: number; y: number; width: number; height: number; title: string[]; detail: string[]; color: string }

function measureBox(title: string, detail: string, width: number): Pick<Box, 'title' | 'detail' | 'height'> {
  const room = width - 2 * PAD
  const titleLines = wrapText(title, room / 1.06, SIZE, 6)
  const detailLines = detail ? wrapText(detail, room, SIZE - 1, 7) : []
  return { title: titleLines, detail: detailLines, height: 2 * PAD + (titleLines.length + detailLines.length) * LEADING - 2 }
}

/** Okvir: vrlo svijetla ploha i obrub u boji, pa tekst uvijek stoji tamno na svijetlom. */
function drawBox(box: Box): string {
  const middle = box.x + box.width / 2
  // Okviri u istom redu dijele visinu najvišega, pa se kraći tekst centrira.
  const slack = Math.max(0, box.height - (2 * PAD + (box.title.length + box.detail.length) * LEADING - 2))
  const top = box.y + PAD + SIZE - 2 + slack / 2
  return `<rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.width)}" height="${num(box.height)}" fill="${tint(box.color, 0.1)}" stroke="${box.color}" stroke-width="1.5"/>`
    + textLines(box.title, middle, top, { size: SIZE, fill: INK, anchor: 'middle', bold: true, leading: LEADING })
    + textLines(box.detail, middle, top + box.title.length * LEADING, { size: SIZE - 1, fill: INK, anchor: 'middle', leading: LEADING })
}

/** Strelica duž izlomljene crte; vrh je popunjen trokut u smjeru zadnjeg odsječka. */
function arrow(points: ReadonlyArray<readonly [number, number]>, color: string, head = true): string {
  const [x2, y2] = points[points.length - 1]
  const [x1, y1] = points[points.length - 2]
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length]
  const base: readonly [number, number] = head ? [x2 - ux * 7, y2 - uy * 7] : [x2, y2]
  const path = [...points.slice(0, -1), base].map(([x, y], index) => `${index ? 'L' : 'M'}${num(x)},${num(y)}`).join('')
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.4"/>`
    + (head ? `<polygon points="${num(x2)},${num(y2)} ${num(base[0] - uy * 4)},${num(base[1] + ux * 4)} ${num(base[0] + uy * 4)},${num(base[1] - ux * 4)}" fill="${color}"/>` : '')
}

function drawFlow(rows: string[][], theme: Theme): Drawing {
  const parts: string[] = []
  // Do četiri kratka koraka stanu u jedan red; ostalo ide odozgo prema dolje.
  const gapX = 30
  if (rows.length <= 4 && rows.every((row) => row[0].length <= 34 && row[1].length <= 90)) {
    const width = (WIDTH - 16 - gapX * (rows.length - 1)) / rows.length
    const boxes = rows.map((row) => measureBox(row[0], row[1], width))
    const height = Math.max(...boxes.map((box) => box.height))
    boxes.forEach((box, index) => {
      const x = 8 + index * (width + gapX)
      parts.push(drawBox({ ...box, height, x, y: 8, width, color: theme.series[0] }))
      if (index) parts.push(arrow([[x - gapX + 3, 8 + height / 2], [x - 3, 8 + height / 2]], theme.line))
    })
    return { height: height + 16, parts }
  }
  const width = 460
  const x = (WIDTH - width) / 2
  let y = 8
  rows.forEach((row, index) => {
    if (index) { parts.push(arrow([[WIDTH / 2, y + 2], [WIDTH / 2, y + 22]], theme.line)); y += 24 }
    const box = measureBox(row[0], row[1], width)
    parts.push(drawBox({ ...box, x, y, width, color: theme.series[0] }))
    y += box.height
  })
  return { height: y + 8, parts }
}

interface TreeNode { label: string; level: number; children: TreeNode[] }

function buildTree(rows: string[][]): TreeNode[] {
  const roots: TreeNode[] = []
  const path: TreeNode[] = []
  for (const [level, label] of rows) {
    const node: TreeNode = { label, level: Number(level), children: [] }
    path.length = node.level - 1
    ;(path[node.level - 2]?.children ?? roots).push(node)
    path.push(node)
  }
  return roots
}

const leavesOf = (node: TreeNode): number => (node.children.length ? node.children.reduce((sum, child) => sum + leavesOf(child), 0) : 1)

function drawTree(rows: string[][], theme: Theme): Drawing {
  const parts: string[] = []
  const roots = buildTree(rows)
  const leaves = roots.reduce((sum, root) => sum + leavesOf(root), 0)
  const color = (level: number) => theme.series[(level - 1) % theme.series.length]
  if (leaves <= 5) {
    const slot = (WIDTH - 16) / leaves
    const width = Math.min(200, slot - 12)
    const all: TreeNode[] = []
    const collect = (node: TreeNode) => { all.push(node); node.children.forEach(collect) }
    roots.forEach(collect)
    const depth = Math.max(...all.map((node) => node.level))
    const heights = Array.from({ length: depth }, (_, index) => Math.max(...all.filter((node) => node.level === index + 1).map((node) => measureBox(node.label, '', width).height)))
    const top = (level: number) => 8 + heights.slice(0, level - 1).reduce((sum, height) => sum + height + 32, 0)
    let cursor = 0
    const place = (node: TreeNode): number => {
      const centers = node.children.map(place)
      const center = centers.length ? (centers[0] + centers[centers.length - 1]) / 2 : 8 + slot * (cursor++ + 0.5)
      const y = top(node.level)
      const height = heights[node.level - 1]
      const from = y + height
      centers.forEach((child) => parts.push(arrow(child === center ? [[center, from], [center, from + 32]] : [[center, from], [center, from + 16], [child, from + 16], [child, from + 32]], theme.line, false)))
      parts.push(drawBox({ ...measureBox(node.label, '', width), height, x: center - width / 2, y, width, color: color(node.level) }))
      return center
    }
    roots.forEach(place)
    return { height: top(depth) + heights[depth - 1] + 8, parts }
  }
  // Mnogo grana: uvučeni popis okvira s crtama prema roditelju ostaje čitljiv i na A4 stranici.
  let y = 8
  const parents: Array<{ x: number; y: number }> = []
  for (const [levelText, label] of rows) {
    const level = Number(levelText)
    const x = 8 + (level - 1) * 44
    const width = WIDTH - 8 - x
    const lines = wrapText(label, (width - 2 * PAD) / 1.06, SIZE, 3)
    const height = lines.length * LEADING + 12
    const parent = parents[level - 2]
    if (parent) parts.unshift(arrow([[parent.x + 18, parent.y], [parent.x + 18, y + height / 2], [x, y + height / 2]], theme.line, false))
    parts.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" fill="${tint(color(level), 0.1)}" stroke="${color(level)}" stroke-width="1.5"/>`
      + textLines(lines, x + PAD, y + 6 + SIZE - 1, { size: SIZE, fill: INK, bold: level === 1, leading: LEADING }))
    parents[level - 1] = { x, y: y + height }
    parents.length = level
    y += height + 8
  }
  return { height: y, parts }
}

/** Stupac svakog pojma: 0 za uzroke bez uzroka, dalje najdulji put. Kružna veza ili više od četiri stupca: null. */
function causeLayers(rows: string[][]): Map<string, number> | null {
  const layers = new Map<string, number>(rows.flat().map((name) => [name, 0]))
  const layer = (name: string) => layers.get(name) ?? 0
  for (let round = 0; round <= layers.size; round += 1) {
    let moved = false
    for (const [cause, effect] of rows) {
      if (layer(effect) <= layer(cause)) { layers.set(effect, layer(cause) + 1); moved = true }
    }
    if (!moved) return Math.max(...layers.values()) <= 3 ? layers : null
  }
  return null
}

function drawCauses(rows: string[][], theme: Theme): Drawing {
  const parts: string[] = []
  const layers = causeLayers(rows)
  // Kad se veze vrte u krug, uzrok i posljedica istog naziva crtaju se svaki u svojem stupcu.
  const side = (column: 0 | 1) => [...new Set(rows.map((row) => row[column]))].map((name) => ({ key: `${column}:${name}`, name, layer: column as number }))
  const nodes = layers ? [...layers].map(([name, layer]) => ({ key: name, name, layer })) : [...side(0), ...side(1)]
  const columns = Math.max(...nodes.map((node) => node.layer)) + 1
  const gapX = columns > 2 ? 44 : 90
  const width = (WIDTH - 16 - gapX * (columns - 1)) / columns
  const head = columns === 2 ? 24 : 0
  const measured = nodes.map((node) => ({ ...node, ...measureBox(node.name, '', width) }))
  const total = (layer: number) => measured.filter((node) => node.layer === layer).reduce((sum, node) => sum + node.height + 14, -14)
  const inner = Math.max(...Array.from({ length: columns }, (_, layer) => total(layer)))
  const boxes = new Map<string, Box>()
  for (let layer = 0; layer < columns; layer += 1) {
    let y = 8 + head + (inner - total(layer)) / 2
    for (const node of measured.filter((item) => item.layer === layer)) {
      boxes.set(node.key, { x: 8 + layer * (width + gapX), y, width, height: node.height, title: node.title, detail: [], color: theme.series[layer % theme.series.length] })
      y += node.height + 14
    }
  }
  if (head) ['Uzroci', 'Posljedice'].forEach((label, index) => parts.push(textLines([label], 8 + index * (width + gapX) + width / 2, 22, { size: SIZE, fill: INK, anchor: 'middle' })))
  const links = new Set(rows.map(([cause, effect]) => JSON.stringify(layers ? [cause, effect] : [`0:${cause}`, `1:${effect}`])))
  for (const link of links) {
    const [from, to] = (JSON.parse(link) as string[]).map((key) => boxes.get(key))
    if (from && to) parts.push(arrow([[from.x + from.width + 1, from.y + from.height / 2], [to.x - 2, to.y + to.height / 2]], theme.line))
  }
  boxes.forEach((box) => parts.push(drawBox(box)))
  return { height: 8 + head + inner + 8, parts }
}

function drawTimeline(rows: string[][], theme: Theme): Drawing {
  const parts: string[] = []
  const whenWidth = Math.min(150, Math.max(60, ...rows.map((row) => textWidth(row[0], SIZE) * 1.08)))
  const axis = 8 + whenWidth + 20
  const x = axis + 22
  let y = 14
  const points: number[] = []
  for (const [when, what] of rows) {
    const whenLines = wrapText(when, whenWidth, SIZE, 3)
    const lines = wrapText(what, WIDTH - 12 - x, SIZE, 5)
    const base = y + SIZE - 1
    points.push(base - 4)
    parts.push(textLines(whenLines, axis - 18, base, { size: SIZE, fill: INK, anchor: 'end', bold: true, leading: LEADING }))
    parts.push(textLines(lines, x, base, { size: SIZE, fill: INK, leading: LEADING }))
    y += Math.max(whenLines.length, lines.length) * LEADING + 16
  }
  const dots = points.map((at) => `<circle cx="${num(axis)}" cy="${num(at)}" r="6" fill="${theme.series[0]}" stroke="#ffffff" stroke-width="2"/>`)
  return { height: y, parts: [`<line x1="${num(axis)}" x2="${num(axis)}" y1="${num(points[0])}" y2="${num(points[points.length - 1])}" stroke="${theme.line}" stroke-width="2"/>`, ...dots, ...parts] }
}

function drawMatrix(rows: string[][], theme: Theme): Drawing {
  const parts: string[] = []
  const gap = 10
  const width = (WIDTH - 16 - gap) / 2
  const cells = rows.map(([title, items]) => {
    const list = items.split(';').map((item) => item.trim()).filter(Boolean)
    const indent = list.length > 1 ? 12 : 0
    return {
      title: wrapText(title, (width - 2 * PAD) / 1.06, SIZE, 2),
      indent,
      lines: list.flatMap((item) => wrapText(item, width - 2 * PAD - indent, SIZE, 4).map((line, index) => ({ line, bullet: indent > 0 && index === 0 }))),
    }
  })
  const headHeight = Math.max(...cells.map((cell) => cell.title.length)) * LEADING + 10
  const heights = [0, 1].map((row) => headHeight + Math.max(40, ...[0, 1].map((column) => cells[row * 2 + column].lines.length * (LEADING + 1) + 18)))
  cells.forEach((cell, index) => {
    const x = 8 + (index % 2) * (width + gap)
    const y = 8 + (index > 1 ? heights[0] + gap : 0)
    const color = theme.series[index % theme.series.length]
    parts.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(heights[index > 1 ? 1 : 0])}" fill="${tint(color, 0.08)}" stroke="${color}" stroke-width="1.5"/>`)
    parts.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(headHeight)}" fill="${color}"/>`)
    parts.push(textLines(cell.title, x + PAD, y + 5 + SIZE - 1, { size: SIZE, fill: textOn(color), bold: true, leading: LEADING }))
    cell.lines.forEach(({ line, bullet }, at) => {
      const base = y + headHeight + 8 + SIZE + at * (LEADING + 1)
      if (bullet) parts.push(`<circle cx="${num(x + PAD + 3)}" cy="${num(base - 4)}" r="2" fill="${INK}"/>`)
      parts.push(textLines([line], x + PAD + cell.indent, base, { size: SIZE, fill: INK }))
    })
  })
  return { height: 8 + heights[0] + gap + heights[1] + 8, parts }
}

const DRAW: Record<DiagramKind, (rows: string[][], theme: Theme) => Drawing> = { tijek: drawFlow, hijerarhija: drawTree, uzrok: drawCauses, crta: drawTimeline, matrica: drawMatrix }

/** SVG dijagrama i njegove mjere. Sivi izgled rada (bez palete) crta se crno-bijelom paletom. */
export function diagramSvg(data: DiagramData, options: { font?: string; colors?: ColorsValue | null } = {}): { svg: string; width: number; height: number } {
  const series = seriesOf(options.colors) ?? MONO_SERIES
  const drawing = DRAW[data.kind](data.rows, { series, line: '#444444' })
  const height = Math.ceil(drawing.height)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${escapeSvg(options.font || 'Times New Roman')}"><rect width="${WIDTH}" height="${height}" fill="#ffffff"/>${drawing.parts.join('')}</svg>`
  return { svg, width: WIDTH, height }
}
