'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import Link from '@tiptap/extension-link'
import StarterKit from '@tiptap/starter-kit'

import { footnoteNode } from '../../../../lib/manuscript/footnotes'
import { isSafeManuscriptHref } from '../../../../lib/manuscript/links'
import { tableData, tableNode, type TableData } from '../../../../lib/manuscript/tables'
import type { DisplayContext } from '../../../../lib/manuscript/display-look'
import type { TiptapNode } from '../../../../lib/manuscript/types'
import { DataChart } from '../chart-extension'
import { DataDiagram } from '../diagram-extension'
import { createDisplayTheme } from '../display-theme'
import { FigureImage } from '../figure-extension'
import { Footnote } from '../footnote-extension'
import { TableDialog } from '../table-dialog'
import { DataTable } from '../table-extension'
import { StudioIcon, type StudioIconName } from './studio-icons'

export interface EditAnchor { text: string; offset: number }
const SAVE_DELAY_MS = 400

/**
 * Uređivanje jednog dijela rada na listu: isti TipTap čvorovi kao u uredniku rukopisa, pa se ništa ne gubi u izvozu.
 * `plain` je prijedlog koji još nije u rukopisu: njegov je zapis tekst, pa oblikovanje slova čeka prihvat.
 */
export function PageEditor({ title, content, plain, anchor, display = {}, onSave, tools }: {
  title: string
  content: TiptapNode
  plain: boolean
  anchor: EditAnchor | null
  /** Boje rada i pravilo fakulteta, kao na stranicama i u izvozu. */
  display?: DisplayContext
  onSave: (content: TiptapNode) => void
  /** Spremnik trake s alatima (dno ekrana). */
  tools: (bar: React.ReactNode) => React.ReactNode
}) {
  const saveRef = useRef(onSave)
  useEffect(() => { saveRef.current = onSave })
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; content: TiptapNode } | null>(null)
  const flush = useCallback(() => {
    if (!pending.current) return
    clearTimeout(pending.current.timer)
    const next = pending.current.content
    pending.current = null
    saveRef.current(next)
  }, [])
  useEffect(() => flush, [flush])
  const [table, setTable] = useState<'new' | TableData | null>(null)
  const [note, setNote] = useState<{ text: string; existing: boolean } | null>(null)

  const [theme] = useState(() => createDisplayTheme(display))
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: false, code: false, codeBlock: false, strike: false, horizontalRule: false, underline: false }),
      Link.configure({ openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: (url) => isSafeManuscriptHref(url) }),
      Footnote, DataTable.configure({ theme }), DataChart.configure({ theme }), DataDiagram.configure({ theme }), FigureImage,
    ],
    content,
    editorProps: { attributes: { class: 'pg-editor', role: 'textbox', 'aria-multiline': 'true', 'aria-label': `Tekst dijela ${title}` } },
    onUpdate: ({ editor: current }) => {
      if (pending.current) clearTimeout(pending.current.timer)
      pending.current = { content: current.getJSON() as TiptapNode, timer: setTimeout(flush, SAVE_DELAY_MS) }
    },
  })

  // Pokazivač stane na mjesto koje je student dodirnuo na stranici.
  const placed = useRef(false)
  useEffect(() => {
    if (!editor || placed.current) return
    placed.current = true
    let position: number | null = null
    if (anchor?.text) editor.state.doc.descendants((node, at) => {
      if (position === null && node.isTextblock && node.textContent.includes(anchor.text)) position = at + 1 + Math.min(node.content.size, node.textContent.indexOf(anchor.text) + anchor.offset)
      return position === null
    })
    editor.commands.focus(position ?? 'start', { scrollIntoView: true })
  }, [anchor, editor])

  const active = useEditorState({ editor, selector: ({ editor: current }) => ({
    bold: current?.isActive('bold') ?? false, italic: current?.isActive('italic') ?? false, heading: current?.isActive('heading') ?? false,
    list: current?.isActive('bulletList') ?? false, footnote: current?.isActive('footnote') ?? false, table: current?.isActive('dataTable') ?? false, undo: current?.can().undo() ?? false,
  }) })
  if (!editor) return <p role="status" className="lws-meta">Otvaram tekst…</p>

  const saveNote = () => {
    if (!note) return
    const text = note.text.trim()
    if (note.existing) { if (text) editor.chain().focus().updateAttributes('footnote', { text }).run(); else editor.chain().focus().deleteSelection().run() }
    else if (text) editor.chain().focus().insertContent(footnoteNode(text)).run()
    setNote(null)
  }
  const saveTable = (data: TableData) => {
    const node = tableNode(data)
    if (table !== 'new' && editor.isActive('dataTable')) editor.chain().focus().updateAttributes('dataTable', node.attrs ?? {}).run()
    else editor.chain().focus().insertContent(node).run()
    setTable(null)
  }
  const tool = (label: string, content_: React.ReactNode, run: () => void, on = false, disabled = false) => (
    <button type="button" aria-pressed={on} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={run}>{content_}<span>{label}</span></button>
  )
  const icon = (name: StudioIconName) => <StudioIcon name={name} />

  return (
    <>
      <EditorContent editor={editor} />
      {tools(note ? (
        <form className="lws-note-form" onSubmit={(event) => { event.preventDefault(); saveNote() }}>
          <label>Tekst fusnote<input autoFocus value={note.text} maxLength={2000} onChange={(event) => setNote({ ...note, text: event.target.value })} /></label>
          <button type="submit" className="lws-btn is-primary">{note.existing && !note.text.trim() ? 'Ukloni' : 'Spremi'}</button>
          <button type="button" className="lws-btn" onClick={() => setNote(null)}>Odustani</button>
        </form>
      ) : (
        <div className="lws-tools" role="toolbar" aria-label="Oblikovanje">
          {!plain && tool('Masno', <b aria-hidden="true">B</b>, () => editor.chain().focus().toggleBold().run(), active?.bold)}
          {!plain && tool('Kurziv', <b aria-hidden="true"><em>I</em></b>, () => editor.chain().focus().toggleItalic().run(), active?.italic)}
          {!plain && tool('Naslov', icon('heading'), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), active?.heading)}
          {!plain && tool('Popis', icon('list'), () => editor.chain().focus().toggleBulletList().run(), active?.list)}
          {tool('Fusnota', icon('footnote'), () => setNote(active?.footnote ? { text: String(editor.getAttributes('footnote').text || ''), existing: true } : { text: '', existing: false }), active?.footnote)}
          {tool('Tablica', icon('table'), () => setTable(active?.table ? tableData({ type: 'dataTable', attrs: editor.getAttributes('dataTable') }) ?? 'new' : 'new'), active?.table)}
          {tool('Poništi', icon('undo'), () => editor.chain().focus().undo().run(), false, !active?.undo)}
        </div>
      ))}
      {/* Escape u prozoru tablice zatvara samo tablicu, ne i cijeli studio ispod nje. */}
      {table && <div onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setTable(null) } }}><TableDialog initial={table === 'new' ? null : table} style={display.style} rule={display.rule} onSave={saveTable} onClose={() => setTable(null)} /></div>}
    </>
  )
}
