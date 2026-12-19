// @vitest-environment jsdom
import { getSchema } from '@tiptap/core'
import { DOMSerializer } from '@tiptap/pm/model'
import Link from '@tiptap/extension-link'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'

import { Footnote } from './footnote-extension'
import { DataTable } from './table-extension'

const schema = getSchema([StarterKit.configure({ link: false }), Link, Footnote, DataTable])

describe('Footnote u uređivaču', () => {
  it('prima JSON fusnote iz rukopisa i prikazuje je kao nadredni znak s tekstom bilješke', () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tvrdnja.' }, { type: 'footnote', attrs: { text: 'Ivić 2020, 12.' } }] }] })
    expect(doc.toJSON().content[0].content[1]).toEqual({ type: 'footnote', attrs: { text: 'Ivić 2020, 12.' } })
    const html = document.createElement('div')
    html.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content))
    const sup = html.querySelector('sup.pis-footnote') as HTMLElement
    expect(sup.dataset.footnote).toBe('Ivić 2020, 12.')
    expect(sup.getAttribute('aria-label')).toBe('Fusnota: Ivić 2020, 12.')
  })
  it('prima tablicu iz rukopisa i prikazuje natpis, ćelije i izvor', () => {
    const json = { type: 'dataTable', attrs: { caption: 'Udio', source: 'DZS', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }
    const doc = schema.nodeFromJSON({ type: 'doc', content: [json] })
    expect(doc.toJSON().content[0]).toEqual(json)
    const html = document.createElement('div')
    html.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content))
    expect(html.querySelector('figcaption')?.textContent).toBe('Tablica: Udio')
    expect(Array.from(html.querySelectorAll('td')).map((cell) => cell.textContent)).toEqual(['2023', '12,5'])
    expect(html.querySelector('.pis-table-source')?.textContent).toBe('Izvor: DZS')
  })
})
