'use client'

import { Fragment, useId, useMemo, useState, type ReactNode } from 'react'

import { citedSourceOrder, splitMarkers, type CitationFinding } from '../../../../lib/manuscript/citation-check'
import { chartData, chartSvg, CHART_SIZE } from '../../../../lib/manuscript/charts'
import { diagramAlt, diagramData, diagramSvg } from '../../../../lib/manuscript/diagrams'
import { cellStyle, displayColors, tableView, type DisplayContext } from '../../../../lib/manuscript/display-look'
import { splitInlineFootnotes } from '../../../../lib/manuscript/footnotes'
import { documentText, plainTextDocument } from '../../../../lib/manuscript/model'
import { tableData } from '../../../../lib/manuscript/tables'
import type { LiveChapter, LiveSession, LiveTask } from '../../../../lib/manuscript/live-writing'
import { storedAiStatement } from '../../../../lib/manuscript/ai-statement'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { ChapterChecks, ChapterNotes } from './chapter-checks'
import { AgentMark, StudioIcon } from './studio-icons'
import { AGENT_NAME, markerLabel, paragraphNotes, type MarginNote, type StudioAgentKey } from './studio-model'
import { CitationPanel } from './studio-reviews'
import { wordCount } from './studio-stats'

interface InlinePart { text: string; marker?: boolean; severity?: CitationFinding['severity']; footnote?: string }

/** Paragraph split into plain text, highlighted finding quotes and amber marker chips. */
export function inlineParts(paragraph: string, findings: CitationFinding[]): InlinePart[] {
  const ranges: Array<{ start: number; end: number; severity: CitationFinding['severity'] }> = []
  for (const finding of findings) {
    const quote = finding.quote.replace(/…$/, '').trim()
    const start = quote ? paragraph.indexOf(quote) : -1
    if (start >= 0 && !ranges.some((range) => start < range.end && start + quote.length > range.start)) ranges.push({ start, end: start + quote.length, severity: finding.severity })
  }
  ranges.sort((a, b) => a.start - b.start)
  const parts: InlinePart[] = []
  let cursor = 0
  const push = (text: string, severity?: InlinePart['severity']) => {
    for (const chunk of splitInlineFootnotes(text)) {
      if (chunk.note !== undefined) { parts.push({ text: '', footnote: chunk.note }); continue }
      for (const piece of splitMarkers(chunk.text)) if (piece.text) parts.push({ text: piece.text, marker: piece.marker || undefined, severity: piece.marker ? undefined : severity })
    }
  }
  for (const range of ranges) { push(paragraph.slice(cursor, range.start)); push(paragraph.slice(range.start, range.end), range.severity); cursor = range.end }
  push(paragraph.slice(cursor))
  return parts
}

/** Agent na mjestu u tekstu na kojem upravo radi; bez zadatka u tijeku oznake nema. */
export function AgentCursor({ agent, caret = false }: { agent: StudioAgentKey; caret?: boolean }) {
  return <span className="lws-cursor" data-agent={agent} data-live-caret={caret || undefined} aria-hidden="true"><b>{AGENT_NAME[agent]}</b></span>
}

const PARENTHETICAL = /\([^()\n]{3,200}\)/g

interface ProseContext {
  /** Boje i izgled prikaza iz rada i pravila fakulteta, isti kao u Word izvozu. */
  display?: DisplayContext
  sources: readonly ManuscriptSourceV1[]
  onOpenSource?: (sourceId: string) => void
}

/** Citat u zagradi koji parser veže uz izvor s popisa postaje gumb; sve ostalo ostaje običan tekst. */
function withSources(text: string, context: ProseContext): ReactNode {
  if (!context.onOpenSource || !context.sources.length || !text.includes('(')) return text
  const out: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(PARENTHETICAL)) {
    const index = citedSourceOrder(`Tvrdnja ${match[0]}.`, context.sources)[0]
    if (index === undefined) continue
    const source = context.sources[index]
    out.push(text.slice(last, match.index), <button type="button" key={match.index} className="lws-source-link" aria-label={`Izvor: ${match[0].slice(1, -1)}`} onClick={() => context.onOpenSource?.(source.id)}>{match[0]}</button>)
    last = match.index + match[0].length
  }
  if (!out.length) return text
  out.push(text.slice(last))
  return out
}

