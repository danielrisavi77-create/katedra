'use client'

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import { createAiLedgerAttempt } from '../../../../lib/manuscript/ai-ledger'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { ChatStreamError, streamChatText } from '../../../../lib/manuscript/chat-stream'
import { buildCitationCheckMessages, mergeFindings, parseCitationCheckResponse, scanChapterCitations } from '../../../../lib/manuscript/citation-check'
import { buildAiMessages, capabilityForAction } from '../../../../lib/manuscript/context'
import { loadProfileHint } from '../../../../lib/academic/profile-hint-client'
import type { DoctrineProfileHint } from '../../../../lib/agents/doctrine'
import { createLiveSession, isChapterTask, liveReducer, nextPendingTaskId, undecidedChapterIds, type LiveErrorKind, type LiveSession, type LiveTask } from '../../../../lib/manuscript/live-writing'
import { countDocumentWords } from '../../../../lib/manuscript/model'
import type { ManuscriptSectionV1, ManuscriptV1 } from '../../../../lib/manuscript/types'

const DRAFT_INSTRUCTION = 'Napiši nacrt ove sekcije prema outlineu i dostupnim provjerenim izvorima. Piši samo tekst sekcije, bez naslova i bez uvodnih rečenica o sebi. Ne izmišljaj izvore ni citate.'
const HOLD_MS = 450
/** Profil je neobavezan: ako ne stigne brzo, piše se bez njega (struka i zadani dijalekt). */
const PROFILE_TIMEOUT_MS = 2500

export type LiveChapterAcceptance = { sectionId: string; text: string }

/** Sections the live run will write: chapters and conclusion that have no text yet. */
export function writableSections(manuscript: ManuscriptV1): ManuscriptSectionV1[] {
  return manuscript.sections.filter((section) => (section.kind === 'chapter' || section.kind === 'conclusion') && countDocumentWords(section.content) === 0)
}

