// Veza uređivača i ploče citata: označi citate, prepoznaj klik, dodir ili Alt+Enter na citatu i objavi što je otvoreno.
// Ne mijenja dokument: oznake su ProseMirror dekoracije, a klik i dalje postavlja pokazivač.
import { Extension } from '@tiptap/react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

import { ATOM, citationSpots, sentenceOf, usesAuthorYear, type CitationSpot, type CitedSentence, type LensBlock } from '../../../../lib/manuscript/citation-lens'
import { FOOTNOTE_NODE } from '../../../../lib/manuscript/footnotes'
import type { ManuscriptSourceV1 } from '../../../../lib/manuscript/types'

export type LensState =
  | { kind: 'closed' }
  /** Naredba s tipkovnice bez citata u odlomku. */
  | { kind: 'none'; request: number }
  | { kind: 'open'; from: number; spot: CitationSpot; sentence: CitedSentence; request: number; takeFocus: boolean }

export interface CitationLens {
  extension: Extension
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => LensState
  /** null isključuje ploču (popis literature, uređivač bez izvora). */
  setSources: (sources: readonly ManuscriptSourceV1[] | null) => void
  openAtCaret: () => boolean
  close: (options?: { focusEditor?: boolean }) => void
  /** Element otvorenog citata, da ga ploča ne prekrije. */
  spotElement: () => Element | null
}

const REFRESH_MS = 300
const CLOSED: LensState = { kind: 'closed' }
const TARGET = '.pis-citation, sup.pis-footnote'

export function blockOf(node: ProseMirrorNode): LensBlock {
  let text = ''
  const notes = new Map<number, string>()
  node.forEach((child, offset) => {
    if (child.isText) text += child.text ?? ''
    else {
      if (child.type.name === FOOTNOTE_NODE) notes.set(offset, String(child.attrs.text || ''))
      text += ATOM.repeat(child.nodeSize)
    }
  })
  return { text, notes }
}

function parenNumbers(doc: ProseMirrorNode): boolean {
  const texts: string[] = []
  doc.descendants((node) => { if (node.isTextblock) { texts.push(blockOf(node).text); return false } return true })
  return !usesAuthorYear(texts)
}

