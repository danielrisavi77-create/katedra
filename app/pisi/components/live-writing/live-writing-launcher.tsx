'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { calculationOffered, dataQuestionNeeded, withStudentData } from '../../../../lib/academic/data-need'
import { studentResults, type StudentDataV1 } from '../../../../lib/empirical/data/student-data'
import type { ManuscriptV1, TiptapNode } from '../../../../lib/manuscript/types'
import { FocusTrap } from '../focus-trap'
import { StudentDataDialog } from '../student-data/student-data-dialog'
import { lektaUrl } from '../project-drawer'
import { LiveWritingStudio } from './live-writing-studio'
import { useChatLiveWriting, type LiveChapterAcceptance } from './use-chat-live-writing'

export type ChatLiveWriting = ReturnType<typeof useChatLiveWriting>

export interface LiveWritingLauncherViewProps {
  manuscript: ManuscriptV1
  /** Session owned above the view switch, so unaccepted proposals survive navigation inside the project. */
  live: ChatLiveWriting
  passActive: boolean
  /** Pass can be bought for this work type; otherwise the offer says it is coming soon. */
  passSellable?: boolean
  signedIn: boolean
  onOpenPass: () => void
  /** Raste kad roditelj traži da se radna ploča otvori (npr. nakon "Napiši cijeli rad" na mobilnom planu). */
  openRequest?: number
  /** Poziva se kad je zahtjev za otvaranje potrošen, da se kasniji remount ne otvori ponovno. */
  onOpenRequestHandled?: () => void
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  /** Sprema odgovor na "Imaš li podatke?" u rukopis; bez njega se pitanje ne postavlja. */
  onStudentData?: (data: StudentDataV1) => void
  /** Izmjena prihvaćenog teksta u "Cijelom radu". */
  onEditSection?: (sectionId: string, content: TiptapNode) => void
  onRestoreVersion?: (versionId: string) => void
  onApplyWordReturn?: (next: ManuscriptV1) => void | boolean | Promise<boolean>
}

export interface LiveWritingLauncherProps extends Omit<LiveWritingLauncherViewProps, 'live'> {
  onAccept: (items: LiveChapterAcceptance[]) => Promise<boolean>
  onLedgerChange?: () => void
  onApplyPlan?: (next: ManuscriptV1, baseline: ManuscriptV1) => Promise<boolean>
  onPolicyBlock?: Parameters<typeof useChatLiveWriting>[0]['onPolicyBlock']
}

/** Convenience wrapper that owns the session itself; the workspace uses the view with a lifted session instead. */
export function LiveWritingLauncher({ onAccept, onLedgerChange, onApplyPlan, onPolicyBlock, ...props }: LiveWritingLauncherProps) {
  const live = useChatLiveWriting({ manuscript: props.manuscript, signedIn: props.signedIn, onAccept, onNeedPass: props.onOpenPass, onLedgerChange, onApplyPlan, onPolicyBlock })
  return <LiveWritingLauncherView {...props} live={live} />
}

