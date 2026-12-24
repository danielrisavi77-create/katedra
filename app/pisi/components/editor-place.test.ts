import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { NodeSelection } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'

import { tableNode } from '../../../lib/manuscript/tables'
import { placeSelection } from './editor-place'
import { Footnote } from './footnote-extension'
import { DataTable } from './table-extension'

const text = (value: string) => ({ type: 'text', text: value })
const doc = getSchema([StarterKit, Footnote, DataTable]).nodeFromJSON({ type: 'doc', content: [
  { type: 'paragraph', content: [text('Ista rečenica.')] },
  { type: 'paragraph', content: [text('Prvi dio'), { type: 'footnote', attrs: { text: 'Horvat, 2020.' } }, text(' rečenice.  Ista rečenica.')] },
  tableNode({ caption: 'Spol', source: '', rows: [['A', 'B'], ['1', '2']] }),
] })
const selected = (block: number, find: string) => {
  const selection = placeSelection(doc, { sectionId: 's', block, find })
  return { text: doc.textBetween(selection.from, selection.to), index: doc.resolve(selection.from).index(0), selection }
}

describe('prijelaz na mjesto nalaza', () => {
  it('označi rečenicu u svom odlomku, i preko fusnote', () => {
    expect(selected(1, 'Ista rečenica.')).toMatchObject({ text: 'Ista rečenica.', index: 1 })
    expect(selected(1, 'Prvi dio rečenice.')).toMatchObject({ text: 'Prvi dio rečenice.', index: 1 })
  })
  it('pomaknut odlomak nađe u drugom bloku, a nestao tekst vodi na početak odlomka', () => {
    expect(selected(0, 'Prvi dio…')).toMatchObject({ text: 'Prvi dio', index: 1 })
    expect(selected(1, 'Obrisana rečenica.')).toMatchObject({ text: '', index: 1 })
    expect(selected(9, 'Obrisana rečenica.').selection.from).toBeLessThan(3)
  })
  it('tablicu označi cijelu', () => {
    const { selection } = selected(2, '')
    expect(selection).toBeInstanceOf(NodeSelection)
    expect((selection as NodeSelection).node.type.name).toBe('dataTable')
  })
})
