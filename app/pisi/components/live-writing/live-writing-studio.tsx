'use client'

import { useId, useMemo, useRef, useState, type ReactNode } from 'react'

import { isChapterTask, liveProgress, undecidedChapterIds, type LiveChapter, type LiveSession, type LiveTask, type LiveTaskStatus } from '../../../../lib/manuscript/live-writing'
import './live-writing.css'
import { useAutoFollow } from './use-auto-follow'
import { usePrefersReducedMotion } from './use-reduced-motion'

export const TASK_STATUS_LABEL: Record<LiveTaskStatus, string> = {
  pending: 'Čeka',
  running: 'Radi',
  done: 'Gotovo',
  needs_decision: 'Treba tvoju odluku',
  error: 'Greška',
}

export interface LiveWritingStudioProps {
  session: LiveSession
  heading?: string
  subheading?: string
  variant?: 'overlay' | 'inline'
  /** Chapters are decided elsewhere (agentic review): show text and status only. */
  decisionsElsewhere?: boolean
  /** Shown under the document while the run is not finished, e.g. where to find the full review. */
  footerNote?: ReactNode
  reducedMotion?: boolean
  onPause?: () => void
  onResume?: () => void
  onStop?: () => void
  onClose?: () => void
  onAccept?: (taskId: string) => void
  onReject?: (taskId: string) => void
  onEdit?: (taskId: string, text: string) => void
  onAcceptAll?: () => void
  onRetry?: (taskId: string) => void
  /** A save of accepted chapters is in flight; decisions that write to the manuscript wait for it. */
  acceptBusy?: boolean
}

function StatusIcon({ status }: { status: LiveTaskStatus }) {
  if (status === 'done') return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.4 6.8 11 12 5.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>
  if (status === 'error') return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5l6 6M11 5l-6 6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" /></svg>
  if (status === 'needs_decision') return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.6v5.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><circle cx="8" cy="11.9" r="1.1" fill="currentColor" /></svg>
  return null
}

function TaskNode({ status }: { status: LiveTaskStatus }) {
  return <span className="lws-node" data-status={status} aria-hidden="true">{status === 'running' && <i className="lws-node-arc" />}<StatusIcon status={status} /></span>
}

function chapterBadge(task: LiveTask, chapter?: LiveChapter): string {
  if (chapter?.decision === 'accepted') return 'U rukopisu'
  if (chapter?.decision === 'rejected') return 'Odbačeno'
  return TASK_STATUS_LABEL[task.status]
}

function wordCount(text: string): number { return text.trim() ? text.trim().split(/\s+/).length : 0 }

function Prose({ text, caret }: { text: string; caret: boolean }) {
  const paragraphs = text.split(/\n{2,}/).map((part) => part.replace(/\n/g, ' ').trim()).filter(Boolean)
  if (paragraphs.length === 0) return caret ? <p className="lws-p"><span className="lws-caret" data-live-caret aria-hidden="true" /></p> : null
  return <>{paragraphs.map((paragraph, index) => (
    <p className="lws-p" key={index}>{paragraph}{caret && index === paragraphs.length - 1 && <span className="lws-caret" data-live-caret aria-hidden="true" />}</p>
  ))}</>
}

