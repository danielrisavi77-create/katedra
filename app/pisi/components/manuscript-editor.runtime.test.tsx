// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import { EditorState } from '@tiptap/pm/state'
import type { ManuscriptSectionV1, TiptapNode } from '../../../lib/manuscript/types'

const mocks = vi.hoisted(() => ({ editor: null as unknown }))
vi.mock('@tiptap/react', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tiptap/react')>()), useEditor: () => mocks.editor, EditorContent: () => <div /> }))

import { ManuscriptEditor, type EditorApplyRequest } from './manuscript-editor'

const original: TiptapNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original text' }] }] }
const edited: TiptapNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New user text' }] }] }
const section: ManuscriptSectionV1 = {
  id: 'intro', title: 'Intro', kind: 'chapter', order: 0, status: 'draft', content: original, updatedAt: '2026-09-07T12:00:00Z',
}
const applyRequest: EditorApplyRequest = {
  id: 'proposal-1', sectionId: 'intro', mode: 'append', text: 'Proposed text', expectedContent: original,
}

let content: TiptapNode
let insert: ReturnType<typeof vi.fn>
let run: ReturnType<typeof vi.fn>
const schema = getSchema([StarterKit.configure({ link: false }), Link])

beforeEach(() => {
  content = original
  run = vi.fn(() => true)
  const chain = { focus: () => chain, insertContent: vi.fn(() => chain), insertContentAt: vi.fn(() => chain), run }
  insert = chain.insertContent
  mocks.editor = {
    schema,
    get state() { return { doc: schema.nodeFromJSON(content) } },
    getJSON: () => schema.nodeFromJSON(content).toJSON(), commands: { setContent: (value: TiptapNode) => { content = value } },
    chain: () => chain, isActive: () => false,
  }
})
afterEach(cleanup)

describe('manuscript editor proposal commit boundary', () => {
  it('does not issue commands on the destroyed editor during a section transition', () => {
    const editor = mocks.editor as Record<string, unknown>
    editor.isDestroyed = true
    const commands = vi.fn(() => { throw new Error('destroyed command manager') })
    Object.defineProperty(editor, 'commands', { get: commands })
    expect(() => render(<ManuscriptEditor section={{ ...section, content: edited }} onChange={vi.fn()} onSelectionChange={vi.fn()} />)).not.toThrow()
    expect(commands).not.toHaveBeenCalled()
  })

  it('accepts unchanged restored links after actual Tiptap schema normalization', () => {
    const linked: TiptapNode = { type: 'doc', content: [{ type: 'paragraph', content: [{
      type: 'text', text: 'Source', marks: [{ type: 'link', attrs: { href: 'https://example.test' } }],
    }] }] }
    content = linked
    const onApplied = vi.fn()
    render(<ManuscriptEditor section={{ ...section, content: linked }} applyRequest={{ ...applyRequest, expectedContent: linked }} onChange={vi.fn()} onSelectionChange={vi.fn()} onApplied={onApplied} />)
    expect(JSON.stringify(schema.nodeFromJSON(linked).toJSON())).not.toBe(JSON.stringify(linked))
    expect(insert).toHaveBeenCalledOnce()
    expect(onApplied).toHaveBeenCalledOnce()
  })

  it('rejects a request based on content changed while the snapshot was pending', () => {
    const onApplied = vi.fn()
    const onApplyRejected = vi.fn()
    const props = { onChange: vi.fn(), onSelectionChange: vi.fn(), onApplied, onApplyRejected }
    const view = render(<ManuscriptEditor section={section} {...props} />)
    view.rerender(<ManuscriptEditor section={{ ...section, content: edited }} {...props} />)
    view.rerender(<ManuscriptEditor section={{ ...section, content: edited }} applyRequest={applyRequest} {...props} />)
    expect(insert).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
    expect(onApplyRejected).toHaveBeenCalledOnce()
    expect(content).toEqual(edited)
  })

  it('does not apply the same request twice when callbacks change before the parent clears it', () => {
    const onApplied = vi.fn()
    const props = { section, applyRequest, onChange: vi.fn(), onSelectionChange: vi.fn(), onApplied }
    const view = render(<ManuscriptEditor {...props} />)
    view.rerender(<ManuscriptEditor {...props} onApplied={vi.fn()} />)
    expect(insert).toHaveBeenCalledOnce()
    expect(onApplied).toHaveBeenCalledOnce()
  })

  it('does not record acceptance when the editor refuses the command', () => {
    run.mockReturnValue(false)
    const onApplied = vi.fn()
    const onApplyRejected = vi.fn()
    render(<ManuscriptEditor section={section} applyRequest={applyRequest} onChange={vi.fn()} onSelectionChange={vi.fn()} onApplied={onApplied} onApplyRejected={onApplyRejected} />)
    expect(onApplied).not.toHaveBeenCalled()
    expect(onApplyRejected).toHaveBeenCalledOnce()
  })
})

describe('manuscript editor Lektura', () => {
  it('lists language findings for the section and applies only the safe fixes', () => {
    content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'On kaže „tekst“ svima, str. 12-15.' }] }] }
    const onChange = vi.fn()
    render(<ManuscriptEditor section={{ ...section, content }} onChange={onChange} onSelectionChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Lektura/ }))
    expect(screen.getByRole('status').textContent).toMatch(/se može sigurno ispraviti/)
    fireEvent.click(screen.getByRole('button', { name: /Primijeni \d+ sigurn/ }))
    expect(onChange).toHaveBeenCalledOnce()
    expect(JSON.stringify(content)).toContain('On kaže \\"tekst\\" svima, str. 12–15.')
    expect(screen.getByRole('status').textContent).toMatch(/nije našla/)
  })
})

describe('prijelaz na mjesto iz pregleda rada', () => {
  const editorOf = (doc: TiptapNode) => {
    const state = EditorState.create({ doc: schema.nodeFromJSON(doc) })
    const paragraph = document.createElement('p')
    paragraph.scrollIntoView = vi.fn()
    return { schema, state, isActive: () => false, getJSON: () => state.doc.toJSON(), commands: { setContent: vi.fn() }, view: { dispatch: vi.fn(), focus: vi.fn(), domAtPos: () => ({ node: paragraph, offset: 0 }) }, paragraph }
  }

  it('pri promjeni poglavlja čeka uređivač tog poglavlja, označi tekst i javi da je gotovo', () => {
    vi.useFakeTimers()
    const previous = editorOf(original)
    const next = editorOf(edited)
    const onPlaceOpened = vi.fn()
    const view = () => <ManuscriptEditor section={{ ...section, id: 'next', content: edited }} placeRequest={{ sectionId: 'next', block: 0, find: 'user text' }} onPlaceOpened={onPlaceOpened} onChange={vi.fn()} onSelectionChange={vi.fn()} />
    mocks.editor = previous
    const { rerender } = render(view())
    mocks.editor = next
    rerender(view())
    vi.runAllTimers()
    vi.useRealTimers()
    expect(previous.view.dispatch).not.toHaveBeenCalled()
    expect(next.view.dispatch).toHaveBeenCalledTimes(1)
    const { selection } = next.view.dispatch.mock.calls[0][0]
    expect(next.state.doc.textBetween(selection.from, selection.to)).toBe('user text')
    expect(next.view.focus).toHaveBeenCalled()
    expect(next.paragraph.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(onPlaceOpened).toHaveBeenCalledTimes(1)
  })
})
