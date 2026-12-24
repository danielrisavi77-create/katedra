'use client'

import { useState } from 'react'

import { computeNextStep } from '../../../lib/manuscript/next-step'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../lib/manuscript/types'
import type { AgenticDraftV1 } from '../../../lib/manuscript/agentic-revisions'
import { MAX_AI_LEDGER_ROWS, type AiLedgerSnapshot } from '../../../lib/manuscript/ai-ledger'
import { LEDGER_ACTION_LABEL } from '../../../lib/manuscript/ai-statement'
import { AiStatementPanel } from './ai-statement-panel'
import type { LektaWorkspaceSummary } from './workspace-client'
import type { ManuscriptVersion, VersionHistory } from '../../../lib/manuscript/versions-history'
import { mergeVersions } from '../../../lib/manuscript/snapshot-versions'
import { lektaOrigin } from '../../../lib/academic-suite/lekta-origin'
import { VersionHistoryPanel } from './version-history-panel'
import { OriginReportLauncher } from './origin-report'
import type { OriginState } from '../../../lib/manuscript/origin-log'
import { DefensePanel } from './defense-panel'
import { PaperReviewPanel } from './paper-review-panel'
import type { PlaceJump } from '../../../lib/quality/review/blocks'
import { SourceOverlapPanel } from './source-overlap-panel'
import { WordReturnPanel } from './word-return-panel'
import { RuleCoverageNotice } from './rule-coverage-notice'
import { MentorFeedbackPanel } from './mentor-feedback-panel'
import { MentorPhotoImport } from './mentor-photo-import'
import type { MentorFeedbackItem, MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import { AuthorStyleField } from './author-style-field'
import { RequestedLengthField } from './requested-length-field'
import { FocusTrap } from './focus-trap'
import { PaidProjectSetup } from './paid-project-setup'
import { FoundSourcesPanel } from './sources/found-sources-panel'
import { WorkSources } from './sources/work-sources'
import { SourceExport } from './sources/source-export'
import type { SourceScreeningUpdate } from '../../../lib/manuscript/source-verdict'
import type { ProjectDrawerTab } from './project-navigation-routing'

/** Drawer tabs that are primary navigation destinations and render as one panel without the tool tab strip. */
export const PANEL_TITLES: Partial<Record<ProjectDrawerTab, string>> = { sources: 'Literatura', mentor: 'Mentor', lekta: 'Predaja' }

type LocalHistoryEntry = { occurredAt: string; action: string; sectionId: string }

export function ProjectDrawer({
  open,
  manuscript,
  legacyChecks,
  mentorTasks,
  lektaSummary,
  passActive,
  onClose,
  onMetaChange,
  onRequestedLengthChange,
  onAuthorStyleChange,
  onAddSource,
  onRemoveSource,
  onUpdateSources,
  onReplaceSource,
  onAddMentorTask,
  onToggleMentorTask,
  onImportMentorFeedback,
  onWorkOnMentorTask,
  onBackup,
  onRestore,
  onImportText,
  onAcceptDraft,
  requestedTab,
  onTabChange,
  historyEntries = [],
  aiLedger,
  ledgerWarning,
  onExportAiLedger,
  versionHistory,
  versionCopies,
  onDownloadVersion,
  onDownloadDamagedCopies,
  onSaveVersion,
  onRestoreVersion,
  onApplyWordReturn,
  readOrigin,
  onOpenPlace,
}: {
  open: boolean
  manuscript: ManuscriptV1
  legacyChecks: Record<string, boolean>
  mentorTasks: MentorTaskV1[]
  lektaSummary: LektaWorkspaceSummary
  passActive: boolean
  onClose: () => void
  onMetaChange: (field: keyof ManuscriptV1['meta'], value: string) => void
  /** Opseg koji traži mentor ili fakultet; undefined briše zahtjev. */
  onRequestedLengthChange?: (value: ManuscriptV1['meta']['requestedLength']) => void
  /** Mjere studentova ranijeg teksta; undefined ih briše. */
  onAuthorStyleChange?: (value: ManuscriptV1['meta']['authorStyle']) => void
  onAddSource: (source: ManuscriptSourceV1) => void
  onRemoveSource: (id: string) => void
  /** Presude probira relevantnosti i uklanjanje izvora iz registra koje probir nije potvrdio. */
  onUpdateSources?: (update: SourceScreeningUpdate) => void
  /** Zamjena jednog izvora (studentovo obrazloženje za izvor bez potvrđene relevantnosti). */
  onReplaceSource?: (source: ManuscriptSourceV1) => void
  onAddMentorTask: (text: string) => void
  onToggleMentorTask: (id: string) => void
  /** Komentari iz Worda ili e-maila; vraća broj dodanih zadataka. */
  onImportMentorFeedback?: (items: MentorFeedbackItem[]) => number
  onWorkOnMentorTask?: (task: MentorTaskV1) => void
  onBackup: () => void
  onRestore: (file: File) => void
  onImportText: (file: File) => void
  onAcceptDraft?: (draft: AgenticDraftV1, sectionIds?: string[]) => Promise<boolean>
  requestedTab?: ProjectDrawerTab
  onTabChange?: (tab: ProjectDrawerTab) => void
  historyEntries?: LocalHistoryEntry[]
  aiLedger?: AiLedgerSnapshot
  ledgerWarning?: string
  onExportAiLedger?: () => void
  versionHistory?: VersionHistory
  /** Sigurnosne kopije iz IndexedDB, u istom popisu s verzijama. */
  versionCopies?: { versions: ManuscriptVersion[]; damaged: number }
  onDownloadVersion?: (versionId: string) => void
  onDownloadDamagedCopies?: () => void
  onSaveVersion?: () => void
  onRestoreVersion?: (versionId: string) => void
  onApplyWordReturn?: (next: ManuscriptV1) => void | boolean | Promise<boolean>
  /** Bilješka o podrijetlu teksta za izvještaj "Kako je rad nastajao". */
  readOrigin?: () => OriginState | null
  /** Otvara mjesto iz pregleda rada u uređivaču. */
  onOpenPlace?: (place: PlaceJump) => void
}) {
  const requestedDrawerTab = requestedTab === 'defense' && manuscript.workType === 's' ? 'plan' : requestedTab
  const [uncontrolledTab, setUncontrolledTab] = useState<ProjectDrawerTab>(requestedDrawerTab || 'plan')
  const tab = requestedDrawerTab || uncontrolledTab
  const [mentorText, setMentorText] = useState('')
  const completedLegacy = Object.values(legacyChecks).filter(Boolean).length

  const selectTab = (nextTab: ProjectDrawerTab) => {
    setUncontrolledTab(nextTab)
    onTabChange?.(nextTab)
  }

  if (!open) return null

  return (
    <div className="pis-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
      <aside className="pis-project-drawer" role="dialog" aria-modal="true" aria-labelledby="project-drawer-title" aria-describedby="project-drawer-description">
        <header>
          <div><p className="pis-drawer-project">{manuscript.title || 'Rad bez naslova'}</p><h2 id="project-drawer-title">{PANEL_TITLES[tab] || 'Alati'}</h2><span id="project-drawer-description" className="sr-only">{PANEL_TITLES[tab] ? `${PANEL_TITLES[tab]} za ovaj rukopis.` : 'Sekundarni alati i postavke za ovaj rukopis.'}</span></div>
          <button type="button" onClick={onClose} aria-label="Zatvori projektne alate">×</button>
        </header>
        {/* Primary destinations (Literatura, Mentor, Predaja) open as a single panel; the tab strip only carries secondary tools. */}
        {!PANEL_TITLES[tab] && <nav aria-label="Alati">
          {([['plan', 'Projekt'], ['rules', 'Pravila'], ['review', 'Pregled rada'], ['history', 'Povijest'], ['help', 'Pomoć']] as const).map(([value, label]) => <button type="button" key={value} className={tab === value ? 'is-active' : ''} onClick={() => selectTab(value)}>{label}</button>)}
          {manuscript.workType !== 's' && <button type="button" className={tab === 'defense' ? 'is-active' : ''} onClick={() => selectTab('defense')}>Obrana</button>}
        </nav>}

        <div className="pis-drawer-content">
          {tab === 'plan' && (
            <section>
              <h3>Što je sljedeće u projektu.</h3>
              <div className="pis-next-action"><b>{computeNextStep(manuscript).title}</b></div>
              <dl className="pis-project-facts">
                <div><dt>Aktivna faza</dt><dd>{projectStage(manuscript)}</dd></div>
                <div><dt>Sekcije za pregled</dt><dd>{manuscript.sections.filter((section) => section.status === 'review').length}</dd></div>
                {completedLegacy > 0 && <div><dt>Koraci iz starije verzije alata</dt><dd>{completedLegacy} evidentirano</dd></div>}
                <div><dt>Otvoreni mentorovi zadaci</dt><dd>{mentorTasks.filter((task) => !task.done).length}</dd></div>
              </dl>
              <h4 className="pis-backup-heading">Uvoz i sigurnosna kopija</h4>
              <div className="pis-backup-actions">
                <label>Uvezi tekst (.docx, .txt, .md)<input type="file" accept=".docx,.txt,.md,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(event) => { const file = event.target.files?.[0]; if (file) onImportText(file); event.currentTarget.value = '' }} /></label>
                <button type="button" onClick={onBackup}>Spremi lokalni backup (.json)</button>
                <label>Vrati backup<input type="file" accept=".json" onChange={(event) => { const file = event.target.files?.[0]; if (file) onRestore(file) }} /></label>
              </div>
            </section>
          )}

          {tab === 'agents' && <PaidProjectSetup projectId={manuscript.projectId} passActive={passActive} sectionIds={manuscript.sections.map((section) => section.id)} manuscript={manuscript} onAcceptDraft={onAcceptDraft} />}

          {tab === 'sources' && (
            <section>
              <h3>Literatura uz rukopis.</h3>
              <WorkSources manuscript={manuscript} onAddSource={onAddSource} onRemoveSource={onRemoveSource} onUpdateSources={onUpdateSources} onReplaceSource={onReplaceSource} />
              <SourceExport sources={manuscript.sources} />
              <FoundSourcesPanel manuscript={manuscript} variant="drawer" onAddSource={onAddSource} onRemoveSource={onRemoveSource} />
            </section>
          )}

          {tab === 'mentor' && (
            <MentorFeedbackPanel manuscript={manuscript} tasks={mentorTasks} onAdd={onAddMentorTask} onToggle={onToggleMentorTask} onImport={onImportMentorFeedback ?? (() => 0)} onWorkOn={onWorkOnMentorTask}>
              <MentorPhotoImport key={manuscript.projectId} manuscript={manuscript} onImport={onImportMentorFeedback ?? (() => 0)} />
            </MentorFeedbackPanel>
          )}

          {tab === 'rules' && (
            <section>
              <h3>Okvir koji Katedra koristi.</h3>
              <div className="pis-meta-form">
                <label>Fakultet<input value={manuscript.meta.institution || ''} onChange={(event) => onMetaChange('institution', event.target.value)} /></label>
                <label>Mentor<input value={manuscript.meta.mentor || ''} onChange={(event) => onMetaChange('mentor', event.target.value)} /></label>
                <label>Citatni stil<input value={manuscript.meta.citationStyle || ''} onChange={(event) => onMetaChange('citationStyle', event.target.value)} /></label>
                <label>Rok<input type="date" value={manuscript.meta.deadline || ''} onChange={(event) => onMetaChange('deadline', event.target.value)} /></label>
              </div>
              <RuleCoverageNotice workType={manuscript.workType} unitId={manuscript.meta.unitId} profileId={manuscript.meta.profileId} className="pis-boundary-note" />
              {onRequestedLengthChange && <RequestedLengthField key={manuscript.projectId} value={manuscript.meta.requestedLength} profileId={manuscript.meta.profileId} onChange={onRequestedLengthChange} />}
              {onAuthorStyleChange && <AuthorStyleField key={`stil-${manuscript.projectId}`} value={manuscript.meta.authorStyle} onChange={onAuthorStyleChange} />}
              <p className="pis-boundary-note">Katedra ova pravila koristi za coaching. Samo Lekta provjerava postoji li tehnička usklađenost u stvarnom DOCX dokumentu.</p>
            </section>
          )}

          {tab === 'lekta' && (
            <section>
              <h3>Tehnička provjera ostaje u Lekti.</h3>
              <div className="pis-lekta-status">
                <span>{lektaSummary.checkedAt ? `Zadnja provjera ${formatLektaDate(lektaSummary.checkedAt)}` : manuscript.meta.profileId ? 'Profil povezan' : manuscript.meta.unitId ? 'Studij nije odabran' : 'Profil još nije odabran'}</span>
                <b>{lektaSummary.score === null ? 'DOCX nije tehnički verificiran u Katedri.' : `Lekta rezultat: ${lektaSummary.score}/100 · ${lektaSummary.issues.length} otvorenih nalaza`}</b>
              </div>
              {lektaSummary.issues.length > 0 && <ul className="pis-lekta-findings">{lektaSummary.issues.slice(0, 6).map((issue) => <li key={issue.id} data-severity={issue.severity}><span>{issue.severity === 'error' ? 'Kritično' : issue.severity === 'warning' ? 'Upozorenje' : 'Napomena'}</span><b>{issue.label || issue.id}</b></li>)}</ul>}
              {lektaSummary.fixedTotal > 0 && <p className="pis-lekta-fixed">Lekta je potvrdila {lektaSummary.fixedTotal} ranije riješenih nalaza.</p>}
              <a className="pis-primary-link" href={lektaUrl(manuscript)} target="_blank" rel="noopener">Otvori projekt u Lekti</a>
              <p className="pis-boundary-note">Lekta provjerava font, margine, strukturu dokumenta, citatnu mehaniku i formalna pravila. Katedra pomaže riješiti sadržajne posljedice nalaza.</p>
              <AiStatementPanel key={manuscript.projectId} manuscript={manuscript} />
            </section>
          )}

          {tab === 'history' && (
            <section>
              <h3>Lokalna povijest projekta</h3>
              {readOrigin && <OriginReportLauncher manuscript={manuscript} tasks={mentorTasks} readOrigin={readOrigin} versionHistory={versionHistory} aiLedger={aiLedger} log={historyEntries} />}
              {onExportAiLedger && <>
                <p className="pis-boundary-note">AI evidencija čuva najviše {MAX_AI_LEDGER_ROWS.toLocaleString('hr-HR')} posljednjih zahtjeva ovog projekta, njihove ishode i tvoje odluke. Iz nje se slaže izjava o korištenju AI-ja u Predaji. Ne sadrži upit ni tekst odgovora, ne sinkronizira se, ulazi u sigurnosnu kopiju i nije potvrda naplate. Nedovršen zahtjev ima nepoznat konačni ishod.</p>
                {(ledgerWarning || aiLedger?.status !== 'available') && <p role="status">{ledgerWarning || 'Lokalna AI evidencija nije dostupna. Može biti nepotpuna.'}</p>}
                {Boolean(aiLedger?.gaps?.lost || aiLedger?.gaps?.failedWrites) && <p role="status">Evidencija nije potpuna: dio zapisa nije sačuvan.</p>}
                <button type="button" onClick={onExportAiLedger} disabled={aiLedger?.status !== 'available'}>Izvezi AI evidenciju</button>
                {aiLedger?.entries.length ? <ul className="pis-tool-list">{aiLedger.entries.map(entry => <li key={entry.proposalId}><div><b>{LEDGER_ACTION_LABEL[entry.action]}</b><small>{entry.requestedAt} · {ledgerOutcomeLabel(entry.outcome)} · {ledgerDecisionLabel(entry.decision)}</small></div></li>)}</ul> : <p className="pis-boundary-note">Još nema zabilježenih AI zahtjeva u ovoj evidenciji.</p>}
              </>}
              <p className="pis-boundary-note">Dosadašnja povijest prihvaćenih promjena prikazana je u nastavku. Ovaj popis ne sadrži tekst rukopisa; tekst čuvaju verzije rukopisa ispod, samo na ovom uređaju.</p>
              {historyEntries.length > 0 ? <ul className="pis-tool-list">{historyEntries.map((entry) => <li key={`${entry.occurredAt}:${entry.sectionId}`}><div><b>{entry.action}</b><small>{entry.occurredAt} · sekcija {entry.sectionId}</small></div></li>)}</ul> : <p className="pis-boundary-note">Još nema lokalno evidentiranih promjena.</p>}
              {versionHistory && onSaveVersion && onRestoreVersion && <VersionHistoryPanel status={versionHistory.status} versions={mergeVersions(versionHistory.versions, versionCopies?.versions ?? [])} onSaveNow={onSaveVersion} onRestore={onRestoreVersion} current={manuscript} onDownload={onDownloadVersion} damaged={versionCopies?.damaged} onDownloadDamaged={onDownloadDamagedCopies} />}
              {onApplyWordReturn && <WordReturnPanel key={manuscript.projectId} manuscript={manuscript} onApply={onApplyWordReturn} />}
            </section>
          )}

          {tab === 'review' && (
            <section>
              <p className="pis-kicker">Prije predaje</p><h3>Pitanja koja rad otvara.</h3>
              <PaperReviewPanel key={manuscript.projectId} manuscript={manuscript} mentorTasks={mentorTasks} onOpenPlace={onOpenPlace} />
              <SourceOverlapPanel key={`preklapanje-${manuscript.projectId}`} manuscript={manuscript} />
            </section>
          )}

          {tab === 'defense' && manuscript.workType !== 's' && (
            <DefensePanel manuscript={manuscript} mentorTasks={mentorTasks} openMentorTasks={mentorTasks.filter((task) => !task.done).length} />
          )}

          {tab === 'help' && (
            <section>
              <h3>Pišeš ti. Katedra uređuje uz tvoju potvrdu.</h3>
              <ol className="pis-help-steps"><li><b>Piši u sredini.</b><span>Svako poglavlje ima vlastiti prostor i lokalnu verziju.</span></li><li><b>Označi tekst.</b><span>U chatu Katedra dobiva aktivnu sekciju ili označeni dio, uz strukturu rada, naslove izvora i dodane materijale.</span></li><li><b>Pregledaj prijedlog.</b><span>Ništa ne ulazi u rukopis dok ne odabereš Prihvati.</span></li><li><b>Izvezi i provjeri.</b><span>DOCX otvori u Wordu i provjeri u Lekti.</span></li></ol>
            </section>
          )}
        </div>
      </aside>
      </FocusTrap>
    </div>
  )
}

function ledgerOutcomeLabel(outcome: string): string {
  return ({ requested: 'zahtjev poslan; ishod nepoznat', completed: 'prijedlog pripremljen', failed: 'zahtjev nije uspio', cancelled: 'prekinuto na ovom uređaju' } as Record<string, string>)[outcome] || 'nepoznato'
}

function ledgerDecisionLabel(decision: string): string {
  return ({ none: 'bez odluke', accepted: 'prihvaćeno', rejected: 'odbijeno', discarded: 'odloženo bez prihvaćanja' } as Record<string, string>)[decision] || 'nepoznato'
}

export function lektaUrl(manuscript: ManuscriptV1): string {
  const params = new URLSearchParams({ project: manuscript.projectId })
  if (manuscript.meta.unitId) params.set('unit', manuscript.meta.unitId)
  params.set('work', manuscript.workType === 's' ? 'seminarski' : manuscript.workType === 'd' ? 'diplomski' : manuscript.workType === 'p' ? 'specijalisticki' : manuscript.workType === 'r' ? 'doktorski' : 'zavrsni')
  // Lektin ulaz iz Katedre čita kanonsku vrstu; slug specijalistički i doktorski ne mapira, pa ju šaljemo izričito.
  if (manuscript.workType === 'p') params.set('workType', 'specialist')
  if (manuscript.workType === 'r') params.set('workType', 'doctoral')
  return `${lektaOrigin()}/?${params}`
}

function projectStage(manuscript: ManuscriptV1): string {
  if (manuscript.sections.every((section) => section.status === 'approved')) return 'Predaja'
  if (manuscript.sections.some((section) => section.status === 'review')) return 'Recenzija'
  if (manuscript.sections.some((section) => section.status !== 'empty')) return 'Pisanje'
  return 'Plan'
}

function formatLektaDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('hr-HR', { dateStyle: 'medium' }).format(date)
}
