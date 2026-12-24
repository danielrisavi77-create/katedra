'use client'

import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import Link from '@tiptap/extension-link'
import StarterKit from '@tiptap/starter-kit'
import { Selection } from '@tiptap/pm/state'

import { isSafeManuscriptHref } from '../../../lib/manuscript/links'
import { applySafeFixesToDocument, lintDocument, type DocumentLintReport } from '../../../lib/language/manuscript-lint'
import { footnoteNode, footnoteText } from '../../../lib/manuscript/footnotes'
import { countDocumentWords, plainTextDocument } from '../../../lib/manuscript/model'
import { Footnote } from './footnote-extension'
import { DataTable } from './table-extension'
import { placeSelection } from './editor-place'
import type { PlaceJump } from '../../../lib/quality/review/blocks'
import { DisplayGuard } from './display-guard'
import { DataChart } from './chart-extension'
import { FigureImage } from './figure-extension'
import { FigureDialog } from './figure-dialog'
import { DataDiagram } from './diagram-extension'
import { DiagramDialog } from './diagram-dialog'
import { DisplayColorsDialog } from './display-colors-dialog'
import { createDisplayTheme } from './display-theme'
import { FocusTrap } from './focus-trap'
import { FootnoteDialog } from './footnote-dialog'
import { diagramData, diagramNode, type DiagramKind } from '../../../lib/manuscript/diagrams'
import type { DiagramSuggestion } from '../../../lib/manuscript/diagram-suggestion'
import type { DisplayRule, DisplayStyleV1 } from '../../../lib/manuscript/palette'
import { figureData, figureNode } from '../../../lib/manuscript/figures'
import { chartData, chartNode } from '../../../lib/manuscript/charts'
import { createCitationLens } from './citation-lens/citation-lens'
import { CitationLensButton, CitationLensPanel } from './citation-lens/citation-lens-panel'
import { TableDialog } from './table-dialog'
import { tableData, tableNode } from '../../../lib/manuscript/tables'
import type { ManuscriptSectionV1, ManuscriptSourceV1, TiptapNode } from '../../../lib/manuscript/types'
import type { ProposalApplication } from '../../../lib/manuscript/proposal-application'

export type EditorSelection = { from: number; to: number; text: string }
export type EditorApplyRequest = ProposalApplication

/** Prikazi i fusnota: iste stavke na traci (široki zaslon) i u izborniku Umetni (mobitel). */
const INSERTS = [
  { type: 'footnote', icon: '¹', name: 'Fusnota', title: 'Fusnota na mjestu pokazivača; označi postojeću za uređivanje' },
  { type: 'dataTable', icon: '▦', name: 'Tablica', title: 'Tablica iz Excela s natpisom i izvorom; označi postojeću za uređivanje' },
  { type: 'dataChart', icon: '▥', name: 'Grafikon', title: 'Grafikon iz tvojih brojki s natpisom i izvorom; označi postojeći za uređivanje' },
  { type: 'dataDiagram', icon: '◇', name: 'Dijagram', title: 'Tijek, hijerarhija, uzrok i posljedica, vremenska crta ili matrica; označi postojeći za uređivanje' },
  { type: 'figureImage', icon: '▣', name: 'Slika', title: 'Slika s natpisom, izvorom i licencijom; označi postojeću za uređivanje' },
] as const
type InsertType = typeof INSERTS[number]['type']
type Panel = { type: InsertType; attrs: Record<string, unknown> | null } | { type: 'colors' } | { type: 'menu' }

