// Grafikon u uređivaču: blok-atom s podacima u atributima (lib/manuscript/charts.ts). Prikaz je isti SVG
// koji ide u Word (chartSvg), kao slika s opisom; uređuje se kroz dijalog tablice.
import { mergeAttributes, Node } from '@tiptap/react'

import { CHART_NODE, chartData, chartSvg } from '../../../lib/manuscript/charts'
import { normalizeRows } from '../../../lib/manuscript/tables'

function parseRows(value: string | null): string[][] {
  try {
    const parsed: unknown = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? normalizeRows(parsed.filter(Array.isArray) as unknown[][]) : []
  } catch {
    return []
  }
}

export const DataChart = Node.create({
  name: CHART_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') || '', renderHTML: (attributes) => ({ 'data-caption': attributes.caption }) },
      source: { default: '', parseHTML: (element) => element.getAttribute('data-source') || '', renderHTML: (attributes) => ({ 'data-source': attributes.source }) },
      kind: { default: 'stupci', parseHTML: (element) => (element.getAttribute('data-kind') === 'linija' ? 'linija' : 'stupci'), renderHTML: (attributes) => ({ 'data-kind': attributes.kind }) },
      rows: { default: [], parseHTML: (element) => parseRows(element.getAttribute('data-rows')), renderHTML: (attributes) => ({ 'data-rows': JSON.stringify(attributes.rows ?? []) }) },
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-chart]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const data = chartData({ type: CHART_NODE, attrs: node.attrs })
    const caption = String(node.attrs.caption || '')
    const picture = data
      ? ['img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg(data))}`, alt: `Grafikon: ${caption}`, class: 'pis-chart-image' }]
      : ['p', { class: 'pis-chart-empty' }, 'Grafikon nema brojčanih podataka.']
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-chart': '', class: 'pis-table pis-chart' }),
      ['figcaption', `Grafikon: ${caption}`],
      picture,
      ['p', { class: 'pis-table-source' }, `Izvor: ${String(node.attrs.source || '')}`],
    ]
  },
})
