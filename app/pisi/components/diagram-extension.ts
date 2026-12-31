// Dijagram u uređivaču: blok-atom s podacima u atributima (lib/manuscript/diagrams.ts). Prikaz je isti SVG koji ide u
// Word, kao slika s opisom; uređuje se kroz dijalog dijagrama.
import { mergeAttributes, Node } from '@tiptap/react'

import { DIAGRAM_KINDS, DIAGRAM_NODE, diagramAlt, diagramData, diagramSvg } from '../../../lib/manuscript/diagrams'
import { notedSpec, parseRows } from './table-extension'
import { colorsAttribute, themedColors, themedNodeView, type DisplayExtensionOptions, type DisplayTheme } from './display-theme'

const figure = (attrs: Record<string, unknown>, theme: DisplayTheme | null, html: Record<string, unknown> = {}) => {
  const data = diagramData({ type: DIAGRAM_NODE, attrs })
  const caption = String(attrs.caption || '')
  return ['figure', mergeAttributes(html, { 'data-diagram': '', class: 'pis-table pis-chart' }),
    ['figcaption', `Dijagram: ${caption}`],
    data
      ? ['img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagramSvg(data, { colors: themedColors(attrs.colors, theme) }).svg)}`, alt: diagramAlt(data), class: 'pis-chart-image' }]
      : ['p', { class: 'pis-chart-empty' }, 'Dijagram nema dovoljno podataka.'],
    ['p', { class: 'pis-table-source' }, 'Izvor: ', ...notedSpec(String(attrs.source || ''))],
  ] as const
}

export const DataDiagram = Node.create<DisplayExtensionOptions>({
  name: DIAGRAM_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() { return { theme: null } },

  addAttributes() {
    return {
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') || '', renderHTML: (attributes) => ({ 'data-caption': attributes.caption }) },
      source: { default: '', parseHTML: (element) => element.getAttribute('data-source') || '', renderHTML: (attributes) => ({ 'data-source': attributes.source }) },
      kind: { default: 'tijek', parseHTML: (element) => DIAGRAM_KINDS.find((kind) => kind === element.getAttribute('data-kind')) ?? 'tijek', renderHTML: (attributes) => ({ 'data-kind': attributes.kind }) },
      rows: { default: [], parseHTML: (element) => parseRows(element.getAttribute('data-rows')), renderHTML: (attributes) => ({ 'data-rows': JSON.stringify(attributes.rows ?? []) }) },
      alt: { default: undefined, parseHTML: (element) => element.getAttribute('data-alt') || undefined, renderHTML: (attributes) => (attributes.alt ? { 'data-alt': attributes.alt } : {}) },
      colors: colorsAttribute,
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-diagram]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return figure(node.attrs, this.options.theme, HTMLAttributes)
  },

  addNodeView() {
    return themedNodeView(this.options.theme, (attrs) => figure(attrs, this.options.theme))
  },
})
