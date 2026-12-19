// Slika u uređivaču: blok-atom s referencom na sliku u spremištu na uređaju (lib/manuscript/figure-store.ts).
// Prikaz učitava bajtove asinkrono; kad slike na ovom uređaju nema, prikaže natpis i napomenu.
import { mergeAttributes, Node } from '@tiptap/react'

import { FIGURE_NODE, figureData } from '../../../lib/manuscript/figures'
import { figureStore } from '../../../lib/manuscript/figure-store'

const ATTRS = ['imageId', 'caption', 'source', 'license', 'alt', 'mime', 'width', 'height'] as const

export const FigureImage = Node.create({
  name: FIGURE_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return Object.fromEntries(ATTRS.map((name) => [name, {
      default: name === 'width' || name === 'height' ? 0 : '',
      parseHTML: (element: HTMLElement) => {
        const value = element.getAttribute(`data-${name}`) || ''
        return name === 'width' || name === 'height' ? Number(value) || 0 : value
      },
      renderHTML: (attributes: Record<string, unknown>) => ({ [`data-${name}`]: String(attributes[name] ?? '') }),
    }]))
  },

  parseHTML() {
    return [{ tag: 'figure[data-figure]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-figure': '', class: 'pis-table pis-figure' }),
      ['figcaption', `Slika: ${String(node.attrs.caption || '')}`],
      ['p', { class: 'pis-table-source' }, `Izvor: ${String(node.attrs.source || '')}`],
    ]
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('figure')
      dom.className = 'pis-table pis-figure'
      dom.dataset.figure = ''
      const caption = document.createElement('figcaption')
      caption.textContent = `Slika: ${String(node.attrs.caption || '')}`
      const image = document.createElement('img')
      image.className = 'pis-chart-image'
      image.alt = String(node.attrs.alt || node.attrs.caption || 'Slika')
      const missing = document.createElement('p')
      missing.className = 'pis-chart-empty'
      missing.textContent = 'Učitavam sliku…'
      const source = document.createElement('p')
      source.className = 'pis-table-source'
      source.textContent = `Izvor: ${String(node.attrs.source || '')}`
      dom.append(caption, missing, source)
      let url: string | null = null
      const data = figureData({ type: FIGURE_NODE, attrs: node.attrs })
      if (data) {
        figureStore().get(data.imageId).then((stored) => {
          if (!stored) { missing.textContent = 'Slika nije na ovom uređaju. Dodaj je ponovno ili je umetni u Wordu.'; return }
          url = URL.createObjectURL(new Blob([stored.bytes as BlobPart], { type: stored.mime }))
          image.src = url
          missing.replaceWith(image)
        }).catch(() => { missing.textContent = 'Slika se ne može učitati.' })
      } else missing.textContent = 'Slika nema ispravne podatke.'
      return { dom, destroy: () => { if (url) URL.revokeObjectURL(url) } }
    }
  },
})
