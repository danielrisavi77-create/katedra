'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'

import { getBrowserStorage, readStorage } from '../../../../lib/manuscript/browser-storage'
import { budgetRecord, recoverSession, recoveredSummary, type LiveSessionRecord, type LiveSessionStore } from '../../../../lib/manuscript/live-session-store'
import type { LiveAction, LiveSession, LiveTask } from '../../../../lib/manuscript/live-writing'
import { serverAutopilotStorageKey } from '../../../../lib/manuscript/server-autopilot'
import { createTabLock, type LockManagerLike } from '../../../../lib/manuscript/tab-lock'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'

const SAVE_EVERY_MS = 700
/** Nakon osvježavanja ili zatvaranja druge kartice njezina brava može živjeti još trenutak. */
const LOCK_WAIT_MS = 1500

export type RecoveredWriting = ReturnType<typeof recoveredSummary> & { savedAt: string }

interface KeeperOptions {
  store?: LiveSessionStore
  /** Samo za testove: dvije kartice s istom bravom. */
  locks?: LockManagerLike | null
  manuscript: ManuscriptV1 | null
  session: LiveSession
  sessionRef: MutableRefObject<LiveSession>
  apply: (action: LiveAction) => void
  serverRunId: string | null
  serverAutopilot: boolean
  tasksFor: (manuscript: ManuscriptV1) => LiveTask[]
}

/** Briše spremljeno pisanje, ali ne i potrošenu granicu popravaka izvora. */
function forget(store: LiveSessionStore, session: LiveSession, projectId: string): Promise<void> {
  const spent = budgetRecord(session, projectId)
  return spent ? store.save(spent) : store.remove(projectId)
}

/**
 * Čuva pisanje uživo na uređaju dok traje i vraća ga nakon osvježavanja. Pisanje ne nastavlja samo: to je studentova
 * odluka, jer troši Pass. Isti rad piše samo jedna kartica (tab-lock), pa se isto poglavlje ne plaća dvaput.
 * Bez `store` (demo, testovi) ne radi ništa.
 */