export function buildChatLiveTasks(manuscript: ManuscriptV1): LiveTask[] {
  const sections = writableSections(manuscript)
  return [
    { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' },
    { id: 'sources', kind: 'sources', title: 'Izvori', status: 'pending' },
    ...sections.map((section): LiveTask => ({ id: `chapter:${section.id}`, kind: 'chapter', title: section.title, status: 'pending', sectionId: section.id })),
    { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
  ]
}

export function classifyChatError(error: unknown): { kind: LiveErrorKind; message: string } {
  if (error instanceof ChatStreamError) {
    if (error.status === 401) return { kind: 'auth', message: error.message }
    if (error.status === 402) return { kind: /limit/i.test(error.message) ? 'limit' : 'billing', message: error.message }
    return { kind: 'generic', message: error.message }
  }
  return { kind: 'generic', message: error instanceof Error ? error.message : 'Pisanje nije uspjelo.' }
}

function hold(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

export interface ChatLiveWritingOptions {
  manuscript: ManuscriptV1 | null
  signedIn: boolean
  /** Writes accepted chapters into the manuscript (after a version snapshot). Resolves false when nothing was saved. */
  onAccept: (items: LiveChapterAcceptance[]) => Promise<boolean>
  onNeedPass?: () => void
  onLedgerChange?: () => void
}

/** Adapter A: one streamed `/api/chat` draft per section, in order, fed into the live session model. */
export function useChatLiveWriting(options: ChatLiveWritingOptions) {
  const [session, dispatch] = useReducer(liveReducer, undefined, () => createLiveSession('chat'))
  const sessionRef = useRef(session)
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options })
  const controllerRef = useRef<AbortController | null>(null)
  const pauseRef = useRef(false)
  const runningRef = useRef(false)
  const ledgerRef = useRef(new Map<string, ReturnType<typeof createAiLedgerAttempt>>())

  const apply = useCallback((action: Parameters<typeof liveReducer>[1]) => {
    sessionRef.current = liveReducer(sessionRef.current, action)
    dispatch(action)
  }, [])

  const available = useMemo(() => options.manuscript ? writableSections(options.manuscript).length : 0, [options.manuscript])

  /** Local scan first (instant), then one AI call. Returns true when the run must stop (billing, auth, limit). */
  const checkCitations = useCallback(async (manuscript: ManuscriptV1, taskId: string, sectionId: string, signal: AbortSignal, profile: DoctrineProfileHint | null = null): Promise<boolean> => {
    const chapter = sessionRef.current.chapters[taskId]
    if (!chapter) return false
    const local = scanChapterCitations(chapter.text, manuscript.sources)
    apply({ type: 'start_citation_check', taskId, findings: local.findings, uncitedSources: local.uncitedSources })
    try {
      const raw = await streamChatText({
        messages: buildCitationCheckMessages({ manuscript, sectionId, chapterText: chapter.text, profile }),
        projectId: manuscript.projectId,
        capability: capabilityForAction('review'),
        signal,
        onText: () => {},
      })
      const parsed = parseCitationCheckResponse(raw, chapter.text)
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
  }, [apply])

  const run = useCallback(async () => {
    if (runningRef.current) return
    const manuscript = optionsRef.current.manuscript
    if (!manuscript) return
    runningRef.current = true
    const controller = new AbortController()
    controllerRef.current = controller
    pauseRef.current = false
    // Profil fakulteta (Lekta projekcija) za brief i citatni dijalekt; bez njega struka i zadani dijalekt.
    const profile = await Promise.race([
      loadProfileHint(manuscript.meta.profileId).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_TIMEOUT_MS)),
    ])
    try {
      while (!controller.signal.aborted) {
        const taskId = nextPendingTaskId(sessionRef.current)
        const task = sessionRef.current.tasks.find((item) => item.id === taskId)
        if (!task) { apply({ type: 'finish' }); return }
        if (task.kind === 'review') { apply({ type: 'finish' }); return }
        if (task.kind === 'plan') {
          apply({ type: 'start_task', taskId: task.id, activity: 'Ređam poglavlja prema tvom outlineu…' })
          await hold(HOLD_MS, controller.signal)
          if (controller.signal.aborted) return
          const chapters = sessionRef.current.tasks.filter(isChapterTask).length
          apply({ type: 'complete_task', taskId: task.id, note: `${chapters} ${chapters === 1 ? 'poglavlje' : 'poglavlja'} za pisanje, po redu iz outlinea.` })
          continue
        }
        if (task.kind === 'sources') {
          const sources = manuscript.sources
          apply({ type: 'start_task', taskId: task.id, activity: sources.length ? `Čitam popis izvora (${sources.length})…` : 'Provjeravam što imam od izvora…' })
          await hold(HOLD_MS, controller.signal)
          if (controller.signal.aborted) return
          const verified = sources.filter((source) => source.verified).length
          apply({ type: 'complete_task', taskId: task.id, note: sources.length ? `${sources.length} izvora na popisu, ${verified} tvoje provjereno. Ne dodajem izvore koje nemaš.` : 'Nema dodanih izvora. Pišem bez citata; dodaj izvore pa ih ubaci ručno.' })
          continue
        }
        const sectionId = task.sectionId as string
        if (!optionsRef.current.signedIn) { apply({ type: 'start_task', taskId: task.id }); apply({ type: 'fail_task', taskId: task.id, message: 'Prijavi se kako bi Katedra mogla pisati.', kind: 'auth' }); return }
        apply({ type: 'start_task', taskId: task.id, activity: `Pišem ${task.title}…` })
        const previous = sessionRef.current.tasks.filter((item) => isChapterTask(item) && item.id !== task.id && sessionRef.current.chapters[item.id]?.text && sessionRef.current.chapters[item.id].decision !== 'rejected').slice(-1)[0]
        const previousText = previous ? sessionRef.current.chapters[previous.id].text.slice(-1400) : ''
        const instruction = previousText ? `${DRAFT_INSTRUCTION}\n\nPrethodno poglavlje ("${previous.title}") završava ovako, nastavi tonom i terminologijom bez ponavljanja:\n${previousText}` : DRAFT_INSTRUCTION
        const proposalId = `live-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`
        const attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId: manuscript.projectId, proposalId, sectionId, action: 'draft' })
        ledgerRef.current.set(task.id, attempt)
        optionsRef.current.onLedgerChange?.()
        let shown = 0
        try {
          const text = await streamChatText({
            messages: buildAiMessages({ manuscript, sectionId, action: 'draft', instruction, profile }),
            projectId: manuscript.projectId,
            capability: capabilityForAction('draft'),
            signal: controller.signal,
            onResponse: (response) => attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id')),
            onText: (full) => { if (full.length > shown) { apply({ type: 'append_text', taskId: task.id, delta: full.slice(shown) }); shown = full.length } },
          })
          if (!text.trim()) throw new Error('Katedra nije vratila tekst. Pokušaj ponovno.')
          apply({ type: 'set_text', taskId: task.id, text: text.trim() })
          attempt.complete()
          apply({ type: 'finish_chapter', taskId: task.id })
        } catch (error) {
          if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
          attempt.fail()
          const classified = classifyChatError(error)
          apply({ type: 'fail_task', taskId: task.id, message: classified.message, kind: classified.kind })
          if (classified.kind === 'billing') optionsRef.current.onNeedPass?.()
          return
        } finally {
          attempt.cancel()
          optionsRef.current.onLedgerChange?.()
        }
        if (!controller.signal.aborted && sessionRef.current.chapters[task.id]?.text.trim() && !sessionRef.current.chapters[task.id]?.interrupted) {
          const fatal = await checkCitations(manuscript, task.id, sectionId, controller.signal, profile)
          if (fatal) return
        }
        if (controller.signal.aborted) return
        if (pauseRef.current) {
          // Nothing left to write: pausing would leave a session with nothing to resume, so finish it.
          const writingLeft = sessionRef.current.tasks.some((item) => isChapterTask(item) && (item.status === 'pending' || item.status === 'error'))
          apply({ type: writingLeft ? 'pause' : 'finish' })
          return
        }
      }
    } finally {
      runningRef.current = false
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [apply, checkCitations])

  const start = useCallback(() => {
    const manuscript = optionsRef.current.manuscript
    if (!manuscript || runningRef.current) return
    const tasks = buildChatLiveTasks(manuscript)
    if (tasks.every((task) => !isChapterTask(task))) return
    apply({ type: 'init', source: 'chat', tasks })
    void run()
  }, [apply, run])

  const pause = useCallback(() => { pauseRef.current = true; apply({ type: 'request_pause' }) }, [apply])
  const stop = useCallback(() => {
    pauseRef.current = false
    controllerRef.current?.abort()
    apply({ type: 'stop' })
  }, [apply])
  const resume = useCallback(() => {
    if (runningRef.current && sessionRef.current.phase === 'pausing') { pauseRef.current = false; apply({ type: 'resume' }); return }
    if (runningRef.current) return
    apply({ type: 'resume' })
    void run()
  }, [apply, run])

  const decideLedger = useCallback((taskId: string, decision: 'accepted' | 'rejected') => {
    ledgerRef.current.get(taskId)?.decide(decision)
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
    const saved = await optionsRef.current.onAccept([{ sectionId: chapter.sectionId, text: chapter.text }])
    if (!saved) return
    decideLedger(taskId, 'accepted')
    apply({ type: 'accept', taskId })
  }), [apply, decideLedger, guarded])

  const reject = useCallback((taskId: string) => { decideLedger(taskId, 'rejected'); apply({ type: 'reject', taskId }) }, [apply, decideLedger])
  const edit = useCallback((taskId: string, text: string) => apply({ type: 'edit', taskId, text }), [apply])
  const acceptAll = useCallback(() => guarded(async () => {
    const ids = undecidedChapterIds(sessionRef.current)
    const items = ids.map((id) => sessionRef.current.chapters[id]).filter((chapter) => chapter?.text.trim()).map((chapter) => ({ sectionId: chapter.sectionId, text: chapter.text }))
    if (!items.length || !(await optionsRef.current.onAccept(items))) return
    ids.forEach((id) => decideLedger(id, 'accepted'))
    apply({ type: 'accept_all' })
  }), [apply, decideLedger, guarded])

  const retry = useCallback((taskId: string) => {
    if (runningRef.current || acceptingRef.current) return
    apply({ type: 'retry_task', taskId })
    apply({ type: 'resume' })
    void run()
  }, [apply, run])

  const projectId = options.manuscript?.projectId
  const projectRef = useRef(projectId)
  useEffect(() => {
    if (projectRef.current === projectId) return
    projectRef.current = projectId
    // A session belongs to one project: switching projects drops it instead of offering its chapters to another manuscript.
    controllerRef.current?.abort()
    pauseRef.current = false
    apply({ type: 'init', source: 'chat', tasks: [] })
  }, [projectId, apply])

  useEffect(() => () => { controllerRef.current?.abort() }, [])

  return { session: session as LiveSession, available, start, pause, resume, stop, accept, reject, edit, acceptAll, retry, accepting }
}
