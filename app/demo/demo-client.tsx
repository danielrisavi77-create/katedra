'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { sameOutlineAndEmpty } from '../../lib/manuscript/autopilot'
import { getBrowserStorage, readStorage, writeStorage } from '../../lib/manuscript/browser-storage'
import { appendPlainText } from '../../lib/manuscript/model'
import { createManuscriptStore } from '../../lib/manuscript/storage'
import { syncMetadata } from '../../lib/manuscript/sync-status'
import type { ManuscriptV1, TiptapNode } from '../../lib/manuscript/types'
import { DocxExportDialog } from '../pisi/components/docx-export-dialog'
import { LiveWritingStudio } from '../pisi/components/live-writing/live-writing-studio'
import { useChatLiveWriting, type LiveChapterAcceptance } from '../pisi/components/live-writing/use-chat-live-writing'
import { withAppliedPlan } from '../../lib/manuscript/source-list'
import { PassDialog, isPassSellable } from '../pisi/components/pass-dialog'
import { lektaUrl } from '../pisi/components/project-drawer'
import { createDemoManuscript, DEMO_TITLE_PREFIX, summarizeDemo } from './demo-model'
import { DemoEndScreen } from './demo-end-screen'
import { DemoSetup, loadDemoCatalog, type DemoChoice } from './demo-setup'

type DemoStore = Pick<ReturnType<typeof createManuscriptStore>, 'load' | 'save' | 'snapshot'>
type DemoStorage = ReturnType<typeof getBrowserStorage>

/**
 * Samo identitet zadnjeg demo projekta (bez teksta), da se nakon kupnje Passa ista demonstracija
 * nastavi na istom projektu: Pass je vezan uz projekt, pa novi projekt ne bi imao kupljeni Pass.
 */
export const DEMO_LAST_PROJECT_KEY = 'katedra_demo_last_project'
type PassState = { kind: 'checking' } | { kind: 'active' } | { kind: 'admin' } | { kind: 'wallet'; balance: number } | { kind: 'none' } | { kind: 'error' }

const GATE_MESSAGES: Record<number, string> = {
  401: 'Sesija je istekla. Prijavi se ponovno pa pokreni demonstraciju.',
  403: 'Ovaj račun više nije na popisu prezentatora.',
  404: 'Demo način rada je isključen na poslužitelju.',
}

function newProjectId(): string {
  return globalThis.crypto.randomUUID()
}

function passLine(state: PassState): string {
  switch (state.kind) {
    case 'checking': return 'Provjeravam Pass i novčanik za ovaj projekt.'
    case 'active': return 'Projekt ima aktivan Pass. Pisanje se troši s njega.'
    case 'admin': return 'Račun ima lokalni administratorski pristup; Pass se ne troši.'
    case 'wallet': return `Projekt nema Pass. Pisanje se naplaćuje iz novčanika računa (stanje ${state.balance}).`
    case 'none': return 'Projekt nema Pass ni dovoljno stanja u novčaniku. Kad poslužitelj zatraži plaćanje, otvara se kupnja Passa za ovaj projekt.'
    default: return 'Stanje Passa nije provjereno. Poslužitelj ipak naplaćuje normalno; ako zatraži plaćanje, otvara se kupnja Passa.'
  }
}

