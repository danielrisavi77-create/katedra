// Tablica u uređivaču: blok-atom s natpisom, izvorom i ćelijama u atributima (lib/manuscript/tables.ts).
// Prikazuje se kao tablica s natpisom iznad i izvorom ispod; uređuje se kroz dijalog, ne ćeliju po ćeliju,
// pa se brojke unose samo lijepljenjem iz studentove tablice.
import { mergeAttributes, Node } from '@tiptap/react'

import { splitInlineFootnotes } from '../../../lib/manuscript/footnotes'
import { normalizeRows, TABLE_NODE } from '../../../lib/manuscript/tables'
import { colorsAttribute, tableTheme, themedNodeView, type DisplayExtensionOptions, type DisplayTheme } from './display-theme'

type Rows = string[][]

export function parseRows(value: string | null): Rows {
  try {
    const parsed: unknown = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? normalizeRows(parsed.filter(Array.isArray) as unknown[][]) : []
  } catch {
    return []
  }
}

/** Fusnota u ćeliji ili izvoru: isti nadredni broj kao u odlomku (footnote-extension.ts). */
export const notedSpec = (value: string) => splitInlineFootnotes(value).map((part) => part.note === undefined ? part.text : ['sup', { class: 'pis-footnote', title: part.note, 'aria-label': `Fusnota: ${part.note}` }] as const)

const figure = (attrs: Record<string, unknown>, theme: DisplayTheme | null, html: Record<string, unknown> = {}) => {
  const [head, ...body] = normalizeRows((attrs.rows ?? []) as unknown[][])
  return ['figure', mergeAttributes(html, tableTheme(attrs.colors, theme), { 'data-table': '', class: 'pis-table' }),
    ['figcaption', `Tablica: ${String(attrs.caption || '')}`],
    ['table',
      ['thead', ['tr', ...(head ?? []).map((cell) => ['th', ...notedSpec(cell)])]],
      ['tbody', ...body.map((row) => ['tr', ...row.map((cell) => ['td', ...notedSpec(cell)])])],
    ],
    ['p', { class: 'pis-table-source' }, 'Izvor: ', ...notedSpec(String(attrs.source || ''))],
  ] as const
}

export const DataTable = Node.create<DisplayExtensionOptions>({
  name: TABLE_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() { return { theme: null } },

  addAttributes() {
    return {
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') || '', renderHTML: (attributes) => ({ 'data-caption': attributes.caption }) },
      source: { default: '', parseHTML: (element) => element.getAttribute('data-source') || '', renderHTML: (attributes) => ({ 'data-source': attributes.source }) },
      rows: { default: [], parseHTML: (element) => parseRows(element.getAttribute('data-rows')), renderHTML: (attributes) => ({ 'data-rows': JSON.stringify(attributes.rows ?? []) }) },
      colors: colorsAttribute,
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-table]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return figure(node.attrs, this.options.theme, HTMLAttributes)
  },

  addNodeView() {
    return themedNodeView(this.options.theme, (attrs) => figure(attrs, this.options.theme))
  },
})
