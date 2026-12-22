'use client'

import { ResearchKindControl } from './research-kind-control'
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'

import { planTotalPages, pagesToWords, planEvidenceNote, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { evaluatePlanGate, GRILL_NOTE, GRILL_QUESTIONS, planEvidenceEstimate } from '../../../../lib/academic/plan-gate'
import { PROBLEM_LABEL, SEVERITY_LABEL, citationSummaryLine, splitMarkers, type CitationFinding } from '../../../../lib/manuscript/citation-check'
import { splitInlineFootnotes } from '../../../../lib/manuscript/footnotes'
import { isChapterTask, liveProgress, undecidedChapterIds, type LiveChapter, type LiveSession, type LiveTask, type LiveTaskStatus } from '../../../../lib/manuscript/live-writing'
import './live-writing.css'
import { useAutoFollow } from './use-auto-follow'
import { usePrefersReducedMotion } from './use-reduced-motion'
import { MobileStudio } from './mobile-studio'
import { wordCount } from './studio-stats'
import { useMobileLayout } from '../../../../lib/hooks/use-mobile-layout'
import type { LegacyWorkType, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { FoundSourcesPanel } from '../sources/found-sources-panel'
import { ChapterChecks, ChapterNotes } from './chapter-checks'

export const TASK_STATUS_LABEL: Record<LiveTaskStatus, string> = {
  pending: 'Čeka',
  running: 'Radi',
  done: 'Gotovo',
  needs_decision: 'Treba tvoju odluku',
  error: 'Greška',
}

/** Proracun AI pisanja iz zadnjeg odgovora posluzitelja (Lekta 0215). */
export interface StudioBudget {
  scope: 'pass' | 'daily'
  total: number
  remaining: number
}

/** Hrvatski redak o preostalom proracunu Passa; null kad nema podatka ili nije proracun Passa. */
export function budgetNote(budget: StudioBudget | null | undefined): string | null {
  if (!budget || budget.scope !== 'pass' || !(budget.total > 0)) return null
  const percent = Math.max(0, Math.min(100, Math.floor((budget.remaining / budget.total) * 100)))
  return `Preostalo u paketu: ${percent} % proračuna za AI pisanje.`
}

export interface LiveWritingStudioProps {
  session: LiveSession
  /** Preostali proracun Passa, ako ga je posluzitelj javio. */
  budget?: StudioBudget | null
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
  onEdit?: (taskId: string, text: string, notes?: string[]) => void
  onAcceptAll?: () => void
  onRetry?: (taskId: string) => void
  /** "Promijeni plan": student upisuje što želi promijeniti, plan se ponovno izrađuje prije pisanja. */
  onRevisePlan?: (request: string) => void
  /** Izričito odobrenje plana; false kad plan ne prolazi provjeru. Bez odobrenja se ne piše nijedno poglavlje. */
  onApprovePlan?: () => boolean
  /** Student mijenja vrstu istraživanja uz plan; plan za drugu vrstu se odbacuje i gradi se novi. */
  onChangeResearchKind?: (kind: 'empirijski' | 'teorijski') => boolean
  /** Plan čeka studentovu odluku (odobri ili promijeni). */
  planAwaitingApproval?: boolean
  /** Veza na Lektu za provjeru forme; bez nje se prikazuje samo tekst. */
  lektaHref?: string
  /** A save of accepted chapters is in flight; decisions that write to the manuscript wait for it. */
  acceptBusy?: boolean
  /** Mobilni prikaz (< 820 px, samo overlay): rukopis i radnje potrebne za "Promijeni" i "Cijeli rad". */
  manuscript?: ManuscriptV1
  signedIn?: boolean
  onNeedPass?: () => void
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  /** Otvara "Imaš li podatke?" dok plan čeka odobrenje. */
  onAddData?: () => void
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

function Prose({ text, caret, findings = [] }: { text: string; caret: boolean; findings?: CitationFinding[] }) {
  const paragraphs = text.split(/\n{2,}/).map((part) => part.replace(/\n/g, ' ').trim()).filter(Boolean)
  if (paragraphs.length === 0) return caret ? <p className="lws-p"><span className="lws-caret" data-live-caret aria-hidden="true" /></p> : null
  return <>{paragraphs.map((paragraph, index) => (
    <p className="lws-p" key={index}>{inlineParts(paragraph, findings).map((part, partIndex) => part.footnote !== undefined
      ? <sup className="lws-footnote" key={partIndex} title={part.footnote} aria-label={`Fusnota: ${part.footnote}`}>*</sup>
      : part.marker
      ? <mark className="lws-marker" key={partIndex}>{part.text}</mark>
      : part.severity ? <mark className="lws-cite-hit" data-severity={part.severity} key={partIndex}>{part.text}</mark> : part.text)}{caret && index === paragraphs.length - 1 && <span className="lws-caret" data-live-caret aria-hidden="true" />}</p>
  ))}</>
}

export function CitationPanel({ chapter }: { chapter: LiveChapter }) {
  const check = chapter.citations
  if (!check) return null
  const summary = citationSummaryLine({ status: check.status, counts: check.counts, aiFailed: check.aiFailed })
  const noFindings = check.status !== 'running' && check.findings.length === 0
  return (
    <section className="lws-cite" data-status={check.status} aria-label="Provjera citata" aria-busy={check.status === 'running'}>
      <header className="lws-cite-head">
        <h4>Provjera citata</h4>
        <p className="lws-cite-summary" aria-live="polite">{summary}</p>
      </header>
      <p className="lws-cite-scope">Sadržajna potpora tvrdnji. Oblik citata i popis literature provjerava Lekta.</p>
      {check.status === 'running' && <p className="lws-note">Provjeravam citate…</p>}
      {check.aiFailed && <p className="lws-note is-error">AI provjera nije uspjela{check.message ? `: ${check.message.replace(/^AI provjera nije uspjela\.?:?\s*/, '')}` : ''}. Prikazani su samo nalazi lokalnog skeniranja, pa tekst nije potpuno provjeren.</p>}
      {check.stale && <p className="lws-note">Tekst je uređen nakon provjere, nalazi su možda zastarjeli.</p>}
      {noFindings && !check.aiFailed && <p className="lws-note">Nema nalaza. To nije potvrda da su citati točni, samo da provjera nije našla problem.</p>}
      {check.findings.length > 0 && (
        <ul className="lws-cite-list">
          {check.findings.map((finding) => (
            <li key={finding.id} className="lws-cite-item" data-severity={finding.severity}>
              <div className="lws-cite-tags">
                <span className="lws-chip" data-severity={finding.severity}>{SEVERITY_LABEL[finding.severity]}</span>
                <span className="lws-cite-problem">{PROBLEM_LABEL[finding.problem]}</span>
              </div>
              <blockquote className="lws-cite-quote">{finding.quote}</blockquote>
              <p className="lws-cite-note">{finding.note}</p>
            </li>
          ))}
        </ul>
      )}
      {check.uncitedSources.length > 0 && check.status !== 'running' && (
        <details className="lws-cite-uncited">
          <summary>Izvori s popisa koje ovo poglavlje ne citira ({check.uncitedSources.length})</summary>
          <ul>{check.uncitedSources.map((label) => <li key={label}>{label}</li>)}</ul>
        </details>
      )}
    </section>
  )
}


function planBadge(plan: AutopilotPlan, streaming: boolean, awaiting: boolean): string {
  if (streaming) return 'Nastaje'
  if (plan.approval) return 'Odobren'
  if (awaiting) return 'Čeka tvoje odobrenje'
  return plan.origin === 'fallback' ? 'Kanonska struktura' : 'Prijedlog'
}

const sourcesLine = (sources: readonly string[] = [], extra: readonly string[] = []) => [
  sources.length ? `izvori ${sources.join(', ')}` : '',
  extra.length ? `tek naći ili prikupiti: ${extra.join('; ')}` : '',
].filter(Boolean).join('; ')

function PlanCard({ plan, sources, meta, onAddData, streaming, canRevise, compact, onRevise, workType, awaiting, onApprove, onChangeResearchKind }: { plan: AutopilotPlan; sources?: ManuscriptV1['sources']; meta?: ManuscriptV1['meta']; onAddData?: () => void; streaming: boolean; canRevise: boolean; compact: boolean; onRevise?: (request: string) => void; workType?: LegacyWorkType; awaiting: boolean; onApprove?: () => boolean; onChangeResearchKind?: (kind: 'empirijski' | 'teorijski') => boolean }) {
  const [open, setOpen] = useState(false)
  const [request, setRequest] = useState('')
  const pages = planTotalPages(plan)
  const decide = awaiting && !streaming && !plan.approval && Boolean(workType)
  // PLAN GATE (plan_gate.py): razlozi su vidljivi studentu, a plan koji ne prolazi ne može se odobriti.
  const gate = useMemo(() => decide && workType ? evaluatePlanGate(plan, workType) : null, [decide, plan, workType])
  // Procjena građe naspram opsega plana: savjetodavna poruka, ne blokira odobrenje.
  const evidenceNote = useMemo(() => !streaming && sources ? planEvidenceNote(planEvidenceEstimate(plan, sources)) : null, [streaming, plan, sources])
  return (
    <section className="lws-plan" id="lws-card-plan" aria-label="Plan rada" aria-busy={streaming} data-origin={plan.origin} data-approved={plan.approval ? true : undefined}>
      <header className="lws-card-head">
        <h3>Plan rada</h3>
        <span className="lws-card-head-side">
          {canRevise && onRevise && !open && <button type="button" className="lws-btn" onClick={() => setOpen(true)}>Promijeni plan</button>}
          <span className="lws-badge" data-status={streaming ? 'running' : decide ? 'needs_decision' : 'done'}>{planBadge(plan, streaming, awaiting)}</span>
        </span>
      </header>
      {plan.note && <p className="lws-note">{plan.note}</p>}
      {plan.thesis && <p className="lws-plan-line"><strong>Teza.</strong> {plan.thesis}</p>}
      {plan.question && <p className="lws-plan-line"><strong>Istraživačko pitanje.</strong> {plan.question}</p>}
      {plan.research && !streaming && <ResearchKindControl className="lws-plan-line" research={plan.research} sources={sources} meta={meta} onAddData={onAddData} canChange={decide} onChange={onChangeResearchKind} />}
      {plan.perspectives.length > 0 && <p className="lws-plan-line"><strong>Perspektive.</strong> {plan.perspectives.map((item) => item.why ? `${item.label} (${item.why})` : item.label).join('; ')}</p>}
      {plan.chapters.length > 0 && (
        <details className="lws-plan-details" open={!compact}>
          <summary>Poglavlja plana ({plan.chapters.length})</summary>
        <ol className="lws-plan-chapters" aria-label="Poglavlja plana">
          {plan.chapters.map((chapter, index) => (
            <li key={`${index}-${chapter.title}`}>
              <span className="lws-plan-title">{chapter.title}</span>
              {chapter.pages > 0 && chapter.role !== 'literatura' && <span className="lws-plan-pages"> · oko {chapter.pages} str. ({pagesToWords(chapter.pages)} riječi)</span>}
              {chapter.content && <span className="lws-plan-content">{chapter.content}</span>}
              {sourcesLine(chapter.sources, chapter.additionalSources) && <span className="lws-plan-content">Izvori: {sourcesLine(chapter.sources, chapter.additionalSources)}</span>}
              {chapter.subchapters && chapter.subchapters.length > 0 && (
                <ol className="lws-plan-subchapters" aria-label={`Potpoglavlja: ${chapter.title}`}>
                  {chapter.subchapters.map((sub, subIndex) => (
                    <li key={`${subIndex}-${sub.title}`}>
                      <span className="lws-plan-title">{sub.title}</span>
                      {sub.words > 0 && <span className="lws-plan-pages"> · oko {sub.words} riječi</span>}
                      {sub.content && <span className="lws-plan-content">{sub.content}</span>}
                      {sourcesLine(sub.sources, sub.additionalSources) && <span className="lws-plan-content">Izvori: {sourcesLine(sub.sources, sub.additionalSources)}</span>}
                    </li>
                  ))}
                </ol>
              )}
              {chapter.visuals.length > 0 && <span className="lws-plan-content">Prikazi: {chapter.visuals.join('; ')}</span>}
            </li>
          ))}
        </ol>
              </details>
      )}
      {!streaming && pages > 0 && <p className="lws-meta">Ukupno oko {pages} stranica.</p>}
      {plan.methodWarnings && plan.methodWarnings.length > 0 && (
        <details className="lws-plan-details">
          <summary>Metodološka upozorenja ({plan.methodWarnings.length})</summary>
          <ul>{plan.methodWarnings.map((item, index) => <li key={index}>{item.claim}{item.procedure ? `: ${item.procedure}` : ''}</li>)}</ul>
        </details>
      )}
      {plan.taskComponents && plan.taskComponents.length > 0 && <p className="lws-plan-line"><strong>Što uputa traži.</strong> {plan.taskComponents.map((item) => item.name).join('; ')}</p>}
      {evidenceNote && <p className="lws-note" data-testid="procjena-gradje">{evidenceNote}</p>}
      {gate && !gate.passed && (
        <div className="lws-note" role="alert">
          <p><strong>Plan još ne može biti odobren.</strong> Promijeni ga tako da riješiš ovo:</p>
          <ul aria-label="Razlozi provjere plana">{gate.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </div>
      )}
      {decide && workType && (
        <details className="lws-plan-details">
          <summary>Pitanja za provjeru plana prije odobrenja</summary>
          <p className="lws-meta">{GRILL_NOTE[workType]} Pitanja su savjetodavna i ne blokiraju odobrenje.</p>
          <ol>{GRILL_QUESTIONS.map((item) => <li key={item.question}><strong>{item.category}.</strong> {item.question}</li>)}</ol>
        </details>
      )}
      {decide && onApprove && !open && (
        <div className="lws-actions">
          <button type="button" className="lws-btn is-primary" disabled={!gate?.passed} onClick={() => { onApprove() }}>Odobri plan i počni pisati</button>
          <p className="lws-meta">Nijedno poglavlje se ne piše dok ne odobriš plan.</p>
        </div>
      )}
      {canRevise && onRevise && open && (
        <div className="lws-edit">
          <label htmlFor="lws-plan-change">Što želiš promijeniti u planu?</label>
          <textarea id="lws-plan-change" value={request} rows={3} onChange={(event) => setRequest(event.target.value)} />
          <div className="lws-actions">
            <button type="button" className="lws-btn is-primary" disabled={!request.trim()} onClick={() => { onRevise(request.trim()); setRequest(''); setOpen(false) }}>Primijeni i ponovno planiraj</button>
            <button type="button" className="lws-btn" onClick={() => setOpen(false)}>Odustani</button>
          </div>
        </div>
      )}
    </section>
  )
}

const AUDIT_SEVERITY: Record<string, string> = { kriticno: 'Kritično', vazno: 'Važno', sitno: 'Sitno' }

export function AuditCard({ session, lektaHref }: { session: LiveSession; lektaHref?: string }) {
  const audit = session.audit
  if (!audit) return null
  const groups = (['kriticno', 'vazno', 'sitno'] as const).map((severity) => ({ severity, items: audit.findings.filter((item) => item.severity === severity) })).filter((group) => group.items.length)
  return (
    <section className="lws-audit" id="lws-card-audit" aria-label="Završni pregled" aria-busy={audit.status === 'running'}>
      <header className="lws-card-head"><h3>Završni pregled</h3></header>
      <p className="lws-cite-scope">Sadržajni pregled (teza, dokazi, proturječja). Ne tvrdi ništa o formi dokumenta: nju provjerava samo Lekta.</p>
      {audit.status === 'running' && <p className="lws-note">Čitam rad kao mentor…</p>}
      {audit.status === 'failed' && <p className="lws-note is-error">{audit.message || 'Pregled nije uspio.'}</p>}
      {audit.status === 'done' && audit.summary && <p className="lws-plan-line">{audit.summary}</p>}
      {audit.status === 'done' && audit.findings.length === 0 && <p className="lws-note">Nema nalaza. To nije potvrda da je rad dobar, samo da pregled nije našao problem.</p>}
      {groups.map((group) => (
        <div key={group.severity} className="lws-audit-group" data-severity={group.severity}>
          <h4>{AUDIT_SEVERITY[group.severity]} ({group.items.length})</h4>
          <ul className="lws-cite-list">
            {group.items.map((item, index) => (
              <li key={index} className="lws-cite-item" data-severity={item.severity}>
                <div className="lws-cite-tags"><span className="lws-chip" data-severity={item.severity}>{AUDIT_SEVERITY[item.severity]}</span>{item.place && <span className="lws-cite-problem">{item.place}</span>}<span className="lws-cite-problem">{item.fix === 'mehanicki' ? 'može se popraviti automatski' : 'treba autora'}</span></div>
                {item.quote && <blockquote className="lws-cite-quote">{item.quote}</blockquote>}
                <p className="lws-cite-note">{item.note}</p>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {audit.status === 'done' && (
        <p className="lws-audit-cta">{lektaHref ? <a className="lws-btn is-primary" href={lektaHref} target="_blank" rel="noopener">Provjeri formu u Lekti</a> : 'Formu dokumenta (margine, fontove, polja, popis literature) provjeri u Lekti.'}</p>
      )}
    </section>
  )
}

function StatementCard({ session }: { session: LiveSession }) {
  const statement = session.statement
  if (!statement) return null
  return (
    <section className="lws-statement" id="lws-card-statement" aria-label="Izjava o korištenju AI alata" aria-busy={statement.streaming}>
      <header className="lws-card-head"><h3>Izjava o korištenju AI alata</h3></header>
      <p className="lws-cite-scope">{statement.verify ? 'Provjeri traži li fakultet izjavu o korištenju AI alata. Ovo je samo prijedlog i nije dodan u rukopis.' : 'Profil fakulteta traži izjavu. Ovo je podloga i nije dodana u rukopis: vrijedi obrazac fakulteta.'}</p>
      {statement.policyNotice && <p className="lws-note is-warning" role="note">{statement.policyNotice}</p>}
      <div className="lws-prose" data-streaming={statement.streaming || undefined}><Prose text={statement.text} caret={Boolean(statement.streaming)} /></div>
    </section>
  )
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
        <div className="lws-prose" data-streaming={streaming || undefined}><Prose text={chapter.text} caret={streaming} findings={chapter.citations?.findings} /></div>
      ) : task.status === 'error' ? (
        <p className="lws-note is-error">{task.error || 'Poglavlje nije napisano.'}</p>
      ) : task.status === 'done' && !chapter.text ? (
        <p className="lws-note">{task.activity || 'Ovaj dio je preskočen.'}</p>
      ) : (
        <div className="lws-skeleton" aria-hidden="true"><i /><i /><i /></div>
      )}
      {chapter.text && task.status === 'error' && <p className="lws-note is-error">{task.error}</p>}
      {chapter.policyNotice && chapter.text && <p className="lws-note is-warning" role="note">{chapter.policyNotice}</p>}
      {chapter.text && !editing && <ChapterChecks checks={chapter.checks} stale={chapter.checksStale} />}
      {chapter.text && !editing && <ChapterNotes notes={chapter.notes} />}
      {chapter.interrupted && task.status !== 'error' && <p className="lws-note">Pisanje je prekinuto, pa je ovo samo dio poglavlja. Prije prihvata provjeri je li dovoljan.</p>}
      {chapter.text && (
        <p className="lws-meta">{words} riječi{chapter.edited ? ' · uređeno' : ''}{chapter.decision === 'pending' && task.status !== 'running' && interactive ? ' · prijedlog, još nije u rukopisu' : ''}</p>
      )}
      {!editing && <CitationPanel chapter={chapter} />}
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

/** Jedna rečenica o tome što se događa; dijele je stolni i mobilni prikaz. */
export function liveHeadline(session: LiveSession, decisionsElsewhere = false): string {
  const active = session.tasks.find((task) => task.id === session.activeTaskId)
  const chapterTasks = session.tasks.filter(isChapterTask)
  const checking = chapterTasks.find((task) => session.chapters[task.id]?.citations?.status === 'running')
  const needsAttention = session.tasks.find((task) => task.status === 'needs_decision' || task.status === 'error')
  const undecided = undecidedChapterIds(session)
  return active?.activity || (checking ? `Provjeravam citate: ${checking.title}…` : '') || (session.phase === 'pausing' ? 'Pauziram nakon ovog poglavlja…' : session.phase === 'paused' ? 'Pauzirano. Nastavi kad budeš spreman.' : session.phase === 'stopped' ? 'Zaustavljeno. Što je stiglo ostaje ovdje na pregledu.' : session.phase === 'completed' ? (decisionsElsewhere ? 'Sve je napisano.' : undecided.length ? 'Sve je napisano. Pročitaj i odluči.' : 'Sve je odlučeno.') : needsAttention?.status === 'error' ? 'Zastoj. Pogledaj detalje.' : 'Spremno.')
}

export function LiveWritingStudio(props: LiveWritingStudioProps) {
  const { session, variant = 'inline', decisionsElsewhere = false } = props
  const mobileLayout = useMobileLayout()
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
  // Autopilot: the outline is replaced once the plan is applied, so the old placeholders stay hidden until then.
  const planOpen = session.tasks.some((task) => task.kind === 'plan' && task.status !== 'done') && Boolean(session.plan)
  const chapterTasks = useMemo(() => planOpen ? [] : session.tasks.filter(isChapterTask), [session.tasks, planOpen])
  const live = session.phase === 'running' || session.phase === 'pausing'
  const headline = liveHeadline(session, decisionsElsewhere)
  const showFooterAcceptAll = !decisionsElsewhere && session.phase === 'completed' && undecided.length > 1 && Boolean(props.onAcceptAll)
  const chapterStarted = chapterTasks.some((task) => task.status !== 'pending')
  const nextPending = session.tasks.some((task) => task.status === 'pending' || task.status === 'error')

  const jumpTo = (taskId: string) => {
    follow.pause()
    setStripOpen(false)
    const element = scrollRef.current?.ownerDocument.getElementById(`lws-chapter-${taskId}`) ?? scrollRef.current?.ownerDocument.getElementById(`lws-card-${taskId}`)
    element?.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
  }

  const rail = (
    <ol className="lws-tasks" aria-label="Koraci izrade rada">
      {session.tasks.filter((task) => !(planOpen && isChapterTask(task))).map((task) => {
        const chapter = session.chapters[task.id]
        const isActive = task.id === session.activeTaskId
        const body = (
          <>
            <TaskNode status={task.status} />
            <span className="lws-task-text">
              <span className="lws-task-title">{task.title}</span>
              <span className="lws-task-state" data-status={task.status}>{chapterBadge(task, chapter)}</span>
              {(isActive || task.status === 'done' || chapter?.citations?.status === 'running') && task.activity && <span className="lws-task-activity">{task.activity}</span>}
              {chapter?.citations && chapter.citations.status !== 'idle' && <span className="lws-task-cite" data-status={chapter.citations.status} data-open={chapter.citations.counts.total > 0 || undefined}>{citationSummaryLine({ status: chapter.citations.status, counts: chapter.citations.counts, aiFailed: chapter.citations.aiFailed })}</span>}
              {task.status === 'error' && task.error && <span className="lws-task-activity is-error">{task.error}</span>}
            </span>
          </>
        )
        return (
          <li key={task.id} className="lws-task" data-status={task.status} data-kind={task.kind} data-active={isActive || undefined} aria-current={isActive ? 'step' : undefined}>
            {chapter || (task.id === 'plan' && session.plan?.plan) || (task.id === 'audit' && session.audit) || (task.id === 'statement' && session.statement) ? <button type="button" className="lws-task-row" onClick={() => jumpTo(task.id)}>{body}</button> : <div className="lws-task-row">{body}</div>}
          </li>
        )
      })}
    </ol>
  )

  if (mobileLayout && variant === 'overlay' && props.manuscript) {
    return (
      <MobileStudio
        session={session}
        manuscript={props.manuscript}
        title={props.subheading || props.manuscript.title || 'Rad bez naslova'}
        decisionsElsewhere={decisionsElsewhere}
        signedIn={Boolean(props.signedIn)}
        reducedMotion={reduced}
        headline={headline}
        onPause={props.onPause}
        onResume={props.onResume}
        onClose={props.onClose}
        onAccept={props.onAccept}
        onReject={props.onReject}
        onApprovePlan={props.onApprovePlan}
        onChangeResearchKind={props.onChangeResearchKind}
        planAwaitingApproval={props.planAwaitingApproval}
        onEdit={props.onEdit}
        onAcceptAll={props.onAcceptAll}
        onRevisePlan={props.onRevisePlan}
        onNeedPass={props.onNeedPass}
        lektaHref={props.lektaHref}
        acceptBusy={props.acceptBusy}
        onExportDocx={props.onExportDocx}
        onPrepareDefense={props.onPrepareDefense}
        onAddData={props.onAddData}
      />
    )
  }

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
          {(session.phase === 'paused' || session.phase === 'stopped' || session.phase === 'failed') && nextPending && session.error?.kind !== 'policy' && props.onResume && <button type="button" className="lws-btn is-primary" onClick={props.onResume}>Nastavi pisanje</button>}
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
          {budgetNote(props.budget) && <p className="lws-rail-note" data-testid="lws-budget">{budgetNote(props.budget)}</p>}
        </aside>

        <div className="lws-stage">
          <p className="lws-statusline" role="status" aria-live="polite">{headline}</p>
          {session.error && <div className="lws-banner" role="alert" data-kind={session.error.kind}><strong>{session.error.kind === 'billing' ? 'Treba Pass' : session.error.kind === 'auth' ? 'Treba prijava' : session.error.kind === 'limit' ? 'Limit je dosegnut' : session.error.kind === 'policy' ? 'Fakultet ne dopušta AI tekst' : 'Pisanje je stalo'}</strong><span>{session.error.message}</span></div>}
          <div className="lws-scroll" ref={scrollRef} tabIndex={0} aria-label="Dokument koji nastaje">
            <div className="lws-sheet">
              {session.assumptions && session.assumptions.length > 0 && (
                <aside className="lws-assumptions" aria-label="Pretpostavke">
                  <h3>Pretpostavke</h3>
                  <ul>{session.assumptions.map((item) => <li key={item}>{item}</li>)}</ul>
                </aside>
              )}
              {session.plan?.plan && <PlanCard plan={session.plan.plan} sources={props.manuscript?.sources} meta={props.manuscript?.meta} onAddData={props.onAddData} streaming={session.plan.streaming} compact={chapterStarted} canRevise={Boolean(props.onRevisePlan) && !session.plan.streaming && session.tasks.some((task) => task.kind === 'plan' && task.status === 'running') && !chapterStarted} onRevise={props.onRevisePlan} workType={props.manuscript?.workType} awaiting={Boolean(props.planAwaitingApproval)} onApprove={props.onApprovePlan} onChangeResearchKind={props.onChangeResearchKind} />}
              {props.manuscript && <FoundSourcesPanel manuscript={props.manuscript} variant="studio" />}
              {chapterTasks.length === 0 && <p className="lws-empty">Poglavlja se pojavljuju ovdje čim počne pisanje.</p>}
              {chapterTasks.map((task) => {
                const chapter = session.chapters[task.id]
                if (!chapter) return null
                return <ChapterView key={task.id} task={task} chapter={chapter} active={task.id === session.activeTaskId} interactive={!decisionsElsewhere} busy={props.acceptBusy}
                  editing={editingId === task.id} setEditing={(value) => setEditingId(value ? task.id : null)}
                  onAccept={() => props.onAccept?.(task.id)} onRetry={props.onRetry ? () => props.onRetry?.(task.id) : undefined} onReject={() => props.onReject?.(task.id)} onEdit={(text) => props.onEdit?.(task.id, text)} />
              })}
              <StatementCard session={session} />
              <AuditCard session={session} lektaHref={props.lektaHref} />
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
