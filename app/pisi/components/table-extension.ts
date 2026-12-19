// Tablica u uređivaču: blok-atom s natpisom, izvorom i ćelijama u atributima (lib/manuscript/tables.ts).
// Prikazuje se kao tablica s natpisom iznad i izvorom ispod; uređuje se kroz dijalog, ne ćeliju po ćeliju,
// pa se brojke unose samo lijepljenjem iz studentove tablice.
import { mergeAttributes, Node } from '@tiptap/react'

import { normalizeRows, TABLE_NODE } from '../../../lib/manuscript/tables'

type Rows = string[][]

function parseRows(value: string | null): Rows {
  try {
    const parsed: unknown = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? normalizeRows(parsed.filter(Array.isArray) as unknown[][]) : []
  } catch {
    return []
  }
}

export const DataTable = Node.create({
  name: TABLE_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') || '', renderHTML: (attributes) => ({ 'data-caption': attributes.caption }) },
      source: { default: '', parseHTML: (element) => element.getAttribute('data-source') || '', renderHTML: (attributes) => ({ 'data-source': attributes.source }) },
      rows: { default: [], parseHTML: (element) => parseRows(element.getAttribute('data-rows')), renderHTML: (attributes) => ({ 'data-rows': JSON.stringify(attributes.rows ?? []) }) },
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-table]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const rows = normalizeRows((node.attrs.rows ?? []) as unknown[][])
    const [head, ...body] = rows
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-table': '', class: 'pis-table' }),
      ['figcaption', `Tablica: ${String(node.attrs.caption || '')}`],
      ['table',
        ['thead', ['tr', ...(head ?? []).map((cell) => ['th', cell])]],
        ['tbody', ...body.map((row) => ['tr', ...row.map((cell) => ['td', cell])])],
      ],
      ['p', { class: 'pis-table-source' }, `Izvor: ${String(node.attrs.source || '')}`],
    ]
  },
})
