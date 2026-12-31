'use client'

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { evaluatePlanGate } from '../../../../lib/academic/plan-gate'
import { isChapterTask, liveProgress, undecidedChapterIds, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { createManuscript } from '../../../../lib/manuscript/model'
import type { ManuscriptV1, TiptapNode } from '../../../../lib/manuscript/types'
import { FoundSourcesPanel } from '../sources/found-sources-panel'
import { ChangeDialog } from './change-dialog'
import './faculty-fonts.css'
import './live-writing.css'
import { StudioComposer } from './studio-composer'
import { ChapterView, StatementCard } from './studio-chapter'
import { AgentMark, StudioIcon } from './studio-icons'
import { activeReason, AGENT_NAME, agentsHeadline, authorPlaces, leadAgent, openPlaces, plural, repairingTask, studioAgents, studioFeed, studioSteps } from './studio-model'
import { PlanCard } from './studio-plan'
import { AuditCard } from './studio-reviews'
import { summarizeFinished } from './studio-stats'
import { useAutoFollow } from './use-auto-follow'
import { useCompact } from './use-compact'
import { cssLineHeight, fontStack, ptToPx, useDocumentFormat } from './use-document-format'
import { usePrefersReducedMotion } from './use-reduced-motion'
import { useStudioChanges } from './use-studio-changes'
import { WorkOverview, type OverviewTab } from './work-overview'

// Stranice povlače uređivač i pravila Word izvoza, pa se učitavaju tek kad ih student otvori.
const WholeWork = lazy(() => import('./whole-work').then((module) => ({ default: module.WholeWork })))
const PageCounter = lazy(() => import('./whole-work').then((module) => ({ default: module.PageCounter })))

/** Proracun AI pisanja iz zadnjeg odgovora posluzitelja (Lekta 0219). */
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
  /** Rukopis: izgled iz profila fakulteta, izvori, izmjene i "Cijeli rad". Bez njega studio samo prikazuje sesiju. */
  manuscript?: ManuscriptV1
  signedIn?: boolean
  onNeedPass?: () => void
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  /** Otvara "Imaš li podatke?" dok plan čeka odobrenje. */
  onAddData?: () => void
  /** Vraća rečenicu kakva je bila prije popravka izvora. */
  onUndoRepair?: (taskId: string, repairId: string) => void
  /** Uređivanje prihvaćenog teksta u "Cijelom radu"; bez nje se prihvaćeni tekst ondje samo čita. */
  onEditSection?: (sectionId: string, content: TiptapNode) => void
  /** Vraćanje spremljene verzije rukopisa (domaćin prije toga sprema trenutni tekst). */
  onRestoreVersion?: (versionId: string) => void
  onApplyWordReturn?: (next: ManuscriptV1) => void | boolean | Promise<boolean>
}

/** Jedna rečenica o tome što se događa; stoji u traci stanja u oba rasporeda. */
export function liveHeadline(session: LiveSession, decisionsElsewhere = false): string {
  const active = session.tasks.find((task) => task.id === session.activeTaskId)
  const chapterTasks = session.tasks.filter(isChapterTask)
  const checking = chapterTasks.find((task) => session.chapters[task.id]?.citations?.status === 'running')
  const repairing = repairingTask(session)
  const needsAttention = session.tasks.find((task) => task.status === 'needs_decision' || task.status === 'error')
  const undecided = undecidedChapterIds(session)
  return active?.activity || (checking ? `Provjeravam citate: ${checking.title}…` : repairing ? `Popravljam izvore: ${repairing.title}…` : '') || (session.phase === 'pausing' ? 'Pauziram nakon ovog poglavlja…' : session.phase === 'paused' ? 'Pauzirano. Nastavi kad budeš spreman.' : session.phase === 'stopped' ? 'Zaustavljeno. Što je stiglo ostaje ovdje na pregledu.' : session.phase === 'completed' ? (decisionsElsewhere ? 'Sve je napisano.' : undecided.length ? 'Sve je napisano. Pročitaj i odluči.' : 'Sve je odlučeno.') : needsAttention?.status === 'error' ? 'Zastoj. Pogledaj detalje.' : 'Spremno.')
}

