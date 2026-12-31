'use client'

import { createPortal } from 'react-dom'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import type { DocumentFormat } from '../../../../lib/academic/document-format'
import { CHART_SIZE, chartSvg } from '../../../../lib/manuscript/charts'
import { diagramAlt, diagramSvg } from '../../../../lib/manuscript/diagrams'
import { cellStyle } from '../../../../lib/manuscript/display-look'
import { abbreviationReport } from '../../../../lib/manuscript/consistency'
import { figureStore } from '../../../../lib/manuscript/figure-store'
import type { FigureData } from '../../../../lib/manuscript/figures'
import { isChapterTask, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { documentText, plainTextDocument } from '../../../../lib/manuscript/model'
import { buildPageModel, pageLabels, sliceRuns, type PageBlock, type PageModel, type PagePart, type PageRun } from '../../../../lib/manuscript/page-model'
import { paginate, type FlowBlock, type FlowPage } from '../../../../lib/manuscript/paginate'
import type { ManuscriptV1, TiptapNode } from '../../../../lib/manuscript/types'
import { PageEditor, type EditAnchor } from './page-editor'
import { StudioIcon } from './studio-icons'
import { cmToPx, cssLineHeight, fontStack, ptToPx, type StudioFormat } from './use-document-format'
import { useModal } from './use-modal'

const A4 = { width: 794, height: 1123 }
const NOTE_RULE = 14
/** Širina prikaza u Wordu (docx-document.ts): oko 15 cm, a nikad šire od teksta. */
const DISPLAY_WIDTH = 576
/** Najveća visina dijagrama u izvozu (DIAGRAM_MAX_HEIGHT). */
const DIAGRAM_HEIGHT = 740

export interface WholeWorkProps {
  session: LiveSession
  manuscript: ManuscriptV1
  format: StudioFormat
  compact: boolean
  acceptBusy?: boolean
  onClose: () => void
  onAccept?: (taskId: string) => void
  /** Izmjena prijedloga koji još nije u rukopisu. */
  onEditProposal?: (taskId: string, text: string) => void
  /** Izmjena prihvaćenog teksta u rukopisu; bez nje se rukopis ovdje samo čita. */
  onEditSection?: (sectionId: string, content: TiptapNode) => void
  onExportDocx?: () => void
}

interface Metrics { size: number; before: number; after: number; line: number }

/** Razmaci i veličine istih stilova kao u Word izvozu (točke pretvorene u piksele zaslona). */
function metricsOf(block: PageBlock, format: DocumentFormat): Metrics {
  const base = format.size.value
  const spaced = cssLineHeight(format.lineSpacing.value)
  const single = cssLineHeight(1)
  const make = (size: number, before: number, after: number, line = spaced): Metrics => ({ size: ptToPx(size), before: ptToPx(before), after: ptToPx(after), line })
  switch (block.kind) {
    case 'naslov': return make(block.level === 1 ? base + (format.chapterTitlesUppercase.value ? 0 : 2) : base, 12, 6)
    case 'naslov-sadrzaja': return make(base + 2, 0, 12)
    case 'natpis': return make(Math.max(base - 1, 9), 6, 6, single)
    case 'izvor': return make(Math.max(base - 2, 9), 3, 12)
    case 'kratica': return make(base, 0, 3)
    case 'stavka-sadrzaja': return make(base, 0, 0)
    case 'tablica': return make(base, 0, 0, single)
    case 'naslovnica': return make(block.title?.size ?? base, block.title?.before ?? 0, 6, 1.32)
    default: return make(base, 0, format.paragraphAfterPt.value)
  }
}

function Runs({ runs }: { runs: readonly PageRun[] }) {
  return <>{runs.map((run, index) => {
    if (run.note !== undefined) return <sup key={index} data-note={run.note} aria-label={`Fusnota ${run.note}`}>{run.note}</sup>
    const style: CSSProperties | undefined = run.bold || run.italic ? { fontWeight: run.bold ? 700 : undefined, fontStyle: run.italic ? 'italic' : undefined } : undefined
    return <span key={index} style={style}>{run.text}</span>
  })}</>
}

function StoredFigure({ figure, width, height }: { figure: FigureData; width: number; height: number }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    let created: string | null = null
    figureStore().get(figure.imageId).catch(() => null).then((image) => {
      if (!alive) return
      created = image ? URL.createObjectURL(new Blob([image.bytes.slice().buffer], { type: image.mime })) : null
      setUrl(created)
    })
    return () => { alive = false; if (created) URL.revokeObjectURL(created) }
  }, [figure.imageId])
  if (url === null) return <em>[Slika nije na ovom uređaju: dodaj je u Katedri na uređaju na kojem je spremljena ili je umetni u Wordu.]</em>
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} width={width} height={height} alt={figure.alt || figure.caption} /> : <span style={{ display: 'inline-block', width, height }} />
}

