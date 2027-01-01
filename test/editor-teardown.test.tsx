// @vitest-environment jsdom
import React from 'react'
import { describe, expect, it } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { waitForEditorTeardown } from './editor-teardown.setup'

let last: Editor | null = null

function Probe() {
  const editor = useEditor({ extensions: [StarterKit], content: '<p>Proba</p>', immediatelyRender: false })
  React.useEffect(() => { last = editor }, [editor])
  return <EditorContent editor={editor} />
}

describe('gašenje uređivača na kraju datoteke', () => {
  it('čekanje nadživi odgođeno uništavanje uređivača', async () => {
    const view = render(<Probe />)
    await waitFor(() => expect(last).not.toBeNull())
    const editor = last as unknown as Editor
    view.unmount()
    expect(editor.isDestroyed).toBe(false)
    await waitForEditorTeardown()
    expect(editor.isDestroyed).toBe(true)
  })
})
