// Grafikon u uređivaču: blok-atom s podacima u atributima (lib/manuscript/charts.ts). Prikaz je isti SVG
// koji ide u Word (chartSvg), kao slika s opisom; uređuje se kroz dijalog tablice.
import { mergeAttributes, Node } from '@tiptap/react'

import { CHART_NODE, chartData, chartSvg } from '../../../lib/manuscript/charts'
import { notedSpec, parseRows } from './table-extension'
import { colorsAttribute, themedColors, themedNodeView, type DisplayExtensionOptions, type DisplayTheme } from './display-theme'

const figure = (attrs: Record<string, unknown>, theme: DisplayTheme | null, html: Record<string, unknown> = {}) => {
  const data = chartData({ type: CHART_NODE, attrs })
  const caption = String(attrs.caption || '')
  return ['figure', mergeAttributes(html, { 'data-chart': '', class: 'pis-table pis-chart' }),
    ['figcaption', `Grafikon: ${caption}`],
    data
      ? ['img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg(data, { colors: themedColors(attrs.colors, theme) }))}`, alt: `Grafikon: ${caption}`, class: 'pis-chart-image' }]
      : ['p', { class: 'pis-chart-empty' }, 'Grafikon nema brojčanih podataka.'],
    ['p', { class: 'pis-table-source' }, 'Izvor: ', ...notedSpec(String(attrs.source || ''))],
  ] as const
}

export const DataChart = Node.create<DisplayExtensionOptions>({
  name: CHART_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() { return { theme: null } },

  addAttributes() {
    return {
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') || '', renderHTML: (attributes) => ({ 'data-caption': attributes.caption }) },
      source: { default: '', parseHTML: (element) => element.getAttribute('data-source') || '', renderHTML: (attributes) => ({ 'data-source': attributes.source }) },
      kind: { default: 'stupci', parseHTML: (element) => (element.getAttribute('data-kind') === 'linija' ? 'linija' : 'stupci'), renderHTML: (attributes) => ({ 'data-kind': attributes.kind }) },
      rows: { default: [], parseHTML: (element) => parseRows(element.getAttribute('data-rows')), renderHTML: (attributes) => ({ 'data-rows': JSON.stringify(attributes.rows ?? []) }) },
      colors: colorsAttribute,
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-chart]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return figure(node.attrs, this.options.theme, HTMLAttributes)
  },

  addNodeView() {
    return themedNodeView(this.options.theme, (attrs) => figure(attrs, this.options.theme))
  },
})
