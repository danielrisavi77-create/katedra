import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'

/**
 * Tablica, grafikon, dijagram, slika i fusnota su nedjeljivi čvorovi. Nakon umetanja ili klika ostaju označeni, a
 * ProseMirror tipkanjem i lijepljenjem zamjenjuje oznaku: student umetne tablicu, nastavi pisati i tablica nestane.
 * Ovdje pokazivač prije upisa izlazi iza čvora. Brisanje (Backspace, Delete, "Ukloni") i dalje briše označeni prikaz.
 */
export function moveCaretPastNode(state: EditorState): Transaction | null {
  const { selection } = state
  if (!(selection instanceof NodeSelection) || !selection.node.isAtom) return null
  const { tr } = state
  const after = selection.to
  if (selection.node.isInline) return tr.setSelection(TextSelection.create(tr.doc, after))
  const next = tr.doc.resolve(after).nodeAfter
  const paragraph = state.schema.nodes.paragraph
  // Prazan odlomak iza prikaza već čeka tekst; inače tekst dobiva svoj odlomak, da se ne zalijepi na sljedeći.
  if (!next || next.type !== paragraph || next.content.size > 0) tr.insert(after, paragraph.create())
  return tr.setSelection(TextSelection.create(tr.doc, after + 1))
}

export const DisplayGuard = Extension.create({
  name: 'displayGuard',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        handleTextInput(view, _from, _to, text) {
          const tr = moveCaretPastNode(view.state)
          if (!tr) return false
          view.dispatch(tr.insertText(text).scrollIntoView())
          return true
        },
        handlePaste(view) {
          const tr = moveCaretPastNode(view.state)
          if (tr) view.dispatch(tr)
          return false
        },
        handleDOMEvents: {
          // Unos složenim znakovima (tipkovnica mobitela) ne prolazi kroz handleTextInput.
          compositionstart(view) {
            const tr = moveCaretPastNode(view.state)
            if (tr) view.dispatch(tr)
            return false
          },
        },
      },
    })]
  },
})