/** Tekst poglavlja kao blokovi rukopisa: odlomci, podnaslovi, tablice i grafikoni, istim pretvaračem kao pri prihvatu. */
function Prose({ text, streaming, findings = [], context, notesFor, onDismiss, font }: {
  text: string
  streaming: boolean
  findings?: CitationFinding[]
  context: ProseContext
  notesFor?: (paragraph: string) => MarginNote[]
  onDismiss?: (id: string) => void
  font: string
}) {
  const blocks = useMemo(() => text.trim() ? plainTextDocument(text).content ?? [] : [], [text])
  if (blocks.length === 0) return streaming ? <p className="lws-p"><AgentCursor agent="pisac" caret /></p> : null
  const footnotes: string[] = []
  // Ćelija ili izvor prikaza: fusnota je nadredni broj, a njezin tekst ide na popis ispod poglavlja.
  const noted = (value: string) => splitInlineFootnotes(value).map((part, index) => {
    if (part.note === undefined) return <Fragment key={index}>{part.text}</Fragment>
    footnotes.push(part.note)
    return <sup className="lws-note-ref" key={index} aria-label={`Fusnota ${footnotes.length}`}>{footnotes.length}</sup>
  })
  return (
    <>
      {blocks.map((block, index) => {
        const last = streaming && index === blocks.length - 1
        const table = tableData(block)
        const chart = chartData(block)
        const diagram = diagramData(block)
        const look = context.display ?? {}
        if (table) { const view = tableView(table, look); const end = table.rows.length - 1; return (
          <figure className="lws-figure" key={index}>
            <figcaption>{table.caption || 'Tablica'}</figcaption>
            <div className="lws-table-scroll"><table><thead><tr>{table.rows[0].map((cell, column) => <th key={column} scope="col" style={cellStyle(view, 0, column, end)}>{noted(cell)}</th>)}</tr></thead><tbody>{table.rows.slice(1).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, column) => <td key={column} style={cellStyle(view, rowIndex + 1, column, end)}>{noted(cell)}</td>)}</tr>)}</tbody></table></div>
            {table.source && <p>Izvor: {noted(table.source)}</p>}
          </figure>
        ) }
        if (chart) return (
          <figure className="lws-figure" key={index}>
            <figcaption>{chart.caption || 'Grafikon'}</figcaption>
            {/* SVG crta kod iz podataka u tekstu; kao slika ne može izvršiti ništa. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg(chart, { font, colors: displayColors(chart.colors, look) }))}`} width={CHART_SIZE.width} height={CHART_SIZE.height} alt={chart.caption || 'Grafikon'} />
            {chart.source && <p>Izvor: {noted(chart.source)}</p>}
          </figure>
        )
        if (diagram) {
          const drawn = diagramSvg(diagram, { font, colors: displayColors(diagram.colors, look) })
          return (
            <figure className="lws-figure" key={index}>
              <figcaption>{diagram.caption || 'Dijagram'}</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}`} width={drawn.width} height={drawn.height} alt={diagramAlt(diagram)} />
              {diagram.source && <p>Izvor: {noted(diagram.source)}</p>}
            </figure>
          )
        }
        const paragraph = documentText({ type: 'doc', content: [block] }).replace(/\n/g, ' ').trim()
        // Tablica koja tek stiže: retci s okomitim crtama nisu rečenica, pa se do kraja prikazuje samo što nastaje.
        if (last && /^(\||Tablica:|Grafikon \(|Dijagram \()/.test(paragraph)) return <p className="lws-p lws-forming" key={index}>Slažem {paragraph.startsWith('Grafikon') ? 'grafikon' : paragraph.startsWith('Dijagram') ? 'dijagram' : 'tablicu'}…<AgentCursor agent="pisac" caret /></p>
        const body = inlineParts(paragraph, findings).map((part, partIndex) => {
          if (part.footnote !== undefined) { footnotes.push(part.footnote); return <sup className="lws-note-ref" key={partIndex} aria-label={`Fusnota ${footnotes.length}`}>{footnotes.length}</sup> }
          if (part.marker) return <mark className="lws-marker" key={partIndex}>{markerLabel(part.text)}</mark>
          return part.severity ? <mark className="lws-cite-hit" data-severity={part.severity} key={partIndex}>{withSources(part.text, context)}</mark> : <Fragment key={partIndex}>{withSources(part.text, context)}</Fragment>
        })
        const notes = notesFor?.(paragraph) ?? []
        const Tag = block.type === 'heading' ? (Number(block.attrs?.level) >= 3 ? 'h5' as const : 'h4' as const) : 'p' as const
        return (
          <Fragment key={index}>
            <Tag className={block.type === 'heading' ? 'lws-subheading' : 'lws-p'} data-paragraph="">{body}{last && <AgentCursor agent="pisac" caret />}</Tag>
            {notes.map((note) => (
              <aside className="lws-margin-note" key={note.id} aria-label={AGENT_NAME[note.agent]}>
                <AgentMark agent={note.agent} />
                <p><strong>{note.title}.</strong> {note.text}</p>
                {onDismiss && <button type="button" className="lws-dismiss" aria-label={`Makni bilješku: ${note.title}`} onClick={() => onDismiss(note.id)}><StudioIcon name="close" /></button>}
              </aside>
            ))}
          </Fragment>
        )
      })}
      {footnotes.length > 0 && <ol className="lws-footnotes" aria-label="Fusnote">{footnotes.map((note, index) => <li key={index}><sup aria-hidden="true">{index + 1}</sup> {note}</li>)}</ol>}
    </>
  )
}

export interface ChapterActions {
  onAccept?: () => void
  onReject?: () => void
  onRetry?: () => void
  onEdit?: (text: string) => void
  onChange?: () => void
  onRevert?: () => void
}

export function ChapterView({ task, chapter, session, interactive, busy, actions, editing, setEditing, showNotes, dismissed, onDismiss, context, font, uppercase }: {
  task: LiveTask
  chapter: LiveChapter
  session: LiveSession
  interactive: boolean
  busy?: boolean
  actions: ChapterActions
  editing: boolean
  setEditing: (value: boolean) => void
  showNotes: boolean
  dismissed: ReadonlySet<string>
  onDismiss: (id: string) => void
  context: ProseContext
  font: string
  uppercase: boolean
}) {
  const headingId = useId()
  const [draft, setDraft] = useState(chapter.text)
  const streaming = task.status === 'running'
  const decide = interactive && task.status === 'needs_decision' && chapter.decision === 'pending'
  const checking = chapter.citations?.status === 'running'
  const state = chapter.decision === 'accepted' ? 'u rukopisu' : chapter.decision === 'rejected' ? 'odbačeno' : task.status !== 'running' && interactive ? 'prijedlog, još nije u rukopisu' : ''
  return (
    <article className="lws-chapter" id={`lws-chapter-${task.id}`} data-status={task.status} data-decision={chapter.decision} data-active={task.id === session.activeTaskId || undefined} aria-labelledby={headingId} aria-busy={streaming}>
      <h3 id={headingId}>{uppercase ? chapter.title.toLocaleUpperCase('hr-HR') : chapter.title}{checking && <AgentCursor agent="citati" />}</h3>
      {editing ? (
        <div className="lws-edit">
          <label className="k-visually-hidden" htmlFor={`${headingId}-edit`}>Uredi tekst poglavlja {chapter.title}</label>
          <textarea id={`${headingId}-edit`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={14} />
          <div className="lws-actions">
            <button type="button" className="lws-btn is-primary" onClick={() => { actions.onEdit?.(draft); setEditing(false) }}>Spremi izmjene</button>
            <button type="button" className="lws-btn" onClick={() => { setDraft(chapter.text); setEditing(false) }}>Odustani</button>
          </div>
        </div>
      ) : chapter.text || streaming ? (
        <div className="lws-prose" data-streaming={streaming || undefined}>
          <Prose text={chapter.text} streaming={streaming} findings={chapter.citations?.findings} context={context} font={font}
            notesFor={showNotes && !streaming ? (paragraph) => paragraphNotes(paragraph, task.id, session).filter((note) => !dismissed.has(note.id)) : undefined} onDismiss={onDismiss} />
        </div>
      ) : task.status === 'error' ? (
        <p className="lws-note is-error">{task.error || 'Poglavlje nije napisano.'}</p>
      ) : (
        <p className="lws-note">{task.activity || 'Ovaj dio je preskočen.'}</p>
      )}
      {!editing && (!streaming || chapter.policyNotice || chapter.checks) && <div className="lws-chapter-side">
        {chapter.text && task.status === 'error' && <p className="lws-note is-error">{task.error}</p>}
        {chapter.policyNotice && chapter.text && <p className="lws-note is-warning" role="note">{chapter.policyNotice}</p>}
        {chapter.interrupted && task.status !== 'error' && <p className="lws-note">Pisanje je prekinuto, pa je ovo samo dio poglavlja. Prije prihvata provjeri je li dovoljan.</p>}
        {chapter.text && !streaming && <p className="lws-meta">{wordCount(chapter.text)} riječi{chapter.edited ? ' · uređeno' : ''}{state ? ` · ${state}` : ''}</p>}
        {decide && (
          <div className="lws-actions" role="group" aria-label={`Odluka za poglavlje ${chapter.title}`}>
            <button type="button" className="lws-btn is-primary" disabled={busy} onClick={actions.onAccept}>Prihvati u rukopis</button>
            <button type="button" className="lws-btn" onClick={() => { setDraft(chapter.text); setEditing(true) }}>Uredi</button>
            {actions.onChange && <button type="button" className="lws-btn" onClick={actions.onChange}>Promijeni</button>}
            <button type="button" className="lws-btn is-quiet" onClick={actions.onReject}>Odbaci</button>
            {chapter.interrupted && actions.onRetry && <button type="button" className="lws-btn" disabled={busy} onClick={actions.onRetry}>Pokušaj ponovno</button>}
            {actions.onRevert && <button type="button" className="lws-btn is-quiet" onClick={actions.onRevert}>Vrati prethodnu verziju</button>}
          </div>
        )}
        {chapter.text && <ChapterChecks checks={chapter.checks} stale={chapter.checksStale} />}
        {chapter.text && <ChapterNotes notes={chapter.notes} />}
        <CitationPanel chapter={chapter} />
      </div>}
    </article>
  )
}

/** Izjava se svaki put slaže iz zapisa, pa ni stari projekti ne prikazuju tekst koji je nekad napisao model. */
export function StatementCard({ session, manuscript, context, font }: { session: LiveSession; manuscript?: ManuscriptV1 | null; context: ProseContext; font: string }) {
  const statement = session.statement
  if (!statement) return null
  const text = manuscript ? storedAiStatement(getBrowserStorage(), manuscript).text : statement.text
  return (
    <section className="lws-statement" id="lws-card-statement" aria-label="Izjava o korištenju AI alata" aria-busy={statement.streaming}>
      <header className="lws-card-head"><h3>Izjava o korištenju AI alata</h3></header>
      <p className="lws-cite-scope">Složeno iz zapisa o korištenju, bez AI-ja. Nije dodano u rukopis. Dopuni i potvrdi u Predaji. {statement.verify ? 'Provjeri traži li tvoj fakultet svoj obrazac.' : 'Profil fakulteta traži izjavu. Ako postoji službeni obrazac, vrijedi on.'}</p>
      {statement.policyNotice && <p className="lws-note is-warning" role="note">{statement.policyNotice}</p>}
      <div className="lws-prose" data-streaming={statement.streaming || undefined}><Prose text={text} streaming={Boolean(statement.streaming)} context={{ ...context, onOpenSource: undefined }} font={font} /></div>
    </section>
  )
}