function ChapterView({ task, chapter, active, interactive, busy, onAccept, onReject, onRetry, onEdit, editing, setEditing }: {
  task: LiveTask
  chapter: LiveChapter
  active: boolean
  interactive: boolean
  busy?: boolean
  onAccept?: () => void
  onRetry?: () => void
  onReject?: () => void
  onEdit?: (text: string) => void
  editing: boolean
  setEditing: (value: boolean) => void
}) {
  const headingId = useId()
  const [draft, setDraft] = useState(chapter.text)
  const streaming = task.status === 'running'
  const decide = interactive && task.status === 'needs_decision' && chapter.decision === 'pending'
  const words = wordCount(chapter.text)
  return (
    <article className="lws-chapter" id={`lws-chapter-${task.id}`} data-status={task.status} data-decision={chapter.decision} data-active={active || undefined} aria-labelledby={headingId} aria-busy={streaming}>
      <header className="lws-chapter-head">
        <h3 id={headingId}>{chapter.title}</h3>
        <span className="lws-badge" data-status={task.status} data-decision={chapter.decision}>{chapterBadge(task, chapter)}</span>
      </header>
      {editing ? (
        <div className="lws-edit">
          <label className="k-visually-hidden" htmlFor={`${headingId}-edit`}>Uredi tekst poglavlja {chapter.title}</label>
          <textarea id={`${headingId}-edit`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={12} />
          <div className="lws-actions">
            <button type="button" className="lws-btn is-primary" onClick={() => { onEdit?.(draft); setEditing(false) }}>Spremi izmjene</button>
            <button type="button" className="lws-btn" onClick={() => { setDraft(chapter.text); setEditing(false) }}>Odustani</button>
          </div>
        </div>
      ) : chapter.text || streaming ? (
        <div className="lws-prose" data-streaming={streaming || undefined}><Prose text={chapter.text} caret={streaming} /></div>
      ) : task.status === 'error' ? (
        <p className="lws-note is-error">{task.error || 'Poglavlje nije napisano.'}</p>
      ) : (
        <div className="lws-skeleton" aria-hidden="true"><i /><i /><i /></div>
      )}
      {chapter.text && task.status === 'error' && <p className="lws-note is-error">{task.error}</p>}
      {chapter.interrupted && task.status !== 'error' && <p className="lws-note">Pisanje je prekinuto, pa je ovo samo dio poglavlja. Prije prihvata provjeri je li dovoljan.</p>}
      {chapter.text && (
        <p className="lws-meta">{words} riječi{chapter.edited ? ' · uređeno' : ''}{chapter.decision === 'pending' && task.status !== 'running' && interactive ? ' · prijedlog, još nije u rukopisu' : ''}</p>
      )}
      {decide && !editing && (
        <div className="lws-actions" role="group" aria-label={`Odluka za poglavlje ${chapter.title}`}>
          <button type="button" className="lws-btn is-primary" disabled={busy} onClick={onAccept}>Prihvati u rukopis</button>
          <button type="button" className="lws-btn" onClick={() => { setDraft(chapter.text); setEditing(true) }}>Uredi</button>
          <button type="button" className="lws-btn is-quiet" onClick={onReject}>Odbaci</button>
          {chapter.interrupted && onRetry && <button type="button" className="lws-btn" disabled={busy} onClick={onRetry}>Pokušaj ponovno</button>}
        </div>
      )}
    </article>
  )
}

export function LiveWritingStudio(props: LiveWritingStudioProps) {
  const { session, variant = 'inline', decisionsElsewhere = false } = props
  const systemReduced = usePrefersReducedMotion()
  const reduced = props.reducedMotion ?? systemReduced
  const scrollRef = useRef<HTMLDivElement>(null)
  const [stripOpen, setStripOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const active = session.tasks.find((task) => task.id === session.activeTaskId)
  const activeChapter = active ? session.chapters[active.id] : undefined
  const follow = useAutoFollow(scrollRef, `${activeChapter?.text.length ?? 0}:${session.activeTaskId}`, reduced)
  const progress = liveProgress(session)
  const undecided = undecidedChapterIds(session)
  const chapterTasks = useMemo(() => session.tasks.filter(isChapterTask), [session.tasks])
  const live = session.phase === 'running' || session.phase === 'pausing'
  const needsAttention = session.tasks.find((task) => task.status === 'needs_decision' || task.status === 'error')
  const headline = active?.activity || (session.phase === 'pausing' ? 'Pauziram nakon ovog poglavlja…' : session.phase === 'paused' ? 'Pauzirano. Nastavi kad budeš spreman.' : session.phase === 'stopped' ? 'Zaustavljeno. Što je stiglo ostaje ovdje na pregledu.' : session.phase === 'completed' ? (decisionsElsewhere ? 'Sve je napisano.' : undecided.length ? 'Sve je napisano. Pročitaj i odluči.' : 'Sve je odlučeno.') : needsAttention?.status === 'error' ? 'Zastoj. Pogledaj detalje.' : 'Spremno.')
  const showFooterAcceptAll = !decisionsElsewhere && session.phase === 'completed' && undecided.length > 1 && Boolean(props.onAcceptAll)
  const nextPending = session.tasks.some((task) => task.status === 'pending' || task.status === 'error')

  const jumpTo = (taskId: string) => {
    follow.pause()
    setStripOpen(false)
    const element = scrollRef.current?.ownerDocument.getElementById(`lws-chapter-${taskId}`)
    element?.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
  }

  const rail = (
    <ol className="lws-tasks" aria-label="Koraci izrade rada">
      {session.tasks.map((task) => {
        const chapter = session.chapters[task.id]
        const isActive = task.id === session.activeTaskId
        const body = (
          <>
            <TaskNode status={task.status} />
            <span className="lws-task-text">
              <span className="lws-task-title">{task.title}</span>
              <span className="lws-task-state" data-status={task.status}>{chapterBadge(task, chapter)}</span>
              {(isActive || task.status === 'done') && task.activity && <span className="lws-task-activity">{task.activity}</span>}
              {task.status === 'error' && task.error && <span className="lws-task-activity is-error">{task.error}</span>}
            </span>
          </>
        )
        return (
          <li key={task.id} className="lws-task" data-status={task.status} data-kind={task.kind} data-active={isActive || undefined} aria-current={isActive ? 'step' : undefined}>
            {chapter ? <button type="button" className="lws-task-row" onClick={() => jumpTo(task.id)}>{body}</button> : <div className="lws-task-row">{body}</div>}
          </li>
        )
      })}
    </ol>
  )

  return (
    <section className="lws" data-variant={variant} data-reduced-motion={reduced || undefined} data-phase={session.phase} aria-label={props.heading || 'Rad uživo'}>
      <header className="lws-header">
        <div className="lws-title">
          <p className="lws-kicker"><span className="lws-live-dot" data-live={live || undefined} aria-hidden="true" />{live ? 'Uživo' : session.phase === 'completed' ? 'Završeno' : 'Radna ploča'}</p>
          <h2>{props.heading || 'Pišem rad uživo'}</h2>
          {props.subheading && <p className="lws-sub">{props.subheading}</p>}
        </div>
        <div className="lws-controls">
          {session.phase === 'running' && props.onPause && <button type="button" className="lws-btn" onClick={props.onPause}>Pauziraj</button>}
          {session.phase === 'pausing' && <button type="button" className="lws-btn" disabled>Pauziram nakon poglavlja…</button>}
          {(session.phase === 'paused' || session.phase === 'stopped' || session.phase === 'failed') && nextPending && props.onResume && <button type="button" className="lws-btn is-primary" onClick={props.onResume}>Nastavi pisanje</button>}
          {live && props.onStop && <button type="button" className="lws-btn is-quiet" onClick={props.onStop}>Zaustavi</button>}
          {props.onClose && <button type="button" className="lws-btn is-quiet" onClick={props.onClose}>{variant === 'overlay' ? 'Zatvori' : 'Sakrij'}</button>}
        </div>
        <div className="lws-progress" role="progressbar" aria-label="Napredak izrade" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-valuetext={`${progress.done} od ${progress.total} koraka gotovo`}><i style={{ transform: `scaleX(${progress.ratio})` }} /></div>
      </header>

      <div className="lws-strip" data-open={stripOpen || undefined}>
        <button type="button" className="lws-strip-toggle" aria-expanded={stripOpen} onClick={() => setStripOpen((open) => !open)}>
          <span className="lws-strip-segments" aria-hidden="true">{session.tasks.map((task) => <i key={task.id} data-status={task.status} />)}</span>
          <span className="lws-strip-line"><strong>{progress.done}/{progress.total}</strong> {active ? active.title : 'Koraci'}</span>
          <span className="lws-strip-activity">{headline}</span>
        </button>
        {stripOpen && <div className="lws-strip-panel">{rail}</div>}
      </div>

      <div className="lws-body">
        <aside className="lws-rail" aria-label="Plan izrade">
          {rail}
          <p className="lws-rail-note">Katedra piše sadržaj. Formu i tehničku ispravnost dokumenta provjerava Lekta.</p>
        </aside>

        <div className="lws-stage">
          <p className="lws-statusline" role="status" aria-live="polite">{headline}</p>
          {session.error && <div className="lws-banner" role="alert" data-kind={session.error.kind}><strong>{session.error.kind === 'billing' ? 'Treba Pass' : session.error.kind === 'auth' ? 'Treba prijava' : session.error.kind === 'limit' ? 'Limit je dosegnut' : 'Pisanje je stalo'}</strong><span>{session.error.message}</span></div>}
          <div className="lws-scroll" ref={scrollRef} tabIndex={0} aria-label="Dokument koji nastaje">
            <div className="lws-sheet">
              {chapterTasks.length === 0 && <p className="lws-empty">Poglavlja se pojavljuju ovdje čim počne pisanje.</p>}
              {chapterTasks.map((task) => {
                const chapter = session.chapters[task.id]
                if (!chapter) return null
                return <ChapterView key={task.id} task={task} chapter={chapter} active={task.id === session.activeTaskId} interactive={!decisionsElsewhere} busy={props.acceptBusy}
                  editing={editingId === task.id} setEditing={(value) => setEditingId(value ? task.id : null)}
                  onAccept={() => props.onAccept?.(task.id)} onRetry={props.onRetry ? () => props.onRetry?.(task.id) : undefined} onReject={() => props.onReject?.(task.id)} onEdit={(text) => props.onEdit?.(task.id, text)} />
              })}
              {props.footerNote && <div className="lws-footnote">{props.footerNote}</div>}
              {showFooterAcceptAll && (
                <div className="lws-finish">
                  <p>Pročitao si poglavlja. Prihvaćeno ulazi u rukopis kao nacrt, a prije toga se sprema verzija za povratak.</p>
                  <button type="button" className="lws-btn is-primary" disabled={props.acceptBusy} onClick={props.onAcceptAll}>Prihvati sve ({undecided.length})</button>
                </div>
              )}
            </div>
          </div>
          {live && !follow.following && <button type="button" className="lws-follow" onClick={follow.resume}>Prati tekst</button>}
        </div>
      </div>
    </section>
  )
}
