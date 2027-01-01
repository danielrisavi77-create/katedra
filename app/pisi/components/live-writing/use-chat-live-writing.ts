'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'

import { createAiLedgerAttempt } from '../../../../lib/manuscript/ai-ledger'
import { storedAiStatement } from '../../../../lib/manuscript/ai-statement'
import { serverLedgerId } from '../../../../lib/manuscript/server-autopilot'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { screenSourcesTask, streamAiTask } from '../../../../lib/manuscript/ai-task-client'
import { sourcesForAi, type SourceScreeningUpdate } from '../../../../lib/manuscript/source-verdict'
import { citationEvidence, citationParts } from '../../../../lib/evidence/citation-evidence'
import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import { chapterEvidence, planStepEvidence, readSourceIds, runSourceStage, serverRunEvidence, SOURCE_GRACE_MS } from '../../../../lib/writing/source-stage'
import { discoverTopic } from '../../../../lib/manuscript/source-discovery'
import { splitAnswerNotes } from '../../../../lib/academic/answer-notes'
import { ChatStreamError, readBudgetHeaders, readMinSourcesHeader, readResearchHeaders } from '../../../../lib/manuscript/chat-stream'
import type { StudioBudget } from './live-writing-studio'
import { applyPlanToManuscript, assembleBody, attachPlanToSections, buildAssumptions, aiStatementNeed, chapterSectionsToWrite, parsePlanLoose, planApplicability, summarySectionsToWrite } from '../../../../lib/manuscript/autopilot'
import { explainLength } from '../../../../lib/academic/requested-length'
import { approvalBlocks, approvePlan as approvedPlanFor, isPlanApproved, researchKindMismatch } from '../../../../lib/academic/plan-gate'
import { citedShortfall } from '../../../../lib/academic/plan-consistency'
import { mergeFindings, parseCitationCheckResponse, scanChapterCitations } from '../../../../lib/manuscript/citation-check'
import { ownNumbers } from '../../../../lib/empirical/data/check'
import { checkCitationsInParts } from '../../../../lib/manuscript/citation-chunks'
import { reviewCitationCheck } from '../../../../lib/manuscript/citation-review'
import { manuscriptCitationStyle } from '../../../../lib/academic/citation-style'
import { loadCitationLayer, loadProfileHint } from '../../../../lib/academic/profile-hint-client'
import { createLiveSession, isChapterTask, liveReducer, nextPendingTaskId, sessionDrafts, undecidedChapterIds, type LiveErrorKind, type LiveSession, type LiveTask } from '../../../../lib/manuscript/live-writing'
import { parseAcademicPolicyBlock, type AcademicPolicyBlock } from '../../../../lib/academic-suite/mentor-permission-client'
import { sectionRole } from '../../../../lib/academic/section-roles'
import { countDocumentWords } from '../../../../lib/manuscript/model'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { LegacyWorkType, ManuscriptSectionV1, ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import type { WholePaperV1 } from '../../../../lib/manuscript/whole-paper'
import type { LiveAcceptanceItem } from '../../../../lib/manuscript/live-acceptance'
import { useServerAutopilotLink, type ServerStartOutcome } from './use-server-autopilot'
import { writeCheckedRounds } from '../../../../lib/writing/checked-chapter'
import { chapterCheckContext, MAX_PLAN_REVISIONS, planFromAnswer, planSignals, previousChapterFor } from '../../../../lib/writing/rules'
import { fixAuditFindings, reviewWholePaper } from '../../../../lib/writing/final-review-step'
import { repairChapterSources } from '../../../../lib/writing/source-repair-step'
import { useLiveSessionKeeper } from './use-live-session-keeper'
import { writingBasis, type LiveSessionStore } from '../../../../lib/manuscript/live-session-store'
import { MAX_CHECK_ATTEMPTS } from '../../../../lib/agents/autopilot-checks'

const HOLD_MS = 450
/** Najviše promjena plana (svaka je plaćeni poziv modela) u jednom pokretanju. */

/**
 * Plan čeka studentovu izričitu odluku (odluka vlasnika 2026-12-12, katedra-pkg plan.md §4): nema
 * isteka vremena ni automatskog nastavka. Odobrenje prolazi samo plan koji prolazi PLAN GATE.
 */
interface ApprovalControl {
  workType: LegacyWorkType
  finish: (value: 'approve' | 'revise' | 'abort') => void
}
/** Profil je neobavezan: ako ne stigne brzo, piše se bez njega (struka i zadani dijalekt). */
const PROFILE_TIMEOUT_MS = 2500

export type LiveChapterAcceptance = LiveAcceptanceItem

/** Zadatak na kojem studio pokazuje ishod nastavka na serveru (blokirani, sljedeci ili zavrsni). */
function outcomeTaskId(session: LiveSession): string | null {
  return session.error?.taskId ?? nextPendingTaskId(session) ?? session.tasks.find((task) => task.kind === 'review')?.id ?? null
}

/** Sections the live run will write: chapters and conclusion that have no text yet (sažetak ide zadnji, kao zaseban korak). */
export function writableSections(manuscript: ManuscriptV1): ManuscriptSectionV1[] {
  return chapterSectionsToWrite(manuscript)
}

export function buildChatLiveTasks(manuscript: ManuscriptV1): LiveTask[] {
  const sections = writableSections(manuscript)
  const sources: LiveTask = { id: 'sources', kind: 'sources', title: 'Izvori', status: 'pending' }
  const plan: LiveTask = { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' }
  return [
    // Izvori prije plana (katedra-pkg katedra-lite plan.md: plan imenuje izvore po poglavlju i potpoglavlju): plan
    // vidi otkrivene izvore s ključevima I1, I2 ... i može ih rasporediti; plan nastao prije izvora to ne može.
    // Rad bez naslova nema temu za pretragu registara, pa tada pretraga čeka pitanje i tezu iz plana (stari red).
    ...(discoverTopic(manuscript) ? [sources, plan] : [plan, sources]),
    ...sections.map((section): LiveTask => ({ id: `chapter:${section.id}`, kind: 'chapter', title: section.title, status: 'pending', sectionId: section.id })),
    // Sažetak se piše zadnji, iz gotovih poglavlja; engleski se prevodi iz hrvatskog.
    ...summarySectionsToWrite(manuscript).map(({ section }): LiveTask => ({ id: `summary:${section.id}`, kind: 'summary', title: section.title, status: 'pending', sectionId: section.id })),
    { id: 'statement', kind: 'statement', title: 'Izjava o korištenju AI alata', status: 'pending' },
    { id: 'audit', kind: 'audit', title: 'Završni pregled', status: 'pending' },
    { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
  ]
}

export function classifyChatError(error: unknown): { kind: LiveErrorKind; message: string } {
  if (error instanceof ChatStreamError) {
    if (error.status === 401) return { kind: 'auth', message: error.message }
    if (error.reason === 'budget') return { kind: 'budget', message: error.message }
    if (error.status === 402) return { kind: /limit/i.test(error.message) ? 'limit' : 'billing', message: error.message }
    // Institucijska politika: fakultet ne dopušta AI tekst. Ne zaobilazi se, pisanje staje.
    if (error.status === 403) return { kind: 'policy', message: error.message }
    return { kind: 'generic', message: error.message }
  }
  return { kind: 'generic', message: error instanceof Error ? error.message : 'Pisanje nije uspjelo.' }
}

/** Hrvatski sažetak iz kojeg se prevodi engleski: prijedlog iz studija (ne odbačen) ili tekst iz rukopisa. */
function summarySourceText(manuscript: ManuscriptV1, session: LiveSession, proposed: Record<string, string>): string {
  for (const section of manuscript.sections) {
    if (sectionRole(section.title, section.kind) !== 'sazetak') continue
    const text = (proposed[section.id] ?? '').trim() || assembleBody({ sections: [section] }, {}, { includeSummary: true }).map((item) => item.text).join('\n\n')
    if (text) return text
  }
  void session
  return ''
}

function hold(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

export interface PolicyBlockInfo {
  taskId: string
  message: string
  capability?: string
  stance?: string
  /** Server says a mentor permission can lift the block. */
  mentorUnlockable: boolean
  /** Parsed 403 body for the mentor-permission dialog; null when the body was not a well-formed policy block. */
  block: AcademicPolicyBlock | null
}

export interface ChatLiveWritingOptions {
  /** Called when /api/chat answers 403 (institution policy): the studio stops and shows why; the host may offer a mentor-permission dialog. */
  onPolicyBlock?: (info: PolicyBlockInfo) => void
  manuscript: ManuscriptV1 | null
  signedIn: boolean
  /** Writes accepted chapters into the manuscript (after a version snapshot). Resolves false when nothing was saved. */
  onAccept: (items: LiveChapterAcceptance[]) => Promise<boolean>
  /** Commits the plan-derived structure to the workspace (after a version snapshot). Resolves false when nothing was saved. */
  onApplyPlan?: (next: ManuscriptV1, baseline: ManuscriptV1) => Promise<boolean>
  /** Sprema vrstu istraživanja koju je student potvrdio ili promijenio uz plan (meta.researchKind rukopisa). */
  onResearchKind?: (kind: 'empirijski' | 'teorijski') => void
  onNeedPass?: () => void
  onLedgerChange?: () => void
  /**
   * Autopilot na serveru dostupan (KATEDRA_SERVER_AUTOPILOT i cijeli agentni tijek). Kad ga student
   * ukljuci, plan nastaje ovdje, a pisanje poglavlja tece na serveru i kad zatvori karticu.
   */
  serverAutopilot?: boolean
  /**
   * Korak "Izvori" traži izvore u registrima, dohvaća otvoreni puni tekst i ne pušta pisanje s
   * premalo izvora (source-stage.ts). Domaćin sprema dodane izvore kroz onAddSources.
   */
  sourceDiscovery?: boolean
  onAddSources?: (sources: ManuscriptSourceV1[], projectId: string) => Promise<boolean>
  /** Presude probira za izvore koji su već u radu i uklanjanje nerelevantnih izvora iz registra (source-stage.ts). */
  onUpdateSources?: (update: SourceScreeningUpdate, projectId: string) => Promise<boolean>
  /** Literatura cijelog rada sa servera (pipelineVersion 3): nova djela i ispravljeni podaci. */
  onPaperSources?: (paper: WholePaperV1, projectId: string) => Promise<boolean>
  /** Prozor za uklanjanje pronađenih izvora; 0 ga preskače. */
  sourceGraceMs?: number
  /** Lokalni odlomci izvora (zadano IndexedDB, u testovima memorija). */
  evidenceStore?: EvidenceStore
  /** Pisanje se čuva na uređaju i vraća nakon osvježavanja (use-live-session-keeper); bez njega živi samo u kartici. */
  sessionStore?: LiveSessionStore
  /** Novo pisanje bi odbacilo poglavlja koja čekaju odluku; false ga zaustavlja. */
  confirmDiscard?: (undecided: number) => boolean
}

/** Adapter A: one streamed `/api/chat` draft per section, in order, fed into the live session model. */
export function useChatLiveWriting(options: ChatLiveWritingOptions) {
  const [session, dispatch] = useReducer(liveReducer, undefined, () => createLiveSession('chat'))
  const sessionRef = useRef(session)
  const optionsRef = useRef(options)
  // Prije iscrtavanja, ne u pasivnom efektu: brz klik na tek prikazan gumb inače vidi stari rukopis i tiho ne pokrene pisanje.
  useLayoutEffect(() => { optionsRef.current = options })
  const controllerRef = useRef<AbortController | null>(null)
  const pauseRef = useRef(false)
  const runningRef = useRef(false)
  const policyRef = useRef(false)
  /** Pokretanje na serveru nije jasno zavrsilo: dok se ne provjeri aktivni run, preglednik ne pise. */
  const uncertainRef = useRef(false)
  /** Mentorova potvrda je spremljena; nastavak na serveru ceka da student odluci o isporucenim poglavljima. */
  const continueRef = useRef(false)
  /**
   * Sekcije koje su runovi ovog lanca vec isporucili (prihvacene, odbacene). Zbirno kroz sve nastavke:
   * sync novog runa gradi poglavlja samo iz njegovih koraka, pa bi drugi nastavak inace zaboravio
   * sekciju odbacenu prije prvog i napisao je (i naplatio) ponovno.
   */
  const excludedRef = useRef(new Set<string>())
  /** Student je nastavio prekinuto pisanje uz ukljucen server: prvo nenapisano poglavlje ide serveru. */
  const handoffRef = useRef(false)
  /** Nastavak ceka render u kojem rukopis vec sadrzi upravo prihvacena poglavlja. */
  const [continueTick, setContinueTick] = useState(0)
  const continueHandledRef = useRef(0)
  const forbiddenRef = useRef<Promise<Record<string, unknown> | null> | null>(null)
  /** Preostali proracun Passa iz zadnjeg uspjesnog odgovora (Lekta 0219, ugovor v3); null bez podatka. */
  const [budget, setBudget] = useState<StudioBudget | null>(null)
  const trackResponse = useCallback((response: Response) => {
    forbiddenRef.current = response.status === 403 ? response.clone().json().then((body) => (body && typeof body === 'object' ? body as Record<string, unknown> : null)).catch(() => null) : null
    if (response.ok) { const next = readBudgetHeaders(response); if (next) setBudget(next) }
  }, [])
  const changeRef = useRef('')
  /** Vrsta istraživanja koju je student odabrao uz plan; null dok nije odabrao (tada vrijedi procjena servera). */
  const kindChoiceRef = useRef<'empirijski' | 'teorijski' | null>(null)
  /** Promjena vrste traži novi plan: ne troši promjene plana i ne zaustavlja se na njihovoj granici. */
  const kindSwitchRef = useRef(false)
  const approvalRef = useRef<ApprovalControl | null>(null)
  const approvedPlanRef = useRef<AutopilotPlan | null>(null)
  const [awaitingPlanApproval, setAwaitingPlanApproval] = useState(false)
  const ledgerRef = useRef(new Map<string, ReturnType<typeof createAiLedgerAttempt>>())
  const evidenceStoreRef = useRef<EvidenceStore | null>(null)
  const evidenceStore = useCallback((): EvidenceStore => {
    if (optionsRef.current.evidenceStore) return optionsRef.current.evidenceStore
    evidenceStoreRef.current ??= createEvidenceStore()
    return evidenceStoreRef.current
  }, [])

  const apply = useCallback((action: Parameters<typeof liveReducer>[1]) => {
    sessionRef.current = liveReducer(sessionRef.current, action)
    dispatch(action)
  }, [])

  const server = useServerAutopilotLink({
    available: Boolean(options.serverAutopilot),
    signedIn: options.signedIn,
    manuscript: options.manuscript,
    apply,
    sessionRef,
    onPaperSources: (paper, projectId) => optionsRef.current.onPaperSources?.(paper, projectId) ?? Promise.resolve(false),
    onPolicyBlock: (info) => { policyRef.current = true; optionsRef.current.onPolicyBlock?.(info) },
  })
  const serverRef = useRef(server)
  useLayoutEffect(() => { serverRef.current = server })
  const keeper = useLiveSessionKeeper({ store: options.sessionStore, manuscript: options.manuscript, session, sessionRef, apply, serverRunId: server.serverRunId, serverAutopilot: Boolean(options.serverAutopilot), tasksFor: buildChatLiveTasks })

  const available = useMemo(() => options.manuscript ? writableSections(options.manuscript).length + summarySectionsToWrite(options.manuscript).length : 0, [options.manuscript])

  /** Local scan first (instant), then one AI call (one per part for a long chapter). Returns true when the run must stop (billing, auth, limit). */
  const checkCitations = useCallback(async (manuscript: ManuscriptV1, taskId: string, sectionId: string, signal: AbortSignal): Promise<boolean> => {
    const chapter = sessionRef.current.chapters[taskId]
    if (!chapter) return false
    // Ista građa kao za pisanje poglavlja (RP8): lokalna provjera brojki i uputa provjere vide sažetke i odlomke.
    const plan = sessionRef.current.plan?.plan ?? null
    const own = await chapterEvidence(evidenceStore(), manuscript, sectionId, plan)
    // Primjer iz ranijeg poglavlja: provjera dobiva i odlomke citiranih izvora koje su dobila druga poglavlja.
    const other = own.length ? Object.values(await serverRunEvidence(evidenceStore(), manuscript, plan)).flat() : []
    if (signal.aborted) return true
    // Puni tekst s uređaja: tvrdnja s brojkom dobiva odlomak u kojem ta brojka stoji.
    const records = await evidenceStore().list(manuscript.projectId).catch(() => [])
    const evidence = citationEvidence(chapter.text, own, other, sourcesForAi(manuscript), records)
    const fullTextIds = await readSourceIds(evidenceStore(), manuscript)
    // Isti popis i isti redni brojevi izvora kao u zahtjevu modelu (manuscriptForAi): [1] znaci isti izvor lokalno i na serveru.
    const local = scanChapterCitations(chapter.text, sourcesForAi(manuscript), evidence, ownNumbers(manuscript))
    apply({ type: 'start_citation_check', taskId, findings: local.findings, uncitedSources: local.uncitedSources })
    try {
      // Dugo poglavlje ide u dijelovima (svaki dio je zaseban naplaceni poziv); nalazi se spajaju u isti oblik.
      const sources = sourcesForAi(manuscript)
      const checked = await checkCitationsInParts(chapter.text, (partText) => {
        // Dio dobiva građu izvora koje sam citira, cijelu onu koju je dobio pisac.
        const passages = partText === chapter.text ? evidence : citationEvidence(partText, own, other, sources, records)
        return streamAiTask({
          manuscript,
          task: { kind: 'citation_check', sectionId },
          context: { chapterText: partText, ...(passages.length ? { evidence: passages } : {}), ...(fullTextIds.length ? { fullTextIds } : {}) },
          signal,
          onText: () => {},
        })
      }, citationParts(chapter.text, own, sources, records))
      if (checked.ok === false) { apply({ type: 'citation_check_failed', taskId, message: 'AI provjera nije uspjela: odgovor nije bio čitljiv.' }); return false }
      // Drugi pogled: autorov zaključak iz citiranih rečenica nije tvrdnja bez izvora.
      const raw = await reviewCitationCheck(checked.raw, chapter.text, (review) => streamAiTask({ manuscript, task: { kind: 'citation_check', sectionId }, context: { ...review }, signal, onText: () => {} }))
      if (signal.aborted) return true
      const parsed = parseCitationCheckResponse(raw, chapter.text, sourcesForAi(manuscript))
      if (!parsed.ok) { apply({ type: 'citation_check_failed', taskId, message: 'AI provjera nije uspjela: odgovor nije bio čitljiv.' }); return false }
      apply({ type: 'citation_check_done', taskId, findings: mergeFindings(local.findings, parsed.findings) })
      return false
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return true
      const classified = classifyChatError(error)
      apply({ type: 'citation_check_failed', taskId, message: `AI provjera nije uspjela. ${classified.message}`, kind: classified.kind })
      if (classified.kind === 'billing') optionsRef.current.onNeedPass?.()
      return classified.kind !== 'generic'
    }
  }, [apply, evidenceStore])

  /** Čeka odobrenje, promjenu ili prekid; nikad ne istječe samo. */
  const waitApproval = useCallback((workType: LegacyWorkType, signal: AbortSignal) => new Promise<'approve' | 'revise' | 'abort'>((resolve) => {
    let done = false
    const ctl: ApprovalControl = {
      workType,
      finish: (value) => {
        if (done) return
        done = true
        if (approvalRef.current === ctl) { approvalRef.current = null; setAwaitingPlanApproval(false) }
        resolve(value)
      },
    }
    if (signal.aborted) { resolve('abort'); return }
    approvalRef.current = ctl
    setAwaitingPlanApproval(true)
    signal.addEventListener('abort', () => ctl.finish('abort'), { once: true })
  }), [])

  /** Texts the session holds for finished or proposed chapters (rejected ones are left out), keyed by section. */
  const proposedTexts = useCallback((): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const item of sessionRef.current.tasks) {
      const chapter = isChapterTask(item) ? sessionRef.current.chapters[item.id] : undefined
      if (chapter?.text.trim() && chapter.decision !== 'rejected') out[chapter.sectionId] = chapter.text
    }
    return out
  }, [])

  const run = useCallback(async () => {
    if (runningRef.current) return
    let working = optionsRef.current.manuscript
    if (!working) return
    runningRef.current = true
    // Pisanje ovdje ponistava nastavak na serveru koji ceka odluke: dva pisca istog rada znace dvostruku naplatu.
    continueRef.current = false
    const controller = new AbortController()
    controllerRef.current = controller
    pauseRef.current = false
    const signal = controller.signal
    // Profil fakulteta (Lekta projekcija) za brief i citatni dijalekt; bez njega struka i zadani dijalekt.
    const profile = await Promise.race([
      loadProfileHint(working.meta.profileId).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_TIMEOUT_MS)),
    ])
    // Paket je već u memoriji (ili nedostupan): bez profila nema ni sloja, kao i u uputi.
    const citationLayer = profile || !working.meta.profileId ? await Promise.race([loadCitationLayer(working.meta.profileId, working.meta.unitId).catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_TIMEOUT_MS))]) : null
    kindChoiceRef.current = working.meta.researchKind ?? null
    kindSwitchRef.current = false
    let seen = optionsRef.current.manuscript
    // The workspace manuscript moves on (accepted chapters, applied plan); take it once it still holds every section we work with.
    const freshest = () => {
      const latest = optionsRef.current.manuscript
      if (latest && latest !== seen) {
        seen = latest
        const current = working as ManuscriptV1
        if (current.sections.every((section) => latest.sections.some((item) => item.id === section.id))) working = latest
      }
      // Studentov izbor vrste istraživanja ide u svaki zahtjev, i prije nego što ga radni prostor spremi.
      const chosen = kindChoiceRef.current
      if (chosen && working && working.meta.researchKind !== chosen) working = { ...working, meta: { ...working.meta, researchKind: chosen } }
      return working as ManuscriptV1
    }
    const fail = async (taskId: string, error: unknown): Promise<void> => {
      const classified = classifyChatError(error)
      apply({ type: 'fail_task', taskId, message: classified.message, kind: classified.kind })
      if (classified.kind === 'policy') {
        policyRef.current = true
        const body = await (forbiddenRef.current ?? Promise.resolve(null))
        optionsRef.current.onPolicyBlock?.({ taskId, message: classified.message, capability: typeof body?.capability === 'string' ? body.capability : undefined, stance: typeof body?.stance === 'string' ? body.stance : undefined, mentorUnlockable: body?.mentorUnlockable === true, block: parseAcademicPolicyBlock(body) })
      }
      if (classified.kind === 'billing') optionsRef.current.onNeedPass?.()
    }
    const aborted = (error: unknown) => signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
    /** True when the run must stop: pausing leaves nothing to resume when no work is left, so it finishes instead. */
    const settlePause = (): boolean => {
      if (!pauseRef.current) return false
      const workLeft = sessionRef.current.tasks.some((item) => item.kind !== 'review' && (item.status === 'pending' || item.status === 'error'))
      apply({ type: workLeft ? 'pause' : 'finish' })
      return true
    }
    /** Predaja pisanja serveru s odobrenim planom; true kad ovdje vise nema posla, false kad pise preglednik. */
    const handToServer = async (manuscript: ManuscriptV1, plan: AutopilotPlan): Promise<boolean> => {
      const evidence = await serverRunEvidence(evidenceStore(), manuscript, plan, excludedRef.current)
      if (signal.aborted) return true
      const outcome = await serverRef.current.startServer(manuscript, plan, signal, { excludeSectionIds: [...excludedRef.current], evidence })
      const nextId = nextPendingTaskId(sessionRef.current)
      if (outcome.kind === 'started' || outcome.kind === 'cancelled' || signal.aborted) return true
      if (outcome.kind === 'uncertain') {
        uncertainRef.current = true
        if (nextId) {
          apply({ type: 'start_task', taskId: nextId })
          apply({ type: 'fail_task', taskId: nextId, message: outcome.message, kind: 'generic' })
        }
        return true
      }
      if (outcome.kind === 'policy' && nextId) {
        apply({ type: 'start_task', taskId: nextId })
        apply({ type: 'fail_task', taskId: nextId, message: outcome.info.message, kind: 'policy' })
        policyRef.current = true
        optionsRef.current.onPolicyBlock?.({ taskId: nextId, ...outcome.info })
        return true
      }
      if (outcome.kind === 'billing' && nextId) {
        apply({ type: 'start_task', taskId: nextId })
        apply({ type: 'fail_task', taskId: nextId, message: outcome.message, kind: 'billing' })
        optionsRef.current.onNeedPass?.()
        return true
      }
      return false
    }
    /** Korak izvora iz registara; true kad run mora stati (prekid ili premalo izvora). */
    const sourceStep = async (taskId: string, manuscript: ManuscriptV1): Promise<boolean> => {
      apply({ type: 'start_task', taskId, activity: 'Tražim izvore…' })
      const stage = await runSourceStage({
        manuscript, plan: sessionRef.current.plan?.plan ?? null, signal, graceMs: optionsRef.current.sourceGraceMs ?? SOURCE_GRACE_MS, evidenceStore: evidenceStore(),
        setActivity: (activity) => apply({ type: 'set_activity', taskId, activity }),
        addSources: (sources, projectId) => optionsRef.current.onAddSources ? optionsRef.current.onAddSources(sources, projectId) : Promise.resolve(false),
        // Probir modelom: isti put, prijava i naplata kao provjera citata (uloga checks); upute gradi server.
        proposeConcepts: (sourceScreen) => streamAiTask({ manuscript, task: { kind: 'source_concepts' }, context: { sourceScreen }, signal, onText: () => {} }),
        // Potpisane presude servera (okvir nakon naplate); bez njih nijedan izvor ne ulazi u rad.
        screenSources: (sourceScreen) => screenSourcesTask({ manuscript, sourceScreen, signal }),
        updateSources: (update, projectId) => optionsRef.current.onUpdateSources ? optionsRef.current.onUpdateSources(update, projectId) : Promise.resolve(false),
        searchWeb: (sourceScreen) => streamAiTask({ manuscript, task: { kind: 'source_web_search' }, context: { sourceScreen }, signal, onText: () => {} }),
      })
      if (stage.kind === 'aborted') return true
      if (stage.kind === 'pause') {
        // Naplata ili prijava: isti razlog i ista ponuda propusnice kao drugdje; inace poruka koraka izvora.
        if (stage.cause !== undefined && classifyChatError(stage.cause).kind !== 'generic') { await fail(taskId, stage.cause); return true }
        apply({ type: 'fail_task', taskId, message: stage.message, kind: 'generic' })
        return true
      }
      working = stage.manuscript
      apply({ type: 'complete_task', taskId, note: stage.note })
      return false
    }
    try {
      if (!sessionRef.current.assumptions) {
        // Sukob traženog opsega s profilom student vidi prije plana, uz ostale pretpostavke.
        const lengthConflict = explainLength(working.meta.requestedLength, profile).conflict
        apply({ type: 'set_assumptions', items: [...buildAssumptions({ manuscript: working, profile }), ...(lengthConflict ? [lengthConflict] : [])] })
      }
      while (!signal.aborted) {
        const manuscript = freshest()
        const taskId = nextPendingTaskId(sessionRef.current)
        const task = sessionRef.current.tasks.find((item) => item.id === taskId)
        if (!task) { apply({ type: 'finish' }); return }
        if (task.kind === 'review') { apply({ type: 'finish' }); return }
        if (task.kind === 'plan') {
          let committedPlan: AutopilotPlan | null = null
          let revisions = 0
          // Cijeli plan koji je već stigao (i platio se) samo čeka odobrenje: nakon zaustavljanja, greške ili osvježavanja ne traži se drugi.
          const offered = sessionRef.current.plan
          let ready = offered?.plan && !offered.streaming && !changeRef.current && offered.plan.origin !== 'fallback' && (!offered.basis || offered.basis === writingBasis(manuscript)) && !researchKindMismatch(offered.plan, kindChoiceRef.current) ? offered.plan : null
          for (;;) {
            const manuscript = freshest()
            const request = changeRef.current
            changeRef.current = ''
            const previousPlan = sessionRef.current.plan?.plan ?? null
            apply({ type: 'start_task', taskId: task.id, activity: request ? 'Mijenjam plan prema tvojoj želji…' : 'Planiram rad: teza, pitanje i poglavlja…' })
            if (!ready) apply({ type: 'set_plan', plan: request ? previousPlan : null, streaming: true })
            const planEvidence = await planStepEvidence(evidenceStore(), manuscript)
            if (signal.aborted) return
            let drafted: AutopilotPlan
            if (ready) { drafted = ready; ready = null } else {
              let raw = ''
              let research: { kind: 'empirijski' | 'teorijski'; basis: string } | null = null
              let minSources: number | null = null
              try {
                raw = await streamAiTask({
                  manuscript,
                  task: request ? { kind: 'plan_revision', instruction: request } : { kind: 'plan' },
                  context: { plan: previousPlan, ...(planEvidence.length ? { evidence: planEvidence } : {}) },
                  signal,
                  onResponse: (response) => { trackResponse(response); research = readResearchHeaders(response); minSources = readMinSourcesHeader(response) },
                  onText: (full) => apply({ type: 'set_plan', plan: parsePlanLoose(full), streaming: true }),
                })
              } catch (error) {
                if (aborted(error)) return
                await fail(task.id, error)
                apply({ type: 'set_plan', plan: previousPlan, streaming: false })
                return
              }
              // Plan pamti za koju je vrstu istraživanja izgrađen: druga vrsta znači drugu strukturu, pa i novi plan.
              drafted = planFromAnswer(raw, { manuscript, profile, research, minSources })
            }
            apply({ type: 'set_plan', plan: drafted, streaming: false, basis: writingBasis(manuscript) })
            const blocks = approvalBlocks(drafted, manuscript.workType)
            // Savjet uz plan, ne uvjet odobrenja: student vidi što se isplati promijeniti prije pisanja.
            const found = planSignals(drafted, { meta: manuscript.meta, sources: sourcesForAi(manuscript), evidence: planEvidence, profile })
            const signals = [...found.consistency, ...found.unreachable]
            apply({ type: 'set_activity', taskId: task.id, activity: !blocks.length
              ? 'Plan čeka tvoje odobrenje. Pisanje počinje tek kad ga odobriš; prije toga ga možeš promijeniti.' + (signals.length ? ` Prije odobrenja pogledaj: ${signals.join(' ')}` : '')
              : 'Plan još ne može biti odobren (razlozi su uz plan). Promijeni ga pa ga odobri.' })
            let decision: 'approve' | 'revise' | 'abort'
            for (;;) {
              approvedPlanRef.current = null
              decision = await waitApproval(manuscript.workType, signal)
              if (decision !== 'revise' || kindSwitchRef.current || revisions < MAX_PLAN_REVISIONS) break
              changeRef.current = ''
              apply({ type: 'set_activity', taskId: task.id, activity: `Plan se u jednom pokretanju može promijeniti najviše ${MAX_PLAN_REVISIONS} puta. Odobri ovaj plan ili zaustavi pisanje.` })
            }
            if (decision === 'abort' || signal.aborted) return
            if (decision === 'revise') { if (!kindSwitchRef.current) revisions += 1; kindSwitchRef.current = false; continue }
            // Odobren je upravo prikazani plan (otisak sadržaja); bez toga nema pisanja.
            const plan = approvedPlanRef.current as AutopilotPlan | null
            approvedPlanRef.current = null
            if (!plan || !isPlanApproved(plan, manuscript.workType) || researchKindMismatch(plan, kindChoiceRef.current)) { await fail(task.id, new Error('Odobrenje plana nije valjano. Pokreni pisanje ponovno.')); return }
            // Odobrenjem student potvrđuje i vrstu istraživanja: od sada je ona studentova zadana vrsta (specFor, prvi korak procjene).
            if (plan.research) {
              kindChoiceRef.current = plan.research.kind
              if (manuscript.meta.researchKind !== plan.research.kind) optionsRef.current.onResearchKind?.(plan.research.kind)
            }
            let finalPlan = plan
            let applied = false
            if (planApplicability(manuscript) === 'apply' && optionsRef.current.onApplyPlan) {
              const application = applyPlanToManuscript(manuscript, plan)
              if (application.applied && await optionsRef.current.onApplyPlan(application.manuscript, manuscript)) {
                working = application.manuscript
                finalPlan = application.plan
                applied = true
              }
            }
            if (!applied) finalPlan = attachPlanToSections(plan, working)
            apply({ type: 'set_plan', plan: finalPlan, streaming: false })
            if (applied) apply({ type: 'replace_tasks', tasks: buildChatLiveTasks(working) })
            const pages = finalPlan.chapters.filter((chapter) => chapter.role !== 'literatura').reduce((sum, chapter) => sum + chapter.pages, 0)
            const count = finalPlan.chapters.length
            apply({ type: 'complete_task', taskId: task.id, note: [
              `${count} ${count === 1 ? 'dio' : 'dijelova'}, oko ${pages} str.`,
              finalPlan.origin === 'fallback' ? 'Plan nije bio čitljiv: uzeta je kanonska struktura struke.' : '',
              'Plan si odobrio.',
              applied ? 'Struktura rada postavljena je prema planu.' : 'Struktura rukopisa ostaje kakva jest, plan je kontekst.',
            ].filter(Boolean).join(' ') })
            committedPlan = finalPlan
            break
          }
          // Izvori su vec u rukopisu: korak izvora ide prije plana (buildChatLiveTasks), pa server dobiva rukopis s izvorima.
          // Sesija iz starije verzije (plan gotov, izvori jos cekaju) dovrsava korak izvora prije predaje serveru.
          if (committedPlan && serverRef.current.serverMode && optionsRef.current.signedIn && optionsRef.current.sourceDiscovery && !signal.aborted) {
            const sourcesTask = sessionRef.current.tasks.find((item) => item.kind === 'sources' && item.status === 'pending')
            if (sourcesTask && await sourceStep(sourcesTask.id, working as ManuscriptV1)) return
          }
          // Autopilot na serveru: predaja tek nakon studentova odobrenja plana (gore); poglavlja pise server i kad se kartica zatvori.
          if (committedPlan && serverRef.current.serverMode && optionsRef.current.signedIn && !signal.aborted) {
            if (await handToServer(working as ManuscriptV1, committedPlan)) return
            apply({ type: 'set_activity', taskId: task.id, activity: 'Pisanje na serveru trenutno nije dostupno, pa pišem ovdje. Ostavi karticu otvorenom.' })
          }
          if (settlePause()) return
          continue
        }
        if (task.kind === 'sources' && optionsRef.current.sourceDiscovery && optionsRef.current.signedIn) {
          if (await sourceStep(task.id, manuscript)) return
          if (settlePause()) return
          continue
        }
        if (task.kind === 'sources') {
          const sources = manuscript.sources
          apply({ type: 'start_task', taskId: task.id, activity: sources.length ? `Čitam popis izvora (${sources.length})…` : 'Provjeravam što imam od izvora…' })
          await hold(HOLD_MS, signal)
          if (signal.aborted) return
          const verified = sources.filter((source) => source.verified).length
          apply({ type: 'complete_task', taskId: task.id, note: sources.length ? `${sources.length} izvora na popisu, ${verified} tvoje provjereno. Ne dodajem izvore koje nemaš.` : 'Nema dodanih izvora. Uvod i zaključak pišem bez citata; poglavlja tijela trebaju izvore i bez njih staju prije pisanja.' })
          if (settlePause()) return
          continue
        }
        if (!optionsRef.current.signedIn) { apply({ type: 'start_task', taskId: task.id }); apply({ type: 'fail_task', taskId: task.id, message: 'Prijavi se kako bi Katedra mogla pisati.', kind: 'auth' }); return }
        const plan = sessionRef.current.plan?.plan ?? null
        // Nastavak prekinutog pisanja uz ukljucen server: plan je vec odobren, pa se ostatak predaje serveru kao i pri pokretanju.
        if (handoffRef.current && plan && isChapterTask(task)) {
          handoffRef.current = false
          for (const item of sessionRef.current.tasks) {
            const text = sessionRef.current.chapters[item.id]?.text
            if (item.sectionId && item.status !== 'pending' && item.status !== 'error' && text?.trim()) excludedRef.current.add(item.sectionId)
          }
          if (await handToServer(freshest(), plan)) return
          apply({ type: 'set_activity', taskId: 'plan', activity: 'Pisanje na serveru trenutno nije dostupno, pa pišem ovdje. Ostavi karticu otvorenom.' })
          if (settlePause()) return
          continue
        }
        if (task.kind === 'statement') {
          const { need } = aiStatementNeed(profile)
          // Bez AI poziva: izjava se slaže iz evidencije na uređaju. Student je dopunjuje i potvrđuje u Predaji.
          apply({ type: 'start_task', taskId: task.id, activity: 'Slažem izjavu iz zapisa o korištenju…' })
          apply({ type: 'set_statement', text: storedAiStatement(getBrowserStorage(), manuscript).text, verify: need !== 'required' })
          apply({ type: 'complete_task', taskId: task.id, note: 'Složeno iz zapisa. Dopuni i potvrdi u Predaji.' })
          if (settlePause()) return
          continue
        }
        if (task.kind === 'audit') {
          const body = assembleBody(manuscript, proposedTexts(), { includeSummary: true })
          apply({ type: 'start_task', taskId: task.id, activity: 'Čitam rad kao mentor…' })
          if (!body.length) {
            apply({ type: 'set_audit', audit: { status: 'done', findings: [], summary: 'Nema teksta za pregled.' } })
            apply({ type: 'complete_task', taskId: task.id, note: 'Nema teksta za pregled.' })
            continue
          }
          apply({ type: 'set_audit', audit: { status: 'running', findings: [] } })
          const stream = (request: Parameters<typeof streamAiTask>[0]['task'], context: Parameters<typeof streamAiTask>[0]['context']) => streamAiTask({ manuscript, task: request, context, signal, onResponse: trackResponse, onText: () => {} })
          const onActivity = (activity: string) => apply({ type: 'set_activity', taskId: task.id, activity })
          let findings
          let note
          try {
            const review = await reviewWholePaper({ body, plan, proposed: proposedTexts(), stream, onActivity })
            findings = review.findings
            apply({ type: 'set_audit', audit: { status: 'done', findings, summary: review.summary } })
            note = findings.length ? `${findings.length} nalaza.` : 'Bez nalaza. To nije potvrda da je rad dobar, samo da pregled nije našao problem.'
            const shortfall = citedShortfall(body.map((part) => part.text).join('\n\n'), manuscript.sources, plan?.minSources ?? profile?.minReferences)
            if (shortfall) note = `${note} ${shortfall}`
            apply({ type: 'complete_task', taskId: task.id, note })
          } catch (error) {
            if (aborted(error)) return
            apply({ type: 'set_audit', audit: { status: 'failed', findings: [], message: error instanceof Error ? error.message : 'Pregled nije uspio.' } })
            await fail(task.id, error)
            return
          }
          // Pregled je gotov i prije popravaka: prekid ili greška popravka ne pokreće (ni naplaćuje) novi pregled.
          try {
            const fixed = await fixAuditFindings({ findings, session: () => sessionRef.current, stream, signal, onActivity, apply })
            if (fixed.applied || fixed.skipped) apply({ type: 'complete_task', taskId: task.id, note: `${note} Popravljeno mjesta: ${fixed.applied}${fixed.skipped ? `, bez izmjene: ${fixed.skipped}` : ''}.` })
          } catch (error) {
            if (aborted(error)) return
            const classified = classifyChatError(error)
            apply({ type: 'complete_task', taskId: task.id, note: `${note} Popravci nisu dovršeni: ${classified.message}` })
            if (classified.kind === 'billing') optionsRef.current.onNeedPass?.()
          }
          if (signal.aborted) return
          if (settlePause()) return
          continue
        }
        // Odluka vlasnika 2026-12-12 (plan_gate.py approval_is_valid): nijedno poglavlje bez odobrenog plana.
        if (!isPlanApproved(plan, manuscript.workType)) {
          apply({ type: 'start_task', taskId: task.id })
          apply({ type: 'fail_task', taskId: task.id, message: 'Plan rada nije odobren ili se promijenio nakon odobrenja. Pokreni pisanje ponovno i odobri plan.', kind: 'generic' })
          return
        }
        const sectionId = task.sectionId as string
        const section = manuscript.sections.find((item) => item.id === sectionId)
        // RP7: poglavlje se piše po potpoglavlju iz plana, zatim idu determinističke provjere i najviše jedan ciljani
        // popravak. Blokirajući nalaz traži novi nacrt, najviše tri pokušaja (deadlock guard), pa pisanje staje.
        if (task.kind === 'chapter' && section) {
          const previous = sessionRef.current.tasks.filter((item) => item.kind === 'chapter' && item.id !== task.id && sessionRef.current.chapters[item.id]?.text && sessionRef.current.chapters[item.id].decision !== 'rejected').slice(-1)[0]
          const previousChapter = previous ? previousChapterFor(previous.title, sessionRef.current.chapters[previous.id].text) : null
          // Odlomci punog teksta izvora s popisa (dohvaćeni OA ili studentovi PDF-ovi), unutar granica zahtjeva.
          const evidence = await chapterEvidence(evidenceStore(), manuscript, sectionId, plan)
          const fullTextIds = await readSourceIds(evidenceStore(), manuscript)
          if (signal.aborted) return
          const proposalId = `live-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`
          const attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId: manuscript.projectId, proposalId, sectionId, action: 'draft' })
          ledgerRef.current.set(task.id, attempt)
          optionsRef.current.onLedgerChange?.()
          // Potpoglavlja koja su stigla prije prekida ostaju; piše se i plaća samo ostatak.
          const citationStyle = manuscriptCitationStyle(manuscript.meta, profile, citationLayer).key
          const basis = writingBasis(manuscript, citationStyle)
          const done = sessionRef.current.chapters[task.id]?.parts?.filter((part) => part.basis === basis)
          const drafts = sessionDrafts(sessionRef.current, task.id)
          const isFatal = (error: unknown) => aborted(error) || classifyChatError(error).kind !== 'generic'
          let delivered = false
          try {
            const result = await writeCheckedRounds({
              section, plan, previousChapter, evidence, fullTextIds, citationStyle, isFatal, done, proposed: drafts,
              ...chapterCheckContext({ manuscript, sectionId, drafts, profile }),
              onPart: (part) => apply({ type: 'set_part', taskId: task.id, part: { ...part, basis } }),
              show: (text) => apply({ type: 'set_text', taskId: task.id, text }),
              stream: (request, context, onText) => streamAiTask({
                manuscript, task: request, context, signal,
                onResponse: (response) => { trackResponse(response); attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id')) },
                onText,
              }),
            }, {
              onRound: (round) => apply({ type: 'start_task', taskId: task.id, proposalId, activity: round === 1 ? `Pišem ${task.title}…` : `Pišem ${task.title} ponovno (pokušaj ${round} od ${MAX_CHECK_ATTEMPTS}) zbog blokirajućeg nalaza…` }),
              onDone: (done) => {
                apply({ type: 'set_text', taskId: task.id, text: done.text })
                apply({ type: 'set_checks', taskId: task.id, checks: done.checks })
                apply({ type: 'set_notes', taskId: task.id, notes: done.notes })
              },
            })
            if (result.kind === 'needs_author') {
              // Pokrivenost bez ikakve građe: nijedan poziv modela nije pokrenut, ništa nije naplaćeno.
              apply({ type: 'set_checks', taskId: task.id, checks: result.checks })
              await fail(task.id, new Error(`Treba autora: ${result.checks.questions.join(' ')}`))
              return
            }
            if (result.kind === 'partial') {
              // Plaćeni dijelovi ostaju vidljivi; poglavlje je prekinuto i čeka studentovu odluku ili novi pokušaj.
              apply({ type: 'set_text', taskId: task.id, text: result.text })
              apply({ type: 'set_notes', taskId: task.id, notes: result.notes })
              attempt.complete()
              delivered = true
              apply({ type: 'finish_chapter', taskId: task.id, interrupted: true })
              if (aborted(result.error)) return
              await fail(task.id, result.error)
              return
            }
            if (result.blocked) {
              attempt.complete()
              delivered = true
              apply({ type: 'finish_chapter', taskId: task.id })
              await fail(task.id, new Error(result.blocked))
              return
            }
            attempt.complete()
            delivered = true
            apply({ type: 'finish_chapter', taskId: task.id })
          } catch (error) {
            if (aborted(error)) return
            if (!delivered) attempt.fail()
            await fail(task.id, error)
            return
          } finally {
            attempt.cancel()
            optionsRef.current.onLedgerChange?.()
          }
          if (!signal.aborted && sessionRef.current.chapters[task.id]?.text.trim() && !sessionRef.current.chapters[task.id]?.interrupted) {
            const fatal = await checkCitations(manuscript, task.id, sectionId, signal)
            if (fatal) return
            working = await repairChapterSources({ manuscript, taskId: task.id, sectionId, plan, style: manuscriptCitationStyle(manuscript.meta, profile, citationLayer), store: evidenceStore(), signal, session: () => sessionRef.current, apply, onResponse: trackResponse, isBudgetError: (error) => classifyChatError(error).kind !== 'generic', ...(optionsRef.current.sourceDiscovery && optionsRef.current.onAddSources ? { addSources: optionsRef.current.onAddSources } : {}) })
          }
          if (signal.aborted) return
          if (settlePause()) return
          continue
        }
        // Klijent bira vrstu zadatka i šalje podatke rada; upute modelu sastavlja server.
        let request: Parameters<typeof streamAiTask>[0]['task'] = { kind: 'chapter_draft', sectionId }
        let context: Parameters<typeof streamAiTask>[0]['context'] = { plan }
        if (task.kind === 'summary') {
          const role = section ? sectionRole(section.title, section.kind) : 'sazetak'
          if (role === 'summary') {
            const croatian = summarySourceText(manuscript, sessionRef.current, proposedTexts())
            if (!croatian) { apply({ type: 'start_task', taskId: task.id }); apply({ type: 'complete_task', taskId: task.id, note: 'Nema hrvatskog sažetka za prijevod.' }); continue }
            request = { kind: 'summary_en', sectionId }
            context = { proposed: proposedTexts() }
          } else {
            const body = assembleBody(manuscript, proposedTexts())
            if (!body.length) { apply({ type: 'start_task', taskId: task.id }); apply({ type: 'complete_task', taskId: task.id, note: 'Nema poglavlja iz kojih bi se pisao sažetak.' }); continue }
            request = { kind: 'summary', sectionId }
            context = { plan, proposed: proposedTexts() }
          }
        }
        const proposalId = `live-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`
        apply({ type: 'start_task', taskId: task.id, proposalId, activity: `Pišem ${task.title}…` })
        const attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId: manuscript.projectId, proposalId, sectionId, action: 'draft' })
        ledgerRef.current.set(task.id, attempt)
        optionsRef.current.onLedgerChange?.()
        let shown = 0
        try {
          const text = await streamAiTask({
            manuscript,
            task: request,
            context,
            signal,
            onResponse: (response) => { trackResponse(response); attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id')) },
            onText: (full) => { if (full.length > shown) { apply({ type: 'append_text', taskId: task.id, delta: full.slice(shown) }); shown = full.length } },
          })
          // Popis napomena nakon teksta (RUČNO PROVJERI) ide uz poglavlje, ne u tekst rada.
          const split = splitAnswerNotes(text)
          if (!split.body) throw new Error('Katedra nije vratila tekst. Pokušaj ponovno.')
          apply({ type: 'set_text', taskId: task.id, text: split.body })
          apply({ type: 'set_notes', taskId: task.id, notes: split.notes })
          attempt.complete()
          apply({ type: 'finish_chapter', taskId: task.id })
        } catch (error) {
          if (aborted(error)) return
          attempt.fail()
          await fail(task.id, error)
          return
        } finally {
          attempt.cancel()
          optionsRef.current.onLedgerChange?.()
        }
        if (signal.aborted) return
        if (settlePause()) return
      }
    } finally {
      runningRef.current = false
      handoffRef.current = false
      approvalRef.current = null
      approvedPlanRef.current = null
      setAwaitingPlanApproval(false)
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [apply, checkCitations, evidenceStore, proposedTexts, trackResponse, waitApproval])

  const begin = useCallback(() => {
    const manuscript = optionsRef.current.manuscript
    if (!manuscript || runningRef.current) return
    serverRef.current.detach()
    const tasks = buildChatLiveTasks(manuscript)
    if (tasks.every((task) => !isChapterTask(task)) && planApplicability(manuscript) !== 'apply') return
    policyRef.current = false
    // Novo pokretanje ponovno pita server (POST pa provjera aktivnog runa), pa stari nejasni ishod ne vrijedi.
    uncertainRef.current = false
    continueRef.current = false
    excludedRef.current = new Set()
    handoffRef.current = false
    changeRef.current = ''
    apply({ type: 'init', source: 'chat', tasks })
    void run()
  }, [apply, run])

  const { claim, dismiss } = keeper
  const start = useCallback(() => {
    if (!optionsRef.current.sessionStore) { begin(); return }
    if (runningRef.current) return
    const undecided = undecidedChapterIds(sessionRef.current).length
    if (undecided && optionsRef.current.confirmDiscard?.(undecided) === false) return
    void claim().then((mine) => { if (mine) begin() })
  }, [begin, claim])

  const pause = useCallback(() => {
    if (serverRef.current.serverRunId) { void serverRef.current.control('pause'); apply({ type: 'request_pause' }); return }
    pauseRef.current = true
    apply({ type: 'request_pause' })
  }, [apply])
  const stop = useCallback(() => {
    pauseRef.current = false
    // Nakon zaustavljanja odluka o poglavlju vise nista ne pokrece.
    continueRef.current = false
    controllerRef.current?.abort()
    // Zaustavljanje na serveru: run se otkazuje; sto je stiglo ostaje na pregledu.
    if (serverRef.current.serverRunId) void serverRef.current.control('cancel')
    apply({ type: 'stop' })
  }, [apply])

  /**
   * Studentovo izričito odobrenje prikazanog plana. Vraća false kad plan ne čeka odobrenje ili ne prolazi
   * PLAN GATE (neuspio gate ne smije odobriti, plan.md §4); tada se ništa ne piše.
   */
  const approvePlan = useCallback((): boolean => {
    const ctl = approvalRef.current
    const current = sessionRef.current.plan
    if (!ctl || !current?.plan || current.streaming) return false
    const approved = approvedPlanFor(current.plan, ctl.workType, undefined, kindChoiceRef.current)
    if (!approved) return false
    approvedPlanRef.current = approved
    ctl.finish('approve')
    return true
  }, [])

  /**
   * Student mijenja vrstu istraživanja uz plan. Odabir se sprema kao studentova vrsta (prvi korak procjene), a plan izgrađen
   * za drugu vrstu odmah se odbacuje i gradi se novi: odobriti se može samo plan za odabranu vrstu. Vraća false kad plan
   * ne čeka odobrenje.
   */
  const changeResearchKind = useCallback((kind: 'empirijski' | 'teorijski'): boolean => {
    const ctl = approvalRef.current
    if (!ctl) return false
    kindChoiceRef.current = kind
    optionsRef.current.onResearchKind?.(kind)
    const built = sessionRef.current.plan?.plan?.research?.kind
    if (built && built !== kind) {
      approvedPlanRef.current = null
      kindSwitchRef.current = true
      changeRef.current = ''
      ctl.finish('revise')
    }
    return true
  }, [])

  /** Re-runs the plan step with the student's change request; only possible before the plan is approved. */
  const revisePlan = useCallback((request: string) => {
    const text = request.trim()
    if (!text) return
    changeRef.current = text
    if (approvalRef.current) { approvalRef.current.finish('revise'); return }
    const plan = sessionRef.current.tasks.find((item) => item.kind === 'plan')
    if (!runningRef.current && plan?.status === 'pending' && !policyRef.current) { apply({ type: 'resume' }); void run() }
  }, [apply, run])

  /**
   * Ishod pokretanja na serveru izvan prvog pokretanja (nastavak nakon mentorove potvrde, ponovni
   * pokusaj nakon nejasnog pokretanja). Svaki neuspjeh je vidljiv; preglednik ovdje nikad ne pocinje
   * pisati sam, jer bi uz aktivan run ista poglavlja pisao i naplatio dvaput.
   */
  const settleServerOutcome = useCallback((outcome: ServerStartOutcome) => {
    if (outcome.kind === 'started' || outcome.kind === 'cancelled') { uncertainRef.current = false; return }
    const taskId = outcomeTaskId(sessionRef.current)
    const fail = (message: string, kind: LiveErrorKind) => {
      if (!taskId) return
      apply({ type: 'start_task', taskId })
      apply({ type: 'fail_task', taskId, message, kind })
    }
    if (outcome.kind === 'uncertain') { uncertainRef.current = true; fail(outcome.message, 'generic'); return }
    uncertainRef.current = false
    if (outcome.kind === 'policy') {
      fail(outcome.info.message, 'policy')
      policyRef.current = true
      if (taskId) optionsRef.current.onPolicyBlock?.({ taskId, ...outcome.info })
      return
    }
    if (outcome.kind === 'billing') { fail(outcome.message, 'billing'); optionsRef.current.onNeedPass?.(); return }
    fail(outcome.message || 'Pisanje na serveru nije pokrenuto. Pokušaj ponovno za minutu.', 'generic')
  }, [apply])

  /** Upravljac koji Zaustavi prekida: nastavak i ponovna provjera nikad ne pokrecu run nakon zaustavljanja. */
  const serverController = useCallback(() => {
    const controller = new AbortController()
    controllerRef.current = controller
    return controller
  }, [])
  const releaseController = useCallback((controller: AbortController) => {
    if (controllerRef.current === controller) controllerRef.current = null
  }, [])

  /** Nastavak na serveru: novi run pise samo sekcije koje prethodni runovi nisu isporucili. */
  const continueServer = useCallback(async (controller: AbortController = serverController()) => {
    try {
      const plan = sessionRef.current.plan?.plan
      const current = optionsRef.current.manuscript
      if (controller.signal.aborted) return
      if (!plan || !current) {
        settleServerOutcome({ kind: 'fallback', message: 'Plan rada nije dostupan pa nastavak nije moguć. Pokreni pisanje ponovno.' })
        return
      }
      // Isporucena poglavlja (prihvacena, odbacena ili nedavno uredena) ne pisu se ni ne naplacuju ponovno.
      for (const chapter of Object.values(sessionRef.current.chapters)) {
        if (chapter.text.trim()) excludedRef.current.add(chapter.sectionId)
      }
      const evidence = await serverRunEvidence(evidenceStore(), current, plan, excludedRef.current)
      if (controller.signal.aborted) return
      const outcome = await serverRef.current.startServer(current, plan, controller.signal, { excludeSectionIds: [...excludedRef.current], evidence })
      settleServerOutcome(controller.signal.aborted && outcome.kind !== 'started' ? { kind: 'cancelled' } : outcome)
    } finally {
      releaseController(controller)
    }
  }, [evidenceStore, releaseController, serverController, settleServerOutcome])

  /** Nakon nejasnog pokretanja: prvo run projekta pokrenut tim zahtjevom, tek kad ga sigurno nema novo pokretanje. */
  const recheckServer = useCallback(async () => {
    const controller = serverController()
    const found = await serverRef.current.recheckStart(controller.signal)
    if (found === 'adopted' || found === 'cancelled' || controller.signal.aborted) { uncertainRef.current = false; releaseController(controller); return }
    if (found === 'unknown') {
      releaseController(controller)
      settleServerOutcome({ kind: 'uncertain', message: 'Još nije jasno piše li server. Ne pišem i ovdje. Pokušaj ponovno za minutu.' })
      return
    }
    uncertainRef.current = false
    await continueServer(controller)
  }, [continueServer, releaseController, serverController, settleServerOutcome])

  useEffect(() => {
    if (!continueTick || continueHandledRef.current === continueTick) return
    continueHandledRef.current = continueTick
    void continueServer()
  }, [continueTick, continueServer])

  /** Host calls this after a mentor permission lifted the policy block: the stopped step is tried again. */
  const resumeAfterPolicyUnlock = useCallback(() => {
    if (runningRef.current) return
    policyRef.current = false
    // Na serveru se blokirani run ne nastavlja: novi run s istim planom pise ono sto je jos prazno,
    // tek kad student odluci o vec napisanim poglavljima (inace bi sync novog runa sakrio neodlucena).
    // Vrijedi i za blokadu pri pokretanju (403 bez runa): nastavak ide opet na server, ne u preglednik.
    if (serverRef.current.serverMode && sessionRef.current.plan?.plan) {
      if (undecidedChapterIds(sessionRef.current).length > 0) {
        continueRef.current = true
        const taskId = outcomeTaskId(sessionRef.current)
        if (taskId) apply({ type: 'set_activity', taskId, activity: 'Potvrda je spremljena. Odluči o napisanim poglavljima i pisanje se nastavlja samo.' })
        return
      }
      void continueServer()
      return
    }
    apply({ type: 'resume' })
    void run()
  }, [apply, continueServer, run])

  /** Posljednja odluka o isporucenom poglavlju pokrece nastavak koji je mentorova potvrda otkljucala. */
  const continueWhenDecided = useCallback(() => {
    if (!continueRef.current || undecidedChapterIds(sessionRef.current).length > 0) return
    continueRef.current = false
    // Server je u meduvremenu iskljucen ili se vec pise ovdje: nastavak bira student.
    if (runningRef.current || !serverRef.current.serverMode) return
    // Ne odmah: rukopis u opcijama jos nema upravo prihvacena poglavlja (azurira se tek u sljedecem
    // renderu), a nastavak zamrzava rukopis za sazetak, pregled i izjavu novog runa.
    setContinueTick((tick) => tick + 1)
  }, [])

  const resume = useCallback(() => {
    // Fakultet ne dopušta AI tekst: nastavak ne pokušava zaobići blokadu.
    if (policyRef.current) return
    dismiss()
    if (uncertainRef.current) { void recheckServer(); return }
    if (serverRef.current.serverRunId) { void serverRef.current.control('resume'); apply({ type: 'resume' }); return }
    if (runningRef.current && sessionRef.current.phase === 'pausing') { pauseRef.current = false; apply({ type: 'resume' }); return }
    if (runningRef.current) return
    if (serverRef.current.serverMode && sessionRef.current.tasks.some((task) => task.kind === 'plan' && task.status === 'done')) {
      // Kao i nakon mentorove potvrde: run sa servera zamjenjuje poglavlja u studiju, pa neodlucena prvo cekaju odluku.
      // Kad su sva poglavlja napisana, ostaje samo provjera: ona ide ovdje i ne ceka odluke.
      const undecided = undecidedChapterIds(sessionRef.current)[0]
      const unwritten = sessionRef.current.tasks.some((task) => isChapterTask(task) && !sessionRef.current.chapters[task.id]?.text.trim())
      if (undecided && unwritten) {
        continueRef.current = true
        apply({ type: 'set_activity', taskId: undecided, activity: 'Odluči o napisanim poglavljima i pisanje se nastavlja samo.' })
        return
      }
      handoffRef.current = true
    }
    apply({ type: 'resume' })
    void run()
  }, [apply, dismiss, recheckServer, run])

  const decideLedger = useCallback((taskId: string, decision: 'accepted' | 'rejected') => {
    const chapter = sessionRef.current.chapters[taskId]
    const projectId = optionsRef.current.manuscript?.projectId
    let attempt = ledgerRef.current.get(taskId)
    if (!attempt && chapter?.proposalId && projectId) {
      // Poglavlje je vraćeno nakon osvježavanja: odluka ide u isti zapis AI evidencije, a prekinuti poziv ostaje prekinut.
      attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId, proposalId: chapter.proposalId, sectionId: chapter.sectionId, action: 'draft' })
      if (chapter.interrupted) attempt.cancel()
      ledgerRef.current.set(taskId, attempt)
    }
    // Poglavlje s poslužitelja: redak je upisan pri čitanju runa, odluka ide u isti.
    const runId = serverRef.current.serverRunId
    if (!attempt && chapter && projectId && runId) attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId, proposalId: serverLedgerId(runId, chapter.sectionId), sectionId: chapter.sectionId, action: 'draft' })
    attempt?.decide(decision)
    optionsRef.current.onLedgerChange?.()
  }, [])

  const acceptingRef = useRef(false)
  const [accepting, setAccepting] = useState(false)
  const guarded = useCallback(async (job: () => Promise<void>) => {
    if (acceptingRef.current) return
    acceptingRef.current = true
    setAccepting(true)
    try { await job() } finally { acceptingRef.current = false; setAccepting(false) }
  }, [])

  const isUndecided = (taskId: string) => {
    const task = sessionRef.current.tasks.find((item) => item.id === taskId)
    return task?.status === 'needs_decision' && sessionRef.current.chapters[taskId]?.decision === 'pending'
  }

  const accept = useCallback((taskId: string) => guarded(async () => {
    const chapter = sessionRef.current.chapters[taskId]
    if (!chapter?.text.trim() || !isUndecided(taskId)) return
    const saved = await optionsRef.current.onAccept([{ sectionId: chapter.sectionId, text: chapter.text, ...(chapter.baseRevision ? { baseRevision: chapter.baseRevision } : {}) }])
    if (!saved) return
    decideLedger(taskId, 'accepted')
    apply({ type: 'accept', taskId })
    continueWhenDecided()
  }), [apply, continueWhenDecided, decideLedger, guarded])

  const reject = useCallback((taskId: string) => { decideLedger(taskId, 'rejected'); apply({ type: 'reject', taskId }); continueWhenDecided() }, [apply, continueWhenDecided, decideLedger])
  const edit = useCallback((taskId: string, text: string, notes?: string[]) => {
    apply({ type: 'edit', taskId, text })
    // Izmjena kroz "Promijeni" donosi nove napomene nakon teksta (RUČNO PROVJERI) uz novi prijedlog.
    if (notes) apply({ type: 'set_notes', taskId, notes })
  }, [apply])
  const undoRepair = useCallback((taskId: string, repairId: string) => apply({ type: 'undo_source_repair', taskId, repairId }), [apply])
  const acceptAll = useCallback(() => guarded(async () => {
    const ids = undecidedChapterIds(sessionRef.current)
    const items = ids.map((id) => sessionRef.current.chapters[id]).filter((chapter) => chapter?.text.trim()).map((chapter) => ({ sectionId: chapter.sectionId, text: chapter.text, ...(chapter.baseRevision ? { baseRevision: chapter.baseRevision } : {}) }))
    if (!items.length || !(await optionsRef.current.onAccept(items))) return
    ids.forEach((id) => decideLedger(id, 'accepted'))
    apply({ type: 'accept_all' })
    continueWhenDecided()
  }), [apply, continueWhenDecided, decideLedger, guarded])

  const retry = useCallback((taskId: string) => {
    // Na serveru worker sam ponavlja neuspjeli korak (do tri pokusaja); studio ga ne pokrece drugi put.
    if (runningRef.current || acceptingRef.current || policyRef.current || serverRef.current.serverRunId) return
    // Nejasno pokretanje: run na serveru mozda tece. Prvo ga potrazi, nikad odmah ne pisi ovdje.
    if (uncertainRef.current) { void recheckServer(); return }
    apply({ type: 'retry_task', taskId })
    apply({ type: 'resume' })
    void run()
  }, [apply, recheckServer, run])

  const projectId = options.manuscript?.projectId
  const projectRef = useRef(projectId)
  // Također prije iscrtavanja: kasniji efekt obrisao bi pisanje koje je student upravo pokrenuo.
  useLayoutEffect(() => {
    if (projectRef.current === projectId) return
    projectRef.current = projectId
    // A session belongs to one project: switching projects drops it instead of offering its chapters to another manuscript.
    controllerRef.current?.abort()
    pauseRef.current = false
    apply({ type: 'init', source: 'chat', tasks: [] })
  }, [projectId, apply])

  useEffect(() => () => { controllerRef.current?.abort() }, [])

  return {
    session: session as LiveSession, available, start, pause, resume, stop, accept, reject, edit, undoRepair, acceptAll, retry, accepting, revisePlan, approvePlan, changeResearchKind, awaitingPlanApproval, resumeAfterPolicyUnlock,
    serverAvailable: Boolean(options.serverAutopilot), serverMode: server.serverMode, setServerMode: server.setServerMode, serverRunId: server.serverRunId,
    budget,
    recovered: keeper.recovered, dismissRecovered: keeper.dismiss, discardRecovered: keeper.discard, writingElsewhere: keeper.elsewhere, sessionSaveFailed: keeper.saveFailed,
  }
}