export function ManuscriptEditor({
  section,
  acceptedFlash,
  onChange,
  onSelectionChange,
  applyRequest,
  onApplied,
  onApplyRejected,
  placeRequest,
  onPlaceOpened,
  citations,
  displayStyle,
  displayRule,
  citesInText = null,
  onDisplayStyleChange,
  onSuggestDiagram,
}: {
  section: ManuscriptSectionV1
  acceptedFlash?: boolean
  onChange: (content: TiptapNode) => void
  onSelectionChange: (selection: EditorSelection | null) => void
  applyRequest?: EditorApplyRequest | null
  onApplied?: (content: TiptapNode) => void
  onApplyRejected?: () => void
  /** Mjesto iz pregleda rada na koje treba doći. */
  placeRequest?: PlaceJump | null
  /** Zahtjev je ispunjen; bez brisanja bi ponovno otvoren uređivač opet skočio na isto mjesto. */
  onPlaceOpened?: () => void
  /** Klik na citat otvara njegov izvor i odlomke; bez ovoga (popis literature) ploče nema. */
  citations?: { projectId: string; sources: readonly ManuscriptSourceV1[] }
  /** Boje prikaza rada i pravilo fakulteta o njima. */
  displayStyle?: DisplayStyleV1
  displayRule?: DisplayRule
  /** Rad citira u tekstu; null kad stil nije poznat. */
  citesInText?: boolean | null
  onDisplayStyleChange?: (style: DisplayStyleV1) => void
  onSuggestDiagram?: (kind: DiagramKind, selection: string) => Promise<DiagramSuggestion>
}) {
  const handledRequestRef = useRef<string | null>(null)
  // Lektura (val 5): nalazi determinističkog lektora za sekciju; null kad je ploča zatvorena.
  const [lint, setLint] = useState<DocumentLintReport | null>(null)
  // Otvoren dijalog; `attrs` su podaci označenog prikaza koji se uređuje, a null znači novi.
  const [panel, setPanel] = useState<Panel | null>(null)
  const [selected, setSelected] = useState<InsertType | null>(null)
  const [theme] = useState(() => createDisplayTheme({ style: displayStyle, rule: displayRule }))
  useEffect(() => { theme.set({ style: displayStyle, rule: displayRule }) }, [theme, displayStyle, displayRule])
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
      DisplayGuard,
      Footnote,
      DataTable.configure({ theme }),
      DataChart.configure({ theme }),
      DataDiagram.configure({ theme }),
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
      setSelected(INSERTS.find((item) => currentEditor.isActive(item.type))?.type ?? null)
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

  useEffect(() => {
    if (!editor || editor.isDestroyed || !placeRequest || placeRequest.sectionId !== section.id) return
    // Odgoda: pri promjeni poglavlja prvi prolaz još drži uređivač prethodnog, a zatvoreni pretinac vraća fokus na svoj gumb.
    const timer = setTimeout(() => {
      if (editor.isDestroyed) return
      const { view } = editor
      const selection = placeSelection(editor.state.doc, placeRequest)
      view.dispatch(editor.state.tr.setSelection(selection))
      view.focus()
      // U sredinu zaslona; pomak uređivača stao bi na rub, ispod ljepljive alatne trake.
      const { node } = view.domAtPos(selection.from)
      const element = node instanceof Element ? node : node.parentElement
      element?.scrollIntoView?.({ block: 'center' })
      onPlaceOpened?.()
    }, 0)
    return () => clearTimeout(timer)
  }, [editor, onPlaceOpened, placeRequest, section.id])

  if (!editor || editor.isDestroyed) return <div className="pis-editor-loading" role="status">Otvaram rukopis…</div>

  const setLink = () => {
    const previous = editor.getAttributes('link').href as string | undefined
    const href = window.prompt('Poveznica', previous || 'https://')
    if (href === null) return
    if (!href.trim()) editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else if (isSafeManuscriptHref(href)) editor.chain().focus().extendMarkRange('link').setLink({ href: href.trim() }).run()
    else window.alert('Unesi poveznicu koja počinje s http://, https:// ili mailto:.')
  }

  const open = (type: InsertType) => setPanel({ type, attrs: editor.isActive(type) ? { ...editor.getAttributes(type) } : null })
  /** Umetanje nikad ne zamjenjuje označeni tekst: fusnota ide iza oznake, a prikaz iza cijelog odlomka. */
  const save = (node: TiptapNode) => {
    const type = node.type as InsertType
    if (panel && 'attrs' in panel && panel.attrs && editor.isActive(type)) {
      // Polja kojih više nema (npr. uklonjena iznimka boja) moraju nestati, a updateAttributes ih samo spaja.
      const cleared = Object.fromEntries(Object.keys(panel.attrs).map((key) => [key, undefined]))
      editor.chain().focus().updateAttributes(type, { ...cleared, ...node.attrs }).run()
    } else {
      const { $from, $to, to } = editor.state.selection
      // Uz označen prikaz pokazivača u tekstu nema: fusnota tada ide na kraj odlomka ispred njega, ne u novi prazan odlomak.
      const text = $to.depth ? null : Selection.findFrom($from, -1, true)
      const at = type === 'footnote' ? text?.to ?? to : $to.depth ? $to.after(1) : to
      editor.chain().focus().insertContentAt(at, node).run()
    }
    setPanel(null)
  }
  const remove = () => { editor.chain().focus().deleteSelection().run(); setPanel(null) }
  const selectedItem = INSERTS.find((item) => item.type === selected)
  const attrs = panel && 'attrs' in panel ? panel.attrs : null
  const close = () => setPanel(null)
  /** Označeni odlomak sužava prijedlog dijagrama; bez oznake čita se cijela sekcija. */
  const selectedText = () => { const { from, to } = editor.state.selection; return editor.state.doc.textBetween(from, to, '\n') }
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
        <button type="button" className="pis-insert-toggle" aria-haspopup="dialog" onClick={() => setPanel({ type: 'menu' })}>+ Umetni</button>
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
        {INSERTS.map((item) => <button key={item.type} type="button" className={`pis-insert-button${editor.isActive(item.type) ? ' is-active' : ''}`} title={item.title} onClick={() => open(item.type)}>{`${item.icon} ${item.name}`}</button>)}
        {onDisplayStyleChange && <button type="button" className="pis-insert-button" title="Boje i izgled svih tablica, grafikona i dijagrama" onClick={() => setPanel({ type: 'colors' })}>◐ Boje</button>}
        <i />
        <button type="button" className={lint ? 'is-active' : ''} aria-expanded={Boolean(lint)} aria-controls="pis-lint-panel" title="Hrvatski pravopis i tipografija u ovoj sekciji" onClick={toggleLint}>✓ Lektura</button>
        {citations && <CitationLensButton lens={lens} />}
      </div>
      {selectedItem && (
        <div className="pis-selected-display" role="group" aria-label={`Označeno: ${selectedItem.name}`}>
          <span>{`Označeno: ${selectedItem.name.toLocaleLowerCase('hr-HR')}`}</span>
          <button type="button" onClick={() => open(selectedItem.type)}>Uredi</button>
          <button type="button" onClick={remove}>Ukloni</button>
        </div>
      )}
      {panel?.type === 'menu' && (
        <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
          <FocusTrap onEscape={close}>
            <div className="legal-modal pis-table-dialog pis-insert-menu" role="dialog" aria-modal="true" aria-labelledby="pis-insert-title" tabIndex={-1}>
              <h2 id="pis-insert-title">Umetni</h2>
              {INSERTS.map((item) => <button key={item.type} type="button" onClick={() => open(item.type)}><span aria-hidden="true">{item.icon}</span>{item.name}</button>)}
              {onDisplayStyleChange && <button type="button" onClick={() => setPanel({ type: 'colors' })}><span aria-hidden="true">◐</span>Boje prikaza</button>}
              <button type="button" onClick={close}><span aria-hidden="true">×</span>Odustani</button>
            </div>
          </FocusTrap>
        </div>
      )}
      {panel?.type === 'colors' && onDisplayStyleChange && <DisplayColorsDialog style={displayStyle} rule={displayRule} onSave={(style) => { onDisplayStyleChange(style); close() }} onClose={close} />}
      {panel?.type === 'footnote' && <FootnoteDialog initial={attrs ? footnoteText({ type: 'footnote', attrs }) : ''} citesInText={citesInText} onSave={(text) => save(footnoteNode(text))} onRemove={attrs ? remove : undefined} onClose={close} />}
      {panel?.type === 'dataTable' && <TableDialog initial={attrs && tableData({ type: 'dataTable', attrs })} style={displayStyle} rule={displayRule} onSave={(data) => save(tableNode(data))} onClose={close} />}
      {panel?.type === 'dataChart' && <TableDialog chart initial={attrs && chartData({ type: 'dataChart', attrs })} style={displayStyle} rule={displayRule} onSave={(data) => save(chartNode({ ...data, kind: data.kind ?? 'stupci' }))} onClose={close} />}
      {panel?.type === 'dataDiagram' && <DiagramDialog initial={attrs && diagramData({ type: 'dataDiagram', attrs })} style={displayStyle} rule={displayRule} onSuggest={onSuggestDiagram && ((kind) => onSuggestDiagram(kind, selectedText()))} onSave={(data) => save(diagramNode(data))} onClose={close} />}
      {panel?.type === 'figureImage' && <FigureDialog initial={attrs && figureData({ type: 'figureImage', attrs })} onSave={(data) => save(figureNode(data))} onClose={close} />}
      {lint && <LintPanel report={lint} onApply={applyLintFixes} onClose={() => setLint(null)} />}
      <EditorContent editor={editor} />
      {citations && <CitationLensPanel lens={lens} sectionId={section.id} {...citations} />}
      <footer className="pis-paper-footer">
        <span>{section.status === 'approved' ? 'Odobreno' : section.status === 'review' ? 'Za pregled' : section.status === 'draft' ? 'Radna verzija' : 'Prazna sekcija'}</span>
        <span>Rukopis se sprema na ovom uređaju</span>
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
