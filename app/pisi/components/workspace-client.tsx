'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { splitAnswerNotes } from '../../../lib/academic/answer-notes'

import { normalizeLektaHandoffHashForLegacyEngine } from '../../../lib/academic-suite/handoff'
import { SharedSourceInbox } from './shared-source-inbox'
import { ensureGuestProjectIdentity } from '../../../lib/academic-suite/guest-project'
import { buildProjectAuthRedirect } from '../../../lib/auth/project-redirect'
import { useAuth } from '../../../lib/hooks/useAuth'
import { useCloudSync } from './use-cloud-sync'
import { CloudSyncConflictDialog, CloudSyncControl, LocalProjectsList, RemoteProjectsList } from './cloud-sync-control'
import { sectionRole } from '../../../lib/academic/section-roles'
import { createTextDeltaParser, TRUNCATED_ANSWER_MESSAGE } from '../../../lib/manuscript/client-sse'
import { mergeVerifiedAgenticSections } from '../../../lib/manuscript/agentic-merge'
import { createCompletionScan } from '../../../lib/project/completion-scan'
import { hasCanonicalAgenticPass } from '../../../lib/product/workflow-access'
import type { AgenticDraftV1 } from '../../../lib/manuscript/agentic-revisions'
import { shouldShowManuscriptOnboarding } from '../../../lib/manuscript/onboarding-state'
import { taskKindForAction, type ManuscriptAiAction, type ManuscriptMaterialContext } from '../../../lib/manuscript/context'
import { aiTaskRequest, streamAiTask } from '../../../lib/manuscript/ai-task-client'
import { migrateLegacyProject } from '../../../lib/manuscript/migration'
import { loadServerProjectSnapshot } from '../../../lib/manuscript/server-hydration'
import { MentorPermissionDialog } from './policy/mentor-permission-dialog'
import type { AcademicPolicyBlock } from '../../../lib/academic-suite/mentor-permission-client'
import { sameOutlineAndEmpty } from '../../../lib/manuscript/autopilot'
import { appendPlainText, countDocumentWords, createSection, documentText, hasOwnWork, moveSection, plainTextDocument, removeSection } from '../../../lib/manuscript/model'
import { planLiveAcceptance, type LiveAcceptanceItem } from '../../../lib/manuscript/live-acceptance'
import { createAutosaveController } from '../../../lib/manuscript/autosave'
import { validateImportedText, validateTextImport } from '../../../lib/manuscript/import-validation'
import { applyImportedSections, canAppendImportedSections, manuscriptHasContent, MANUSCRIPT_MAX_SECTIONS, type DocxImportResult, type ImportMode } from '../../../lib/manuscript/docx-import'
import { docxImportErrorMessage, importDocxFile } from '../../../lib/manuscript/docx-import-client'
import { DocxImportDialog, type PendingDocxImport } from './docx-import-dialog'
import { DocxExportDialog } from './docx-export-dialog'
import { dataQuestionNeeded, withStudentData } from '../../../lib/academic/data-need'
import type { StudentDataV1 } from '../../../lib/empirical/data/student-data'
import { backupJson, restoreBackupRecords } from '../../../lib/manuscript/backup-file'
import { LOCAL_LIMITS, validateManuscriptBackup } from '../../../lib/manuscript/backup-validation'
import { createAiProposal } from '../../../lib/manuscript/proposals'
import { createAiLedgerAttempt, exportAiLedger, readAiLedger, watchAiLedgerAttempt } from '../../../lib/manuscript/ai-ledger'
import { prepareProposalApplication } from '../../../lib/manuscript/proposal-application'
import { canApplyProposal, isCurrentAiRequest } from '../../../lib/manuscript/proposal-guards'
import { createVersionSnapshotController, restoreManuscriptVersion } from '../../../lib/manuscript/versions-history'
import { importVersions, isVersionSafe, loadVersions, saveVersion, secureCurrentText, versionsFile, type VersionKind } from '../../../lib/manuscript/version-store'
import { createManuscriptStore, openStoredManuscript } from '../../../lib/manuscript/storage'
import { claimProject, clearTextElsewhere, isTextElsewhere, markTextElsewhere } from '../../../lib/manuscript/local-owner'
import { TextElsewhere } from './text-elsewhere'
import { createLiveSessionStore } from '../../../lib/manuscript/live-session-store'
import { useVersions } from './use-versions'
import { useLocalProjects } from './use-local-projects'
import { getBrowserStorage, readStorage, writeStorage } from '../../../lib/manuscript/browser-storage'
import { createUnreadableMaterial, isDocxFile, readLocalTextMaterial, readStoredComposerMaterials, writeStoredComposerMaterials, type ComposerMaterialV1 } from '../../../lib/manuscript/composer-materials'
import { syncMetadata, type SyncStatus } from '../../../lib/manuscript/sync-status'
import { parseProjectMode, projectModeAllowsNavigation, projectModeStorageKey, projectModeWorkspaceView, restoreProjectMode, type ProjectMode } from '../../../lib/manuscript/project-mode'
import { initialAgenticWorkspacePhase, initialWorkspaceView, nextAgenticWorkspacePhase, parseWorkspaceView, type AgenticWorkspacePhase, type WorkspaceViewPreference } from '../../../lib/manuscript/workspace-view'
import { selectWorkspaceProject } from '../../../lib/manuscript/workspace-project'
import type {
  AiProposalV1,
  LegacyWorkType,
  ManuscriptSectionStatus,
  ManuscriptSourceV1,
  ManuscriptV1,
  TiptapNode,
} from '../../../lib/manuscript/types'
import { LocalConflictDialog, RecoveredWritingNotice, SafetyMessage, StorageIssueNotice, chaptersLabel } from './local-safety'
import { useLocalSafety } from './use-local-safety'
import { useManuscriptState } from './use-manuscript-state'
import { useOriginLog } from './use-origin-log'
import { useProposalExpiry } from './use-proposal-expiry'
import { AgentStudioShell } from './agent-studio-shell'
import { useCitationCheckMemory } from './citation-lens/use-citation-check-memory'
import { useDisplayFacts } from './use-display-facts'
import { parseDiagramSuggestion, type DiagramSuggestion } from '../../../lib/manuscript/diagram-suggestion'
import type { DiagramKind } from '../../../lib/manuscript/diagrams'
import type { PlaceJump } from '../../../lib/quality/review/blocks'
import { ManuscriptEditor, type EditorApplyRequest, type EditorSelection } from './manuscript-editor'
import { OnboardingFlow, type OnboardingInitialValues, type OnboardingResult } from './onboarding-flow'
import { OutlinePanel } from './outline-panel'
import { ChatStreamError, chatResponseFailure, networkFailure } from '../../../lib/manuscript/chat-stream'
import { AiRuleNotice } from './ai-rule-notice'
import { LiveWritingLauncherView } from './live-writing/live-writing-launcher'
import { useChatLiveWriting } from './live-writing/use-chat-live-writing'
import { withPaperSources, type WholePaperV1 } from '../../../lib/manuscript/whole-paper'
import { appendSources } from '../../../lib/manuscript/source-discovery'
import { applyScreeningUpdate, type SourceScreeningUpdate } from '../../../lib/manuscript/source-verdict'
import { mergeSourceLists, withAppliedPlan } from '../../../lib/manuscript/source-list'
import { PassDialog, isPassSellable } from './pass-dialog'
import { PassStatusButton } from './pass-status-button'
import { PaidProjectSetup } from './paid-project-setup'
import { FreeProjectPlan } from './free-project-plan'
import { ProjectHome, type ProjectHomeDestination } from './project-home'
import { ProjectModeOnboarding } from './project-mode-onboarding'
import { ProjectDrawer } from './project-drawer'
import { feedbackToTasks, mentorFixInstruction, readMentorTasks, type MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import { WritingComposer } from './writing-composer'
import { ListenPanel } from './listen-panel'
import { NarratePanel } from './narrate-panel'
import { NARRATION_INSTRUCTION, narrationNotes } from '../../../lib/speech/narration'
import type { ProjectNavItem } from './project-navigation'
import { projectNavigationDestination, type ProjectDrawerTab } from './project-navigation-routing'
import { normalizeMobileView, normalizeWorkspaceResumeState, WorkspaceShell, type MobileView, type WorkspaceView } from './workspace-shell'
import { saveStatusOf } from './workspace-navigation'

/** Koliko se nakon otvaranja čeka rad s uređaja prije nego što se smiju prikazati podaci s računa. */
const LATE_LOAD_MS = 30_000
const READY_PREFIX = 'katedra_manuscript_ready:'
const PROJECT_SETUP_PREFIX = 'katedra_project_setup_v1:'
const MENTOR_PREFIX = 'katedra_mentor_tasks:'
const WORKSPACE_VIEW_PREFIX = 'katedra_workspace_view_v2:'
const MOBILE_VIEW_PREFIX = 'katedra_mobile_workspace_view_v1:'
const AGENTIC_PHASE_PREFIX = 'katedra_agentic_workspace_phase_v1:'

type MentorTask = MentorTaskV1
type PassStatus = 'idle' | 'checking' | 'active' | 'admin' | 'needed' | 'error'
export type LektaWorkspaceSummary = {
  score: number | null
  checkedAt: string
  fixedTotal: number
  issues: Array<{ id: string; label?: string; severity?: string; status?: string }>
}

export default function WorkspaceClient({ agenticAvailable = false, webResearchAvailable = false, serverAutopilotAvailable = false, sellablePasses = [] }: { agenticAvailable?: boolean; webResearchAvailable?: boolean; serverAutopilotAvailable?: boolean; sellablePasses?: readonly string[] }) {
  const { user, loading: authLoading } = useAuth()
  const storeRef = useRef<ReturnType<typeof createManuscriptStore> | null>(null)
  const composerMaterialsHydratedRef = useRef(false)
  const localManuscriptFoundRef = useRef(false)
  // Pravi lokalni rad: rukopis nađen pri pokretanju ili onboarding dovršen na ovom uređaju.
  // Metapodaci s poslužitelja (server-hydration) nisu lokalni rad.
  const [localWork, setLocalWork] = useState(false)
  // Otvoreno iz podataka računa, a teksta na ovom uređaju nema: student to mora znati prije nego što krene pisati ispočetka.
  const [textElsewhere, setTextElsewhere] = useState(false)
  /** Rad s uređaja još se čita, a rok za otvaranje je prošao: dotad je prazan rad samo zamjena, pa se ne sprema ni ne šalje. */
  const [lateLoading, setLateLoading] = useState(false)
  const lateLoadingRef = useRef(false)
  const serverProjectHydratedRef = useRef<string | null>(null)
  const aiRequestRef = useRef<{ id: string; sectionId: string; controller: AbortController } | null>(null)
  const aiLedgerAttemptRef = useRef<ReturnType<typeof createAiLedgerAttempt> | null>(null)
  const activeSectionIdRef = useRef<string | null>(null)
  const manuscriptRef = useRef<ManuscriptV1 | null>(null)
  const proposalRef = useRef<AiProposalV1 | null>(null)
  const bootingRef = useRef(true)
  const onboardingRef = useRef(true)
  const autosaveRef = useRef<ReturnType<typeof createAutosaveController<ManuscriptV1>> | null>(null)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState('')
  const [showOnboarding, setShowOnboarding] = useState(true)
  const [initialTip, setInitialTip] = useState<LegacyWorkType | undefined>()
  const [scanMode, setScanMode] = useState(false)
  const [initialStart, setInitialStart] = useState<'existing' | undefined>()
  const [completionScan, setCompletionScan] = useState<ReturnType<typeof createCompletionScan> | null>(null)
  const [projectHome, setProjectHome] = useState(false)
  const [manuscript, setManuscript, manuscriptRevisionRef] = useManuscriptState()
  /** Zadnji ishod spremanja na uređaju i tekst na koji se odnosi (saveStatusOf). */
  const [lastSave, setLastSave] = useState<{ status: 'saved' | 'error'; value: ManuscriptV1 } | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local_only')
  const [mobileView, setMobileView] = useState<MobileView>('editor')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<ProjectDrawerTab>('plan')
  const [projectMode, setProjectMode] = useState<ProjectMode | null>(null)
  const [focusMode, setFocusMode] = useState(false)
  const [agenticMode, setAgenticMode] = useState(false)
  const [agenticView, setAgenticView] = useState<AgenticWorkspacePhase>('preparation')
  const [selection, setSelection] = useState<EditorSelection | null>(null)
  const [proposal, setProposal] = useState<AiProposalV1 | null>(null)
  /** Napomene nakon teksta uz zadnji AI prijedlog (nisu dio teksta prijedloga). */
  const [proposalNotes, setProposalNotes] = useState<{ proposalId: string; notes: string[] } | null>(null)
  const [assistantBusy, setAssistantBusy] = useState(false)
  const [assistantError, setAssistantError] = useState('')
  const [, setLedgerRevision] = useState(0)
  const [versionRevision, setVersionRevision] = useState(0)
  /** Zadnja verzija nije ušla u povijest; `seen` kad je student obavijest zatvorio. */
  const [versionProblem, setVersionProblem] = useState<'' | 'failed' | 'seen'>('')
  const [ledgerWarning, setLedgerWarning] = useState('')
  // Cross-tab locked writes finish asynchronously: refresh again once they settle.
  const refreshLedger = useCallback((attempt: ReturnType<typeof createAiLedgerAttempt>) => {
    void watchAiLedgerAttempt(attempt, saved => {
      setLedgerRevision(value => value + 1)
      if (!saved) setLedgerWarning('Zapis AI aktivnosti nije spremljen na ovom uređaju. Evidencija može biti nepotpuna.')
    })
  }, [])
  const ledgerProjectId = manuscript?.projectId
  const localAiLedger = ledgerProjectId && drawerOpen && drawerTab === 'history' ? readAiLedger(getBrowserStorage(), ledgerProjectId) : null
  // versionRevision forces a re-read after a snapshot or restore.
  const versionHistory = useVersions(ledgerProjectId, drawerOpen && drawerTab === 'history', versionRevision)
  const localProjects = useLocalProjects(user && !booting ? user.id : null, manuscript?.projectId)
  const [composerPreset, setComposerPreset] = useState<{ id: number; action: 'improve'; text: string } | null>(null)
  const [composerMaterials, setComposerMaterials] = useState<ManuscriptMaterialContext[]>([])
  const [applyRequest, setApplyRequest] = useState<EditorApplyRequest | null>(null)
  const [placeRequest, setPlaceRequest] = useState<PlaceJump | null>(null)
  const acceptedFlash = useProposalExpiry(proposal, setProposal)
  const [mentorTasks, setMentorTasks] = useState<MentorTask[]>([])
  const originLog = useOriginLog(manuscript, mentorTasks, !booting && !showOnboarding)
  const [legacyChecks, setLegacyChecks] = useState<Record<string, boolean>>({})
  const [passStatus, setPassStatus] = useState<PassStatus>('idle')
  const [passOpen, setPassOpen] = useState<boolean | 'budget'>(false)
  const [studioRequest, setStudioRequest] = useState(0)
  const [checkoutNotice, setCheckoutNotice] = useState('')
  const [lektaSummary, setLektaSummary] = useState<LektaWorkspaceSummary>({ score: null, checkedAt: '', fixedTotal: 0, issues: [] })
  /** Zapis u povijest verzija. Neuspjeh se uvijek javi: student ne smije misliti da verzija postoji. */
  const keepVersion = useCallback(async (value: ManuscriptV1, kind: VersionKind, label?: string): Promise<boolean> => {
    const result = await saveVersion(value, { kind, label })
    // 'skipped' nije ni uspjeh ni neuspjeh (premalo promjena), pa ranija obavijest ostaje.
    if (isVersionSafe(result)) setVersionProblem('')
    else if (result !== 'skipped') setVersionProblem((current) => current || 'failed')
    if (result === 'saved') setVersionRevision((revision) => revision + 1)
    return isVersionSafe(result)
  }, [])
  // Verzija koja gubi u sukobu ili se zamjenjuje prvo se potvrđeno zapisuje; to je uvjet za zamjenu.
  const archiveManuscriptVersion = useCallback((value: ManuscriptV1, label: string): Promise<boolean> => keepVersion(value, 'copy', label), [keepVersion])
  /** Zapis nije uspio: kopija se preuzima kao datoteka, a student odlučuje. Prazan rad nema što izgubiti. */
  const replaceUnsaved = useCallback((value: ManuscriptV1): boolean => {
    if (!hasOwnWork(value)) return true
    downloadJson(value)
    return window.confirm('Sigurnosna kopija teksta koji se zamjenjuje nije se mogla spremiti na uređaj, pa je preuzeta kao datoteka. Provjeri je li preuzimanje uspjelo: bez te datoteke taj tekst bit će izgubljen. Zamijeniti ga?')
  }, [])
  const applyRemoteManuscript = useCallback((remote: ManuscriptV1) => {
    const storage = getBrowserStorage()
    writeStorage(storage, `${READY_PREFIX}${remote.projectId}`, '1')
    writeStorage(storage, `${PROJECT_SETUP_PREFIX}${remote.projectId}`, '1')
    persistManifest(remote)
    originLog.expectExternal()
    setManuscript(remote)
    setLocalWork(true)
    clearTextElsewhere(storage, remote.projectId)
    setTextElsewhere(false)
    if (onboardingRef.current) {
      setShowOnboarding(false)
      setProjectHome(true)
    }
  }, [originLog, setManuscript])
  const clearAiContextRef = useRef<() => void>(() => {})
  /** Novija verzija iz druge kartice; ostaje otvorena ista sekcija. Ako je student u međuvremenu tipkao, ništa se ne mijenja. */
  const replaceFromDevice = useCallback((next: ManuscriptV1, expected: ManuscriptV1, adopted: () => void) => {
    if (manuscriptRef.current !== expected) return
    clearAiContextRef.current()
    originLog.expectExternal()
    setManuscript((current) => {
      if (current !== expected) return current
      adopted()
      return { ...next, activeSectionId: next.sections.some((section) => section.id === current.activeSectionId) ? current.activeSectionId : next.activeSectionId }
    })
  }, [originLog, setManuscript])
  const replaceFromDeviceRef = useRef(replaceFromDevice)
  useEffect(() => { replaceFromDeviceRef.current = replaceFromDevice }, [replaceFromDevice])
  const localSafety = useLocalSafety({ storeRef, manuscriptRef, replace: replaceFromDevice, archive: archiveManuscriptVersion })
  const { save: saveLocally, standing: localStanding, reportIssue } = localSafety
  const leavingRef = useRef(false)
  const cloudSync = useCloudSync({
    user,
    manuscript,
    ready: !booting && !showOnboarding,
    hasLocalWork: localWork,
    storage: getBrowserStorage,
    onRemote: applyRemoteManuscript,
    archive: async (value, label, asked) => await archiveManuscriptVersion(value, label) || (asked && replaceUnsaved(value)),
    savedLocally: lastSave?.status === 'saved' ? lastSave.value : null,
    // Prazan rad preuzet s računa ne smije na račun kao da je studentova verzija.
    paused: Boolean(localSafety.conflict) || textElsewhere,
    waiting: lateLoading,
    localStanding,
  })
  useEffect(() => {
    autosaveRef.current = createAutosaveController<ManuscriptV1>({
      save: (value) => saveLocally(value, leavingRef.current),
      onStatus: (status, value) => setLastSave({ status, value }),
    })
    return () => {
      autosaveRef.current?.cancel()
    }
  }, [saveLocally])

  // Povratak u karticu: rad je u međuvremenu možda mijenjan u drugoj.
  useEffect(() => {
    const look = () => { if (document.visibilityState !== 'hidden' && !bootingRef.current && !onboardingRef.current) void localStanding() }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look) }
  }, [localStanding])

  useEffect(() => {
    manuscriptRef.current = manuscript
    proposalRef.current = proposal
    bootingRef.current = booting
    onboardingRef.current = showOnboarding
  }, [booting, manuscript, proposal, showOnboarding])

  useEffect(() => {
    if (!manuscript || showOnboarding || booting) return
    const controller = createVersionSnapshotController({ record: (value) => void keepVersion(value, 'auto') })
    controller.schedule(manuscript)
    return controller.cancel
  }, [booting, keepVersion, manuscript, showOnboarding])

  /** Tekst koji se smije spremiti; prazan rad otvoren dok se pravi još čita nije studentov. */
  const savableManuscript = useCallback((): ManuscriptV1 | null => {
    const value = !bootingRef.current && !onboardingRef.current ? manuscriptRef.current : null
    return value && lateLoadingRef.current && !hasOwnWork(value) ? null : value
  }, [])
  const flushCurrentManuscript = useCallback(() => {
    const value = savableManuscript()
    return autosaveRef.current?.flush(value) || Promise.resolve()
  }, [savableManuscript])

  useEffect(() => {
    let cancelled = false
    leavingRef.current = false
    const bootstrap = async () => {
      normalizeLektaHandoffHashForLegacyEngine()
      const params = new URLSearchParams(window.location.search)
      const queryTip = params.get('tip')
      if (queryTip === 's' || queryTip === 'z' || queryTip === 'd' || queryTip === 'p' || queryTip === 'r') setInitialTip(queryTip)
      setScanMode(params.get('screen') === 'scan')
      if (params.get('start') === 'existing') setInitialStart('existing')

      const requestedProjectId = params.get('projectId')
      const localManifest = readJson<Record<string, unknown>>('rp_manifest')
      const identity = requestedProjectId ? { projectId: requestedProjectId } : ensureGuestProjectIdentity()
      const selectedProject = selectWorkspaceProject({
        requestedProjectId,
        localManifest,
        fallbackProjectId: identity.projectId,
      })
      const manifest = selectedProject.manifest
      const legacyState = selectedProject.useLegacyState
        ? readJson<{ checks?: Record<string, boolean>; gen?: Record<string, unknown>; mentorTasks?: MentorTask[] }>('rp_state')
        : null
      const migrated = migrateLegacyProject({ manifest, legacyState })
      const opened = await openStoredManuscript(migrated.projectId, 2000)
      if (cancelled) { opened.store.close(); return }
      storeRef.current = opened.store
      const stored = opened.manuscript
      // IndexedDB can be unavailable in private/restricted browser modes.
      // Continue in memory and surface the persistence limitation.
      if (opened.failed) reportIssue('unavailable')
      const storage = getBrowserStorage()
      setComposerMaterials(readStoredComposerMaterials(storage, migrated.projectId))
      composerMaterialsHydratedRef.current = true
      const projectSetupConfirmed = readStorage(storage, `${PROJECT_SETUP_PREFIX}${migrated.projectId}`) === '1'
      const persistedMobileView = normalizeMobileView(readStorage(storage, `${MOBILE_VIEW_PREFIX}${migrated.projectId}`))
      const restoredManuscript = stored || migrated
      // Prazan rad preuzet s računa sprema se kao lokalni; oznaka čuva razliku i nakon osvježavanja.
      const elsewhere = isTextElsewhere(storage, migrated.projectId) && !stored?.sections.some((section) => countDocumentWords(section.content) > 0)
      setTextElsewhere(elsewhere)
      localManuscriptFoundRef.current = Boolean(stored) && !elsewhere
      setLocalWork(Boolean(stored) && !elsewhere)
      const persistedView = parseWorkspaceView(readStorage(storage, `${WORKSPACE_VIEW_PREFIX}${migrated.projectId}`))
      const persistedAgenticPhase = initialAgenticWorkspacePhase(readStorage(storage, `${AGENTIC_PHASE_PREFIX}${migrated.projectId}`))
      const persistedProjectMode = parseProjectMode(readStorage(storage, projectModeStorageKey(migrated.projectId)))
      const needsOnboarding = shouldShowManuscriptOnboarding({
        hasStoredManuscript: Boolean(stored),
        hasWorkspaceReadyMarker: readStorage(storage, `${READY_PREFIX}${migrated.projectId}`) === '1',
        hasLegacyOnboardingMarker: readStorage(storage, 'rp_onb') === '1',
        hasProjectSetupConfirmed: projectSetupConfirmed,
      })
      const unavailableAutonomousMode = persistedProjectMode === 'autonomous' && !agenticAvailable
      const restoredProjectMode = restoreProjectMode(persistedProjectMode, needsOnboarding, agenticAvailable)
      if (unavailableAutonomousMode) {
        setBootError('Autonomni workspace trenutno nije dostupan jer sigurni server-side agent ugovori nisu aktivni. Odaberi radionicu rukopisa ili pričekaj aktivaciju ugovora.')
      }
      const restoredView = initialWorkspaceView({ needsOnboarding, persistedView, projectMode: restoredProjectMode })
      setManuscript(restoredManuscript)
      setLastSave(stored ? { status: 'saved', value: stored } : null)
      setLegacyChecks(legacyState?.checks || {})
      setLektaSummary(readLektaSummary(manifest))
      setMentorTasks(readMentorTasks(readJson<unknown>(`${MENTOR_PREFIX}${migrated.projectId}`) ?? legacyState?.mentorTasks ?? []))
      setProjectMode(restoredProjectMode)
      setShowOnboarding(needsOnboarding)
      const modeView = restoredProjectMode ? projectModeWorkspaceView(restoredProjectMode) : null
      const shouldResumeAgentic = !needsOnboarding && restoredProjectMode === 'autonomous'
      const shouldResumeHome = !needsOnboarding && !modeView && !shouldResumeAgentic && (restoredView === 'home' || persistedMobileView === 'overview')
      const resumeState = normalizeWorkspaceResumeState({ projectHome: shouldResumeHome, mobileView: persistedMobileView })
      setMobileView(restoredProjectMode === 'autonomous' ? 'overview' : restoredProjectMode === 'manual' ? 'editor' : resumeState.mobileView)
      setProjectHome(restoredProjectMode ? false : resumeState.projectHome)
      if (resumeState.projectHome) writeStorage(storage, `${MOBILE_VIEW_PREFIX}${migrated.projectId}`, 'overview')
      setAgenticMode(restoredProjectMode === 'autonomous' || shouldResumeAgentic)
      setAgenticView(shouldResumeAgentic ? persistedAgenticPhase : 'preparation')
      lateLoadingRef.current = opened.late !== null
      setLateLoading(opened.late !== null)
      setBooting(false)
      if (!opened.late) return
      const settled = () => { if (!cancelled) { lateLoadingRef.current = false; setLateLoading(false) } }
      // Baza koja se uopće ne javi ne smije zauvijek zadržati podatke s računa.
      const giveUp = setTimeout(settled, LATE_LOAD_MS)
      // Zakašnjeli tekst zamjenjuje rad dok je on prazan, i nakon podataka s poslužitelja; inače odlučuje student (sukob).
      void opened.late.then((value) => {
        clearTimeout(giveUp)
        const current = manuscriptRef.current
        if (value && !cancelled && current?.projectId === value.projectId && !hasOwnWork(current)) {
          const stillElsewhere = isTextElsewhere(storage, value.projectId) && !hasOwnWork(value)
          // Prije zamjene: podaci s poslužitelja ne smiju se primijeniti između nje i sljedećeg prikaza.
          localManuscriptFoundRef.current = !stillElsewhere
          if (!stillElsewhere) { clearTextElsewhere(storage, value.projectId); setTextElsewhere(false); setLocalWork(true) }
          setShowOnboarding(false)
          replaceFromDeviceRef.current(value, current, () => opened.store.acknowledge(value))
        }
        settled()
      })
    }
    void bootstrap().catch(() => {
      if (cancelled) return
      storeRef.current ??= createManuscriptStore()
      const identity = ensureGuestProjectIdentity()
      const fallback = migrateLegacyProject({ manifest: { projectId: identity.projectId || undefined, workType: 'z' } })
      setManuscript(fallback)
      setShowOnboarding(true)
      setBootError('Projektni podaci nisu se mogli učitati. Otvoren je novi lokalni rukopis.')
      lateLoadingRef.current = false
      setLateLoading(false)
      setBooting(false)
    })
    return () => {
      cancelled = true
      leavingRef.current = true
      // Sljedeće pokretanje postavlja svoju pohranu dok se ova još zatvara.
      const closing = storeRef.current
      aiLedgerAttemptRef.current?.cancel()
      aiRequestRef.current?.controller.abort()
      aiRequestRef.current = null
      void flushCurrentManuscript().catch(() => undefined).finally(() => closing?.close())
    }
  }, [agenticAvailable, flushCurrentManuscript, reportIssue, setManuscript])

  useEffect(() => {
    const projectId = manuscript?.projectId
    if (booting || lateLoading || authLoading || !user || !projectId || localManuscriptFoundRef.current || serverProjectHydratedRef.current === projectId) return
    serverProjectHydratedRef.current = projectId
    const initial = manuscriptRef.current
    // Podaci s poslužitelja nemaju teksta: vrijede samo za rad u kojem još ničega nema.
    if (!initial || hasOwnWork(initial)) return
    const initialRevision = manuscriptRevisionRef.current
    let cancelled = false
    const hydrate = async () => {
      try {
        const hydrated = await loadServerProjectSnapshot(initial, () => cancelled || manuscriptRevisionRef.current !== initialRevision ? null : manuscriptRef.current)
        if (!hydrated || cancelled || manuscriptRef.current !== initial || manuscriptRevisionRef.current !== initialRevision) return
        const storage = getBrowserStorage()
        writeStorage(storage, `${READY_PREFIX}${projectId}`, '1')
        writeStorage(storage, `${PROJECT_SETUP_PREFIX}${projectId}`, '1')
        persistManifest(hydrated)
        // Also protect edits already queued in React but not yet mirrored in
        // manuscriptRef by the next committed render.
        setManuscript((current) => current === initial ? hydrated : current)
        markTextElsewhere(storage, projectId)
        setTextElsewhere(true)
        setShowOnboarding(false)
        setProjectHome(true)
      } catch {
        // The local-first workspace remains usable when server metadata is unavailable.
      }
    }
    void hydrate()
    return () => { cancelled = true }
  }, [authLoading, booting, lateLoading, manuscript?.projectId, manuscriptRevisionRef, setManuscript, user])

  // Rad pripada računu koji ga otvori; rad gosta postaje njegov prvom prijavom.
  useEffect(() => {
    if (user && manuscript?.projectId && !booting && !showOnboarding) claimProject(getBrowserStorage(), manuscript.projectId, user.id)
  }, [booting, manuscript?.projectId, showOnboarding, user])

  useEffect(() => {
    const autosave = autosaveRef.current
    if (!autosave) return
    if (!manuscript || showOnboarding || booting || (lateLoading && !hasOwnWork(manuscript))) {
      autosave.cancel()
      return
    }
    autosave.schedule(manuscript)
    return () => autosave.cancel()
  }, [booting, lateLoading, manuscript, showOnboarding])

  useEffect(() => {
    // Zatvaranje: samo jedan zapis koji preživi stranicu. Redovito spremanje ovdje ne smije krenuti: Safari stranicu
    // zamrzne usred njega, pa baza ostane zaključana i sljedeća stranica ne može otvoriti rad.
    let gone = false
    const handlePageHide = () => {
      gone = true
      const value = savableManuscript()
      if (value) void storeRef.current?.leave(value).catch(() => undefined)
    }
    // Povratak na zamrznutu stranicu (gumb Natrag): redovito spremanje dovrši posao.
    const handlePageShow = (event: PageTransitionEvent) => { gone = false; if (event.persisted) void flushCurrentManuscript().catch(() => undefined) }
    // Skrivena kartica na mobitelu često se ugasi bez zatvaranja. Pri zatvaranju isti događaj stiže nakon `pagehide`.
    const handleHidden = () => { if (!gone && document.visibilityState === 'hidden') void flushCurrentManuscript().catch(() => undefined) }
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    document.addEventListener('visibilitychange', handleHidden)
    return () => { window.removeEventListener('pagehide', handlePageHide); window.removeEventListener('pageshow', handlePageShow); document.removeEventListener('visibilitychange', handleHidden) }
  }, [flushCurrentManuscript, savableManuscript])

  const syncProjectId = manuscript?.projectId
  const syncWorkType = manuscript?.workType
  const syncTitle = manuscript?.title || ''
  const syncDeadline = manuscript?.meta.deadline || ''
  const syncProfileId = manuscript?.meta.profileId || ''
  const syncUnitId = manuscript?.meta.unitId || ''
  const passContextReady = Boolean(syncProjectId && syncWorkType && user && !showOnboarding && !booting)
  const effectivePassStatus = passContextReady ? passStatus : 'idle'
  const passActive = effectivePassStatus === 'active' || effectivePassStatus === 'admin'
  const agenticPassActive = hasCanonicalAgenticPass(effectivePassStatus)
  const adminAutonomousOverride = effectivePassStatus === 'admin' && projectMode === 'autonomous'
  const effectiveProjectMode = adminAutonomousOverride ? null : projectMode
  const effectiveAgenticMode = adminAutonomousOverride ? false : agenticMode

  useEffect(() => {
    if (!adminAutonomousOverride || !manuscript) return
    const storage = getBrowserStorage()
    storage?.removeItem(projectModeStorageKey(manuscript.projectId))
    persistWorkspaceView(manuscript.projectId, 'writing')
  }, [adminAutonomousOverride, manuscript])

  useEffect(() => {
    if (!syncProjectId || !syncWorkType || !user || showOnboarding || booting) {
      return
    }
    let cancelled = false
    const refresh = async () => {
      setPassStatus('checking')
      setSyncStatus('syncing')
      const syncResult = await syncMetadata({
        projectId: syncProjectId,
        workType: syncWorkType,
        title: syncTitle,
        meta: { deadline: syncDeadline, profileId: syncProfileId, unitId: syncUnitId },
      }, true)
      if (cancelled) return
      setSyncStatus(syncResult.status)
      if (syncResult.status !== 'synced') {
        setPassStatus('error')
        return
      }
      try {
        const balanceProjectId = syncResult.canonicalProjectId || syncProjectId
        const response = await fetch(`/api/balance?projectId=${encodeURIComponent(balanceProjectId)}`, { cache: 'no-store' })
        if (!response.ok) throw new Error('Pass check failed')
        const body = await response.json()
        if (!cancelled) setPassStatus(body.adminOverride ? 'admin' : body.hasPass ? 'active' : 'needed')
      } catch {
        if (!cancelled) setPassStatus('error')
      }
    }
    void refresh()
    return () => { cancelled = true }
  }, [booting, showOnboarding, syncDeadline, syncProfileId, syncProjectId, syncTitle, syncUnitId, syncWorkType, user])

  useEffect(() => {
    const current = manuscriptRef.current
    if (!current || booting || showOnboarding) return
    persistManifest(current)
  }, [booting, manuscript?.meta.citationStyle, manuscript?.meta.deadline, manuscript?.meta.institution, manuscript?.meta.mentor, manuscript?.meta.profileId, manuscript?.meta.program, manuscript?.meta.unitId, manuscript?.title, showOnboarding])

  useEffect(() => {
    const projectId = manuscript?.projectId
    if (!projectId || booting || !composerMaterialsHydratedRef.current) return
    writeStoredComposerMaterials(getBrowserStorage(), projectId, composerMaterials)
  }, [booting, composerMaterials, manuscript?.projectId])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const payment = params.get('placeno')
    if (!payment) return
    queueMicrotask(() => setCheckoutNotice(payment === '1' ? 'Plaćanje je zaprimljeno. Pass će se prikazati čim Stripe potvrdi aktivaciju.' : 'Plaćanje je prekinuto; rukopis je ostao netaknut.'))
    params.delete('placeno')
    const query = params.toString()
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
  }, [])

  const updateManuscript = useCallback((recipe: (current: ManuscriptV1) => ManuscriptV1) => {
    setManuscript((current) => current ? { ...recipe(current), updatedAt: new Date().toISOString() } : current)
  }, [setManuscript])

  const displayFacts = useDisplayFacts(manuscript?.meta.profileId, manuscript?.meta.unitId, manuscript?.meta.citationStyle)
  const activeSection = useMemo(() => manuscript?.sections.find((section) => section.id === manuscript.activeSectionId) || manuscript?.sections[0], [manuscript])
  useEffect(() => {
    activeSectionIdRef.current = activeSection?.id || null
  }, [activeSection?.id])
  const clearAiContext = useCallback(() => {
    const attempt = aiLedgerAttemptRef.current
    if (attempt) { attempt.cancel(); attempt.decide('discarded'); refreshLedger(attempt) }
    proposalRef.current = null
    aiRequestRef.current?.controller.abort()
    aiRequestRef.current = null
    setAssistantBusy(false)
    setAssistantError('')
    setProposal(null)
    setApplyRequest(null)
    setSelection(null)
  }, [refreshLedger])
  useEffect(() => { clearAiContextRef.current = clearAiContext }, [clearAiContext])
  const visibleProposal = useMemo(() => {
    if (!proposal || !activeSection || proposal.sectionId !== activeSection.id) return null
    if (proposal.status !== 'ready') return proposal
    return canApplyProposal(proposal, activeSection.id, activeSection.content).ok
      ? proposal
      : { ...proposal, status: 'stale' as const }
  }, [activeSection, proposal])
  const onboardingInitialValues = useMemo<OnboardingInitialValues | undefined>(() => manuscript ? ({
    workType: manuscript.workType,
    institution: manuscript.meta.institution,
    program: manuscript.meta.program,
    unitId: manuscript.meta.unitId,
    profileId: manuscript.meta.profileId,
    title: manuscript.title,
    mentor: manuscript.meta.mentor,
    deadline: manuscript.meta.deadline,
    currentState: manuscript.meta.currentState,
    materials: manuscript.meta.materials,
    requestedLength: manuscript.meta.requestedLength,
  }) : undefined, [manuscript])

  const enterProjectOverview = (projectId: string) => {
    if (!projectId) return
    setDrawerOpen(false)
    setAgenticMode(false)
    setProjectHome(true)
    setMobileView('overview')
    const storage = getBrowserStorage()
    writeStorage(storage, `${MOBILE_VIEW_PREFIX}${projectId}`, 'overview')
    persistWorkspaceView(projectId, 'home')
  }

  const completeOnboarding = (result: OnboardingResult) => {
    if (!manuscript) return
    setLocalWork(true)
    const next = migrateLegacyProject({
      manifest: {
        projectId: manuscript.projectId,
        topic: result.title,
        workType: result.workType,
        deadline: result.deadline,
        institution: result.institution,
        program: result.program,
        unitId: result.unitId,
        profileId: result.profileId,
      },
      legacyState: { gen: { f_fakultet: result.institution, f_smjer: result.program, f_mentor: result.mentor } },
    })
    const scan = createCompletionScan({
      startMode: result.startMode,
      currentState: result.currentState,
      title: result.title,
      importedText: result.importedText,
      mentor: result.mentor,
      deadline: result.deadline,
      materials: result.materials,
    })
    next.meta = { ...next.meta, currentState: result.currentState, materials: result.materials, ...(result.requestedLength ? { requestedLength: result.requestedLength } : {}) }
    if (result.importedSections?.length) {
      next.sections = result.importedSections.map((section, order) => ({ ...section, order }))
      next.activeSectionId = next.sections[0].id
    } else {
      if (result.importedText) next.sections[0].content = plainTextDocument(result.importedText)
      next.sections[0].status = result.importedText ? 'draft' : 'empty'
    }
    const storage = getBrowserStorage()
    writeStorage(storage, `${READY_PREFIX}${next.projectId}`, '1')
    writeStorage(storage, `${PROJECT_SETUP_PREFIX}${next.projectId}`, '1')
    enterProjectOverview(next.projectId)
    persistManifest(next)
    setManuscript(next)
    setCompletionScan(scan)
    setShowOnboarding(false)
    void syncMetadata(next, Boolean(user)).then((result) => setSyncStatus(result.status))
  }

  const completeProjectMode = (mode: ProjectMode) => {
    if (!manuscript || !agenticPassActive) return
    const storage = getBrowserStorage()
    writeStorage(storage, projectModeStorageKey(manuscript.projectId), mode)
    setProjectMode(mode)
    setCompletionScan(null)
    setDrawerOpen(false)
    setProjectHome(false)
    setAgenticMode(mode === 'autonomous')
    setAgenticView('preparation')
    setMobileView(mode === 'autonomous' ? 'overview' : 'editor')
    persistWorkspaceView(manuscript.projectId, projectModeWorkspaceView(mode))
    persistAgenticWorkspacePhase(manuscript.projectId, 'preparation')
  }

  const updateSectionContent = (content: TiptapNode, sectionId = activeSection?.id) => {
    if (!sectionId) return
    updateManuscript((current) => ({
      ...current,
      sections: current.sections.map((section) => section.id === sectionId ? {
        ...section,
        content,
        status: section.status === 'empty' && countDocumentWords(content) ? 'draft' : section.status,
        updatedAt: new Date().toISOString(),
      } : section),
    }))
  }

  const acceptAgenticDraft = async (draft: AgenticDraftV1, sectionIds?: string[]): Promise<boolean> => {
    if (!manuscript) return false
    const merged = mergeVerifiedAgenticSections({ manuscript, draft, sectionIds })
    if (merged.ok === false) {
      setAssistantError(merged.error)
      return false
    }
    try {
      await storeRef.current?.snapshot(manuscript, 'Prije prihvata verificiranog agenticnog rezultata')
      setManuscript(merged.manuscript)
      clearAiContext()
      merged.acceptedSectionIds.forEach((sectionId) => {
        appendProcessLog(manuscript.projectId, 'Verificirani agenticni rezultat', sectionId)
        const section = merged.manuscript.sections.find((entry) => entry.id === sectionId)
        originLog.accept(section, documentText(section?.content), 'Verificirani agenticni rezultat')
      })
      return true
    } catch {
      setAssistantError('Verificirani rezultat nije moguće spremiti u lokalnu verziju.')
      return false
    }
  }

  // `transcript`: studentov prijepis (Ispričaj poglavlje) umjesto označenog teksta; prijedlog se dodaje, ništa ne mijenja.
  /** Vraća false samo kad zahtjev nije uspio, da urednik vrati upisano pitanje. */
  const runAi = async (action: ManuscriptAiAction, instruction?: string, transcript?: string): Promise<boolean | void> => {
    if (!manuscript || !activeSection || assistantBusy) return
    if (!user) {
      setAssistantError('Prijavi se kako bi Katedra mogla pripremiti AI prijedlog.')
      return false
    }
    setAssistantError('')
    setAssistantBusy(true)
    const requestId = globalThis.crypto?.randomUUID?.() || `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    const controller = new AbortController()
    const requestSectionId = activeSection.id
    aiRequestRef.current?.controller.abort()
    aiRequestRef.current = { id: requestId, sectionId: requestSectionId, controller }
    const base = createAiProposal({
      sectionId: requestSectionId,
      action,
      baseContent: activeSection.content,
      proposedText: '',
      selectedFrom: transcript ? undefined : selection?.from,
      selectedTo: transcript ? undefined : selection?.to,
    })
    const previousAttempt = aiLedgerAttemptRef.current
    if (previousAttempt) { previousAttempt.cancel(); previousAttempt.decide('discarded') }
    const ledgerAttempt = createAiLedgerAttempt(getBrowserStorage(), {
      projectId: manuscript.projectId, proposalId: base.id, sectionId: requestSectionId, action,
    })
    aiLedgerAttemptRef.current = ledgerAttempt
    refreshLedger(ledgerAttempt)
    setProposal(base)
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        // Zadatak i podaci rada; upute modelu i mogućnost (capability) određuje server.
        body: JSON.stringify(aiTaskRequest(manuscript, {
          kind: taskKindForAction(action),
          sectionId: requestSectionId,
          ...(instruction?.trim() ? { instruction } : {}),
          ...((transcript ?? selection?.text)?.trim() ? { selection: transcript ?? selection?.text } : {}),
        }, { materials: composerMaterials })),
      })
      if (!isCurrentAiRequest(requestId, aiRequestRef.current?.id || null, requestSectionId, activeSectionIdRef.current || '')) return
      ledgerAttempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id'))
      if (!response.ok || !response.body) {
        const failure = await chatResponseFailure(response)
        // I iskoristen proracun nudi kupnju: potrosen Pass smije se dokupiti, a proracuni se zbrajaju. Sigurnosni limit
        // projekta rjesava podrska, ne kupnja.
        if (response.status === 402 && failure.reason !== 'cap-reached') setPassOpen(failure.reason === 'budget' ? 'budget' : true)
        throw new Error(failure.message)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const parser = createTextDeltaParser()
      let full = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!isCurrentAiRequest(requestId, aiRequestRef.current?.id || null, requestSectionId, activeSectionIdRef.current || '')) return
        full += parser.push(decoder.decode(value, { stream: true }))
        setProposal({ ...base, proposedText: splitAnswerNotes(full).body, status: 'streaming' })
      }
      if (!isCurrentAiRequest(requestId, aiRequestRef.current?.id || null, requestSectionId, activeSectionIdRef.current || '')) return
      full += parser.push(decoder.decode()) + parser.flush()
      if (parser.truncated()) throw new Error(TRUNCATED_ANSWER_MESSAGE)
      // Popis napomena nakon teksta (RUČNO PROVJERI) ide uz prijedlog, ne u tekst koji ulazi u sekciju.
      const split = splitAnswerNotes(full)
      if (transcript) split.notes.unshift(...narrationNotes(transcript, split.body))
      if (!split.body) throw new Error('Katedra nije vratila tekst. Pokušaj ponovno.')
      ledgerAttempt.complete()
      setProposalNotes({ proposalId: base.id, notes: split.notes })
      originLog.offer(split.body)
      setProposal({ ...base, proposedText: split.body, status: 'ready' })
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      if (!isCurrentAiRequest(requestId, aiRequestRef.current?.id || null, requestSectionId, activeSectionIdRef.current || '')) return
      ledgerAttempt.fail()
      setProposal(null)
      const error = networkFailure(cause)
      setAssistantError(error instanceof Error ? error.message : 'AI prijedlog nije uspio.')
      return false
    } finally {
      // Early stale-response exits and aborts terminate only a pending attempt;
      // this cannot overwrite a completed/failed outcome or user decision.
      ledgerAttempt.cancel()
      refreshLedger(ledgerAttempt)
      if (aiRequestRef.current?.id === requestId) {
        aiRequestRef.current = null
        setAssistantBusy(false)
      }
    }
  }

  /** Prijedlog dijagrama iz teksta aktivne sekcije; zapis ide u isti lokalni AI ledger kao i ostali prijedlozi. */
  const suggestDiagram = async (kind: DiagramKind, selectionText: string): Promise<DiagramSuggestion> => {
    if (!manuscript || !activeSection) throw new Error('Otvori sekciju iz koje se dijagram slaže.')
    if (!user) throw new Error('Prijavi se kako bi Katedra mogla pripremiti prijedlog.')
    // Kratka oznaka (riječ, dvije) nije građa za dijagram, pa se tada čita cijela sekcija.
    const marked = selectionText.trim().length >= 80 ? selectionText.trim() : ''
    const text = marked || documentText(activeSection.content)
    if (!text.trim()) throw new Error('Sekcija još nema teksta iz kojeg bi se složio dijagram.')
    const attempt = createAiLedgerAttempt(getBrowserStorage(), {
      projectId: manuscript.projectId, proposalId: globalThis.crypto?.randomUUID?.() || `dijagram-${Date.now().toString(36)}`, sectionId: activeSection.id, action: 'diagram',
    })
    try {
      const answer = await streamAiTask({
        manuscript,
        task: { kind: 'diagram', sectionId: activeSection.id, diagramKind: kind, ...(marked ? { selection: marked } : {}) },
        onResponse: (response) => attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id')),
        onText: () => {},
      })
      attempt.complete()
      const suggestion = parseDiagramSuggestion(answer, text)
      if (!suggestion || suggestion.kind !== kind) throw new Error('U tekstu nema dovoljno građe za ovu vrstu dijagrama. Odaberi drugu vrstu ili upiši retke.')
      return suggestion
    } catch (error) {
      attempt.fail()
      if (error instanceof ChatStreamError && error.status === 402 && error.reason !== 'cap-reached') setPassOpen(error.reason === 'budget' ? 'budget' : true)
      throw error
    } finally {
      refreshLedger(attempt)
    }
  }

  /** Chapters from "Napiši rad uživo" enter the manuscript only here, after the user accepted them, behind a restore point. */
  const acceptLiveChapters = async (items: LiveAcceptanceItem[]): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || items.length === 0) return false
    // Idempotentno po sekciji: tekst koji je vec u sekciji (drugi uredaj, ponovni prihvat) se ne
    // dodaje drugi put, a sekcija promijenjena nakon pokretanja pisanja (ili dok se sprema tocka
    // vracanja) se ne puni slijepo i prihvat se ne javlja kao uspjesan.
    const plan = await planLiveAcceptance({
      read: () => manuscriptRef.current,
      items,
      now: new Date().toISOString(),
      // Prihvat samo dodaje tekst, pa ga puna ili blokirana pohrana ne smije zaustaviti: tada je izlaz izvoz, a obavijest je već vidljiva.
      snapshot: async (snapshotOf) => { await archiveManuscriptVersion(snapshotOf, 'Prije prihvata AI poglavlja (rad uživo)') },
    })
    if (plan.ok === false) {
      setAssistantError(plan.reason === 'missing'
        ? 'Poglavlje više ne postoji u rukopisu pa ga nije moguće prihvatiti.'
        : plan.reason === 'snapshot'
          ? 'Prijedlog nije moguće spremiti u lokalnu verziju.'
          : 'Sekcija je u međuvremenu dobila drugi tekst (možda na drugom uređaju). Osvježi rukopis i odluči ponovno.')
      return false
    }
    if (!plan.appended.length) return true
    clearAiContext()
    updateManuscript(plan.apply)
    plan.appended.forEach((sectionId) => {
      appendProcessLog(current.projectId, 'AI poglavlje (rad uživo)', sectionId)
      originLog.accept(current.sections.find((section) => section.id === sectionId), items.find((item) => item.sectionId === sectionId)?.text ?? '', 'AI poglavlje (rad uživo)')
    })
    return true
  }

  /** Autopilot: the plan becomes the outline only while the manuscript is still empty, always behind a restore point. */
  const applyLivePlan = async (next: ManuscriptV1, baseline: ManuscriptV1): Promise<boolean> => {
    const current = manuscriptRef.current
    // The plan was made for `baseline`: any change of the outline (ids, titles, order, count) or any text keeps the plan as context only.
    if (!current || current.projectId !== next.projectId || !sameOutlineAndEmpty(current, baseline)) return false
    // Rukopis je prazan, pa točka vraćanja nije uvjet: bez nje se nema što izgubiti.
    await archiveManuscriptVersion(current, 'Prije plana rada (autopilot)')
    clearAiContext()
    updateManuscript((latest) => !sameOutlineAndEmpty(latest, baseline) ? latest : withAppliedPlan(latest, next, baseline))
    appendProcessLog(current.projectId, 'Plan rada (autopilot)', next.activeSectionId)
    return true
  }

  /** Student je uz plan potvrdio ili promijenio vrstu istraživanja: sprema se u rukopis kao njegova zadana vrsta. */
  const applyResearchKind = (kind: 'empirijski' | 'teorijski') => {
    updateManuscript((latest) => latest.meta.researchKind === kind ? latest : { ...latest, meta: { ...latest.meta, researchKind: kind } })
  }

  /** Odgovor na "Imaš li podatke?": zbirni rezultati i vrsta istraživanja; sirova tablica ostaje u dijalogu. */
  const applyStudentData = (data: StudentDataV1) => {
    updateManuscript((latest) => withStudentData(latest, data))
    if (manuscriptRef.current) appendProcessLog(manuscriptRef.current.projectId, data.results ? `Podaci studenta: N = ${data.results.n}` : 'Odgovor o podacima', manuscriptRef.current.activeSectionId)
  }

  /** Autopilot: izvori iz registara koje student nije uklonio ulaze na popis literature (samo dodavanje). */
  const applyLiveSources = async (sources: ManuscriptSourceV1[], projectId: string): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || current.projectId !== projectId) return false
    updateManuscript((latest) => latest.projectId !== projectId ? latest : { ...latest, sources: appendSources(latest.sources, sources) })
    appendProcessLog(projectId, `Izvori iz registara (autopilot): ${sources.length}`, current.activeSectionId)
    return true
  }

  /** Cijeli rad sa servera: djela koja je pisac našao i ispravci podataka. Nova djela čekaju probir relevantnosti u Literaturi. */
  const applyPaperSources = async (paper: WholePaperV1, projectId: string): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || current.projectId !== projectId) return false
    updateManuscript((latest) => latest.projectId !== projectId ? latest : { ...latest, sources: withPaperSources(latest.sources, paper) })
    appendProcessLog(projectId, `Literatura napisanog rada: ${paper.sources.length}`, current.activeSectionId)
    return true
  }

  /**
   * Probir relevantnosti (autopilot i Literatura): presude uz izvore i uklanjanje izvora iz registra koje probir nije
   * potvrdio. Uklanjanje je uvijek imenovano u bilješci koraka ili u Literaturi; ovdje ide i u lokalnu povijest projekta.
   */
  const applySourceScreening = async (update: SourceScreeningUpdate, projectId: string): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || current.projectId !== projectId) return false
    updateManuscript((latest) => latest.projectId !== projectId ? latest : { ...latest, sources: applyScreeningUpdate(latest.sources, update) })
    const removed = current.sources.filter((source) => update.remove.includes(source.id)).map((source) => source.title.slice(0, 80))
    appendProcessLog(projectId, `Provjera relevantnosti izvora: ${Object.keys(update.screenings).length} presuda${removed.length ? `, uklonjeno (nije relevantno za temu): ${removed.join('; ')}` : ''}`, current.activeSectionId)
    return true
  }

  const [mentorBlock, setMentorBlock] = useState<AcademicPolicyBlock | null>(null)

  // Owned here, above the writing/home/agent view switch, so unaccepted proposals survive in-project navigation.
  const [sessionStore] = useState(() => createLiveSessionStore())
  const liveWriting = useChatLiveWriting({ sessionStore, confirmDiscard: (count) => window.confirm(`Čeka te ${chaptersLabel(count)} o kojima još nisi odlučio. Ako počneš ispočetka, taj tekst se briše. Početi ispočetka?`), manuscript, signedIn: Boolean(user), serverAutopilot: serverAutopilotAvailable, onAccept: acceptLiveChapters, onApplyPlan: applyLivePlan, onResearchKind: applyResearchKind, sourceDiscovery: Boolean(user), onAddSources: applyLiveSources, onUpdateSources: applySourceScreening, onPaperSources: applyPaperSources, onPolicyBlock: (info) => { if (info.block?.mentorUnlockable) setMentorBlock(info.block) }, onNeedPass: () => setPassOpen(true) })
  useCitationCheckMemory(manuscript, liveWriting.session)
  const openStudio = () => {
    setCompletionScan(null)
    setProjectHome(false)
    setMobileView('editor')
    liveWriting.dismissRecovered()
    setStudioRequest((value) => value + 1)
  }

  const rejectProposal = () => {
    const attempt = aiLedgerAttemptRef.current
    if (attempt?.proposalId === proposal?.id && attempt.projectId === manuscript?.projectId) {
      attempt.decide('rejected')
      refreshLedger(attempt)
    }
    proposalRef.current = null
    setProposal(null)
    setApplyRequest(null)
  }

  const applyProposal = async (mode: 'replace' | 'append') => {
    if (!proposal || !activeSection || proposal.status !== 'ready' || !manuscript) return
    const guard = canApplyProposal(proposal, activeSection.id, activeSection.content)
    if (guard.ok === false) {
      if (guard.reason === 'stale') setProposal({ ...proposal, status: 'stale' })
      else setProposal(null)
      setApplyRequest(null)
      return
    }
    try {
      const request = await prepareProposalApplication({
        manuscript, proposal, mode,
        snapshot: async (value, reason) => { await storeRef.current?.snapshot(value, reason) },
        readCurrent: () => ({ manuscript: manuscriptRef.current, proposal: proposalRef.current }),
      })
      if (request) setApplyRequest(request)
      else setProposal((current) => current === proposal ? { ...current, status: 'stale' } : current)
    } catch {
      if (proposalRef.current === proposal) setAssistantError('Prijedlog nije moguće spremiti u lokalnu verziju.')
    }
  }

  const onApplied = (content: TiptapNode) => {
    if (!applyRequest || !activeSection || applyRequest.sectionId !== activeSection.id || proposal?.id !== applyRequest.id) {
      setApplyRequest(null)
      return
    }
    originLog.accept(activeSection, proposal.proposedText, proposal.action)
    updateSectionContent(content)
    appendProcessLog(manuscript?.projectId || '', proposal?.action || 'AI prijedlog', activeSection?.id || '')
    const attempt = aiLedgerAttemptRef.current
    if (attempt?.proposalId === proposal.id && attempt.projectId === manuscript?.projectId) {
      attempt.decide('accepted')
      refreshLedger(attempt)
    }
    setProposal((current) => current ? { ...current, status: 'accepted' } : current)
    setApplyRequest(null)
  }

  // Izvoz ide kroz dijalog: izgled iz Lekta profila, zadane vrijednosti označene, pa ponuda Lekta provjere.
  const [exportOpen, setExportOpen] = useState(false)
  const exportDocx = async () => {
    if (!manuscript) return
    setExportOpen(true)
  }

  const [pendingDocx, setPendingDocx] = useState<{ sections: Extract<DocxImportResult, { ok: true }>['sections']; info: PendingDocxImport } | null>(null)

  const importDocx = async (file: File) => {
    if (!manuscript) return
    const result = await importDocxFile(file)
    if (result.ok === false) { window.alert(docxImportErrorMessage(result.reason)); return }
    setPendingDocx({
      sections: result.sections,
      info: { fileName: file.name, sectionTitles: result.sections.map((section) => section.title), wordCount: result.wordCount, notes: result.notes, hasExistingText: manuscriptHasContent(manuscript) },
    })
  }

  const confirmDocxImport = async (mode: ImportMode) => {
    if (!manuscript || !pendingDocx) return
    const { sections, info } = pendingDocx
    if (info.hasExistingText) {
      // Undo path: a confirmed version (Povijest verzija), taken before anything changes.
      if (!(await archiveManuscriptVersion(manuscript, `Prije uvoza Word dokumenta: ${info.fileName}`)) && !window.confirm('Sigurnosna kopija trenutnog teksta nije se mogla spremiti u lokalnu povijest verzija. Uvozom možeš izgubiti postojeći tekst. Prvo preuzmi backup (JSON) ako ga želiš zadržati. Uvesti svejedno?')) return
    }
    if (mode === 'append' && !canAppendImportedSections(manuscript, sections)) {
      window.alert(`Rukopis bi imao više od ${MANUSCRIPT_MAX_SECTIONS} poglavlja. Odaberi "Zamijeni postojeći tekst" ili uvezi kraći dokument.`)
      return
    }
    clearAiContext()
    updateManuscript((current) => ({ ...applyImportedSections(current, sections, mode) }))
    setPendingDocx(null)
  }

  const importTextFile = async (file: File) => {
    if (/\.docx$/i.test(file.name)) { await importDocx(file); return }
    if (!manuscript || !activeSection) return
    const fileValidation = validateTextImport(file)
    if (fileValidation.ok === false) {
      window.alert(fileValidation.reason === 'extension' ? 'Odaberi .txt ili .md datoteku.' : 'Odaberi .txt ili .md datoteku manju od 2 MB.')
      return
    }
    try {
      const text = await file.text()
      if (!validateImportedText(text).ok) {
      window.alert('Odabrana datoteka nema tekstualni sadržaj.')
      return
    }
      await storeRef.current?.snapshot(manuscript, `Uvoz teksta: ${file.name}`)
      clearAiContext()
      updateManuscript((current) => ({
        ...current,
        sections: current.sections.map((section) => section.id === activeSection.id ? {
          ...section,
          content: appendPlainText(section.content, text),
          status: 'draft',
          updatedAt: new Date().toISOString(),
        } : section),
      }))
    } catch {
      window.alert('Uvoz teksta nije uspio. Rukopis je ostao nepromijenjen.')
    }
  }

  const uploadComposerMaterial = async (file: File) => {
    if (!manuscript) return
    if (/\.(txt|md)$/i.test(file.name)) {
      const material = await readLocalTextMaterial(file)
      setComposerMaterials((current) => [...current.filter((entry) => entry.name !== material.name), material])
      return material
    }
    if (isDocxFile(file)) {
      const form = new FormData()
      form.set('file', file)
      const response = await fetch('/api/parse-docx', { method: 'POST', body: form }).catch(() => null)
      const body = await response?.json().catch(() => ({})) as Record<string, unknown> | undefined
      if (!response) throw new Error('DOCX trenutačno nije moguće pročitati zbog mrežne greške.')
      let material: ComposerMaterialV1
      if (response.ok && typeof body?.text === 'string') {
        material = {
          name: file.name,
          text: body.text,
          warnings: [...(body.truncated === true ? ['Sadržaj je skraćen na 250.000 znakova za razgovor.'] : []), ...(typeof body.notice === 'string' ? [body.notice] : [])],
          addedAt: new Date().toISOString(),
        }
      } else if (response.status === 401 || response.status === 503) {
        material = {
          ...createUnreadableMaterial(file),
          warnings: ['DOCX je dodan kao privitak, ali čitanje DOCX-a zahtijeva prijavu i aktivan analizator.'],
        }
      } else {
        throw new Error(typeof body?.error === 'string' ? body.error : 'DOCX nije moguće pročitati.')
      }
      setComposerMaterials((current) => [...current.filter((entry) => entry.name !== material.name), material])
      return material
    }
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || file.type.startsWith('image/')) {
      const material = createUnreadableMaterial(file)
      setComposerMaterials((current) => [...current.filter((entry) => entry.name !== material.name), material])
      return material
    }
    const form = new FormData()
    form.set('projectId', manuscript.projectId)
    form.set('kind', 'notes')
    form.set('file', file)
    const response = await fetch('/api/materials', { method: 'POST', body: form }).catch(() => null)
    const body = await response?.json().catch(() => ({})) as Record<string, unknown> | undefined
    if (!response) throw new Error('Materijal trenutačno nije moguće učitati zbog mrežne greške.')
    if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'Materijal nije moguće učitati.')
    const asset = body?.asset && typeof body.asset === 'object' ? body.asset as Record<string, unknown> : null
    const extractedText = typeof asset?.extractedText === 'string' ? asset.extractedText : undefined
    const warnings = Array.isArray(asset?.warnings) ? asset.warnings.filter((warning): warning is string => typeof warning === 'string') : []
    setComposerMaterials((current) => [
      ...current.filter((material) => material.name !== file.name),
      { name: typeof asset?.name === 'string' ? asset.name : file.name, text: extractedText, warnings },
    ])
  }

  // Obavijesti vrijede na svakom prikazu projekta, i iznad studija.
  const safetyNotices = manuscript && !booting ? <>
    {localSafety.conflict && <LocalConflictDialog stored={localSafety.conflict} mine={manuscript} notice={localSafety.notice} onResolve={(choice) => void localSafety.resolve(choice)} onDownload={() => downloadJson(manuscript)} />}
    <div className="pis-safety-stack">
      {localSafety.issue && <StorageIssueNotice key={localSafety.issue} issue={localSafety.issue} onExportDocx={() => setExportOpen(true)} onDownload={() => downloadJson(manuscript)} onRetry={() => void flushCurrentManuscript().catch(() => undefined)} />}
      {!localSafety.issue && liveWriting.sessionSaveFailed && <SafetyMessage>Pisanje uživo se ne sprema na ovom uređaju. Ne zatvaraj karticu dok ne prihvatiš poglavlja i ne preuzmeš rad.</SafetyMessage>}
      {!localSafety.conflict && localSafety.notice && <SafetyMessage onClose={localSafety.dismissNotice}>{localSafety.notice}</SafetyMessage>}
      {!localSafety.issue && versionProblem === 'failed' && <SafetyMessage onClose={() => setVersionProblem('seen')}>Nova verzija nije spremljena u povijest jer na uređaju nema mjesta ili pohrana ne radi. Zadnji tekst se i dalje sprema zasebno. Za svaki slučaj preuzmi sigurnosnu kopiju u Alatima.</SafetyMessage>}
      {liveWriting.writingElsewhere && <SafetyMessage>Pisanje uživo ovog rada otvoreno je u drugoj kartici. Nastavi ondje ili zatvori tu karticu pa se vrati ovamo.</SafetyMessage>}
      {liveWriting.recovered && !showOnboarding && <RecoveredWritingNotice recovered={liveWriting.recovered} canContinue={Boolean(user)} onContinue={() => { openStudio(); liveWriting.resume() }} onOpen={openStudio} onDiscard={() => { if (window.confirm('Odbaciti spremljeno pisanje? Plan i poglavlja koja nisi prihvatio brišu se s ovog uređaja. Prihvaćeni tekst ostaje u radu.')) liveWriting.discardRecovered() }} />}
    </div>
  </> : null

  if (booting || !manuscript) return <div className="pis-boot"><span className="pis-brand-mark">K</span><p>Otvaram tvoj rukopis…</p></div>
  if (showOnboarding) return <>
    <OnboardingFlow initialTip={initialTip} initialValues={onboardingInitialValues} scanMode={scanMode} initialStart={initialStart} onComplete={completeOnboarding} />
    {localProjects.length > 0 && <div className="pis-cloud-remote-wrap"><LocalProjectsList projects={localProjects} /></div>}
    {cloudSync.available && cloudSync.remoteProjects.length > 0 && <div className="pis-cloud-remote-wrap">
      {cloudSync.enabled
        ? <RemoteProjectsList projects={cloudSync.remoteProjects} localProjectIds={[manuscript?.projectId, ...localProjects.map((project) => project.projectId)]} />
        : <section className="pis-cloud-remote" aria-labelledby="pis-cloud-offer-title">
            <p className="pis-kicker">Spremljeno na računu</p>
            <h2 id="pis-cloud-offer-title">Na računu imaš spremljene radove</h2>
            <p className="pis-cloud-offer-copy">Uključi spremanje na račun i na ovom uređaju da ih otvoriš i nastaviš ovdje.</p>
            <CloudSyncControl status={cloudSync.status} lastSyncedAt={cloudSync.lastSyncedAt} notice={cloudSync.notice} loggedIn onEnable={cloudSync.enable} onDisable={cloudSync.disable} />
          </section>}
    </div>}
  </>
  if (completionScan) return <>
    {safetyNotices}
    {exportOpen && <DocxExportDialog manuscript={manuscript} onClose={() => setExportOpen(false)} />}
    <FreeProjectPlan
      projectId={manuscript.projectId}
      title={manuscript.title}
      scan={completionScan}
      authenticated={Boolean(user)}
      onContinue={() => setCompletionScan(null)}
      outline={manuscript.sections.map((section) => ({ id: section.id, title: section.title, targetWords: section.targetWords }))}
      workTypeLabel={manuscript.workType === 's' ? 'seminarski rad' : manuscript.workType === 'd' ? 'diplomski rad' : manuscript.workType === 'p' ? 'specijalistički rad' : manuscript.workType === 'r' ? 'doktorski rad' : 'završni rad'}
      institution={manuscript.meta.institution}
      citationStyle={manuscript.meta.citationStyle}
      onWrite={() => {
        // Plaćanje i pristup odlučuje Pass kao i dosad; ovdje se samo bira sljedeći zaslon.
        if (!passActive) { setPassOpen(true); return }
        setCompletionScan(null)
        if (user) {
          // Pisanje se otvara u prikazu pisanja, ne na početnoj stranici projekta.
          setProjectHome(false)
          setMobileView('editor')
          // Bez odgovora na "Imaš li podatke?" pokretanje preuzima launcher, koji prvo pita.
          if (!dataQuestionNeeded(manuscript)) liveWriting.start()
          setStudioRequest((value) => value + 1)
        }
      }}
    />
    <PassDialog open={Boolean(passOpen)} topUp={passOpen === 'budget' || (Boolean(passOpen) && liveWriting.session.error?.kind === 'budget')} cloudSync={cloudSync.enabled} sellablePasses={sellablePasses} projectId={manuscript.projectId} workType={manuscript.workType} projectTitle={manuscript.title} institution={manuscript.meta.institution} program={manuscript.meta.program} mentor={manuscript.meta.mentor} deadline={manuscript.meta.deadline} onClose={() => setPassOpen(false)} />
  </>
  /** Tekst koji se smije zamijeniti: potvrđeno zapisan u povijest ili, kad to nije moguće, preuzet kao datoteka uz potvrdu. */
  const secureCurrent = async (label: string): Promise<ManuscriptV1 | null> => {
    const result = await secureCurrentText({
      current: () => manuscriptRef.current?.projectId === manuscript.projectId ? manuscriptRef.current : null,
      archive: (value) => archiveManuscriptVersion(value, label),
      unsaved: replaceUnsaved,
    })
    if (result.status === 'secured') return result.value
    if (result.status === 'changing') window.alert('Tekst se upravo mijenja, pa ništa nije zamijenjeno. Pokušaj ponovno kad se pisanje zaustavi.')
    return null
  }
  /** Vraća poruku kad datoteka nije valjana kopija ovog rada. */
  const restoreBackup = async (file: File): Promise<string | null> => {
    try {
      const raw = await readBackup(file)
      const count = await importVersions(raw, manuscript.projectId)
      if (count) {
        setVersionRevision((value) => value + 1)
        return `Verzije iz datoteke su u Povijesti (${count}). Trenutni tekst nije promijenjen.`
      }
      const value: unknown = JSON.parse(raw)
      const restored = restoreJson(value, manuscript.projectId)
      const current = await secureCurrent('Prije vraćanja backupa')
      if (!current) return null
      clearAiContext()
      originLog.expectExternal()
      setManuscript((latest) => latest === current ? restored : latest)
      leaveTextElsewhere()
      // Tek kad je tekst zamijenjen: odustajanje ne smije promijeniti evidenciju.
      await restoreBackupRecords(getBrowserStorage(), manuscript.projectId, value)
      return null
    } catch (error) { return error instanceof SyntaxError ? 'Datoteka nije kopija rada iz Katedre (.json).' : error instanceof Error ? error.message : 'Backup nije valjan za ovaj projekt.' }
  }
  const leaveTextElsewhere = () => { clearTextElsewhere(getBrowserStorage(), manuscript.projectId); setTextElsewhere(false); setLocalWork(true) }
  if (textElsewhere) return <>{safetyNotices}<CloudSyncConflictDialog conflict={cloudSync.conflict} notice={cloudSync.notice} onResolve={(choice) => void cloudSync.resolveConflict(choice)} /><TextElsewhere
    title={manuscript.title}
    account={cloudSync.enabled && cloudSync.status === 'syncing' ? 'loading' : cloudSync.remoteProjects.some((item) => item.projectKey === manuscript.projectId) ? 'copy' : cloudSync.available ? 'none' : 'unavailable'}
    notice={cloudSync.notice}
    onUseAccount={cloudSync.enable}
    onRestore={restoreBackup}
    onStartHere={leaveTextElsewhere}
  /></>
  if (agenticPassActive && !effectiveProjectMode) return <>{safetyNotices}<div id="main-content" tabIndex={-1} className="pis-mode-gate" role="region" aria-label="Odabir načina rada"><ProjectModeOnboarding autonomousAvailable={agenticAvailable} onComplete={completeProjectMode} /></div></>
  if (!activeSection) return null

  const workspaceView: WorkspaceView = projectHome ? 'home' : effectiveAgenticMode ? agenticView : 'writing'
  // Only primary destinations (Literatura, Mentor, Predaja) highlight in the sidebar; secondary tools keep the underlying view active.
  const drawerNavItem: ProjectNavItem | null = drawerTab === 'sources' || drawerTab === 'mentor' || drawerTab === 'lekta' ? drawerTab : null
  const activeNavItem: ProjectNavItem = drawerOpen && drawerNavItem
    ? drawerNavItem
    : workspaceView === 'home'
    ? 'home'
    : effectiveAgenticMode
      ? 'studio'
      : 'writing'
  const selectAgenticPhase = (requestedPhase: AgenticWorkspacePhase) => {
    if (effectiveProjectMode === 'manual') return
    const nextPhase = nextAgenticWorkspacePhase(agenticView, requestedPhase)
    setDrawerOpen(false)
    setProjectHome(false)
    setAgenticMode(true)
    setAgenticView(nextPhase)
    persistWorkspaceView(manuscript.projectId, 'agents')
    persistAgenticWorkspacePhase(manuscript.projectId, nextPhase)
  }
  const navigateProject = (item: ProjectNavItem) => {
    if (effectiveProjectMode && !projectModeAllowsNavigation(effectiveProjectMode, item)) return
    const destination = projectNavigationDestination(item)
    if (destination.kind === 'home') {
      enterProjectOverview(manuscript.projectId)
      return
    }
    if (destination.kind === 'writing') {
      setDrawerOpen(false)
      setProjectHome(false)
      setAgenticMode(false)
      changeMobileView('editor')
      persistWorkspaceView(manuscript.projectId, 'writing')
      return
    }
    if (destination.kind === 'agentic') {
      // Radionica also covers what used to be "Revizija": keep the current run phase when already inside it.
      selectAgenticPhase(effectiveAgenticMode && agenticView !== 'preparation' ? agenticView : destination.phase)
      return
    }
    if (destination.kind === 'agentic-review') {
      selectAgenticPhase('review')
      return
    }
    setDrawerTab(destination.tab)
    setDrawerOpen(true)
  }
  const navigateNextAction = (destination: ProjectHomeDestination, sectionId?: string) => {
    if (destination === 'writing') {
      if (sectionId && sectionId !== manuscript.activeSectionId && manuscript.sections.some((section) => section.id === sectionId)) {
        clearAiContext()
        updateManuscript((current) => ({ ...current, activeSectionId: sectionId }))
      }
      navigateProject('writing')
      return
    }
    if (destination === 'preparation') {
      if (!agenticPassActive) {
        setPassOpen(true)
        return
      }
      selectAgenticPhase('preparation')
      return
    }
    if (destination === 'review') {
      selectAgenticPhase('review')
      return
    }
    setDrawerTab(destination)
    setDrawerOpen(true)
  }

  const changeMobileView = (view: MobileView) => {
    const nextView = normalizeMobileView(view)
    if (nextView === 'overview') {
      enterProjectOverview(manuscript.projectId)
      return
    }

    setMobileView(nextView)
    writeStorage(getBrowserStorage(), `${MOBILE_VIEW_PREFIX}${manuscript.projectId}`, nextView)
    setProjectHome(false)
    setAgenticMode(false)
    persistWorkspaceView(manuscript.projectId, 'writing')
  }

  const openManuscriptSection = (sectionId: string) => {
    if (!manuscript.sections.some((section) => section.id === sectionId)) return
    clearAiContext()
    updateManuscript((current) => ({ ...current, activeSectionId: sectionId }))
    changeMobileView('editor')
  }

  const openAssistantForStep = (sectionId?: string) => {
    if (sectionId && manuscript.sections.some((section) => section.id === sectionId)) {
      clearAiContext()
      updateManuscript((current) => ({ ...current, activeSectionId: sectionId }))
    }
    changeMobileView('assistant')
  }

  /** Vraća spremljenu verziju rukopisa; prije toga se potvrđeno sprema trenutni tekst (ploča Povijest i Pregled rada u studiju). */
  const restoreVersion = async (versionId: string) => {
    const target = (await loadVersions(manuscript.projectId)).versions.find((version) => version.id === versionId)
    if (!target) { window.alert('Ova verzija više nije spremljena na ovom uređaju.'); setVersionRevision((value) => value + 1); return }
    const current = await secureCurrent('Prije vraćanja verzije')
    if (!current) return
    clearAiContext()
    originLog.expectExternal()
    setManuscript((latest) => latest === current ? restoreManuscriptVersion(current, target) : latest)
  }
  /** Odabrane promjene iz vraćenog Worda (Povijest i Pregled rada u studiju); prije unosa sprema se verzija. */
  const applyWordReturn = async (next: ManuscriptV1): Promise<boolean> => {
    if (!(await archiveManuscriptVersion(manuscript, 'Prije promjena iz Worda')) && !window.confirm('Sigurnosna kopija trenutnog teksta nije se mogla spremiti. Unijeti promjene svejedno?')) return false
    // Promjene su izračunate nad tekstom koji je student vidio; noviji se ne prepisuje.
    if (manuscriptRef.current !== manuscript) { window.alert('Rukopis se u međuvremenu promijenio, pa promjene iz Worda nisu unesene. Učitaj Word ponovno.'); return false }
    clearAiContext(); originLog.expectExternal(); setManuscript(next)
    return true
  }

  return (
    <>
      {bootError && <div className="pis-storage-warning" role="status">{bootError}</div>}
      {safetyNotices}
      <SharedSourceInbox projectId={manuscript.projectId} onAddSource={(source) => updateManuscript((current) => ({ ...current, sources: mergeSourceLists(current.sources, [source]) }))} />
      <CloudSyncConflictDialog conflict={cloudSync.conflict} notice={cloudSync.notice} onResolve={(choice) => void cloudSync.resolveConflict(choice)} />
      <WorkspaceShell
        manuscript={manuscript}
        signedIn={Boolean(user)}
        saveStatus={saveStatusOf(manuscript, lastSave, cloudSync.onAccount)}
        syncStatus={syncStatus}
        activeMobileView={mobileView}
        onMobileViewChange={changeMobileView}
        onExport={() => void exportDocx()}
         onOpenTools={effectiveProjectMode === 'autonomous' ? undefined : () => { setDrawerTab('plan'); setDrawerOpen(true) }}
        activeNavItem={activeNavItem}
        onNavigate={navigateProject}
        workType={manuscript.workType}
        view={workspaceView}
         projectLocked={effectiveAgenticMode && agenticPassActive}
         projectMode={effectiveProjectMode}
         focusMode={focusMode}
        agenticContent={effectiveAgenticMode ? <AgentStudioShell manuscript={manuscript} passActive={agenticPassActive} phase={agenticView} onOpenWriting={effectiveProjectMode === 'autonomous' ? undefined : () => navigateProject('writing')}><PaidProjectSetup projectId={manuscript.projectId} passActive={agenticPassActive} passSellable={isPassSellable(manuscript.workType, sellablePasses)} sectionIds={manuscript.sections.map((section) => section.id)} manuscript={manuscript} requestedPhase={agenticView} onPhaseChange={selectAgenticPhase} onContextUpdated={(nextManuscript) => updateManuscript(() => nextManuscript)} onAcceptDraft={acceptAgenticDraft} onOpenSection={openManuscriptSection} onOpenAssistant={effectiveProjectMode === 'autonomous' ? undefined : openAssistantForStep} lockedMode={effectiveProjectMode === 'autonomous' ? 'autonomous' : undefined} webResearchAvailable={webResearchAvailable} /></AgentStudioShell> : undefined}
        projectHome={projectHome ? <><ProjectHome manuscript={manuscript} passActive={passActive} syncStatus={syncStatus} cloudSync={cloudSync.enabled} onNavigate={navigateNextAction} />{localProjects.length > 0 && <div className="pis-cloud-remote-wrap"><LocalProjectsList projects={localProjects} /></div>}</> : undefined}
        account={authLoading ? <span className="pis-account">Provjera računa…</span> : user ? (
          <div className="pis-account-group">
            <CloudSyncControl status={cloudSync.status} lastSyncedAt={cloudSync.lastSyncedAt} notice={cloudSync.notice} loggedIn onEnable={cloudSync.enable} onDisable={cloudSync.disable} />
            <a className="pis-account" href="/racun">{user.email || 'Moj račun'}</a>
            <PassStatusButton status={effectivePassStatus} workType={manuscript.workType} sellablePasses={sellablePasses} onOpen={() => setPassOpen(true)} />
          </div>
        ) : <a className="pis-account" href={`/prijava?redirect=${encodeURIComponent(buildProjectAuthRedirect(manuscript.projectId))}`}>Prijava</a>}
        outline={
          <OutlinePanel
            manuscript={manuscript}
             onActivate={(sectionId) => { clearAiContext(); updateManuscript((current) => ({ ...current, activeSectionId: sectionId })); changeMobileView('editor') }}
             onAdd={() => { clearAiContext(); updateManuscript((current) => { const section = createSection({ title: 'Novo poglavlje', order: current.sections.length }); return { ...current, sections: [...current.sections, section], activeSectionId: section.id } }) }}
             onMove={(sectionId, offset) => { clearAiContext(); updateManuscript((current) => { const index = current.sections.findIndex((section) => section.id === sectionId); return { ...current, sections: moveSection(current.sections, sectionId, index + offset) } }) }}
             onRemove={(sectionId) => { clearAiContext(); updateManuscript((current) => { const sections = removeSection(current.sections, sectionId); return { ...current, sections, activeSectionId: current.activeSectionId === sectionId ? sections[0].id : current.activeSectionId } }) }}
            onRename={(sectionId, title) => updateManuscript((current) => ({ ...current, sections: current.sections.map((section) => section.id === sectionId ? { ...section, title } : section) }))}
            onStatus={(sectionId, status: ManuscriptSectionStatus) => updateManuscript((current) => ({ ...current, sections: current.sections.map((section) => section.id === sectionId ? { ...section, status } : section) }))}
          />
        }
        editor={<>
          <ListenPanel key={activeSection.id} section={activeSection} />
          <ManuscriptEditor section={activeSection} citations={activeSection.kind === 'references' ? undefined : { projectId: manuscript.projectId, sources: manuscript.sources }} acceptedFlash={acceptedFlash} onChange={updateSectionContent} onSelectionChange={setSelection} placeRequest={placeRequest} onPlaceOpened={() => setPlaceRequest(null)} applyRequest={applyRequest} onApplied={onApplied} onApplyRejected={() => {
            setProposal((current) => current?.id === applyRequest?.id ? { ...current, status: 'stale' } : current)
            setApplyRequest(null)
            setAssistantError('Prijedlog nije primijenjen. Provjeri aktualni tekst i zatraži novi prijedlog.')
          }} displayStyle={manuscript.meta.displayStyle} displayRule={displayFacts.rule} citesInText={displayFacts.citesInText} proofreading={displayFacts.language !== 'en' || sectionRole(activeSection.title, activeSection.kind) === 'sazetak'} onDisplayStyleChange={(displayStyle) => updateManuscript((current) => ({ ...current, meta: { ...current.meta, displayStyle } }))} onSuggestDiagram={user ? suggestDiagram : undefined} />
        </>}
        assistant={<div className="pis-assistant-composer"><AiRuleNotice unitId={manuscript.meta.unitId} workType={manuscript.workType} /><LiveWritingLauncherView manuscript={manuscript} live={liveWriting} passActive={passActive || liveWriting.session.tasks.length > 0} passSellable={isPassSellable(manuscript.workType, sellablePasses)} signedIn={Boolean(user)} onOpenPass={() => setPassOpen(true)} openRequest={studioRequest} onOpenRequestHandled={() => setStudioRequest(0)} onExportDocx={() => void exportDocx()} onPrepareDefense={() => { setDrawerTab('defense'); setDrawerOpen(true) }} onStudentData={applyStudentData} onEditSection={(sectionId, content) => updateSectionContent(content, sectionId)} onRestoreVersion={(versionId) => void restoreVersion(versionId)} onApplyWordReturn={applyWordReturn} /><NarratePanel sectionId={activeSection.id} sectionTitle={activeSection.title} busy={assistantBusy} onDraft={(transcript) => void runAi('improve', NARRATION_INSTRUCTION, transcript)} /><WritingComposer sectionTitle={activeSection.title} selectionText={selection?.text} proposal={visibleProposal} proposalNotes={visibleProposal && proposalNotes?.proposalId === visibleProposal.id ? proposalNotes.notes : undefined} busy={assistantBusy} materials={composerMaterials} onRun={(action, instruction) => runAi(action, instruction)} onUpload={uploadComposerMaterial} onRemoveUpload={(name) => setComposerMaterials((current) => current.filter((material) => material.name !== name))} onAccept={() => void applyProposal('replace')} onInsert={() => void applyProposal('append')} onReject={rejectProposal} onEdit={(text) => setProposal((current) => current ? { ...current, proposedText: text } : current)} onToggleFocus={() => setFocusMode((current) => !current)} preset={composerPreset} />{assistantError && <div className="pis-assistant-error" role="alert">{assistantError}</div>}</div>}
      />
      <ProjectDrawer
        open={drawerOpen}
        manuscript={manuscript}
        legacyChecks={legacyChecks}
        mentorTasks={mentorTasks}
        lektaSummary={lektaSummary}
        passActive={agenticPassActive}
        onClose={() => setDrawerOpen(false)}
        onMetaChange={(field, value) => updateManuscript((current) => ({ ...current, meta: { ...current.meta, [field]: value } }))}
        onRequestedLengthChange={(requestedLength) => updateManuscript((current) => ({ ...current, meta: { ...current.meta, requestedLength } }))}
        onAuthorStyleChange={(authorStyle) => updateManuscript((current) => ({ ...current, meta: { ...current.meta, authorStyle } }))}
        onAddSource={(source: ManuscriptSourceV1) => updateManuscript((current) => ({ ...current, sources: mergeSourceLists(current.sources, [source]) }))}
        onRemoveSource={(id) => updateManuscript((current) => ({ ...current, sources: current.sources.filter((source) => source.id !== id) }))}
        onUpdateSources={(update) => void applySourceScreening(update, manuscript.projectId)}
        onReplaceSource={(next: ManuscriptSourceV1) => updateManuscript((current) => ({ ...current, sources: current.sources.map((source) => source.id === next.id ? next : source) }))}
        onAddMentorTask={(text) => { const next = [...mentorTasks, { id: `mentor-${Date.now().toString(36)}`, text, done: false, sectionId: activeSection.id }]; setMentorTasks(next); writeStorage(getBrowserStorage(), `${MENTOR_PREFIX}${manuscript.projectId}`, JSON.stringify(next)) }}
        onImportMentorFeedback={(items) => { const added = feedbackToTasks(manuscript, items, mentorTasks); if (added.length) { const next = [...mentorTasks, ...added]; setMentorTasks(next); writeStorage(getBrowserStorage(), `${MENTOR_PREFIX}${manuscript.projectId}`, JSON.stringify(next)) } return added.length }}
        onWorkOnMentorTask={(task) => { if (!task.sectionId) return; setDrawerOpen(false); openAssistantForStep(task.sectionId); setComposerPreset({ id: Date.now(), action: 'improve', text: mentorFixInstruction(task) }) }}
        onToggleMentorTask={(id) => { const next = mentorTasks.map((task) => task.id === id ? { ...task, done: !task.done } : task); setMentorTasks(next); writeStorage(getBrowserStorage(), `${MENTOR_PREFIX}${manuscript.projectId}`, JSON.stringify(next)) }}
        onBackup={() => downloadJson(manuscript)}
        onRestore={(file) => void restoreBackup(file).then((problem) => { if (problem) window.alert(problem) })}
        onImportText={(file) => void importTextFile(file)}
        onAcceptDraft={acceptAgenticDraft}
        requestedTab={drawerTab}
        onTabChange={setDrawerTab}
        historyEntries={(readJson<Array<{ occurredAt?: unknown; action?: unknown; sectionId?: unknown }>>(`katedra_manuscript_log:${manuscript.projectId}`) || []).flatMap((entry) => typeof entry.occurredAt === 'string' && typeof entry.action === 'string' && typeof entry.sectionId === 'string' ? [{ occurredAt: entry.occurredAt, action: entry.action, sectionId: entry.sectionId }] : [])}
        aiLedger={localAiLedger || undefined}
        versionHistory={versionHistory}
        readOrigin={originLog.read}
        onOpenPlace={(place) => { setDrawerOpen(false); openManuscriptSection(place.sectionId); setPlaceRequest(place) }}
        damagedVersions={versionHistory.damaged.length}
        onDownloadVersion={(versionId) => { const target = versionHistory.versions.find((version) => version.id === versionId); if (target) downloadJson(target.manuscript) }}
        onDownloadAllVersions={() => void versionsFile(manuscript.projectId).then((body) => { if (body) downloadFile(body, `katedra-verzije-${manuscript.projectId}.json`) }).catch(() => window.alert('Verzije trenutačno nije moguće pročitati.'))}
        onDownloadDamagedCopies={() => versionHistory.damaged.forEach((copy) => downloadJson(copy.manuscript, copy.projectId))}
        onSaveVersion={() => {
          void keepVersion(manuscript, 'manual').then((kept) => { if (!kept) window.alert('Verzija nije spremljena jer pohrana preglednika nije dostupna ili je puna. Preuzmi sigurnosnu kopiju kao datoteku.') })
        }}
        onRestoreVersion={(versionId) => void restoreVersion(versionId)}
        onApplyWordReturn={applyWordReturn}
        ledgerWarning={ledgerWarning}
        onExportAiLedger={() => {
          const snapshot = readAiLedger(getBrowserStorage(), manuscript.projectId)
          if (snapshot.status !== 'available') { window.alert('Lokalna AI evidencija nije dostupna za izvoz.'); return }
          const url = URL.createObjectURL(new Blob([exportAiLedger(getBrowserStorage(), manuscript.projectId)], { type: 'application/json' }))
          const anchor = document.createElement('a'); anchor.href = url; anchor.download = `katedra-ai-ledger-${manuscript.projectId}.json`; anchor.click(); URL.revokeObjectURL(url)
        }}
      />
      {exportOpen && manuscript && <DocxExportDialog manuscript={manuscript} onClose={() => setExportOpen(false)} />}
      {pendingDocx && <DocxImportDialog pending={pendingDocx.info} onChoose={(mode) => void confirmDocxImport(mode)} onCancel={() => setPendingDocx(null)} />}
      {checkoutNotice && <div className="pis-checkout-notice" role="status"><span>{checkoutNotice}</span><button type="button" onClick={() => setCheckoutNotice('')} aria-label="Zatvori obavijest">×</button></div>}
      <MentorPermissionDialog open={Boolean(mentorBlock)} projectId={manuscript.projectId} block={mentorBlock} onClose={() => setMentorBlock(null)} onUnlocked={() => { setMentorBlock(null); liveWriting.resumeAfterPolicyUnlock() }} />
      <PassDialog
        open={Boolean(passOpen)}
        topUp={passOpen === 'budget' || (Boolean(passOpen) && liveWriting.session.error?.kind === 'budget')}
        cloudSync={cloudSync.enabled}
        sellablePasses={sellablePasses}
        projectId={manuscript.projectId}
        workType={manuscript.workType}
        projectTitle={manuscript.title}
        institution={manuscript.meta.institution}
        program={manuscript.meta.program}
        mentor={manuscript.meta.mentor}
        deadline={manuscript.meta.deadline}
        onClose={() => setPassOpen(false)}
      />
    </>
  )
}

function readJson<T>(key: string): T | null {
  try { return JSON.parse(readStorage(getBrowserStorage(), key) || 'null') as T | null } catch { return null }
}

function readLektaSummary(manifest: Record<string, unknown>): LektaWorkspaceSummary {
  const score = typeof manifest.lektaScore === 'number' ? manifest.lektaScore : null
  const issues = Array.isArray(manifest.lektaIssues)
    ? manifest.lektaIssues.filter((issue): issue is Record<string, unknown> => Boolean(issue && typeof issue === 'object')).map((issue) => ({
      id: String(issue.id || ''),
      label: typeof issue.label === 'string' ? issue.label : undefined,
      severity: typeof issue.severity === 'string' ? issue.severity : undefined,
      status: typeof issue.status === 'string' ? issue.status : undefined,
    })).filter((issue) => issue.id)
    : []
  return {
    score,
    checkedAt: typeof manifest.lektaCheckedAt === 'string' ? manifest.lektaCheckedAt : '',
    fixedTotal: typeof manifest.lektaFixedTotal === 'number' ? manifest.lektaFixedTotal : 0,
    issues,
  }
}

function persistManifest(manuscript: ManuscriptV1) {
  const previous = readJson<Record<string, unknown>>('rp_manifest') || {}
  writeStorage(getBrowserStorage(), 'rp_manifest', JSON.stringify({ ...previous, v: 1, projectId: manuscript.projectId, topic: manuscript.title, workType: manuscript.workType, institution: manuscript.meta.institution || '', program: manuscript.meta.program || '', mentor: manuscript.meta.mentor || '', citationStyle: manuscript.meta.citationStyle || '', unitId: manuscript.meta.unitId || '', profileId: manuscript.meta.profileId || '', deadline: manuscript.meta.deadline || '' }))
}

function persistWorkspaceView(projectId: string, view: WorkspaceViewPreference) {
  if (!projectId) return
  writeStorage(getBrowserStorage(), `${WORKSPACE_VIEW_PREFIX}${projectId}`, view)
}

function persistAgenticWorkspacePhase(projectId: string, phase: AgenticWorkspacePhase) {
  if (!projectId) return
  writeStorage(getBrowserStorage(), `${AGENTIC_PHASE_PREFIX}${projectId}`, phase)
}

function appendProcessLog(projectId: string, action: string, sectionId: string) {
  const key = `katedra_manuscript_log:${projectId}`
  const current = readJson<Array<Record<string, unknown>>>(key) || []
  current.push({ occurredAt: new Date().toISOString(), kind: 'ai_proposal_accepted', action, sectionId, userApproved: true })
  writeStorage(getBrowserStorage(), key, JSON.stringify(current.slice(-200)))
}

function downloadJson(manuscript: ManuscriptV1, projectId = manuscript.projectId) {
  downloadFile(backupJson(getBrowserStorage(), manuscript, projectId), `katedra-backup-${projectId}.json`)
}

function downloadFile(body: string, name: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click()
  // Velika datoteka se još čita nakon klika; odmah poništena poveznica prekinula bi preuzimanje.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Datoteka s verzijama velikog rada ima desetke MB; granica samo čuva karticu od sasvim pogrešne datoteke. */
const BACKUP_MAX_BYTES = 200_000_000
async function readBackup(file: File): Promise<string> {
  if (file.size > BACKUP_MAX_BYTES) throw new Error('Datoteka je prevelika (najviše 200 MB).')
  return file.text()
}

function restoreJson(value: unknown, projectId: string): ManuscriptV1 {
  const result = validateManuscriptBackup(value, projectId, LOCAL_LIMITS)
  if (result.ok === false) throw new Error(result.error)
  return { ...result.value, updatedAt: new Date().toISOString() }
}