interface Slice { runs: readonly PageRun[]; rows?: PageRun[][][]; start: boolean; end: boolean; pageNumber?: string; top: boolean }

const BlockView = memo(function BlockView({ block, format, slice, width }: { block: PageBlock; format: DocumentFormat; slice?: Slice; width: number }) {
  const metrics = metricsOf(block, format)
  const start = slice?.start ?? true
  const end = slice?.end ?? true
  const runs = slice?.runs ?? block.runs
  const style: CSSProperties = { fontSize: metrics.size, lineHeight: metrics.line, marginTop: start && !slice?.top ? metrics.before : 0, marginBottom: end ? metrics.after : 0 }
  const common = { className: 'pg-block', 'data-kind': block.kind, 'data-level': block.level, 'data-block': block.id, 'data-continues': end ? undefined : '' }
  if (block.kind === 'tablica' && block.rows) {
    const rows = slice?.rows ?? block.rows.slice(1)
    const last = block.rows.length - 1
    // Redni broj u cijeloj tablici: pruge i završna crta ne smiju krenuti ispočetka na novoj stranici.
    const first = Math.max(1, block.rows.indexOf(rows[0]))
    const cell = (index: number, column: number) => (block.table ? cellStyle(block.table, index, column, last) : undefined)
    return <table {...common} style={style}><thead><tr>{block.rows[0].map((text, column) => <th key={column} scope="col" style={cell(0, column)}><Runs runs={text} /></th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{row.map((text, column) => <td key={column} style={cell(first + index, column)}><Runs runs={text} /></td>)}</tr>)}</tbody></table>
  }
  if (block.kind === 'grafikon' && block.chart) {
    const shown = Math.min(DISPLAY_WIDTH, width)
    return (
      <div {...common} style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg(block.chart, { font: format.font.value, colors: block.colors, language: format.language }))}`} width={shown} height={Math.round(shown * CHART_SIZE.height / CHART_SIZE.width)} alt={block.chart.caption || 'Grafikon'} />
      </div>
    )
  }
  if (block.kind === 'dijagram' && block.diagram) {
    const drawn = diagramSvg(block.diagram, { font: format.font.value, colors: block.colors })
    const scale = Math.min(Math.min(DISPLAY_WIDTH, width) / drawn.width, DIAGRAM_HEIGHT / drawn.height)
    return (
      <div {...common} style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}`} width={Math.round(drawn.width * scale)} height={Math.round(drawn.height * scale)} alt={diagramAlt(block.diagram)} />
      </div>
    )
  }
  if (block.kind === 'slika' && block.figure) {
    const shown = Math.min(DISPLAY_WIDTH, block.figure.width, width)
    return <div {...common} style={style}><StoredFigure figure={block.figure} width={shown} height={Math.round(shown * block.figure.height / block.figure.width)} /></div>
  }
  if (block.kind === 'naslovnica') {
    return <p {...common} style={{ ...style, fontWeight: block.title?.bold ? 700 : undefined, textTransform: block.title?.caps ? 'uppercase' : undefined }} data-hint={block.title?.hint || undefined}>{block.runs[0].text}</p>
  }
  const indent: CSSProperties = block.kind === 'naslov' && block.label ? { paddingLeft: cmToPx(block.level === 1 ? 1 : block.level === 2 ? 1.5 : 2) }
    : block.kind === 'popis' || block.kind === 'navod' ? { paddingLeft: cmToPx(1.27) }
    : block.kind === 'kratica' ? { paddingLeft: cmToPx(3) }
    : block.kind === 'literatura' ? { paddingLeft: cmToPx(format.bibliographyHangingCm.value), textIndent: start ? -cmToPx(format.bibliographyHangingCm.value) : 0 }
    : block.kind === 'stavka-sadrzaja' ? { paddingLeft: cmToPx(((block.level ?? 1) - 1) * 0.5) } : {}
  const align: CSSProperties = block.kind === 'odlomak' && format.justified.value ? { textAlign: 'justify', textAlignLast: end ? undefined : 'justify' } : {}
  const Tag = block.kind === 'naslov' ? (block.level === 1 ? 'h3' as const : 'h4' as const) : 'p' as const
  const detached = block.label !== undefined && block.kind !== 'stavka-sadrzaja'
  return (
    <Tag {...common} style={{ ...style, ...indent, ...align }}>
      {detached && start && <span className="pg-label" data-kind={block.kind}>{block.label}</span>}
      {block.kind === 'stavka-sadrzaja'
        ? <><span data-text="">{block.label ? `${block.label} ` : ''}<Runs runs={runs} /></span><i aria-hidden="true" /><span className="pg-number">{slice?.pageNumber ?? ''}</span></>
        : <span data-text=""><Runs runs={runs} /></span>}
    </Tag>
  )
})

