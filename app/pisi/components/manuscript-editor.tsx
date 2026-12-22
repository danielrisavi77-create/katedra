'use client'

import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import Link from '@tiptap/extension-link'
import StarterKit from '@tiptap/starter-kit'

import { isSafeManuscriptHref } from '../../../lib/manuscript/links'
import { applySafeFixesToDocument, lintDocument, type DocumentLintReport } from '../../../lib/language/manuscript-lint'
import { footnoteNode } from '../../../lib/manuscript/footnotes'
import { countDocumentWords, plainTextDocument } from '../../../lib/manuscript/model'
import { Footnote } from './footnote-extension'
import { DataTable } from './table-extension'
import { DataChart } from './chart-extension'
import { FigureImage } from './figure-extension'
import { FigureDialog } from './figure-dialog'
import { figureData, figureNode, type FigureData } from '../../../lib/manuscript/figures'
import { chartData, chartNode } from '../../../lib/manuscript/charts'
import { createCitationLens } from './citation-lens/citation-lens'
import { CitationLensButton, CitationLensPanel } from './citation-lens/citation-lens-panel'
import { TableDialog, type TableDialogResult } from './table-dialog'
import { tableData, tableNode, type TableData } from '../../../lib/manuscript/tables'
import type { ManuscriptSectionV1, ManuscriptSourceV1, TiptapNode } from '../../../lib/manuscript/types'
import type { ProposalApplication } from '../../../lib/manuscript/proposal-application'

export type EditorSelection = { from: number; to: number; text: string }
export type EditorApplyRequest = ProposalApplication