/** Rukopis za kuku izmjena kad ga domaćin nije dao; izmjene su tada isključene, pa se nikad ne šalje. */
const NO_MANUSCRIPT = createManuscript({ projectId: '', workType: 'z', now: '1970-01-01T00:00:00.000Z' })
const ERROR_TITLE: Record<string, string> = { billing: 'Treba Pass', auth: 'Treba prijava', budget: 'AI proračun Passa je iskorišten', limit: 'Limit je dosegnut', policy: 'Fakultet ne dopušta AI tekst', generic: 'Pisanje je stalo' }

/** Radni stol: tamno zaglavlje s koracima, rad kao list u fontu fakulteta, agenti u tekstu i traka s onim tko upravo radi. */
export function LiveWritingStudio(props: LiveWritingStudioProps) {
  const { session, variant = 'inline', decisionsElsewhere = false, manuscript } = props
  const rootRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const compact = useCompact(rootRef)
  const systemReduced = usePrefersReducedMotion()
  const reduced = props.reducedMotion ?? systemReduced
  const format = useDocumentFormat(manuscript)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [overview, setOverview] = useState<{ tab: OverviewTab; sourceId: string | null } | null>(null)
  const [wholeOpen, setWholeOpen] = useState(false)
  const [changing, setChanging] = useState<{ taskId: string | null } | null>(null)
  const [feedOpen, setFeedOpen] = useState(false)
  const [quotaOpen, setQuotaOpen] = useState(false)
  const [finishHidden, setFinishHidden] = useState(false)
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set())
  const [notesShown, setNotesShown] = useState(true)
  const [zoom, setZoom] = useState(1)
  /** Broj stranica iz istog rasporeda kao "Cijeli rad"; null dok nije izračunat. */
  const [pageCount, setPageCount] = useState<number | null>(null)
  const [messages, setMessages] = useState<Array<{ id: number; after: number; from: 'student' | 'katedra'; text: string }>>([])

  const active = session.tasks.find((task) => task.id === session.activeTaskId)
  const follow = useAutoFollow(scrollRef, `${active ? session.chapters[active.id]?.text.length ?? 0 : 0}:${session.activeTaskId}`, reduced, compact ? 0.55 : 0.72)
  const progress = liveProgress(session)
  const undecided = undecidedChapterIds(session)
  const planTask = session.tasks.find((task) => task.kind === 'plan')
  // Autopilot: the outline is replaced once the plan is applied, so the old placeholders stay hidden until then.
  const planOpen = Boolean(planTask && planTask.status !== 'done' && session.plan)
  const chapterTasks = useMemo(() => planOpen ? [] : session.tasks.filter(isChapterTask), [session.tasks, planOpen])
  const chapterStarted = chapterTasks.some((task) => task.status !== 'pending')
  const shown = chapterTasks.filter((task) => session.chapters[task.id]?.text || task.status !== 'pending')
  const waiting = chapterTasks.length - shown.length
  const live = session.phase === 'running' || session.phase === 'pausing'
  const headline = liveHeadline(session, decisionsElsewhere)
  const nextPending = session.tasks.some((task) => task.status === 'pending' || task.status === 'error')
  const canResume = (session.phase === 'paused' || session.phase === 'stopped' || session.phase === 'failed') && nextPending && session.error?.kind !== 'policy' && Boolean(props.onResume)
  const plan = session.plan?.plan ?? null
  const planToApprove = Boolean(props.planAwaitingApproval && props.onApprovePlan && plan && !session.plan?.streaming && !plan.approval)
  const canRevisePlan = Boolean(props.onRevisePlan && session.plan && !session.plan.streaming && planTask?.status === 'running' && !chapterStarted)
  const planBlocks = useMemo(() => planToApprove && plan && manuscript ? evaluatePlanGate(plan, manuscript.workType).reasons : [], [planToApprove, plan, manuscript])
  const sourcesOpen = planToApprove || session.tasks.some((task) => task.kind === 'sources' && (task.status === 'running' || task.status === 'error'))

  const steps = studioSteps(session)
  const agents = studioAgents(session, planToApprove)
  const lead = leadAgent(agents)
  const others = agents.filter((agent) => agent.state === 'running' && agent !== lead)
  const reason = activeReason(session)
  const feed = studioFeed(session)
  const summary = useMemo(() => manuscript ? summarizeFinished(session, manuscript) : null, [session, manuscript])
  const finished = session.phase === 'completed' && !decisionsElsewhere && Boolean(summary && summary.words > 0)
  const finishCard = finished && !finishHidden && !editingId
  const open = openPlaces(session).length
  const waitsForYou = decisionsElsewhere ? 0 : undecided.length + authorPlaces(session).length
  const acceptAll = !decisionsElsewhere && session.phase === 'completed' && undecided.length > 1 ? props.onAcceptAll : undefined
  const words = summary?.words ?? 0
  const wholeBlocked = live ? 'Cijeli rad, kad pisanje završi' : words === 0 ? 'Cijeli rad, kad bude teksta' : null
  const openWhole = manuscript && !decisionsElsewhere ? () => { setOverview(null); setWholeOpen(true) } : undefined
  const budget = budgetNote(props.budget)
  const percent = budget && props.budget ? Math.max(0, Math.min(100, Math.floor((props.budget.remaining / props.budget.total) * 100))) : null

  const changes = useStudioChanges({
    manuscript: manuscript ?? NO_MANUSCRIPT,
    session,
    signedIn: Boolean(props.signedIn),
    editChapter: (taskId, text, notes) => props.onEdit?.(taskId, text, notes),
    revisePlan: props.onRevisePlan,
    canRevisePlan,
    onNeedPass: props.onNeedPass,
  })
  const canChange = Boolean(manuscript && props.onEdit && props.signedIn && !decisionsElsewhere)
  const targetTask = [...chapterTasks].reverse().find((task) => task.status === 'needs_decision' && session.chapters[task.id]?.decision === 'pending' && session.chapters[task.id]?.text.trim())
  const target = !canChange ? null : canRevisePlan ? 'plan rada' : targetTask ? session.chapters[targetTask.id].title : null
  const send = async (text: string) => {
    const after = feed.length
    setMessages((list) => [...list, { id: list.length, after, from: 'student', text }])
    const outcome = await changes.apply(canRevisePlan ? { scope: 'plan', selected: [], note: text, taskId: null } : { scope: 'chapter', selected: [], note: text, taskId: targetTask?.id ?? null })
    setMessages((list) => [...list, { id: list.length, after, from: 'katedra', text: outcome.message }])
    if (compact) setFeedOpen(true)
    return outcome
  }

  // Nova odluka ili odgovor ostaje na vidiku, kao u razgovoru.
  const feedSize = feed.length + messages.length
  useEffect(() => { const log = rootRef.current?.querySelector('.lws-log, .lws-dock-feed'); if (log) log.scrollTop = log.scrollHeight }, [feedSize, feedOpen])

  const jumpTo = (taskId: string, match?: string) => {
    follow.pause()
    setOverview(null)
    const doc = scrollRef.current?.ownerDocument
    const element = doc?.getElementById(`lws-chapter-${taskId}`) ?? doc?.getElementById(`lws-card-${taskId}`)
    const needle = match?.toLocaleLowerCase('hr-HR')
    const paragraph = needle ? Array.from(element?.querySelectorAll('[data-paragraph], td, figcaption') ?? []).find((item) => item.textContent?.toLocaleLowerCase('hr-HR').includes(needle)) : undefined
    const place = paragraph ?? element
    place?.scrollIntoView?.({ block: paragraph ? 'center' : 'start', behavior: reduced ? 'auto' : 'smooth' })
  }
  const docFormat = format.format
  const dismiss = (id: string) => setDismissed((current) => new Set([...current, id]))
  const prose = { sources: manuscript?.sources ?? [], display: { style: manuscript?.meta.displayStyle, rule: docFormat.displayRule }, onOpenSource: manuscript ? (sourceId: string) => setOverview({ tab: 'izvori', sourceId }) : undefined }

  const feedList = (
    <ul className="lws-feed" aria-label="Razgovor i odluke">
      {[...feed.map((entry, index) => ({ key: entry.id, order: index, from: entry.from, text: entry.text })), ...messages.map((item) => ({ key: `m${item.id}`, order: item.after - 0.5 + item.id / 1000, from: item.from, text: item.text }))]
        .sort((a, b) => a.order - b.order)
        .map((entry) => <li key={entry.key} data-from={entry.from}>{entry.from !== 'student' && <small>{entry.from === 'katedra' ? 'Katedra' : AGENT_NAME[entry.from]}</small>}{entry.text}</li>)}
      {!feed.length && !messages.length && <li className="lws-meta">Ovdje se bilježi što je koji agent odlučio.</li>}
    </ul>
  )
  const controls = (icon: boolean) => (
    <>
      {session.phase === 'running' && props.onPause && <button type="button" className={icon ? 'lws-round' : 'lws-btn is-quiet'} aria-label={icon ? 'Pauziraj' : undefined} onClick={props.onPause}>{icon ? <StudioIcon name="pause" /> : 'Pauziraj'}</button>}
      {session.phase === 'pausing' && <button type="button" className={icon ? 'lws-round' : 'lws-btn is-quiet'} disabled aria-label={icon ? 'Pauziram nakon poglavlja' : undefined}>{icon ? <StudioIcon name="pause" /> : 'Pauziram nakon poglavlja…'}</button>}
      {canResume && <button type="button" className={icon ? 'lws-round is-primary' : 'lws-btn is-primary'} aria-label={icon ? 'Nastavi pisanje' : undefined} onClick={props.onResume}>{icon ? <StudioIcon name="play" /> : 'Nastavi pisanje'}</button>}
    </>
  )
  const stop = live && props.onStop && <button type="button" className="lws-btn is-quiet" onClick={props.onStop}>Zaustavi</button>
  const composer = canChange && <StudioComposer target={target} busy={changes.busy} progress={changes.progress} onSend={send} onCancel={changes.cancel} />
  const finish = finishCard && summary && (
    <section className="lws-finish" aria-label="Rad je napisan">
      <button type="button" className="lws-dismiss" aria-label="Makni karticu" onClick={() => setFinishHidden(true)}><StudioIcon name="close" /></button>
      <p><strong>Rad je napisan.</strong> {undecided.length ? `${undecided.length} ${plural(undecided.length, 'poglavlje čeka', 'poglavlja čekaju', 'poglavlja čeka')} tvoju odluku.` : 'Sve je odlučeno.'}</p>
      <dl><div><dd>{summary.words.toLocaleString('hr-HR')}</dd><dt>riječi</dt></div>{pageCount !== null && <div><dd>{pageCount}</dd><dt>{plural(pageCount, 'stranica', 'stranice', 'stranica')}</dt></div>}{open > 0 && <div><dd>{open}</dd><dt>{plural(open, 'otvoreno mjesto', 'otvorena mjesta', 'otvorenih mjesta')}</dt></div>}</dl>
      <div className="lws-actions">
        {openWhole && <button type="button" className="lws-btn is-primary" onClick={openWhole}>Otvori cijeli rad</button>}
        <button type="button" className="lws-btn" onClick={() => setOverview({ tab: 'provjera', sourceId: null })}>Provjera</button>
        {acceptAll && <button type="button" className="lws-btn" disabled={props.acceptBusy} onClick={acceptAll}>Prihvati sve ({undecided.length})</button>}
      </div>
    </section>
  )
  const status = <span role="status" aria-live="polite">{headline}</span>

  const style = {
    '--doc-font': fontStack(docFormat.font.value),
    '--doc-size': `${ptToPx(docFormat.size.value) * (compact ? 1.125 : 1) * zoom}px`,
    '--doc-line': cssLineHeight(docFormat.lineSpacing.value),
    '--doc-after': `${ptToPx(docFormat.paragraphAfterPt.value)}px`,
    '--doc-align': docFormat.justified.value && !compact ? 'justify' : 'left',
  } as CSSProperties

  return (
    <section ref={rootRef} className="lws" data-variant={variant} data-compact={compact || undefined} data-editing={editingId ? '' : undefined} data-reduced-motion={reduced || undefined} data-phase={session.phase} aria-label={props.heading || 'Rad uživo'} style={style}>
      <header className="lws-top">
        <b className="lws-mark" aria-hidden="true">K</b>
        <h2>{manuscript?.title || props.subheading || props.heading || 'Rad uživo'}</h2>
        {percent !== null && <button type="button" className="lws-quota" aria-expanded={quotaOpen} aria-label={`AI proračun paketa: preostalo ${percent} %`} onClick={() => setQuotaOpen((value) => !value)} style={{ '--quota': `${percent}%` } as CSSProperties}><i aria-hidden="true" />AI {percent} %</button>}
        <button type="button" className="lws-top-btn is-icon" aria-label={waitsForYou ? `Pregled rada, čeka te ${waitsForYou}` : 'Pregled rada'} onClick={() => setOverview({ tab: 'sadrzaj', sourceId: null })}><StudioIcon name="menu" />{waitsForYou > 0 && <em aria-hidden="true">{waitsForYou}</em>}</button>
        {props.onClose && <button type="button" className="lws-top-btn is-icon" aria-label={variant === 'overlay' ? 'Zatvori' : 'Sakrij'} onClick={props.onClose}><StudioIcon name="close" /></button>}
        {quotaOpen && budget && <div className="lws-quota-card" data-testid="lws-budget"><p><strong>{budget}</strong></p><p>Troši se kad piše ili mijenja AI. Vlastito uređivanje, prihvaćanje i odbijanje su besplatni.</p></div>}
      </header>
      <div className="k-visually-hidden" role="progressbar" aria-label="Napredak izrade" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-valuetext={`${progress.done} od ${progress.total} koraka gotovo`} />
      <ol className="lws-steps" aria-label="Tijek izrade" style={{ '--steps': steps.length } as CSSProperties}>
        {steps.map((step) => <li key={step.key} data-state={step.state} aria-current={step.current ? 'step' : undefined} style={{ '--ratio': step.state === 'done' ? 1 : Math.max(step.current && live ? 0.08 : 0, step.ratio) } as CSSProperties}>{step.label}<span className="k-visually-hidden">{step.state === 'done' ? ', gotovo' : step.state === 'stuck' ? ', zastoj' : step.state === 'active' ? ', u tijeku' : ''}</span></li>)}
      </ol>

      <div className="lws-body">
        {!compact && (
          <aside className="lws-rail" aria-label="Agenti i razgovor">
            <div className="lws-agents">
              <h3>{agentsHeadline(agents, session)}</h3>
              <ul aria-label="Agenti">{agents.map((agent) => <li key={agent.key} data-state={agent.state}><AgentMark agent={agent.key} state={agent.state} /><span><strong>{agent.name}</strong>{agent.line}</span></li>)}</ul>
            </div>
            <div className="lws-log" tabIndex={0} role="region" aria-label="Tijek rada">{feedList}</div>
            {finish || composer}
          </aside>
        )}

        <div className="lws-stage">
          {!compact && (
            <div className="lws-bar">
              <p>{status}</p>
              {controls(false)}
              {stop}
              {openWhole && <button type="button" className="lws-btn" disabled={wholeBlocked !== null} title={wholeBlocked ?? undefined} onClick={openWhole}>Otvori cijeli rad</button>}
              {words > 0 && <span className="lws-words">{words.toLocaleString('hr-HR')} riječi</span>}
            </div>
          )}
          {session.error && <div className="lws-banner" role="alert" data-kind={session.error.kind}><strong>{ERROR_TITLE[session.error.kind] ?? ERROR_TITLE.generic}</strong><span>{session.error.message}</span>{(session.error.kind === 'billing' || session.error.kind === 'budget') && props.onNeedPass && <button type="button" className="lws-btn" onClick={props.onNeedPass}>Otvori Pass</button>}</div>}
          <div className="lws-scroll" ref={scrollRef} tabIndex={0} aria-label="Dokument koji nastaje">
            <div className="lws-page">
              {!chapterStarted && session.assumptions && session.assumptions.length > 0 && !dismissed.has('assumptions') && (
                <aside className="lws-assumptions" aria-label="Pretpostavke">
                  <button type="button" className="lws-dismiss" aria-label="Makni pretpostavke" onClick={() => dismiss('assumptions')}><StudioIcon name="close" /></button>
                  <h3>Pretpostavke</h3>
                  <ul>{session.assumptions.map((item) => <li key={item}>{item}</li>)}</ul>
                </aside>
              )}
              {!chapterStarted && plan && <PlanCard plan={plan} sources={manuscript?.sources} meta={manuscript?.meta} onAddData={props.onAddData} streaming={Boolean(session.plan?.streaming)} compact={false} canRevise={canRevisePlan} onRevise={props.onRevisePlan} workType={manuscript?.workType} awaiting={Boolean(props.planAwaitingApproval)} onApprove={props.onApprovePlan} onChangeResearchKind={props.onChangeResearchKind} approveElsewhere={compact && planToApprove} />}
              {manuscript && sourcesOpen && <FoundSourcesPanel manuscript={manuscript} variant="studio" />}
              {shown.length === 0 && !plan && <div className="lws-empty">{lead && lead.state === 'running' ? <><AgentMark agent={lead.key} state="running" /><p><strong>{lead.name}</strong>{lead.line}</p></> : <p>Poglavlja se pojavljuju ovdje čim počne pisanje.</p>}</div>}
              {shown.map((task) => {
                const chapter = session.chapters[task.id]
                if (!chapter) return null
                return <ChapterView key={task.id} task={task} chapter={chapter} session={session} interactive={!decisionsElsewhere} busy={props.acceptBusy}
                  editing={editingId === task.id} setEditing={(value) => setEditingId(value ? task.id : null)} showNotes={notesShown} dismissed={dismissed} onDismiss={dismiss} context={prose}
                  font={docFormat.font.value} uppercase={docFormat.chapterTitlesUppercase.value}
                  actions={{
                    onAccept: () => props.onAccept?.(task.id), onReject: () => props.onReject?.(task.id), onEdit: (text) => props.onEdit?.(task.id, text),
                    onRetry: props.onRetry ? () => props.onRetry?.(task.id) : undefined,
                    onChange: canChange && !changes.busy ? () => setChanging({ taskId: task.id }) : undefined,
                    onRevert: changes.canRevert(task.id) && !changes.busy ? () => changes.revert(task.id) : undefined,
                  }} />
              })}
              {chapterStarted && waiting > 0 && <p className="lws-next">Slijedi: {chapterTasks.find((task) => !shown.includes(task))?.title}{waiting > 1 ? ` i još ${waiting - 1}` : ''}</p>}
              <StatementCard session={session} manuscript={manuscript} context={prose} font={docFormat.font.value} />
              <AuditCard session={session} lektaHref={props.lektaHref} onRestore={decisionsElsewhere || !props.onEdit ? undefined : (taskId, text) => props.onEdit?.(taskId, text)} />
              {props.footerNote && <div className="lws-foot-note">{props.footerNote}</div>}
              {!finishCard && acceptAll && (
                <div className="lws-accept-all">
                  <p>Pročitao si poglavlja. Prihvaćeno ulazi u rukopis kao nacrt, a prije toga se sprema verzija za povratak.</p>
                  <button type="button" className="lws-btn is-primary" disabled={props.acceptBusy} onClick={acceptAll}>Prihvati sve ({undecided.length})</button>
                </div>
              )}
            </div>
          </div>
          {live && !follow.following && <button type="button" className="lws-follow" onClick={follow.resume}>Prati pisanje</button>}
        </div>

        {compact && !editingId && (
          <div className="lws-dock">
            {feedOpen && !planToApprove && !finishCard && <div className="lws-dock-feed">{feedList}{stop}</div>}
            {planToApprove ? (
              <div className="lws-approve">
                {planBlocks.length
                  ? <p><strong>Plan se još ne može odobriti.</strong> {planBlocks[0].charAt(0).toLocaleUpperCase('hr-HR') + planBlocks[0].slice(1)}{planBlocks.length > 1 ? ` (i još ${planBlocks.length - 1})` : ''}</p>
                  : <p>Ništa se ne piše dok ne odobriš plan.</p>}
                {planBlocks.length > 0 && <button type="button" className="lws-btn is-wide" onClick={() => jumpTo('plan')}>Pokaži plan i razloge</button>}
                <button type="button" className="lws-btn is-primary is-wide" disabled={planBlocks.length > 0} onClick={() => { props.onApprovePlan?.() }}>Odobri plan i počni pisati</button>
              </div>
            ) : finish}
            {planToApprove || finishCard ? <p className="k-visually-hidden">{status}</p> : <div className="lws-now">
              {lead && <button type="button" className="lws-now-toggle" aria-expanded={feedOpen} aria-label={feedOpen ? 'Sakrij tijek rada' : 'Prikaži tijek rada'} onClick={() => setFeedOpen((value) => !value)}><AgentMark agent={lead.key} state={lead.state} />{others.map((agent) => <AgentMark key={agent.key} agent={agent.key} state="running" />)}</button>}
              <p>{lead && <strong>{lead.name} </strong>}{status}{reason && live && <span className="lws-reason"> {reason}</span>}</p>
              {controls(true)}
              {finished && !finishCard && openWhole && <button type="button" className="lws-round" aria-label="Otvori cijeli rad" onClick={openWhole}><StudioIcon name="pages" /></button>}
            </div>}
            {!planToApprove && !finishCard && composer}
          </div>
        )}
      </div>

      {overview && (
        <WorkOverview session={session} manuscript={manuscript} format={format} tab={overview.tab} sourceId={overview.sourceId}
          onTab={(tab, sourceId = null) => setOverview({ tab, sourceId })} onClose={() => setOverview(null)} onJump={jumpTo}
          onOpenWhole={openWhole} wholeBlocked={wholeBlocked} showFoundSources={!sourcesOpen} zoom={zoom} onZoom={setZoom} notesShown={notesShown} onNotes={setNotesShown}
          lektaHref={props.lektaHref} onExportDocx={props.onExportDocx} onPrepareDefense={props.onPrepareDefense} onAcceptAll={acceptAll} acceptBusy={props.acceptBusy} onRestoreVersion={props.onRestoreVersion} onApplyWordReturn={props.onApplyWordReturn} onUndoRepair={decisionsElsewhere ? undefined : props.onUndoRepair} />
      )}
      {wholeOpen && manuscript && (
        <Suspense fallback={<div className="lws-whole" role="status"><p className="lws-meta">Slažem stranice…</p></div>}>
          <WholeWork session={session} manuscript={manuscript} format={format} compact={compact} acceptBusy={props.acceptBusy} onClose={() => setWholeOpen(false)}
            onAccept={props.onAccept} onEditProposal={props.onEdit ? (taskId, text) => props.onEdit?.(taskId, text) : undefined} onEditSection={props.onEditSection} onExportDocx={props.onExportDocx} />
        </Suspense>
      )}
      {finishCard && manuscript && format.ready && !wholeOpen && <Suspense fallback={null}><PageCounter session={session} manuscript={manuscript} format={format} onCount={setPageCount} /></Suspense>}
      {changing && (
        <ChangeDialog taskId={changing.taskId} chapterTitle={changing.taskId ? session.chapters[changing.taskId]?.title : undefined} canChangePlan={canRevisePlan} busy={changes.busy} progress={changes.progress}
          onApply={(request) => changes.apply(request)} onCancel={changes.cancel} onClose={() => setChanging(null)} />
      )}
    </section>
  )
}