export function useLiveSessionKeeper(options: KeeperOptions) {
  const { store, session, serverRunId } = options
  const projectId = options.manuscript?.projectId
  const optionsRef = useRef(options)
  useLayoutEffect(() => { optionsRef.current = options })
  const [lock] = useState(() => options.locks === undefined ? createTabLock('katedra-pisanje:') : createTabLock('katedra-pisanje:', options.locks))
  const [recovered, setRecovered] = useState<RecoveredWriting | null>(null)
  const [elsewhere, setElsewhere] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const openingRef = useRef<Promise<void>>(Promise.resolve())
  const pendingRef = useRef<LiveSessionRecord | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const planRef = useRef<LiveSessionRecord['lastPlan']>(null)

  const flush = useCallback(async (leaving = false) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    const record = pendingRef.current
    const target = optionsRef.current.store
    if (!record || !target) return
    try {
      await (leaving ? target.leave(record) : target.save(record))
      // Tek potvrđen zapis nije na čekanju: zatvaranje usred spremanja sprema ga ponovno.
      if (pendingRef.current === record) pendingRef.current = null
      setSaveFailed(false)
    } catch { setSaveFailed(true) }
  }, [])

  /** Vraća spremljenu sesiju ako je ima i ako je ne drži druga kartica. */
  const recover = useCallback(async (project: string, waitMs: number, cancelled: () => boolean) => {
    const { store: target, serverAutopilot, sessionRef } = optionsRef.current
    const busy = () => cancelled() || sessionRef.current.tasks.length > 0 || optionsRef.current.manuscript?.projectId !== project
    if (!target || busy()) return
    try {
      const found = await target.load(project)
      // Potrošena granica popravaka vraća se prva: vrijedi i kad nema pisanja za vratiti.
      const spent = found?.session.repairBudget
      if (spent?.projectId === project && !cancelled() && optionsRef.current.manuscript?.projectId === project) {
        const now = sessionRef.current.repairBudget?.projectId === project ? sessionRef.current.repairBudget : { calls: 0, searches: 0 }
        if (now.calls < spent.calls || now.searches < spent.searches) optionsRef.current.apply({ type: 'spend_repair', projectId: project, calls: Math.max(now.calls, spent.calls), searches: Math.max(now.searches, spent.searches) })
      }
      // Pisanje na serveru vraća vlastita veza (use-server-autopilot) iz stanja runa.
      if (serverAutopilot && readStorage(getBrowserStorage(), serverAutopilotStorageKey(project))) return
      if (!found || found.session.tasks.length === 0) { if (!cancelled()) setElsewhere(false); return }
      if (busy()) return
      if (!(await lock.acquire(project, waitMs))) { if (!cancelled()) setElsewhere(true); return }
      // Ponovno čitanje pod bravom: druga kartica je možda pisala do trenutka kad je zatvorena.
      const record = await target.load(project)
      const manuscript = optionsRef.current.manuscript
      if (busy()) return
      setElsewhere(false)
      const restored = record && manuscript ? recoverSession(record, manuscript, optionsRef.current.tasksFor) : null
      if (!record || !restored) return
      planRef.current = restored.plan?.plan ?? null
      optionsRef.current.apply({ type: 'restore', session: restored })
      const summary = recoveredSummary(restored)
      if (summary.unfinished || summary.undecided) setRecovered({ ...summary, savedAt: record.savedAt })
    } catch { /* bez lokalne pohrane nema ni spremljene sesije; to javlja radni prostor */ }
  }, [lock])

  useEffect(() => {
    if (!store || !projectId) return
    let cancelled = false
    const isCancelled = () => cancelled
    openingRef.current = Promise.resolve().then(() => recover(projectId, LOCK_WAIT_MS, isCancelled))
    const again = () => { if (document.visibilityState !== 'hidden') openingRef.current = recover(projectId, LOCK_WAIT_MS, isCancelled) }
    const leave = () => { void flush(true) }
    const hidden = () => { if (document.visibilityState === 'hidden') void flush(); else again() }
    window.addEventListener('focus', again)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      cancelled = true
      window.removeEventListener('focus', again)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', hidden)
      void flush()
      planRef.current = null
      setRecovered(null)
      setElsewhere(false)
      lock.release()
    }
  }, [flush, lock, projectId, recover, store])

  // Svaki korak i svaki dio teksta: najviše jedan zapis u SAVE_EVERY_MS, a zadnje stanje ide i pri zatvaranju.
  useEffect(() => {
    const current = optionsRef.current.sessionRef.current
    if (!store || !projectId || current.tasks.length === 0 || !lock.holds(projectId)) return
    if (serverRunId) {
      // Od sada je istina o pisanju run na serveru; lokalni zapis bi ga nakon osvježavanja sakrio.
      pendingRef.current = null
      void forget(store, current, projectId).catch(() => undefined)
      return
    }
    if (current.plan?.plan && !current.plan.streaming) planRef.current = current.plan.plan
    pendingRef.current = { schemaVersion: 1, projectId, savedAt: new Date().toISOString(), session: current, lastPlan: planRef.current }
    timerRef.current ??= setTimeout(() => { void flush() }, SAVE_EVERY_MS)
  }, [flush, lock, projectId, serverRunId, session, store])

  /** Prije novog pisanja: true samo kad ova kartica smije pisati i nema vraćene sesije koju bi novo pisanje obrisalo. */
  const claim = useCallback(async (): Promise<boolean> => {
    const { sessionRef } = optionsRef.current
    const project = optionsRef.current.manuscript?.projectId
    if (!project) return false
    const had = sessionRef.current.tasks.length > 0
    await openingRef.current
    // Druga kartica je u međuvremenu mogla pisati i zatvoriti se: njezino pisanje se vraća, ne prepisuje.
    if (!had) { openingRef.current = recover(project, 0, () => false); await openingRef.current }
    if (!had && sessionRef.current.tasks.length > 0) return false
    if (!(await lock.acquire(project))) { setElsewhere(true); return false }
    setElsewhere(false)
    setRecovered(null)
    planRef.current = null
    return optionsRef.current.manuscript?.projectId === project
  }, [lock, recover])

  const dismiss = useCallback(() => setRecovered(null), [])

  /** Student ne želi spremljeno pisanje: briše se s uređaja i može početi ispočetka. */
  const discard = useCallback(() => {
    const project = optionsRef.current.manuscript?.projectId
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    pendingRef.current = null
    planRef.current = null
    setRecovered(null)
    optionsRef.current.apply({ type: 'init', source: 'chat', tasks: [] })
    if (project && optionsRef.current.store) void forget(optionsRef.current.store, optionsRef.current.sessionRef.current, project).catch(() => undefined)
    lock.release()
  }, [lock])

  return { recovered, elsewhere, saveFailed, claim, dismiss, discard }
}