/** Entry point in the writing workspace: honest call to action for Pass holders, the Pass offer for everyone else. */
export function LiveWritingLauncherView({ manuscript, live, passActive, passSellable = true, signedIn, onOpenPass, openRequest = 0, onExportDocx, onPrepareDefense, onOpenRequestHandled, onStudentData, onEditSection, onRestoreVersion, onApplyWordReturn }: LiveWritingLauncherViewProps) {
  const [open, setOpen] = useState(false)
  /** Dijalog o podacima: 'start' nastavlja na pisanje, 'uredi' samo sprema. */
  const [asking, setAsking] = useState<'start' | 'uredi' | null>(null)
  const [pending, setPending] = useState<{ data: StudentDataV1; start: boolean } | null>(null)
  const [seenRequest, setSeenRequest] = useState(0)
  if (seenRequest !== openRequest) {
    setSeenRequest(openRequest)
    if (openRequest > 0) {
      setOpen(true)
      if (onStudentData && passActive && signedIn && !live.session.tasks.length && dataQuestionNeeded(manuscript)) setAsking('start')
    }
  }
  const handledRef = useRef(onOpenRequestHandled)
  useEffect(() => { handledRef.current = onOpenRequestHandled })
  useEffect(() => { if (openRequest > 0) handledRef.current?.() }, [openRequest])
  const { session } = live
  const started = session.tasks.length > 0
  const running = session.phase === 'running' || session.phase === 'pausing'
  const open_ = () => setOpen(true)
  const begin = () => {
    if (onStudentData && dataQuestionNeeded(manuscript)) { setAsking('start'); return }
    live.start(); open_()
  }
  // Pisanje kreće tek kad je odgovor u rukopisu: plan se gradi iz njega, a ne iz stanja prije spremanja.
  const saved = pending !== null && manuscript.meta.studentData?.at === pending.data.at
  const continueRef = useRef<() => void>(() => {})
  useEffect(() => {
    continueRef.current = () => {
      if (!pending) return
      setPending(null)
      if (pending.start) { live.start(); setOpen(true); return }
      if (!live.awaitingPlanApproval) return
      // Plan koji čeka odobrenje izgrađen je bez ovih podataka, pa se radi ponovno.
      const kind = withStudentData(manuscript, pending.data).meta.researchKind
      const built = session.plan?.plan?.research?.kind
      if (kind && built && kind !== built) live.changeResearchKind(kind)
      else live.revisePlan('Uskladi plan s podacima koje je student upravo dodao.')
    }
  })
  useEffect(() => { if (saved) continueRef.current() }, [saved])
  const saveData = (data: StudentDataV1) => { const start = asking === 'start'; setAsking(null); setPending({ data, start }); onStudentData?.(data) }
  const results = studentResults(manuscript.meta)
  const status = manuscript.meta.studentData?.status
  const dataLine = results ? `Podaci: N = ${results.n}, varijabli ${results.variables.length}.` : status === 'prikupit_cu' ? 'Podatke tek prikupljaš. Dodaj ih kad budu spremni.' : status === 'nemam' ? 'Rad bez vlastitih podataka.' : 'Imaš li podatke?'

  if (!passActive) {
    return (
      <section className="lws-cta" aria-labelledby="lws-cta-title">
        <p className="lws-cta-kicker">Pass</p>
        <h3 id="lws-cta-title">Pisanje uživo</h3>
        <p>Katedra piše poglavlje po poglavlje, a ti pratiš tekst kako nastaje i odlučuješ što ulazi u rukopis. Dostupno uz aktivan Pass.</p>
        {passSellable ? <button type="button" className="lws-btn" onClick={onOpenPass}>Pogledaj Pass</button> : <p className="lws-cta-note">Pass za ovu vrstu rada stiže uskoro.</p>}
      </section>
    )
  }

  return (
    <>
      <section className="lws-cta" aria-labelledby="lws-cta-title" data-running={running || undefined}>
        <p className="lws-cta-kicker">{running ? 'U tijeku' : 'Pass'}</p>
        <h3 id="lws-cta-title">{running ? 'Pišem rad uživo' : 'Napiši rad uživo'}</h3>
        {running ? (
          <p>{session.tasks.find((task) => task.id === session.activeTaskId)?.activity || 'Pisanje je u tijeku.'}</p>
        ) : started && session.phase !== 'completed' ? (
          <p>Pisanje je stalo. Ono što je stiglo čeka tvoju odluku.</p>
        ) : (
          <p>Gledaš kako poglavlja nastaju jedno za drugim. Tekst je prijedlog sve dok ga ne prihvatiš; ništa ne ulazi u rukopis bez tvoje odluke.</p>
        )}
        {!signedIn && <p className="lws-cta-note">Prijavi se za pisanje uživo.</p>}
        {signedIn && !started && live.available === 0 && <p className="lws-cta-note">Sva poglavlja već imaju tekst. Dodaj prazno poglavlje u outline pa pokreni ponovno.</p>}
        {signedIn && !running && live.serverAvailable && (
          <label className="lws-cta-note lws-server-opt">
            <input type="checkbox" checked={live.serverMode} onChange={(event) => live.setServerMode(event.target.checked)} />
            {' '}Piši na serveru i kad zatvorim karticu. Pristajem na privatnu privremenu pohranu teksta rada, najviše 72 sata, radi pisanja.
          </label>
        )}
        {onStudentData && !running && (status || dataQuestionNeeded(manuscript)) && <p className="lws-cta-note" data-testid="podaci-stanje">{dataLine} <button type="button" className="pod-link" onClick={() => setAsking('uredi')}>{results ? 'Pregledaj ili zamijeni' : status === 'prikupit_cu' ? 'Dodaj podatke' : status ? 'Promijeni' : 'Odgovori'}</button></p>}
        <div className="lws-cta-actions">
          {started ? (
            <button type="button" className="lws-btn is-primary" onClick={open_}>Otvori radnu ploču</button>
          ) : (
            <button type="button" className="lws-btn is-primary" disabled={!signedIn || live.available === 0} onClick={begin}>
              Napiši rad uživo{live.available ? ` (${live.available} ${live.available === 1 ? 'poglavlje' : 'poglavlja'})` : ''}
            </button>
          )}
          {started && !running && session.phase === 'completed' && <button type="button" className="lws-btn is-quiet" onClick={begin} disabled={live.available === 0}>Počni ispočetka</button>}
        </div>
      </section>
      {open && started && typeof document !== 'undefined' && createPortal(
        <FocusTrap onEscape={() => { if (!asking) setOpen(false) }}>
          <LiveWritingStudio
            variant="overlay"
            session={session}
            budget={live.budget}
            heading="Pišem rad uživo"
            subheading={manuscript.title || 'Rad bez naslova'}
            onPause={live.pause}
            onResume={live.resume}
            onStop={live.stop}
            onClose={() => setOpen(false)}
            onAccept={(id) => void live.accept(id)}
            onReject={live.reject}
            onEdit={live.edit}
            onUndoRepair={live.undoRepair}
            onAcceptAll={() => void live.acceptAll()}
            onRetry={live.retry}
            onRevisePlan={live.revisePlan}
            onApprovePlan={live.approvePlan}
            onChangeResearchKind={live.changeResearchKind}
            planAwaitingApproval={live.awaitingPlanApproval}
            lektaHref={lektaUrl(manuscript)}
            acceptBusy={live.accepting}
            manuscript={manuscript}
            signedIn={signedIn}
            onNeedPass={onOpenPass}
            onExportDocx={onExportDocx}
            onPrepareDefense={onPrepareDefense}
            onAddData={onStudentData ? () => setAsking('uredi') : undefined}
            onEditSection={onEditSection}
            onRestoreVersion={onRestoreVersion}
            onApplyWordReturn={onApplyWordReturn}
          />
        </FocusTrap>,
        document.body,
      )}
      {asking && onStudentData && typeof document !== 'undefined' && createPortal(
        <StudentDataDialog current={manuscript.meta.studentData} profileId={manuscript.meta.profileId} calculation={calculationOffered(manuscript)} continues={asking === 'start' || live.awaitingPlanApproval} onSave={saveData} onClose={() => setAsking(null)} />,
        document.body,
      )}
    </>
  )
}
