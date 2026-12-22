'use client'

import { ResearchKindControl } from './research-kind-control'
import { useMemo, useState } from 'react'

import { evaluatePlanGate, planEvidenceEstimate } from '../../../../lib/academic/plan-gate'
import { planEvidenceNote } from '../../../../lib/manuscript/autopilot'
import { isChapterTask, liveProgress, undecidedChapterIds, type LiveSession } from '../../../../lib/manuscript/live-writing'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { FoundSourcesPanel } from '../sources/found-sources-panel'
import { ChangeDialog } from './change-dialog'
import { chapterFootnotes } from './studio-changes'
import { wordCount } from './studio-stats'
import { useStudioChanges } from './use-studio-changes'
import { MobileFinished } from './mobile-finished'
import { CitationPanel } from './live-writing-studio'
import { ChapterChecks, ChapterNotes } from './chapter-checks'

export interface MobileStudioProps {
  session: LiveSession
  manuscript: ManuscriptV1
  title: string
  decisionsElsewhere?: boolean
  signedIn: boolean
  reducedMotion: boolean
  headline: string
  onPause?: () => void
  onResume?: () => void
  onClose?: () => void
  onAccept?: (taskId: string) => void
  onReject?: (taskId: string) => void
  onEdit?: (taskId: string, text: string, notes?: string[]) => void
  onAcceptAll?: () => void
  onRevisePlan?: (request: string) => void
  onNeedPass?: () => void
  /** Izričito odobrenje plana; bez njega se ne piše nijedno poglavlje. */
  onApprovePlan?: () => boolean
  onChangeResearchKind?: (kind: 'empirijski' | 'teorijski') => boolean
  planAwaitingApproval?: boolean
  lektaHref?: string
  acceptBusy?: boolean
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  onAddData?: () => void
}

function stateLabel(session: LiveSession, taskStatus: string | undefined): string {
  if (session.phase === 'running') return 'pišem'
  if (session.phase === 'pausing') return 'pauziram'
  if (session.phase === 'paused') return 'pauzirano'
  if (taskStatus === 'error') return 'zastoj'
  if (taskStatus === 'needs_decision') return 'čeka tvoju odluku'
  if (session.phase === 'stopped') return 'zaustavljeno'
  return 'napisano'
}

const ERROR_TITLE: Record<string, string> = { billing: 'Treba Pass', auth: 'Treba prijava', limit: 'Limit je dosegnut', policy: 'Fakultet ne dopušta AI tekst', generic: 'Pisanje je stalo' }

/**
 * Mobilni studio (< 820 px): tanka crta napretka, tekst poglavlja u Literati, oznake kao brojevi bilježaka,
 * jedna rečenica o stanju i dva gumba. Ista sesija i iste odluke kao stolni studio; ništa ne ulazi u rukopis bez prihvata.
 */