export function createCitationLens(): CitationLens {
  let sources: readonly ManuscriptSourceV1[] | null = null
  let state: LensState = CLOSED
  let view: EditorView | null = null
  let requests = 0
  const listeners = new Set<() => void>()
  const key = new PluginKey<DecorationSet>('katedraCitationLens')

  const publish = (next: LensState) => {
    if (next === state) return
    state = next
    listeners.forEach((listener) => listener())
  }

  const decorate = (doc: ProseMirrorNode): DecorationSet => {
    if (!sources) return DecorationSet.empty
    const known = sources
    const numbers = parenNumbers(doc)
    const marks: Decoration[] = []
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      for (const spot of citationSpots(blockOf(node), known, { parenNumbers: numbers })) {
        if (spot.kind !== 'fusnota' && !spot.uncertain) marks.push(Decoration.inline(pos + 1 + spot.start, pos + 1 + spot.end, { class: 'pis-citation' }))
      }
      return false
    })
    return DecorationSet.create(doc, marks)
  }

  /** Otvori citat na položaju; `nearest` uzima najbliži u odlomku (tipkovnica), inače mora biti točno na njemu. */
  const openAt = (editor: EditorView, position: number, options: { nearest: boolean; takeFocus: boolean }): boolean => {
    if (!sources) return false
    const $pos = editor.state.doc.resolve(position)
    if (!$pos.parent.isTextblock) return false
    const block = blockOf($pos.parent)
    const spots = citationSpots(block, sources, { parenNumbers: parenNumbers(editor.state.doc) })
    const offset = $pos.parentOffset
    const distance = (spot: CitationSpot) => (offset < spot.start ? spot.start - offset : offset > spot.end ? offset - spot.end : 0)
    const spot = options.nearest
      ? [...spots].sort((a, b) => distance(a) - distance(b))[0]
      : spots.find((item) => !item.uncertain && offset >= item.start && offset < item.end)
    if (!spot) return false
    requests += 1
    publish({ kind: 'open', from: $pos.start() + spot.start, spot, sentence: sentenceOf(block, spot, spots), request: requests, takeFocus: options.takeFocus })
    return true
  }

  const openAtCaret = (): boolean => {
    if (!view || !sources) return false
    if (!openAt(view, view.state.selection.from, { nearest: true, takeFocus: true })) {
      requests += 1
      publish({ kind: 'none', request: requests })
    }
    return true
  }

  const positionOf = (editor: EditorView, event: Event): number | null => {
    const element = event.target instanceof Element ? event.target.closest(TARGET) : null
    return element && editor.dom.contains(element) ? editor.posAtDOM(element, 0) : null
  }

  const close: CitationLens['close'] = (options) => {
    publish(CLOSED)
    if (options?.focusEditor) view?.focus()
  }

  const plugin = () => {
    let touch = false
    return new Plugin<DecorationSet>({
      key,
      state: {
        init: (_config, editorState) => decorate(editorState.doc),
        // Tijekom tipkanja oznake se samo pomiču; ponovno traženje citata čeka stanku (view.update niže).
        apply: (transaction, current) => (transaction.getMeta(key) ? decorate(transaction.doc) : transaction.docChanged ? current.map(transaction.mapping, transaction.doc) : current),
      },
      props: {
        decorations: (editorState) => key.getState(editorState),
        handleClick: (editor, _position, event) => {
          if (event.shiftKey || event.ctrlKey || event.metaKey) return false
          const at = positionOf(editor, event)
          if (at !== null) openAt(editor, at, { nearest: false, takeFocus: false })
          return false
        },
        handleDOMEvents: {
          pointerdown: (_editor, event) => { touch = event.pointerType === 'touch'; return false },
          // Dodir na citat dok se tekst samo čita: otvori ploču bez tipkovnice zaslona. Drugi dodir na isti citat, ili
          // dodir tijekom pisanja, normalno postavlja pokazivač.
          mousedown: (editor, event) => {
            if (!touch || editor.hasFocus()) return false
            const at = positionOf(editor, event)
            if (at === null) return false
            const $at = editor.state.doc.resolve(at)
            const again = state.kind === 'open' && at >= state.from && at < state.from + (state.spot.end - state.spot.start) && $at.parent.isTextblock
            if (again || !openAt(editor, at, { nearest: false, takeFocus: false })) return false
            event.preventDefault()
            return true
          },
        },
      },
      view: (editor) => {
        view = editor
        let timer: ReturnType<typeof setTimeout> | undefined
        const refresh = () => {
          if (editor.isDestroyed) return
          if (editor.composing) { timer = setTimeout(refresh, REFRESH_MS); return }
          editor.dispatch(editor.state.tr.setMeta(key, true).setMeta('addToHistory', false))
        }
        return {
          update: (_editor, previous) => {
            if (previous.doc.eq(editor.state.doc)) return
            // Izmijenjen tekst: ploča bi pokazivala staru rečenicu, a na mobitelu smetala pisanju.
            close()
            clearTimeout(timer)
            timer = setTimeout(refresh, REFRESH_MS)
          },
          destroy: () => {
            clearTimeout(timer)
            if (view !== editor) return
            view = null
            close()
          },
        }
      },
    })
  }

  return {
    extension: Extension.create({
      name: 'citationLens',
      addProseMirrorPlugins: () => [plugin()],
      addKeyboardShortcuts: () => ({
        'Alt-Enter': () => openAtCaret(),
        Escape: () => { if (state.kind === 'closed') return false; close(); return true },
      }),
    }),
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => state,
    setSources: (next) => {
      if (next === sources) return
      sources = next
      close()
      if (view && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true).setMeta('addToHistory', false))
    },
    openAtCaret,
    close,
    spotElement: () => {
      if (!view || view.isDestroyed || state.kind !== 'open') return null
      const { node } = view.domAtPos(state.from + 1)
      return node instanceof Element ? node : node.parentElement
    },
  }
}