/** Znak na kojem počinje redak `line`: najmanji pomak čiji je znak u tom retku ili niže. */
function offsetAtLine(element: HTMLElement, line: number, lineHeight: number): number {
  const root = element.querySelector<HTMLElement>('[data-text]') ?? element
  const top = element.getBoundingClientRect().top
  const leaves: Array<{ node: Node; length: number; from: number }> = []
  let total = 0
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const note = node.parentElement?.closest('[data-note]')
    const length = note ? 1 : node.textContent?.length ?? 0
    leaves.push({ node: note ?? node, length, from: total })
    total += length
  }
  const lineOf = (offset: number): number => {
    const leaf = leaves.find((item) => offset < item.from + item.length)
    if (!leaf) return Number.MAX_SAFE_INTEGER
    const range = document.createRange()
    if (leaf.node.nodeType === Node.TEXT_NODE) { range.setStart(leaf.node, offset - leaf.from); range.setEnd(leaf.node, offset - leaf.from + 1) } else range.selectNode(leaf.node)
    const box = range.getClientRects()[0]
    return box ? Math.floor((box.top + box.height / 2 - top) / lineHeight) : -1
  }
  let low = 0
  let high = total
  while (low < high) {
    const middle = (low + high) >> 1
    // Razmak na kraju retka nema okvir: pripada retku prije sebe.
    let probe = middle
    let at = lineOf(probe)
    while (at === -1 && probe < high) { probe += 1; at = probe < total ? lineOf(probe) : Number.MAX_SAFE_INTEGER }
    if (at >= line) high = middle; else low = probe + 1
  }
  return low
}

interface PageView { partKey: string; notes: number[]; blocks: Array<{ block: PageBlock; slice: Slice }> }

