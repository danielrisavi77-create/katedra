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
import type { TiptapNode } from './types'

export const TABLE_NODE = 'dataTable'
export const TABLE_LIMITS = { rows: 200, columns: 20, cellChars: 500, captionChars: 500 } as const

export interface TableData {
  caption: string
  source: string
  /** Prvi redak je zaglavlje. Svi retci imaju isti broj stupaca. */
  rows: string[][]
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
  return { caption: cell(attrs.caption).slice(0, TABLE_LIMITS.captionChars), source: cell(attrs.source).slice(0, TABLE_LIMITS.captionChars), rows }
}

export function tableNode(data: TableData): TiptapNode {
  return { type: TABLE_NODE, attrs: { caption: data.caption.trim(), source: data.source.trim(), rows: normalizeRows(data.rows) } }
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
  ].join('\n')
}

/** Odlomak u tekstualnom obliku tablice postaje blok; sve ostalo null. */
export function parseTableText(paragraph: string): TiptapNode | null {
  const lines = paragraph.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length < 3 || !/^Tablica:/.test(lines[0]) || !/^Izvor:/.test(lines[lines.length - 1])) return null
  const body = lines.slice(1, -1)
  if (!body.length || !body.every((line) => line.startsWith('|'))) return null
  const rows = parsePastedTable(body.join('\n'))
  if (!rows.length) return null
  return tableNode({ caption: lines[0].replace(/^Tablica:\s*/, ''), source: lines[lines.length - 1].replace(/^Izvor:\s*/, ''), rows })
}

/** Provjera spremljenog čvora (snimka, prijedlozi): ćelije su tekst unutar granica, bez djece. */
export function isValidTableNode(value: Record<string, unknown>): boolean {
  if (value.content !== undefined) return false
  const attrs = value.attrs
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return false
  const { caption, source, rows } = attrs as Record<string, unknown>
  if (typeof caption !== 'string' || caption.length > TABLE_LIMITS.captionChars) return false
  if (typeof source !== 'string' || source.length > TABLE_LIMITS.captionChars) return false
  if (!Array.isArray(rows) || !rows.length || rows.length > TABLE_LIMITS.rows) return false
  return rows.every((row) => Array.isArray(row) && row.length > 0 && row.length <= TABLE_LIMITS.columns
    && row.every((item) => typeof item === 'string' && item.length <= TABLE_LIMITS.cellChars))
}