export function MobileStudio(props: MobileStudioProps) {
  const { session, manuscript, decisionsElsewhere = false } = props
  const [screen, setScreen] = useState<'studio' | 'done'>('studio')
  const [changeOpen, setChangeOpen] = useState(false)
  const [viewId, setViewId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const chapterTasks = useMemo(() => session.tasks.filter(isChapterTask), [session.tasks])
  const defaultTask = chapterTasks.find((task) => task.id === session.activeTaskId)
    ?? [...chapterTasks].reverse().find((task) => session.chapters[task.id]?.text)
    ?? chapterTasks[0]
  const viewTask = chapterTasks.find((task) => task.id === viewId) ?? defaultTask
  const chapter = viewTask ? session.chapters[viewTask.id] : undefined
  const viewIndex = viewTask ? chapterTasks.findIndex((task) => task.id === viewTask.id) : -1
  const live = session.phase === 'running' || session.phase === 'pausing'
  const streaming = viewTask?.status === 'running'
  const progress = liveProgress(session)
  const planTask = session.tasks.find((task) => task.kind === 'plan')
  const planOpen = Boolean(planTask && planTask.status !== 'done' && session.plan)
  const canChangePlan = Boolean(props.onRevisePlan) && Boolean(session.plan) && !session.plan?.streaming && Boolean(planTask && planTask.status === 'running') && !chapterTasks.some((task) => task.status !== 'pending')
  const nextPending = session.tasks.some((task) => task.status === 'pending' || task.status === 'error')
  const planToApprove = Boolean(props.planAwaitingApproval && props.onApprovePlan && session.plan?.plan && !session.plan.streaming && !session.plan.plan.approval)
  // Zadaci poglavlja postoje i prije pisanja, pa plan mora doći ispred praznog poglavlja: bez toga na mobitelu
  // nema ni plana ni gumba za odobrenje, a pisanje zauvijek čeka.
  const showPlan = planOpen && Boolean(session.plan?.plan) && (planToApprove || !chapterTasks.some((task) => session.chapters[task.id]?.text))
  // PLAN GATE kao na stolnom studiju: razlozi su vidljivi, a plan koji ne prolazi ne može se odobriti.
  const planGate = useMemo(() => planToApprove && session.plan?.plan ? evaluatePlanGate(session.plan.plan, manuscript.workType) : null, [planToApprove, session.plan, manuscript.workType])

  const evidenceNote = useMemo(() => session.plan?.plan && !session.plan.streaming ? planEvidenceNote(planEvidenceEstimate(session.plan.plan, manuscript.sources)) : null, [session.plan, manuscript.sources])

  const [seenActive, setSeenActive] = useState(session.activeTaskId)
  if (seenActive !== session.activeTaskId) {
    setSeenActive(session.activeTaskId)
    setViewId(null)
  }
  const [seenView, setSeenView] = useState(viewTask?.id)
  if (seenView !== viewTask?.id) {
    setSeenView(viewTask?.id)
    setEditing(false)
  }

  const changes = useStudioChanges({
    manuscript,
    session,
    signedIn: props.signedIn,
    editChapter: (taskId, text, notes) => props.onEdit?.(taskId, text, notes),
    revisePlan: props.onRevisePlan,
    canRevisePlan: canChangePlan,
    onNeedPass: props.onNeedPass,
  })

  const footnotes = useMemo(() => chapterFootnotes(chapter?.text ?? ''), [chapter?.text])
  const decide = !decisionsElsewhere && chapter && viewTask?.status === 'needs_decision' && chapter.decision === 'pending'
  const pendingAccept = undecidedChapterIds(session).length

  if (screen === 'done') {
    return (
      <MobileFinished
        session={session}
        manuscript={manuscript}
        title={props.title}
        onBack={() => setScreen('studio')}
        onShow={(taskId) => { setViewId(taskId); setScreen('studio') }}
        lektaHref={props.lektaHref}
        onExportDocx={props.onExportDocx}
        onPrepareDefense={props.onPrepareDefense}
        onAcceptAll={!decisionsElsewhere && session.phase === 'completed' ? props.onAcceptAll : undefined}
        acceptBusy={props.acceptBusy}
      />
    )
  }

  const jump = (delta: number) => {
    const next = chapterTasks[viewIndex + delta]
    if (next) setViewId(next.id)
  }
  const label = showPlan
    ? `Plan rada · ${planToApprove ? 'čeka tvoje odobrenje' : 'nastaje'}`
    : viewTask
    ? `Poglavlje ${viewIndex + 1} od ${chapterTasks.length} · ${stateLabel(session, viewTask.status)}`
    : planOpen ? 'Plan rada · nastaje' : 'Rad uživo · spremno'

  return (
    <section className="pis-mst" data-phase={session.phase} data-reduced-motion={props.reducedMotion || undefined} aria-label="Rad uživo">
      <div className="pis-mst-head">
        <div className="pis-mst-title">
          <span>{props.title}</span>
          {session.phase === 'running' && props.onPause && <button type="button" className="pis-mst-pause" onClick={props.onPause}>Pauza</button>}
          {(session.phase === 'paused' || session.phase === 'stopped' || session.phase === 'failed') && nextPending && session.error?.kind !== 'policy' && props.onResume && <button type="button" className="pis-mst-pause" onClick={props.onResume}>Nastavi</button>}
        </div>
        <div className="pis-mst-progress" role="progressbar" aria-label="Napredak izrade" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-valuetext={`${progress.done} od ${progress.total} koraka gotovo`}>
          {session.tasks.map((task) => <span key={task.id} data-state={task.status === 'done' ? 'done' : task.id === session.activeTaskId && live ? 'active' : 'pending'}><i /></span>)}
        </div>
        <div className="pis-mst-meta">
          <span className="pis-mp-label">{label}</span>
          {props.onClose && <button type="button" className="pis-mst-close" onClick={props.onClose}>Zatvori</button>}
        </div>
      </div>

      <div className="pis-mst-body" tabIndex={0} aria-label="Dokument koji nastaje">
        {chapter && viewTask && !showPlan ? (
          <article aria-labelledby="pis-mst-chapter">
            <h2 id="pis-mst-chapter" className="pis-mst-h">{chapter.title}</h2>
            {editing ? (
              <div className="pis-mst-edit">
                <label className="k-visually-hidden" htmlFor="pis-mst-edit">Uredi tekst poglavlja {chapter.title}</label>
                <textarea id="pis-mst-edit" value={draft} rows={12} onChange={(event) => setDraft(event.target.value)} />
                <div className="pis-mst-links">
                  <button type="button" onClick={() => { props.onEdit?.(viewTask.id, draft); setEditing(false) }}>Spremi izmjene</button>
                  <button type="button" onClick={() => setEditing(false)}>Odustani</button>
                </div>
              </div>
            ) : footnotes.paragraphs.length > 0 ? (
              footnotes.paragraphs.map((segments, index) => (
                <p className="pis-mst-p" key={index}>
                  {segments.map((segment, segmentIndex) => segment.note !== undefined
                    ? <sup key={segmentIndex} className="pis-mst-fn" aria-label={`bilješka ${segment.note}`}>{segment.note}</sup>
                    : segment.text)}
                  {streaming && index === footnotes.paragraphs.length - 1 && <span className="pis-mst-caret" data-live-caret aria-hidden="true" />}
                </p>
              ))
            ) : streaming ? (
              <p className="pis-mst-p"><span className="pis-mst-caret" data-live-caret aria-hidden="true" /></p>
            ) : viewTask.status === 'error' ? (
              <p className="pis-mst-p pis-mst-muted">{viewTask.error || 'Poglavlje nije napisano.'}</p>
            ) : (
              <p className="pis-mst-p pis-mst-muted">Ovo poglavlje još čeka pisanje.</p>
            )}
            {chapter.text && chapter.policyNotice && <p className="pis-mst-note" role="note">{chapter.policyNotice}</p>}
            {chapter.text && !editing && <ChapterChecks checks={chapter.checks} stale={chapter.checksStale} className="pis-mst-note" />}
            {chapter.text && !editing && <ChapterNotes notes={chapter.notes} className="pis-mst-note" />}
            {chapter.text && !editing && <p className="pis-mst-count">{wordCount(chapter.text)} riječi{chapter.edited ? ' · uređeno' : ''}{chapter.decision === 'pending' && viewTask.status !== 'running' && !decisionsElsewhere ? ' · prijedlog, još nije u rukopisu' : chapter.decision === 'accepted' ? ' · u rukopisu' : ''}</p>}
          </article>
        ) : showPlan && session.plan?.plan ? (
          <div>
            <h2 className="pis-mst-h">Plan rada</h2>
            {session.plan.plan.thesis && <p className="pis-mst-p"><em>Teza.</em> {session.plan.plan.thesis}</p>}
            <ol className="pis-mp-toc">
              {session.plan.plan.chapters.map((item, index) => (
                <li key={`${index}-${item.title}`}><span className="pis-mp-n">{index + 1}</span><span className="pis-mp-chapter">{item.title}</span><span className="pis-mp-leader" aria-hidden="true" /><span className="pis-mp-pages">{item.pages > 0 && item.role !== 'literatura' ? `${item.pages} str.` : ''}</span></li>
              ))}
            </ol>
            {session.plan.plan.research && <ResearchKindControl className="pis-mst-p" research={session.plan.plan.research} sources={props.manuscript?.sources} meta={props.manuscript?.meta} onAddData={props.onAddData} canChange={planToApprove} onChange={props.onChangeResearchKind} />}
            {planToApprove && evidenceNote && <p className="pis-mst-note" data-testid="procjena-gradje">{evidenceNote}</p>}
            {planGate && !planGate.passed && (
              <div className="pis-mst-note" role="alert">
                <p><strong>Plan još ne može biti odobren.</strong> Promijeni ga tako da riješiš ovo:</p>
                <ul aria-label="Razlozi provjere plana">{planGate.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              </div>
            )}
            {planToApprove && (
              <div className="pis-mst-links">
                <button type="button" className="is-strong" disabled={!planGate?.passed} onClick={() => { props.onApprovePlan?.() }}>Odobri plan i počni pisati</button>
              </div>
            )}
          </div>
        ) : (
          <p className="pis-mst-p pis-mst-muted">Poglavlja se pojavljuju ovdje čim počne pisanje.</p>
        )}
        {chapter && !showPlan && !editing && <CitationPanel chapter={chapter} />}
        {(planToApprove || session.tasks.some((task) => task.kind === 'sources' && (task.status === 'running' || task.status === 'error'))) && <FoundSourcesPanel manuscript={manuscript} variant="studio" />}
      </div>

      <div className="pis-mst-foot">
        {footnotes.notes.length > 0 && !editing && (
          <>
            <div className="pis-mst-notes-rule" aria-hidden="true" />
            <ol className="pis-mst-notes" aria-label="Bilješke uz tekst">
              {footnotes.notes.map((note, index) => <li key={index}><sup className="pis-mst-fn">{index + 1}</sup> {note}</li>)}
            </ol>
          </>
        )}
        {session.error && <p className="pis-mst-error" role="alert"><strong>{ERROR_TITLE[session.error.kind] ?? ERROR_TITLE.generic}.</strong> {session.error.message}{session.error.kind === 'billing' && props.onNeedPass && <> <button type="button" onClick={props.onNeedPass}>Otvori Pass</button></>}</p>}
        <p className="pis-mst-status" role="status" aria-live="polite">{props.headline}</p>
        <div className="pis-mst-links">
          {!showPlan && chapterTasks.length > 1 && <button type="button" onClick={() => jump(-1)} disabled={viewIndex <= 0}>Prethodno</button>}
          {!showPlan && chapterTasks.length > 1 && <button type="button" onClick={() => jump(1)} disabled={viewIndex < 0 || viewIndex >= chapterTasks.length - 1}>Sljedeće</button>}
          {viewTask && changes.canRevert(viewTask.id) && !changes.busy && <button type="button" onClick={() => changes.revert(viewTask.id)}>Vrati prethodnu verziju</button>}
        </div>
        {decide && !editing && viewTask && (
          <div className="pis-mst-links pis-mst-decide" role="group" aria-label={`Odluka za poglavlje ${chapter.title}`}>
            <button type="button" className="is-strong" disabled={props.acceptBusy} onClick={() => props.onAccept?.(viewTask.id)}>Prihvati u rukopis</button>
            <button type="button" onClick={() => { setDraft(chapter.text); setEditing(true) }}>Uredi</button>
            <button type="button" onClick={() => props.onReject?.(viewTask.id)}>Odbaci</button>
          </div>
        )}
        <div className="pis-mst-actions">
          <button type="button" className="pis-m-ghost" onClick={() => setChangeOpen(true)}>Promijeni</button>
          <button type="button" className="pis-mst-primary" onClick={() => setScreen('done')} aria-label={pendingAccept > 0 && !decisionsElsewhere ? `Cijeli rad, ${pendingAccept} čeka odluku` : 'Cijeli rad'}>Cijeli rad</button>
        </div>
      </div>

      {changeOpen && (
        <ChangeDialog
          taskId={viewTask?.id ?? null}
          chapterTitle={chapter?.title}
          canChangePlan={canChangePlan}
          busy={changes.busy}
          progress={changes.progress}
          onApply={(request) => changes.apply(request)}
          onCancel={changes.cancel}
          onClose={() => setChangeOpen(false)}
        />
      )}
    </section>
  )
}