function measure(root: HTMLElement, blocks: readonly PageBlock[], format: DocumentFormat, contentHeight: number, partOf: ReadonlyMap<string, string>): PageView[] {
  const elements = new Map(Array.from(root.querySelectorAll<HTMLElement>('[data-block]')).map((element) => [element.dataset.block ?? '', element]))
  const noteHeights = new Map(Array.from(root.querySelectorAll<HTMLElement>('[data-footnote-text]')).map((element) => [Number(element.dataset.footnoteText), element.getBoundingClientRect().height]))
  const flow: FlowBlock[] = blocks.map((block) => {
    const metrics = metricsOf(block, format)
    const element = elements.get(block.id)
    const height = element?.getBoundingClientRect().height ?? 0
    const base = { id: block.id, before: metrics.before, after: metrics.after, keepNext: block.keepNext, breakBefore: block.breakBefore }
    if (block.kind === 'tablica' && element) {
      const rows = Array.from(element.querySelectorAll('tr')).map((row) => ({ height: row.getBoundingClientRect().height, notes: Array.from(row.querySelectorAll<HTMLElement>('[data-note]')).map((sup) => Number(sup.dataset.note)) }))
      const header = rows[0] ?? { height: 0, notes: [] }
      // Zaglavlje ide uz prvi redak, pa tablica nikad ne ostavi samo zaglavlje na dnu stranice.
      return { ...base, minLines: 1, repeatHeader: header.height, lines: rows.slice(1).map((row, index) => (index === 0 ? { height: row.height + header.height, notes: [...header.notes, ...row.notes] } : row)) }
    }
    if (block.kind === 'grafikon' || block.kind === 'dijagram' || block.kind === 'slika') return { ...base, minLines: 0, lines: [{ height }] }
    const line = metrics.size * metrics.line
    const count = Math.max(1, Math.round(height / line))
    const top = element?.getBoundingClientRect().top ?? 0
    const notes = Array.from(element?.querySelectorAll<HTMLElement>('[data-note]') ?? []).map((sup) => { const box = sup.getBoundingClientRect(); return { note: Number(sup.dataset.note), line: Math.min(count - 1, Math.max(0, Math.floor((box.top + box.height / 2 - top) / line))) } })
    // Bez rasporeda (npr. test bez preglednika) visina je 0, ali fusnota i dalje pripada svojem retku.
    return { ...base, minLines: block.kind === 'naslov' || block.kind === 'natpis' ? 0 : 2, lines: Array.from({ length: count }, (_, index) => ({ height: height / count, notes: notes.filter((item) => item.line === index).map((item) => item.note) })) }
  })
  const pages: FlowPage[] = paginate(flow, { height: contentHeight, noteHeight: (note) => noteHeights.get(note) ?? 0, noteRule: NOTE_RULE })
  const byId = new Map(blocks.map((block, index) => [block.id, { block, flow: flow[index] }]))
  return pages.map((page) => ({
    partKey: partOf.get(page.slices[0].id) ?? '',
    notes: page.notes,
    blocks: page.slices.map(({ id, from, to }, index) => {
      const { block, flow: measured } = byId.get(id) as { block: PageBlock; flow: FlowBlock }
      const start = from === 0
      const end = to === measured.lines.length
      const top = index === 0 && !block.breakBefore
      if (block.kind === 'tablica') return { block, slice: { runs: [], rows: block.rows?.slice(1 + from, 1 + to), start, end, top } }
      if (start && end) return { block, slice: { runs: block.runs, start, end, top } }
      const element = elements.get(id) as HTMLElement
      const metrics = metricsOf(block, format)
      const line = metrics.size * metrics.line
      return { block, slice: { runs: sliceRuns(block.runs, start ? 0 : offsetAtLine(element, from, line), end ? Number.MAX_SAFE_INTEGER : offsetAtLine(element, to, line)), start, end, top } }
    }),
  }))
}

const partIndex = (model: PageModel) => new Map(model.parts.flatMap((part) => part.blocks.map((block) => [block.id, part.key] as const)))

const layoutStyle = (doc: DocumentFormat): CSSProperties => {
  const margins = doc.marginsCm.value
  return { '--doc-font': fontStack(doc.font.value), '--doc-size': `${ptToPx(doc.size.value)}px`, '--doc-line': cssLineHeight(doc.lineSpacing.value), '--doc-after': `${ptToPx(doc.paragraphAfterPt.value)}px`, '--doc-margin': `${cmToPx(margins.top)}px ${cmToPx(margins.right)}px ${cmToPx(margins.bottom)}px ${cmToPx(margins.left)}px` } as CSSProperties
}