export function ManuscriptEditor({
  section,
  acceptedFlash,
  onChange,
  onSelectionChange,
  applyRequest,
  onApplied,
  onApplyRejected,
  citations,
}: {
  section: ManuscriptSectionV1
  acceptedFlash?: boolean
  onChange: (content: TiptapNode) => void
  onSelectionChange: (selection: EditorSelection | null) => void
  applyRequest?: EditorApplyRequest | null
  onApplied?: (content: TiptapNode) => void
  onApplyRejected?: () => void
  /** Klik na citat otvara njegov izvor i odlomke; bez ovoga (popis literature) ploče nema. */
  citations?: { projectId: string; sources: readonly ManuscriptSourceV1[] }
}) {
  const handledRequestRef = useRef<string | null>(null)
  // Lektura (val 5): nalazi determinističkog lektora za sekciju; null kad je ploča zatvorena.
  const [lint, setLint] = useState<DocumentLintReport | null>(null)
  // Tablica (Val 3): null zatvoreno, 'new' nova, inače podaci označene tablice za uređivanje.
  const [tableEdit, setTableEdit] = useState<'new' | TableData | null>(null)
  const [chartEdit, setChartEdit] = useState<'new' | TableDialogResult | null>(null)
  const [figureEdit, setFigureEdit] = useState<'new' | FigureData | null>(null)
  const [lens] = useState(createCitationLens)
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: false,
        code: false,
        codeBlock: false,
        strike: false,
        horizontalRule: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: false,
        linkOnPaste: false,
        isAllowedUri: (url) => isSafeManuscriptHref(url),
      }),
      Footnote,
      DataTable,
      DataChart,
      FigureImage,
      lens.extension,
    ],
    content: section.content,
    editorProps: {
      attributes: {
        class: 'pis-prosemirror',
        'aria-label': `Tekst sekcije ${section.title}`,
      },
    },
    onUpdate: ({ editor: currentEditor }) => onChange(currentEditor.getJSON() as TiptapNode),
    onSelectionUpdate: ({ editor: currentEditor }) => {
      const { from, to } = currentEditor.state.selection
      if (from === to) return onSelectionChange(null)
      onSelectionChange({ from, to, text: currentEditor.state.doc.textBetween(from, to, ' ') })
    },
  }, [section.id])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const current = JSON.stringify(editor.getJSON())
    const incoming = JSON.stringify(section.content)
    if (current !== incoming) editor.commands.setContent(section.content, { emitUpdate: false })
  }, [editor, section.content])

  useEffect(() => {
    if (!editor || editor.isDestroyed || !applyRequest || applyRequest.sectionId !== section.id) return
    if (handledRequestRef.current === applyRequest.id) return
    handledRequestRef.current = applyRequest.id
    // Snapshot creation is asynchronous. Check actual editor content at the
    // mutation boundary, even if the earlier proposal guard already passed.
    let unchanged = false
    try {
      unchanged = editor.state.doc.eq(editor.schema.nodeFromJSON(applyRequest.expectedContent))
    } catch {
      // A malformed expected document cannot authorize an editor mutation.
    }
    if (!unchanged) {
      onApplyRejected?.()
      return
    }
    // Isti pretvarač kao ostatak rukopisa: ^[...] u prijedlogu postaje fusnota.
    const paragraphs = (plainTextDocument(applyRequest.text).content || []).filter((node) => node.content?.length)
    let applied = false
    if (applyRequest.mode === 'replace' && applyRequest.from != null && applyRequest.to != null) {
      applied = editor.chain().focus().insertContentAt({ from: applyRequest.from, to: applyRequest.to }, paragraphs).run()
    } else if (applyRequest.mode === 'append') {
      applied = editor.chain().focus('end').insertContent(paragraphs).run()
    }
    if (applied) onApplied?.(editor.getJSON() as TiptapNode)
    else onApplyRejected?.()
  }, [applyRequest, editor, onApplied, onApplyRejected, section.id])

  if (!editor || editor.isDestroyed) return <div className="pis-editor-loading" role="status">Otvaram rukopis…</div>

  const setLink = () => {
    const previous = editor.getAttributes('link').href as string | undefined
    const href = window.prompt('Poveznica', previous || 'https://')
    if (href === null) return
    if (!href.trim()) editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else if (isSafeManuscriptHref(href)) editor.chain().focus().extendMarkRange('link').setLink({ href: href.trim() }).run()
    else window.alert('Unesi poveznicu koja počinje s http://, https:// ili mailto:.')
  }

  const editFootnote = () => {
    const selected = editor.isActive('footnote') ? String(editor.getAttributes('footnote').text || '') : ''
    const text = window.prompt(selected ? 'Tekst fusnote' : 'Nova fusnota', selected)
    if (text === null) return
    if (selected) {
      if (text.trim()) editor.chain().focus().updateAttributes('footnote', { text: text.trim() }).run()
      else editor.chain().focus().deleteSelection().run()
      return
    }
    if (text.trim()) editor.chain().focus().insertContent(footnoteNode(text)).run()
  }

  const openTable = () => {
    const selected = editor.isActive('dataTable') ? tableData({ type: 'dataTable', attrs: editor.getAttributes('dataTable') }) : null
    setTableEdit(selected ?? 'new')
  }
  const saveTable = (data: TableData) => {
    const node = tableNode(data)
    if (tableEdit !== 'new' && editor.isActive('dataTable')) editor.chain().focus().updateAttributes('dataTable', node.attrs ?? {}).run()
    else editor.chain().focus().insertContent(node).run()
    setTableEdit(null)
  }
  const openChart = () => {
    const selected = editor.isActive('dataChart') ? chartData({ type: 'dataChart', attrs: editor.getAttributes('dataChart') }) : null
    setChartEdit(selected ?? 'new')
  }
  const saveChart = (data: TableDialogResult) => {
    const node = chartNode({ ...data, kind: data.kind ?? 'stupci' })
    if (chartEdit !== 'new' && editor.isActive('dataChart')) editor.chain().focus().updateAttributes('dataChart', node.attrs ?? {}).run()
    else editor.chain().focus().insertContent(node).run()
    setChartEdit(null)
  }
  const openFigure = () => {
    const selected = editor.isActive('figureImage') ? figureData({ type: 'figureImage', attrs: editor.getAttributes('figureImage') }) : null
    setFigureEdit(selected ?? 'new')
  }
  const saveFigure = (data: FigureData) => {
    const node = figureNode(data)
    if (figureEdit !== 'new' && editor.isActive('figureImage')) editor.chain().focus().updateAttributes('figureImage', node.attrs ?? {}).run()
    else editor.chain().focus().insertContent(node).run()
    setFigureEdit(null)
  }
  const toggleLint = () => setLint((current) => (current ? null : lintDocument(editor.getJSON() as TiptapNode)))
  const applyLintFixes = () => {
    const { doc, applied } = applySafeFixesToDocument(editor.getJSON() as TiptapNode)
    if (applied) {
      editor.commands.setContent(doc, { emitUpdate: false })
      onChange(doc)
    }
    setLint(lintDocument(doc))
  }

  return (
    <article className={`pis-paper${acceptedFlash ? ' is-accepted' : ''}`}>
      <div className="pis-section-heading">
        <p>Aktivna sekcija</p>
        <h1>{section.title}</h1>
        <span>{countDocumentWords(section.content).toLocaleString('hr-HR')} riječi</span>
      </div>
      <div className="pis-formatbar" aria-label="Oblikovanje teksta">
        <button type="button" title="Poništi" onClick={() => editor.chain().focus().undo().run()}>↶</button>
        <button type="button" title="Ponovi" onClick={() => editor.chain().focus().redo().run()}>↷</button>
        <i />
        <button type="button" className={editor.isActive('bold') ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleBold().run()}><b>B</b></button>
        <button type="button" className={editor.isActive('italic') ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></button>
        <button type="button" className={editor.isActive('heading', { level: 2 }) ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
        <button type="button" className={editor.isActive('heading', { level: 3 }) ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>H3</button>
        <button type="button" className={editor.isActive('bulletList') ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleBulletList().run()}>• Lista</button>
        <button type="button" className={editor.isActive('orderedList') ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleOrderedList().run()}>1. Lista</button>
        <button type="button" className={editor.isActive('blockquote') ? 'is-active' : ''} onClick={() => editor.chain().focus().toggleBlockquote().run()}>{'"'} Citat</button>
        <button type="button" className={editor.isActive('link') ? 'is-active' : ''} onClick={setLink}>↗ Link</button>
        <button type="button" className={editor.isActive('footnote') ? 'is-active' : ''} title="Fusnota na mjestu pokazivača; označi postojeću za uređivanje" onClick={editFootnote}>¹ Fusnota</button>
        <button type="button" className={editor.isActive('dataTable') ? 'is-active' : ''} title="Tablica iz Excela s natpisom i izvorom; označi postojeću za uređivanje" onClick={openTable}>▦ Tablica</button>
        <button type="button" className={editor.isActive('dataChart') ? 'is-active' : ''} title="Grafikon iz tvojih brojki s natpisom i izvorom; označi postojeći za uređivanje" onClick={openChart}>▥ Grafikon</button>
        <button type="button" className={editor.isActive('figureImage') ? 'is-active' : ''} title="Slika s natpisom, izvorom i licencijom; označi postojeću za uređivanje" onClick={openFigure}>▣ Slika</button>
        <i />
        <button type="button" className={lint ? 'is-active' : ''} aria-expanded={Boolean(lint)} aria-controls="pis-lint-panel" title="Hrvatski pravopis i tipografija u ovoj sekciji" onClick={toggleLint}>✓ Lektura</button>
        {citations && <CitationLensButton lens={lens} />}
      </div>
      {tableEdit && <TableDialog initial={tableEdit === 'new' ? null : tableEdit} onSave={saveTable} onClose={() => setTableEdit(null)} />}
      {chartEdit && <TableDialog chart initial={chartEdit === 'new' ? null : chartEdit} onSave={saveChart} onClose={() => setChartEdit(null)} />}
      {figureEdit && <FigureDialog initial={figureEdit === 'new' ? null : figureEdit} onSave={saveFigure} onClose={() => setFigureEdit(null)} />}
      {lint && <LintPanel report={lint} onApply={applyLintFixes} onClose={() => setLint(null)} />}
      <EditorContent editor={editor} />
      {citations && <CitationLensPanel lens={lens} sectionId={section.id} {...citations} />}
      <footer className="pis-paper-footer">
        <span>{section.status === 'approved' ? 'Odobreno' : section.status === 'review' ? 'Za pregled' : section.status === 'draft' ? 'Radna verzija' : 'Prazna sekcija'}</span>
        <span>Rukopis ostaje na ovom uređaju</span>
      </footer>
    </article>
  )
}

const LINT_SHOWN = 8

function LintPanel({ report, onApply, onClose }: { report: DocumentLintReport; onApply: () => void; onClose: () => void }) {
  const shown = report.findings.slice(0, LINT_SHOWN)
  return (
    <section id="pis-lint-panel" className="pis-lint-panel" aria-label="Lektura" role="region">
      <p role="status">
        {report.findings.length
          ? `Lektura je našla ${report.findings.length} ${report.findings.length === 1 ? 'mjesto' : 'mjesta'} za provjeru; ${report.applicable} se može sigurno ispraviti automatski.`
          : 'Lektura u ovoj sekciji nije našla pravopisnu ni tipografsku pogrešku.'}
      </p>
      {shown.length > 0 && (
        <ul>
          {shown.map((finding) => (
            <li key={`${finding.ruleId}-${finding.start}-${finding.inFootnote ? 'f' : 't'}`}>
              <q>{finding.quote}</q>{finding.inFootnote ? ' (fusnota)' : ''}: {finding.message}{finding.fix !== null && finding.applicable ? ` Ispravak: ${JSON.stringify(finding.fix)}.` : ''}
            </li>
          ))}
        </ul>
      )}
      {report.findings.length > LINT_SHOWN && <p>{`I još ${report.findings.length - LINT_SHOWN}.`}</p>}
      <p className="pis-lint-note">Ostala mjesta ispravi sam: lektor ne mijenja riječi ni rečenice, a citate, URL-ove i popis literature ne dira.</p>
      <div className="pis-lint-actions">
        {report.applicable > 0 && <button type="button" className="pis-primary-button" onClick={onApply}>{`Primijeni ${report.applicable} ${report.applicable === 1 ? 'siguran ispravak' : 'sigurnih ispravaka'}`}</button>}
        <button type="button" className="pis-text-button" onClick={onClose}>Zatvori</button>
      </div>
    </section>
  )
}
