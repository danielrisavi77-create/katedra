// Tablice u rukopisu (Val 3): blok `dataTable` s natpisom, izvorom i ćelijama kao tekstom. Brojke dolaze
// od studenta (zalijepljene iz Excela ili uvezene iz Worda), nikad od modela: Katedra ih samo prikazuje i
// izvozi kao pravu Wordovu tablicu s natpisom iznad i izvorom ispod.
//
// Tekstualni oblik (documentText, polje za uređivanje prijedloga) je jedan odlomak:
//   Tablica: Natpis tablice
//   | Godina | Udio |
//   | 2023 | 12,5 |
//   Izvor: DZS (2024)
// plainTextDocument ga vraća u blok, pa obilazak tekst > rukopis > tekst ne gubi tablicu.
import { colorsLine, parseColors, takeColorsLine, type ColorsValue } from './palette'
import { footnoteText, inlineFootnote, isFootnote, splitInlineFootnotes, withoutFootnotes } from './footnotes'
import type { TiptapNode } from './types'

export const TABLE_NODE = 'dataTable'
/** Ćelija i izvor mogu nositi fusnote kao zapis ^[puni navod], pa je granica šira od samog teksta. */
export const TABLE_LIMITS = { rows: 200, columns: 20, cellChars: 2_000, captionChars: 500, sourceChars: 2_000 } as const

export interface TableData {
  caption: string
  source: string
  /** Prvi redak je zaglavlje. Svi retci imaju isti broj stupaca. */
  rows: string[][]
  /** Iznimka od palete rada (palette.ts); bez polja vrijede boje rada. */
  colors?: ColorsValue
}

/** Polje `colors` samo kad je iznimka zadana, da stari čvorovi ostanu isti. */
export function colorsField(value: unknown): { colors?: ColorsValue } {
  const colors = parseColors(value)
  return colors ? { colors } : {}
}

export function isTable(node: TiptapNode | null | undefined): boolean {
  return node?.type === TABLE_NODE
}

const cell = (value: unknown): string => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, TABLE_LIMITS.cellChars)

/** Ćelije poravnate na isti broj stupaca, bez praznih redaka, unutar granica. */
export function normalizeRows(rows: readonly (readonly unknown[])[]): string[][] {
  const clean = rows
    .slice(0, TABLE_LIMITS.rows)
    .map((row) => row.slice(0, TABLE_LIMITS.columns).map(cell))
    .filter((row) => row.some(Boolean))
  const width = Math.max(0, ...clean.map((row) => row.length))
  return clean.map((row) => [...row, ...Array<string>(width - row.length).fill('')])
}

/** Podaci tablice iz čvora; null kad čvor nije tablica ili nema nijednog retka. */
export function tableData(node: TiptapNode | null | undefined): TableData | null {
  if (!isTable(node)) return null
  const attrs = node?.attrs ?? {}
  const rows = Array.isArray(attrs.rows) ? normalizeRows(attrs.rows.filter(Array.isArray) as unknown[][]) : []
  if (!rows.length) return null
  return { caption: cell(attrs.caption).slice(0, TABLE_LIMITS.captionChars), source: cell(attrs.source).slice(0, TABLE_LIMITS.sourceChars), rows, ...colorsField(attrs.colors) }
}

export function tableNode(data: TableData): TiptapNode {
  return { type: TABLE_NODE, attrs: { caption: data.caption.trim(), source: data.source.trim(), rows: normalizeRows(data.rows), ...colorsField(data.colors) } }
}

/**
 * Tablica iz zalijepljenog teksta: retci po novom retku, stupci po tabulatoru (Excel, Google tablice,
 * Word) ili, kad tabulatora nema, po znaku | ili ;. Prazni retci ispadaju.
 */
export function parsePastedTable(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim())
  if (!lines.length) return []
  const separator = lines.some((line) => line.includes('\t')) ? '\t' : lines.some((line) => line.includes('|')) ? '|' : ';'
  return normalizeRows(lines.map((line) => {
    const parts = line.split(separator)
    // Markdown oblik "| a | b |": rubni prazni stupci nisu ćelije.
    if (separator === '|') {
      if (!parts[0].trim()) parts.shift()
      if (parts.length && !parts[parts.length - 1].trim()) parts.pop()
    }
    return parts
  }).filter((row) => !row.every((value) => /^\s*:?-{2,}:?\s*$/.test(value))))
}

const escapeCell = (value: string) => value.replace(/\|/g, '/')

/** Tekstualni oblik tablice za documentText. */
export function tableText(data: TableData): string {
  return [
    `Tablica: ${data.caption}`.trimEnd(),
    ...data.rows.map((row) => `| ${row.map(escapeCell).join(' | ')} |`),
    `Izvor: ${data.source}`.trimEnd(),
    ...colorsLine(data.colors),
  ].join('\n')
}

