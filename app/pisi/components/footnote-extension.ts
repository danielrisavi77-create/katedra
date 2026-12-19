// Fusnota u uređivaču: inline atom s tekstom bilješke u atributu `text`. Prikazuje se kao
// nadredni broj (CSS brojač u pisi.css); tekst bilješke je u title i aria-label. Isti oblik
// JSON-a koristi model rukopisa (lib/manuscript/footnotes.ts) i Word izvoz.
import { mergeAttributes, Node } from '@tiptap/react'

import { FOOTNOTE_NODE } from '../../../lib/manuscript/footnotes'

export const Footnote = Node.create({
  name: FOOTNOTE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-footnote') || '',
        renderHTML: (attributes) => ({ 'data-footnote': attributes.text }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'sup[data-footnote]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const text = String(node.attrs.text || '')
    return ['sup', mergeAttributes(HTMLAttributes, { class: 'pis-footnote', title: text, 'aria-label': `Fusnota: ${text}` })]
  },
})