/** Jedini izvor rasporeda i broja stranica: koriste ga i "Cijeli rad" i završna kartica studija. */
function usePageLayout(session: LiveSession, manuscript: ManuscriptV1, format: StudioFormat) {
  const measureRef = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<PageView[]>([])
  const doc = format.format
  const margins = doc.marginsCm.value
  const box = { width: A4.width - cmToPx(margins.left) - cmToPx(margins.right), height: A4.height - cmToPx(margins.top) - cmToPx(margins.bottom) }
  const proposals = useMemo(() => session.tasks.filter((task) => isChapterTask(task) && task.status === 'needs_decision' && session.chapters[task.id]?.decision === 'pending')
    .map((task) => ({ taskId: task.id, sectionId: session.chapters[task.id].sectionId, text: session.chapters[task.id].text })), [session.tasks, session.chapters])
  const { titlePage } = format
  const titleKey = JSON.stringify(titlePage)
  const model = useMemo(() => buildPageModel(manuscript, doc, JSON.parse(titleKey), { proposals, abbreviations: abbreviationReport(manuscript).defined }), [manuscript, doc, titleKey, proposals])
  const blocks = useMemo(() => model.parts.flatMap((part) => part.blocks), [model])

  const partOf = useMemo(() => partIndex(model), [model])

  const layout = useCallback(() => {
    if (measureRef.current) setPages(measure(measureRef.current, blocks, doc, box.height, partOf))
  }, [blocks, box.height, doc, partOf])
  useLayoutEffect(() => { layout() }, [layout])
  useEffect(() => {
    // Font stigne nakon prvog mjerenja: prijelom se tada računa ponovno, s pravim širinama slova.
    let alive = true
    const fonts = document.fonts
    if (!fonts) return
    void Promise.all(['', 'bold ', 'italic '].map((style) => fonts.load(`${style}16px ${fontStack(doc.font.value)}`, 'Aa čćžšđ').catch(() => []))).then(() => { if (alive) layout() })
    return () => { alive = false }
  }, [doc.font.value, layout])
  // Mjerenje: isti blokovi u širini teksta, bez povećanja; nevidljivo i izvan stabla pristupačnosti.
  const measureNode = (
      <div className="pg-measure" ref={measureRef} aria-hidden="true" style={{ ...layoutStyle(doc), width: box.width }}>
        {blocks.map((block) => <BlockView key={block.id} block={block} format={doc} width={box.width} />)}
        <ol className="pg-notes" style={{ fontSize: ptToPx(doc.footnoteSize.value) }}>{model.notes.map((note, index) => <li key={index} data-footnote-text={index + 1}><sup>{index + 1}</sup> {note}</li>)}</ol>
      </div>
  )
  return { model, pages, box, proposals, measureNode }
}

/** Broj stranica za završnu karticu: isti raspored kao "Cijeli rad", bez prikaza stranica. */
export function PageCounter({ session, manuscript, format, onCount }: Pick<WholeWorkProps, 'session' | 'manuscript' | 'format'> & { onCount: (pages: number) => void }) {
  const { pages, measureNode } = usePageLayout(session, manuscript, format)
  const count = pages.length
  useEffect(() => { if (count) onCount(count) }, [count, onCount])
  return measureNode
}