/** Odlomak u tekstualnom obliku tablice postaje blok; sve ostalo null. */
export function parseTableText(paragraph: string): TiptapNode | null {
  const { lines, colors } = takeColorsLine(paragraph.split('\n').map((line) => line.trim()).filter(Boolean))
  if (lines.length < 3 || !/^Tablica:/.test(lines[0]) || !/^Izvor:/.test(lines[lines.length - 1])) return null
  const body = lines.slice(1, -1)
  if (!body.length || !body.every((line) => line.startsWith('|'))) return null
  const rows = parsePastedTable(body.join('\n'))
  if (!rows.length) return null
  return tableNode({ caption: lines[0].replace(/^Tablica:\s*/, ''), source: lines[lines.length - 1].replace(/^Izvor:\s*/, ''), rows, ...colorsField(colors) })
}

const PIPE_ROW = /^\|.*\|$/
const SEPARATOR_ROW = /^\|(?:\s*:?-{2,}:?\s*\|)+$/
const NUMBERED_CAPTION = /^(?:Tablica|Tabela|Table)\s+\d+(?:\.\d+)*\s*[.:]?(?:\s+(\S[^\n]*))?$/

/** Odlomak od običnog teksta i fusnota (zapis ^[...]); null kad ima oznake ili poveznicu, koje ćelija ne bi sačuvala. */
function plainParagraph(node: TiptapNode | undefined): string | null {
  if (node?.type !== 'paragraph' || !node.content?.length) return null
  if (!node.content.every((child) => isFootnote(child) || (typeof child.text === 'string' && !child.marks?.length))) return null
  return node.content.map((child) => (isFootnote(child) ? inlineFootnote(footnoteText(child)) : child.text)).join('').trim()
}

/** Ćelije markdown tablice; null kad odlomak to nije ili kad tablica prelazi granice, pa bi se tekst izgubio. */
function markdownRows(text: string): string[][] | null {
  const lines = text.split('\n').map((line) => line.trim())
  // Redak crtica ispod zaglavlja razlikuje tablicu od rečenice s okomitim crtama.
  if (lines.length < 3 || !lines.every((line) => PIPE_ROW.test(line)) || !SEPARATOR_ROW.test(lines[1])) return null
  const cells = lines.map((line) => line.slice(1, -1).split('|'))
  if (lines.length > TABLE_LIMITS.rows || cells.some((row) => row.length > TABLE_LIMITS.columns || row.some((value) => value.trim().length > TABLE_LIMITS.cellChars))) return null
  return normalizeRows(cells.filter((_, index) => index !== 1))
}

/**
 * Markdown tablica koju piše model ("| a | b |" uz redak crtica) postaje blok tablice. Natpis "Tablica N. ..." iz
 * odlomka ispred i "Izvor: ..." iz odlomka iza ulaze u isti blok, a broj daje izvoz redom pojavljivanja.
 * Bez toga su u Word išle okomite crte kao običan odlomak (test engina 2026-12-22).
 */
export function withMarkdownTables(nodes: readonly TiptapNode[]): TiptapNode[] {
  const out: TiptapNode[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const text = plainParagraph(nodes[index])
    const rows = text ? markdownRows(text) : null
    if (!rows) { out.push(nodes[index]); continue }
    const above = plainParagraph(out[out.length - 1]) ?? ''
    const caption = NUMBERED_CAPTION.exec(withoutFootnotes(above).trim())
    const captionFits = caption !== null && (caption[1] ?? '').length <= TABLE_LIMITS.captionChars
    if (captionFits) out.pop()
    // Fusnota u ćeliji ili uz izvor ostaje dio tablice; bez toga je tablica u Word išla kao okomite crte, a redak "Izvor:" dvaput (2026-12-31).
    const source = /^(?:Izvor|Source):\s*([^\n]*)$/.exec(plainParagraph(nodes[index + 1]) ?? '')
    const sourceFits = source !== null && source[1].length <= TABLE_LIMITS.sourceChars
    if (sourceFits) index += 1
    // Natpis ulazi u popis tablica i ne nosi fusnotu: njegova bilješka ide uz izvor.
    const captionNotes = captionFits ? splitInlineFootnotes(above).flatMap((part) => (part.note !== undefined ? [inlineFootnote(part.note)] : [])).join('') : ''
    out.push(tableNode({ caption: captionFits ? caption[1] ?? '' : '', source: `${sourceFits ? source[1] : ''}${captionNotes}`, rows }))
  }
  return out
}

/** Provjera spremljenog čvora (snimka, prijedlozi): ćelije su tekst unutar granica, bez djece. */
export function isValidTableNode(value: Record<string, unknown>): boolean {
  if (value.content !== undefined) return false
  const attrs = value.attrs
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return false
  const { caption, source, rows, colors } = attrs as Record<string, unknown>
  if (colors !== undefined && colors !== null && parseColors(colors) === null) return false
  if (typeof caption !== 'string' || caption.length > TABLE_LIMITS.captionChars) return false
  if (typeof source !== 'string' || source.length > TABLE_LIMITS.sourceChars) return false
  if (!Array.isArray(rows) || !rows.length || rows.length > TABLE_LIMITS.rows) return false
  return rows.every((row) => Array.isArray(row) && row.length > 0 && row.length <= TABLE_LIMITS.columns
    && row.every((item) => typeof item === 'string' && item.length <= TABLE_LIMITS.cellChars))
}
