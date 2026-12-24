// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it } from 'vitest'

import { footnoteNode } from '../../../lib/manuscript/footnotes'
import { tableNode } from '../../../lib/manuscript/tables'
import { DisplayGuard } from './display-guard'
import { Footnote } from './footnote-extension'
import { DataTable } from './table-extension'

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const table = tableNode({ caption: 'Noćenja', source: 'DZS', rows: [['A', 'B'], ['1', '2']] } as never)
let editor: Editor | null = null
afterEach(() => { editor?.destroy(); editor = null })

/** Isti put kao tipka u pregledniku: ProseMirror pita handleTextInput, a bez odgovora zamijeni oznaku tekstom. */
function type(target: Editor, text: string) {
  const { from, to } = target.state.selection
  const handled = target.view.someProp('handleTextInput', (handler) => handler(target.view, from, to, text, () => target.state.tr))
  if (!handled) target.view.dispatch(target.state.tr.insertText(text, from, to))
}
const make = (content: unknown[], guard = true) => {
  editor = new Editor({ extensions: [StarterKit, DataTable, Footnote, ...(guard ? [DisplayGuard] : [])], content: { type: 'doc', content } as never })
  return editor
}
const kinds = (target: Editor) => target.getJSON().content!.map((node) => node.type)
const insertAfterFirst = (target: Editor) => target.chain().insertContentAt(target.state.doc.child(0).nodeSize, table as never).run()

describe('pisanje uz označen prikaz', () => {
  it('umetnuta tablica ostaje kad student odmah nastavi pisati', () => {
    const target = make([paragraph('Prvi.'), paragraph('Drugi.')])
    insertAfterFirst(target)
    type(target, 'N')
    type(target, 'a')
    expect(kinds(target).slice(0, 4)).toEqual(['paragraph', 'dataTable', 'paragraph', 'paragraph'])
    expect(target.state.doc.child(2).textContent).toBe('Na')
    expect(target.state.doc.child(3).textContent).toBe('Drugi.')
  })

  it('negativna kontrola: bez zaštite isti unos briše tablicu', () => {
    const target = make([paragraph('Prvi.'), paragraph('Drugi.')], false)
    insertAfterFirst(target)
    type(target, 'N')
    expect(kinds(target)).not.toContain('dataTable')
  })

  it('koristi prazan odlomak iza prikaza umjesto da doda novi', () => {
    const target = make([table, { type: 'paragraph' }])
    target.commands.setNodeSelection(0)
    type(target, 'N')
    expect(kinds(target).slice(0, 2)).toEqual(['dataTable', 'paragraph'])
    expect(target.state.doc.child(1).textContent).toBe('N')
    expect(target.state.doc.childCount).toBe(2)
  })

  it('označena fusnota ostaje, a tekst ide iza nje; običan tekst se i dalje zamjenjuje', () => {
    const target = make([{ type: 'paragraph', content: [{ type: 'text', text: 'Tekst' }, footnoteNode('Bilješka')] }])
    target.commands.setNodeSelection(6)
    type(target, '.')
    expect(target.getJSON().content![0].content!.map((node) => node.type)).toEqual(['text', 'footnote', 'text'])
    target.commands.setTextSelection({ from: 1, to: 6 })
    type(target, 'R')
    expect(target.state.doc.textContent).toBe('R.')
  })

  it('brisanje označenog prikaza i dalje radi', () => {
    const target = make([table, paragraph('Drugi.')])
    target.commands.setNodeSelection(0)
    target.commands.deleteSelection()
    expect(kinds(target)).not.toContain('dataTable')
  })
})
