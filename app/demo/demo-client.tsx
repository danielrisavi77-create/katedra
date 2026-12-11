'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { sameOutlineAndEmpty } from '../../lib/manuscript/autopilot'
import { appendPlainText } from '../../lib/manuscript/model'
import { createManuscriptStore } from '../../lib/manuscript/storage'
import { syncMetadata } from '../../lib/manuscript/sync-status'
import type { ManuscriptV1 } from '../../lib/manuscript/types'
import { DocxExportDialog } from '../pisi/components/docx-export-dialog'
import { LiveWritingStudio } from '../pisi/components/live-writing/live-writing-studio'
import { useChatLiveWriting, type LiveChapterAcceptance } from '../pisi/components/live-writing/use-chat-live-writing'
import { PassDialog, isPassSellable } from '../pisi/components/pass-dialog'
import { lektaUrl } from '../pisi/components/project-drawer'
import { createDemoManuscript, summarizeDemo } from './demo-model'
import { DemoEndScreen } from './demo-end-screen'
import { DemoSetup, loadDemoCatalog, type DemoChoice } from './demo-setup'

type DemoStore = Pick<ReturnType<typeof createManuscriptStore>, 'save' | 'snapshot'>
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

export function DemoClient({ sellablePasses = [], fetcher = fetch, store: injectedStore, createId = newProjectId, now = Date.now }: {
  sellablePasses?: readonly string[]
  fetcher?: typeof fetch
  store?: DemoStore
  createId?: () => string
  now?: () => number
}) {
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
    void store().save(next).catch(() => undefined)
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

  const create = useCallback(async (choice: DemoChoice) => {
    setCreating(true)
    setCreateError('')
    try {
      // Svjez gard na poslužitelju neposredno prije stvaranja projekta.
      const gate = await fetcher('/api/demo/access', { cache: 'no-store' }).catch(() => null)
      if (!gate || !gate.ok) {
        setCreateError(gate ? GATE_MESSAGES[gate.status] || 'Demo pristup nije potvrđen.' : 'Veza s poslužiteljem nije uspjela.')
        return
      }
      const draft = createDemoManuscript({ ...choice, projectId: createId() })
      // Postojeći put stvaranja projekta: isti PUT /api/state kao onboarding u /pisi, bez novih polja.
      const synced = await syncMetadata({ projectId: draft.projectId, workType: draft.workType, title: draft.title, meta: draft.meta }, true, fetcher)
      if (synced.status !== 'synced') {
        setCreateError(`Projekt nije spremljen na račun${synced.responseStatus ? ` (status ${synced.responseStatus})` : ''}. Ništa nije naplaćeno; pokušaj ponovno.`)
        return
      }
      const created = synced.canonicalProjectId ? { ...draft, projectId: synced.canonicalProjectId } : draft
      setManuscript(created)
      void checkPass(created.projectId)
    } finally {
      setCreating(false)
    }
  }, [checkPass, createId, fetcher, setManuscript])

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

  /** Plan postaje struktura samo dok je rukopis prazan i nepromijenjen. */
  const applyPlan = useCallback(async (next: ManuscriptV1, baseline: ManuscriptV1): Promise<boolean> => {
    const current = manuscriptRef.current
    if (!current || current.projectId !== next.projectId || !sameOutlineAndEmpty(current, baseline)) return false
    await store().snapshot(current, 'Prije plana rada (demo)').catch(() => undefined)
    setManuscript({ ...next, title: current.title, sources: current.sources, meta: current.meta, updatedAt: new Date().toISOString() })
    return true
  }, [setManuscript, store])

  // Klijentski autopilot iz /pisi; server autopilot ostaje isključen da demonstracija teče pred publikom.
  const live = useChatLiveWriting({
    manuscript,
    signedIn: true,
    serverAutopilot: false,
    onAccept: acceptChapters,
    onApplyPlan: applyPlan,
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
    return <DemoSetup busy={creating} error={createError} loadCatalog={loadCatalog} onCreate={(choice) => void create(choice)} />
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
          onHoldPlan={live.holdPlan}
          onReleasePlan={live.releasePlan}
          lektaHref={lektaUrl(manuscript)}
          acceptBusy={live.accepting}
          manuscript={manuscript}
          signedIn
          onNeedPass={() => setPassOpen(true)}
          onExportDocx={() => setExportOpen(true)}
        />
      )}

      {summary && <DemoEndScreen summary={summary} manuscript={manuscript} onExportDocx={() => setExportOpen(true)} />}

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