export function DemoClient({ sellablePasses = [], fetcher = fetch, store: injectedStore, storage: injectedStorage, createId = newProjectId, now = Date.now }: {
  sellablePasses?: readonly string[]
  fetcher?: typeof fetch
  store?: DemoStore
  storage?: DemoStorage
  createId?: () => string
  now?: () => number
}) {
  const storage = useCallback((): DemoStorage => injectedStorage !== undefined ? injectedStorage : getBrowserStorage(), [injectedStorage])
  const storeRef = useRef<DemoStore | null>(injectedStore ?? null)
  const store = useCallback((): DemoStore => {
    if (!storeRef.current) storeRef.current = createManuscriptStore()
    return storeRef.current
  }, [])
  const [manuscript, setManuscriptState] = useState<ManuscriptV1 | null>(null)
  const manuscriptRef = useRef<ManuscriptV1 | null>(null)
  const setManuscript = useCallback((next: ManuscriptV1) => {
    manuscriptRef.current = next
    setManuscriptState(next)
    // Tekst rada ostaje lokalan (IndexedDB, kao u /pisi); kvar lokalne pohrane ne zaustavlja demonstraciju.
    // Ako je demo otvoren i u drugoj kartici, ne prepisuje se: ova verzija ostaje kao sigurnosna kopija.
    void store().save(next, { keepCopy: 'Demo iz druge kartice' }).catch(() => undefined)
  }, [store])

  const loadCatalog = useCallback(() => loadDemoCatalog(fetcher), [fetcher])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [pass, setPass] = useState<PassState>({ kind: 'checking' })
  const [passOpen, setPassOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [policyMessage, setPolicyMessage] = useState('')
  const [timing, setTiming] = useState<{ startedAt: number | null; finishedAt: number | null }>({ startedAt: null, finishedAt: null })
  const [summaryRequested, setSummaryRequested] = useState(false)
  const [resumable, setResumable] = useState<ManuscriptV1 | null>(null)

  // Zadnji demo projekt iz lokalne pohrane; nudi se samo ako je to stvarno demo projekt.
  useEffect(() => {
    const projectId = readStorage(storage(), DEMO_LAST_PROJECT_KEY)
    if (!projectId) return
    let alive = true
    store().load(projectId)
      .then((saved) => { if (alive && saved && saved.title.startsWith(`${DEMO_TITLE_PREFIX} `)) setResumable(saved) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [storage, store])

  const checkPass = useCallback(async (projectId: string) => {
    setPass({ kind: 'checking' })
    try {
      const response = await fetcher(`/api/balance?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      if (!response.ok) { setPass({ kind: 'error' }); return }
      const body = await response.json() as { hasPass?: unknown; adminOverride?: unknown; balance?: unknown; low?: unknown }
      if (body.adminOverride === true) setPass({ kind: 'admin' })
      else if (body.hasPass === true) setPass({ kind: 'active' })
      else if (typeof body.balance === 'number' && body.balance > 0 && body.low !== true) setPass({ kind: 'wallet', balance: body.balance })
      else setPass({ kind: 'none' })
    } catch {
      setPass({ kind: 'error' })
    }
  }, [fetcher])

  /** Novi ili nastavljeni demo projekt ide istim putem: svjez gard, pa postojeći PUT /api/state. */
  const openProject = useCallback(async (makeDraft: () => ManuscriptV1) => {
    setCreating(true)
    setCreateError('')
    try {
      // Svjez gard na poslužitelju neposredno prije stvaranja ili nastavka projekta.
      const gate = await fetcher('/api/demo/access', { cache: 'no-store' }).catch(() => null)
      if (!gate || !gate.ok) {
        setCreateError(gate ? GATE_MESSAGES[gate.status] || 'Demo pristup nije potvrđen.' : 'Veza s poslužiteljem nije uspjela.')
        return
      }
      const draft = makeDraft()
      // Postojeći put stvaranja projekta: isti PUT /api/state kao onboarding u /pisi, bez novih polja.
      const synced = await syncMetadata({ projectId: draft.projectId, workType: draft.workType, title: draft.title, meta: draft.meta }, true, fetcher)
      if (synced.status !== 'synced') {
        setCreateError(`Projekt nije spremljen na račun${synced.responseStatus ? ` (status ${synced.responseStatus})` : ''}. Ništa nije naplaćeno; pokušaj ponovno.`)
        return
      }
      const created = synced.canonicalProjectId ? { ...draft, projectId: synced.canonicalProjectId } : draft
      setManuscript(created)
      writeStorage(storage(), DEMO_LAST_PROJECT_KEY, created.projectId)
      void checkPass(created.projectId)
    } finally {
      setCreating(false)
    }
  }, [checkPass, fetcher, setManuscript, storage])

  const create = useCallback((choice: DemoChoice) => openProject(() => createDemoManuscript({ ...choice, projectId: createId() })), [createId, openProject])
  const resume = useCallback(() => { if (resumable) void openProject(() => resumable) }, [openProject, resumable])

  /** Prihvaćena poglavlja ulaze u rukopis iza točke vraćanja, kao u /pisi. */
  const acceptChapters = useCallback(async (items: LiveChapterAcceptance[]): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || items.length === 0) return false
    if (items.some((item) => !current.sections.some((section) => section.id === item.sectionId))) return false
    await store().snapshot(current, 'Prije prihvata AI poglavlja (demo)').catch(() => undefined)
    const at = new Date().toISOString()
    setManuscript({
      ...current,
      updatedAt: at,
      sections: current.sections.map((section) => {
        const item = items.find((entry) => entry.sectionId === section.id)
        return item ? { ...section, content: appendPlainText(section.content, item.text), status: section.status === 'empty' ? 'draft' as const : section.status, updatedAt: at } : section
      }),
    })
    return true
  }, [setManuscript, store])

  /** Izmjena prihvaćenog teksta u "Cijelom radu". */
  const editSection = useCallback((sectionId: string, content: TiptapNode) => {
    const current = manuscriptRef.current
    if (!current) return
    const at = new Date().toISOString()
    setManuscript({ ...current, updatedAt: at, sections: current.sections.map((section) => section.id === sectionId ? { ...section, content, updatedAt: at } : section) })
  }, [setManuscript])

  /** Student je uz plan potvrdio ili promijenio vrstu istraživanja: ostaje u rukopisu i za sljedeća pokretanja. */
  const applyResearchKind = useCallback((kind: 'empirijski' | 'teorijski') => {
    const current = manuscriptRef.current
    if (!current || current.meta.researchKind === kind) return
    setManuscript({ ...current, meta: { ...current.meta, researchKind: kind } })
  }, [setManuscript])

  /** Plan postaje struktura samo dok je rukopis prazan i nepromijenjen. */
  const applyPlan = useCallback(async (next: ManuscriptV1, baseline: ManuscriptV1): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || current.projectId !== next.projectId || !sameOutlineAndEmpty(current, baseline)) return false
    await store().snapshot(current, 'Prije plana rada (demo)').catch(() => undefined)
    setManuscript({ ...withAppliedPlan(current, next, baseline), updatedAt: new Date().toISOString() })
    return true
  }, [setManuscript, store])

  // Klijentski autopilot iz /pisi; server autopilot ostaje isključen da demonstracija teče pred publikom.
  const live = useChatLiveWriting({
    manuscript,
    signedIn: true,
    serverAutopilot: false,
    onAccept: acceptChapters,
    onApplyPlan: applyPlan,
    onResearchKind: applyResearchKind,
    // Fakultet ne dopušta AI tekst: demonstracija to pokazuje i ne nudi zaobilaženje.
    onPolicyBlock: (info) => setPolicyMessage(info.message),
    onNeedPass: () => setPassOpen(true),
  })
  const { session } = live

  useEffect(() => {
    if (session.phase !== 'completed' || timing.startedAt === null || timing.finishedAt !== null) return
    const at = now()
    queueMicrotask(() => setTiming((current) => current.finishedAt === null ? { ...current, finishedAt: at } : current))
  }, [now, session.phase, timing.finishedAt, timing.startedAt])

  const start = () => {
    setPolicyMessage('')
    setSummaryRequested(false)
    setTiming({ startedAt: now(), finishedAt: null })
    live.start()
  }

  const showSummary = () => {
    setTiming((current) => current.finishedAt === null ? { ...current, finishedAt: now() } : current)
    setSummaryRequested(true)
  }

  const started = session.tasks.length > 0
  const running = session.phase === 'running' || session.phase === 'pausing'
  const finished = started && (session.phase === 'completed' || summaryRequested)
  const summary = useMemo(() => finished && manuscript ? summarizeDemo(session, manuscript, timing) : null, [finished, manuscript, session, timing])

  if (!manuscript) {
    return <DemoSetup busy={creating} error={createError} loadCatalog={loadCatalog} onCreate={(choice) => void create(choice)} resume={resumable ? { title: resumable.title, onResume: resume } : undefined} />
  }

  return (
    <div className="demo-run">
      <section className="demo-project" aria-labelledby="demo-project-title">
        <p className="demo-label">Demo projekt</p>
        <h2 id="demo-project-title" className="demo-reading">{manuscript.title}</h2>
        <p className="demo-meta">{[manuscript.meta.institution, manuscript.meta.program].filter(Boolean).join(', ')}</p>
        <p className="demo-pass" role="status" data-pass={pass.kind}>{passLine(pass)}</p>
        {!started && (
          <div className="demo-actions">
            <button type="button" className="demo-btn is-primary" disabled={live.available === 0} onClick={start}>Pokreni pisanje</button>
          </div>
        )}
        {started && !running && !finished && (
          <div className="demo-actions">
            <button type="button" className="demo-btn" onClick={showSummary}>Prikaži sažetak</button>
          </div>
        )}
        {policyMessage && <p className="demo-error" role="alert">{`Pravila fakulteta zaustavila su pisanje: ${policyMessage}`}</p>}
      </section>

      {started && (
        <LiveWritingStudio
          variant="inline"
          session={session}
          heading="Pisanje uživo"
          subheading={manuscript.title}
          onPause={live.pause}
          onResume={live.resume}
          onStop={live.stop}
          onAccept={(id) => void live.accept(id)}
          onReject={live.reject}
          onEdit={live.edit}
          onAcceptAll={() => void live.acceptAll()}
          onRetry={live.retry}
          onRevisePlan={live.revisePlan}
          onApprovePlan={live.approvePlan}
          onChangeResearchKind={live.changeResearchKind}
          planAwaitingApproval={live.awaitingPlanApproval}
          lektaHref={lektaUrl(manuscript)}
          acceptBusy={live.accepting}
          manuscript={manuscript}
          signedIn
          onNeedPass={() => setPassOpen(true)}
          onExportDocx={() => setExportOpen(true)}
          onEditSection={editSection}
        />
      )}

      {summary && <DemoEndScreen summary={summary} session={session} manuscript={manuscript} onExportDocx={() => setExportOpen(true)} />}

      {exportOpen && <DocxExportDialog manuscript={manuscript} onClose={() => setExportOpen(false)} />}
      <PassDialog
        open={passOpen && isPassSellable(manuscript.workType, sellablePasses)}
        sellablePasses={sellablePasses}
        projectId={manuscript.projectId}
        workType={manuscript.workType}
        projectTitle={manuscript.title}
        institution={manuscript.meta.institution}
        program={manuscript.meta.program}
        onClose={() => { setPassOpen(false); void checkPass(manuscript.projectId) }}
      />
      {passOpen && !isPassSellable(manuscript.workType, sellablePasses) && (
        <p className="demo-error" role="alert">Poslužitelj traži plaćanje, a Pass za ovu vrstu rada trenutno se ne prodaje. Odaberi drugu vrstu rada ili projekt s aktivnim Passom.</p>
      )}
    </div>
  )
}