/** "Cijeli rad": stranice A4 kakve daje Word izvoz i uređivanje dodirom na odlomak. */
export function WholeWork(props: WholeWorkProps) {
  const { session, manuscript, format, compact, onClose } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState<{ key: string; anchor: EditAnchor | null } | null>(null)
  const [hint, setHint] = useState('')
  const [zoom, setZoom] = useState<number | null>(null)
  const [fit, setFit] = useState(1)
  const [current, setCurrent] = useState(1)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const returnTo = useRef<string | null>(null)
  useModal(rootRef, () => { if (editing) leaveEditor(); else onClose() })

  const { model, pages, box, proposals, measureNode } = usePageLayout(session, manuscript, format)
  const partOf = useMemo(() => partIndex(model), [model])
  const doc = format.format
  useEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setFit(Math.min(1, Math.max(0.3, (entry.contentRect.width - 16) / A4.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const scale = zoom ?? fit

  const labels = useMemo(() => pageLabels(pages.map((page) => page.partKey), model), [pages, model])
  const pageOf = useMemo(() => {
    const map = new Map<string, string>()
    pages.forEach((page, index) => page.blocks.forEach(({ block, slice }) => { if (slice.start) map.set(block.id, labels[index]) }))
    return map
  }, [pages, labels])

  const onScroll = () => {
    const element = scrollRef.current
    if (!element) return
    const line = element.getBoundingClientRect().top + element.clientHeight * 0.4
    const list = Array.from(element.querySelectorAll('[data-page]'))
    const index = list.findIndex((item) => item.getBoundingClientRect().bottom > line)
    setCurrent((index < 0 ? list.length - 1 : index) + 1)
  }
  useEffect(() => {
    if (editing || !returnTo.current) return
    const target = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[data-part]') ?? []).find((item) => item.dataset.part === returnTo.current)
    returnTo.current = null
    target?.scrollIntoView?.({ block: 'start' })
  }, [editing, pages])

  const canEdit = (part: PagePart | undefined) => Boolean(part?.sectionId && !part.generated && (part.proposalTaskId ? props.onEditProposal : props.onEditSection))
  const open = (part: PagePart | undefined, anchor: EditAnchor | null) => {
    if (!part) return
    if (!canEdit(part)) {
      setHint(part.key === 'naslovnica' ? 'Naslovnica se slaže iz podataka o radu.' : part.generated ? `${part.title}: ovaj dio slaže Katedra iz rada i popisa izvora.` : 'Ovaj dio uredi u uredniku rukopisa.')
      return
    }
    setHint('')
    setEditing({ key: part.key, anchor })
  }
  function leaveEditor() {
    returnTo.current = editing?.key ?? null
    setEditing(null)
  }
  const onPageClick = (event: React.MouseEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-block]')
    if (!element?.dataset.block || !window.getSelection()?.isCollapsed) return
    const key = partOf.get(element.dataset.block)
    const part = model.parts.find((item) => item.key === key)
    const text = (element.querySelector('[data-text]') ?? element).textContent ?? ''
    // Tekst odlomka do prve oznake fusnote dovoljan je za pronalazak mjesta u uredniku.
    const first = element.querySelector('[data-text]')?.firstChild?.textContent ?? text
    const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY)
    open(part, { text: first.slice(0, 80), offset: caret && element.contains(caret.startContainer) && caret.startContainer.parentElement === element.querySelector('[data-text]')?.firstChild ? caret.startOffset : 0 })
  }

  const editable = model.parts.filter((part) => canEdit(part))
  const editPart = editing ? model.parts.find((part) => part.key === editing.key) : undefined
  const editIndex = editable.findIndex((part) => part.key === editing?.key)
  const editChapter = editPart?.proposalTaskId ? session.chapters[editPart.proposalTaskId] : undefined
  const editSection = manuscript.sections.find((section) => section.id === editPart?.sectionId)
  const currentPart = pages[current - 1] ? model.parts.find((part) => part.key === pages[current - 1].partKey) : undefined
  const undecided = proposals.length

  const style = { ...layoutStyle(doc), '--page-zoom': scale } as CSSProperties

  return (
    <div ref={rootRef} className="lws-whole" role="dialog" aria-modal="true" aria-label="Cijeli rad" tabIndex={-1} data-compact={compact || undefined} data-editing={editing ? '' : undefined} style={style}>
      <header className="lws-whole-top">
        <button type="button" className="lws-top-btn" onClick={() => (editing && compact ? leaveEditor() : onClose())}><StudioIcon name="back" /> Natrag</button>
        <strong>{manuscript.title || 'Rad bez naslova'}</strong>
        <div className="lws-segment" role="group" aria-label="Prikaz">
          <button type="button" aria-pressed={!editing} onClick={() => { if (editing) leaveEditor() }}>Stranice</button>
          <button type="button" aria-pressed={Boolean(editing)} disabled={!editable.length} onClick={() => { if (!editing) open(canEdit(currentPart) ? currentPart : editable[0], null) }}>Uređivanje</button>
        </div>
        {!editing && <span className="lws-page-count" role="status">{pages.length ? `${current} od ${pages.length}` : ''}</span>}
        {props.onExportDocx && !compact && <button type="button" className="lws-top-btn" onClick={props.onExportDocx}><StudioIcon name="download" /> Preuzmi Word</button>}
      </header>

      {(undecided > 0 || hint || !format.facts.profileFound) && !editing && (
        <p className="lws-whole-note" role="status">{hint || (undecided > 0 ? 'Označeni dijelovi ulaze u Word tek kad ih prihvatiš.' : format.ready ? 'Profil fakulteta nije odabran, pa su font, prored i margine zadani.' : 'Učitavam profil fakulteta.')}</p>
      )}

      <div className="lws-whole-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label={editing ? 'Uređivanje dijela rada' : 'Stranice rada'}>
        {editing && editPart ? (
          <div className="pg-sheet pg-flow">
            <h3>{editPart.title}</h3>
            {editChapter || editSection ? (
              <PageEditor
                key={editing.key}
                title={editPart.title}
                plain={Boolean(editChapter)}
                content={editChapter ? plainTextDocument(editChapter.text) : (editSection as ManuscriptV1['sections'][number]).content}
                anchor={editing.anchor}
                display={{ style: manuscript.meta.displayStyle, rule: format.format.displayRule }}
                onSave={(content) => { if (editPart.proposalTaskId) props.onEditProposal?.(editPart.proposalTaskId, documentText(content)); else if (editPart.sectionId) props.onEditSection?.(editPart.sectionId, content) }}
                tools={(bar) => slot && createPortal(
                  <>
                    {bar}
                    <div className="lws-whole-nav">
                      <button type="button" className="lws-btn" disabled={editIndex <= 0} onClick={() => setEditing({ key: editable[editIndex - 1].key, anchor: null })}>Prethodni dio</button>
                      <button type="button" className="lws-btn" disabled={editIndex < 0 || editIndex >= editable.length - 1} onClick={() => setEditing({ key: editable[editIndex + 1].key, anchor: null })}>Sljedeći dio</button>
                      <button type="button" className="lws-btn is-primary" onClick={leaveEditor}>Gotovo</button>
                    </div>
                  </>, slot)}
              />
            ) : null}
          </div>
        ) : (
          <div className="pg-pages" onClick={onPageClick}>
            {pages.map((page, index) => {
              const part = model.parts.find((item) => item.key === page.partKey)
              const firstOfPart = part && (index === 0 || pages[index - 1].partKey !== page.partKey)
              return (
                <div key={index} data-page={index + 1} data-part={firstOfPart ? page.partKey : undefined}>
                  {firstOfPart && part.proposalTaskId && (
                    <div className="pg-flag" onClick={(event) => event.stopPropagation()}><span>Prijedlog, još nije u rukopisu</span>{props.onAccept && <button type="button" className="lws-btn" disabled={props.acceptBusy} onClick={() => props.onAccept?.(part.proposalTaskId as string)}>Prihvati</button>}</div>
                  )}
                  <section className="pg-sheet" aria-label={`Stranica ${index + 1}`} data-title={page.partKey === 'naslovnica' || undefined}>
                    <div className="pg-body">
                      {page.blocks.map(({ block, slice }) => <BlockView key={`${block.id}:${slice.start}`} block={block} format={doc} width={box.width} slice={block.target ? { ...slice, pageNumber: pageOf.get(block.target) ?? '' } : slice} />)}
                    </div>
                    {page.notes.length > 0 && <ol className="pg-notes" style={{ fontSize: ptToPx(doc.footnoteSize.value) }}>{page.notes.map((note) => <li key={note}><sup>{note}</sup> {model.notes[note - 1]}</li>)}</ol>}
                    {labels[index] && <span className="pg-folio">{labels[index]}</span>}
                  </section>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {editing && <footer className="lws-whole-bar" ref={setSlot} />}
      {!editing && (
        <footer className="lws-whole-bar">
          <div className="lws-tools">
            <button type="button" aria-label="Manji prikaz" onClick={() => setZoom(Math.max(0.3, scale * 0.8))}><StudioIcon name="minus" /><span>Manje</span></button>
            <output aria-label="Povećanje">{Math.round(scale * 100)} %</output>
            <button type="button" aria-label="Veći prikaz" onClick={() => setZoom(Math.min(2, scale * 1.25))}><StudioIcon name="plus" /><span>Veće</span></button>
          </div>
          <p>{compact ? 'Prijelom je približan' : `${editable.length ? 'Klikni odlomak i uredi ga. ' : ''}Prijelom stranica je približan, konačan daje Word.`}</p>
          {props.onExportDocx && compact && <button type="button" className="lws-btn is-primary" aria-label="Preuzmi Word" onClick={props.onExportDocx}><StudioIcon name="download" /> Word</button>}
        </footer>
      )}

      {measureNode}
    </div>
  )
}
