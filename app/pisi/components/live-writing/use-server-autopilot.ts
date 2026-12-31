'use client'

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { SNAPSHOT_CONSENT_VERSION } from '../../../../lib/agents/snapshot-consent'
import { mergeAiLedger } from '../../../../lib/manuscript/ai-ledger'
import { storedAiStatement } from '../../../../lib/manuscript/ai-statement'
import { parseAcademicPolicyBlock } from '../../../../lib/academic-suite/mentor-permission-client'
import { getBrowserStorage, readStorage, writeStorage } from '../../../../lib/manuscript/browser-storage'
import type { EvidenceSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { manuscriptForAi } from '../../../../lib/manuscript/ai-task-client'
import { sourcesForAi } from '../../../../lib/manuscript/source-verdict'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { mergeFindings, parseCitationCheckResponse, scanChapterCitations } from '../../../../lib/manuscript/citation-check'
import { ownNumbers } from '../../../../lib/empirical/data/check'
import { undecidedChapterIds, type LiveAction, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { isTerminalRunStatus, mapServerAutopilot, parseServerRun, serverAutopilotStorageKey, serverLedgerRows, serverRunKind, type ServerAutopilotRun } from '../../../../lib/manuscript/server-autopilot'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { paperSources, type WholePaperV1 } from '../../../../lib/manuscript/whole-paper'
import type { PolicyBlockInfo } from './use-chat-live-writing'

const POLL_MS = 4000
/** Koliko puta studio ponovno pita za vrstu aktivnog runa prije nego odustane (oko minute). */
const DISCOVERY_ATTEMPTS = 15
const UNCERTAIN_START = 'Nije jasno je li pisanje na serveru pokrenuto. Ne pišem i ovdje, da se poglavlja ne pišu dvaput. Osvježi stranicu za minutu.'
/** Poglavlje iz runa bez spremljene AI provjere (stariji run): iskreno, samo lokalni nalazi. */
const LOCAL_CITATIONS_NOTE = 'Ovo poglavlje nije provjereno modelom na serveru; prikazani su nalazi lokalne provjere.'
const PAPER_UNCHECKED = 'Provjera cijelog rada prema izvorima nije dovršena; prikazani su nalazi lokalne provjere.'
const UNREADABLE_CHECK = 'AI provjera nije uspjela: odgovor nije bio čitljiv.'

export type ServerStartOutcome = { kind: 'started'; runId: string } | { kind: 'fallback'; message?: string } | { kind: 'policy'; info: Omit<PolicyBlockInfo, 'taskId'> } | { kind: 'billing'; message: string }
  /** Odgovor ne dokazuje da run nije pokrenut: studio ne pise iz preglednika. */
  | { kind: 'uncertain'; message: string }
  /** Student je zaustavio pisanje dok je pokretanje trajalo; pokrenuti run je otkazan. */
  | { kind: 'cancelled' }

type ActiveRunProbe = { kind: 'none' } | { kind: 'autopilot'; runId: string } | { kind: 'regular' } | { kind: 'unknown' }

/** Ishod ponovne provjere nakon nejasnog pokretanja: run je preuzet, sigurno ga nema ili se ne zna. */
export type ServerRecheckOutcome = 'adopted' | 'none' | 'unknown' | 'cancelled'

/** Odstupanje sata preglednika od servera koje ponovna provjera tolerira pri trazenju runa nejasnog pokretanja. */
const START_CLOCK_SKEW_MS = 2 * 60_000

type RecentRunProbe = { kind: 'none' } | { kind: 'autopilot'; runId: string } | { kind: 'unknown' }

/**
 * Najnoviji run projekta (i zavrsen ili blokiran) nastao nakon nejasnog pokretanja. Bez ovoga bi
 * run koji je izgubljeni zahtjev ipak pokrenuo, a koji je u meduvremenu zavrsio, izgledao kao da ne
 * postoji, pa bi ponovni pokusaj iste sekcije pisao i naplatio drugi put.
 */
async function probeRecentRun(projectId: string, since: number, known: string | null): Promise<RecentRunProbe> {
  try {
    const listed = await fetch(`/api/agent-runs?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store', credentials: 'same-origin' })
    if (!listed.ok) return { kind: 'unknown' }
    const body = await listed.json() as { runs?: Array<{ run_id?: string; status?: string; created_at?: string }> }
    if (!Array.isArray(body?.runs)) return { kind: 'unknown' }
    const recent = body.runs.find((run) => typeof run.run_id === 'string' && run.run_id !== known
      && (typeof run.created_at !== 'string' || !Number.isFinite(Date.parse(run.created_at)) || Date.parse(run.created_at) >= since - START_CLOCK_SKEW_MS))
    if (!recent?.run_id) return { kind: 'none' }
    if (typeof recent.created_at !== 'string' || !Number.isFinite(Date.parse(recent.created_at))) return { kind: 'unknown' }
    const detail = await fetch(`/api/agent-runs/${encodeURIComponent(recent.run_id)}?projectId=${encodeURIComponent(projectId)}&flow=1`, { cache: 'no-store', credentials: 'same-origin' })
    const run = detail.ok ? parseServerRun(await detail.json()) : null
    if (!run) return { kind: 'unknown' }
    const kind = serverRunKind(run)
    return kind === 'autopilot' ? { kind, runId: run.runId } : kind === 'regular' ? { kind: 'none' } : { kind: 'unknown' }
  } catch {
    return { kind: 'unknown' }
  }
}

/** Aktivni run projekta i njegova vrsta (jedan aktivan run po projektu, Lekta). Kvar je `unknown`. */
async function probeActiveRun(projectId: string): Promise<ActiveRunProbe> {
  try {
    const listed = await fetch(`/api/agent-runs?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store', credentials: 'same-origin' })
    if (!listed.ok) return { kind: 'unknown' }
    const body = await listed.json() as { runs?: Array<{ run_id?: string; status?: string }> }
    const active = body?.runs?.find((run) => typeof run.run_id === 'string' && typeof run.status === 'string' && !isTerminalRunStatus(run.status))
    if (!active?.run_id) return { kind: 'none' }
    if (active.status === 'initializing') return { kind: 'unknown' }
    const detail = await fetch(`/api/agent-runs/${encodeURIComponent(active.run_id)}?projectId=${encodeURIComponent(projectId)}&flow=1`, { cache: 'no-store', credentials: 'same-origin' })
    const run = detail.ok ? parseServerRun(await detail.json()) : null
    if (!run) return { kind: 'unknown' }
    const kind = serverRunKind(run)
    return kind === 'autopilot' ? { kind, runId: run.runId } : { kind }
  } catch {
    return { kind: 'unknown' }
  }
}

async function cancelRun(runId: string, projectId: string): Promise<void> {
  try {
    await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/cancel?projectId=${encodeURIComponent(projectId)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) })
  } catch { /* run ostaje vidljiv; studio ga nece prikazati kao aktivan */ }
}

interface LinkOptions {
  available: boolean
  signedIn: boolean
  manuscript: ManuscriptV1 | null
  apply: (action: LiveAction) => void
  sessionRef: MutableRefObject<LiveSession>
  onPolicyBlock?: (info: PolicyBlockInfo) => void
  /** Literatura cijelog rada koju je pisac našao ili ispravio; ulazi u rukopis jednom po runu. */
  onPaperSources?: (paper: WholePaperV1, projectId: string) => Promise<boolean>
}

const paperSourcesKey = (projectId: string) => `${serverAutopilotStorageKey(projectId)}:izvori`

function storage() { return getBrowserStorage() }

/**
 * Autopilot na serveru (val 8), strana studija: pokretanje runa s planom iz studija, citanje
 * napretka iz spremljenog stanja runa i nastavak prikaza kad se studio ponovno otvori. Bez
 * KATEDRA_SERVER_AUTOPILOT ova veza miruje i studio pise iz preglednika kao i dosad.
 */
export function useServerAutopilotLink(options: LinkOptions) {
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options })
  const [enabled, setEnabled] = useState(false)
  const enabledRef = useRef(false)
  const [runId, setRunId] = useState<string | null>(null)
  const runIdRef = useRef<string | null>(null)
  const scannedRef = useRef(new Set<string>())
  const policyReportedRef = useRef(false)
  const addingSourcesRef = useRef(false)
  /** Trenutak zadnjeg pokretanja ciji ishod nije jasan (sat preglednika); null kad takvog nema. */
  const uncertainSinceRef = useRef<number | null>(null)
  const projectId = options.manuscript?.projectId

  const setServerMode = useCallback((value: boolean) => { enabledRef.current = value; setEnabled(value) }, [])

  const attach = useCallback((id: string | null) => {
    runIdRef.current = id
    scannedRef.current = new Set()
    policyReportedRef.current = false
    setRunId(id)
  }, [])

  const applyRun = useCallback((run: ServerAutopilotRun) => {
    const { manuscript, apply, sessionRef } = optionsRef.current
    if (!manuscript) return
    const view = mapServerAutopilot(run, manuscript.sections)
    // Izjava se slaže iz evidencije, pa koraci runa moraju u nju prije prikaza; tekst izjave s poslužitelja se ne koristi.
    const rows = serverLedgerRows(run, manuscript.projectId, new Date().toISOString())
    if (rows.length) void mergeAiLedger(storage(), manuscript.projectId, { entries: rows })
    apply({ type: 'sync_server', tasks: view.tasks, texts: view.texts, revisions: view.revisions, notices: view.notices, contentChecks: view.contentChecks, answerNotes: view.answerNotes, sourceRepairs: view.sourceRepairs, phase: view.phase, error: view.error, plan: view.plan, statement: view.statement ? storedAiStatement(storage(), manuscript).text : null, audit: view.audit })
    // Zapamćeno i nakon osvježavanja: izvor koji je student u međuvremenu uklonio ne vraća se.
    const { onPaperSources } = optionsRef.current
    const { paper } = view
    if (paper?.sources.length && onPaperSources && !addingSourcesRef.current && readStorage(storage(), paperSourcesKey(manuscript.projectId)) !== run.runId) {
      addingSourcesRef.current = true
      void onPaperSources(paper, manuscript.projectId)
        .then((added) => { if (added) writeStorage(storage(), paperSourcesKey(manuscript.projectId), run.runId) })
        .catch(() => { /* sljedeće čitanje runa pokušava ponovno */ })
        .finally(() => { addingSourcesRef.current = false })
    }
    // Provjera citata za svako novo isporuceno poglavlje: lokalni nalazi odmah, AI nalazi iz koraka
    // pisanja na serveru (isti parser i isto spajanje kao u pregledniku).
    for (const [taskId, text] of Object.entries(view.texts)) {
      if (scannedRef.current.has(taskId) || !taskId.startsWith('chapter:')) continue
      scannedRef.current.add(taskId)
      // Run na serveru pise iz popisa koji je studio poslao (manuscriptForAi), pa isti redni brojevi izvora.
      const local = scanChapterCitations(text, paper ? paperSources(manuscript, paper) : sourcesForAi(manuscript), [], ownNumbers(manuscript))
      apply({ type: 'start_citation_check', taskId, findings: local.findings, uncitedSources: local.uncitedSources })
      if (paper) {
        // Tekst je prema izvorima provjerio sam pisac; otvorena mjesta stoje u završnom pregledu.
        apply(paper.status === 'checked' ? { type: 'citation_check_done', taskId, findings: local.findings } : { type: 'citation_check_failed', taskId, message: PAPER_UNCHECKED })
        continue
      }
      const check = view.checks[taskId]
      if (!check) { apply({ type: 'citation_check_failed', taskId, message: LOCAL_CITATIONS_NOTE }); continue }
      if (check.status === 'failed') { apply({ type: 'citation_check_failed', taskId, message: `AI provjera nije uspjela. ${check.message}` }); continue }
      const parsed = parseCitationCheckResponse(check.output, text, sourcesForAi(manuscript))
      if (!parsed.ok) apply({ type: 'citation_check_failed', taskId, message: UNREADABLE_CHECK })
      else apply({ type: 'citation_check_done', taskId, findings: mergeFindings(local.findings, parsed.findings) })
    }
    if (view.error?.kind === 'policy' && !policyReportedRef.current) {
      policyReportedRef.current = true
      // Pravilo i verzija izjave dolaze iz koraka koji je blokiran, pa studio odmah nudi mentorovu potvrdu.
      const block = view.policyBlock
      optionsRef.current.onPolicyBlock?.({ taskId: view.error.taskId ?? 'plan', message: view.error.message, capability: block?.capability, stance: block?.stance, mentorUnlockable: block?.mentorUnlockable === true, block })
    }
    if (view.terminal && undecidedChapterIds(sessionRef.current).length === 0) {
      writeStorage(storage(), serverAutopilotStorageKey(manuscript.projectId), '')
    }
  }, [])

  // Napredak se cita iz spremljenog stanja runa; zatvorena kartica ne zaustavlja pisanje.
  useEffect(() => {
    if (!runId || !projectId) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const response = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store', credentials: 'same-origin' })
        if (response.status === 404 || response.status === 403) {
          writeStorage(storage(), serverAutopilotStorageKey(projectId), '')
          if (runIdRef.current === runId) attach(null)
          return
        }
        if (response.ok) {
          const run = parseServerRun(await response.json())
          if (run && !stopped && runIdRef.current === runId) {
            applyRun(run)
            if (isTerminalRunStatus(run.status)) return
          }
        }
      } catch { /* mreza: pokusaj ponovno */ }
      if (!stopped) timer = setTimeout(() => { void tick() }, POLL_MS)
    }
    void tick()
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [runId, projectId, applyRun, attach])

  // Novi projekt: veza pripada jednom projektu. Mora prethoditi nastavku ispod (isti flush efekata),
  // inace bi prijelaz s praznog na ucitani rukopis odmah poništio upravo nastavljeni run.
  const projectRef = useRef(projectId)
  useEffect(() => {
    if (projectRef.current === projectId) return
    projectRef.current = projectId
    attach(null)
  }, [projectId, attach])

  // Ponovno otvaranje: nastavi prikaz aktivnog runa autopilota ovog projekta. Run koji jos nije
  // izveo prvi korak (ili ciji kontekst nije citljiv) nema poznatu vrstu: pitaj ponovno, ne odustaj.
  useEffect(() => {
    if (!options.available || !options.signedIn || !projectId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const adopt = (candidate: string) => {
      if (cancelled || runIdRef.current || optionsRef.current.sessionRef.current.tasks.length > 0) return
      optionsRef.current.apply({ type: 'init', source: 'chat', tasks: [] })
      setServerMode(true)
      attach(candidate)
    }
    const discover = async (attempt: number) => {
      const probe = await probeActiveRun(projectId)
      if (cancelled || runIdRef.current) return
      if (probe.kind === 'autopilot') { adopt(probe.runId); return }
      if (probe.kind === 'unknown' && attempt + 1 < DISCOVERY_ATTEMPTS) {
        timer = setTimeout(() => { void discover(attempt + 1) }, POLL_MS)
      }
    }
    const stored = readStorage(storage(), serverAutopilotStorageKey(projectId))
    if (stored) adopt(stored)
    else void discover(0)
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [options.available, options.signedIn, projectId, attach, setServerMode])

  /**
   * Pokrece run na serveru s planom iz studija. Na preglednik se vraca samo kad je sigurno da run nije
   * aktivan; nejasan ishod (izgubljen odgovor, 5xx) prvo provjerava aktivni run projekta.
   */
  const startServer = useCallback(async (manuscript: ManuscriptV1, plan: AutopilotPlan, signal?: AbortSignal, startOptions: { excludeSectionIds?: string[]; evidence?: Record<string, EvidenceSnapshot[]> } = {}): Promise<ServerStartOutcome> => {
    if (!optionsRef.current.available || !enabledRef.current) return { kind: 'fallback' }
    const projectId = manuscript.projectId
    const adopt = async (id: string): Promise<ServerStartOutcome> => {
      if (signal?.aborted) {
        await cancelRun(id, projectId)
        writeStorage(storage(), serverAutopilotStorageKey(projectId), '')
        return { kind: 'cancelled' }
      }
      writeStorage(storage(), serverAutopilotStorageKey(projectId), id)
      attach(id)
      return { kind: 'started', runId: id }
    }
    const reconcile = async (message?: string): Promise<ServerStartOutcome> => {
      const probe = await probeActiveRun(projectId)
      if (probe.kind === 'autopilot') return adopt(probe.runId)
      if (probe.kind === 'none' || probe.kind === 'regular') return signal?.aborted ? { kind: 'cancelled' } : { kind: 'fallback', message }
      return { kind: 'uncertain', message: UNCERTAIN_START }
    }
    const requestedAt = Date.now()
    const uncertain = (outcome: ServerStartOutcome) => {
      if (outcome.kind === 'uncertain') uncertainSinceRef.current = requestedAt
      return outcome
    }
    let response: Response
    let body: Record<string, unknown> | null
    try {
      response = await fetch(`/api/agent-runs?projectId=${encodeURIComponent(projectId)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'autonomous', sourcePolicy: 'uploaded_only', sectionIds: [],
          // Samo izvori s presudom probira za temu (server ih provjerava potpisom pri zamrzavanju runa).
          manuscript: manuscriptForAi(manuscript),
          snapshotConsent: { accepted: true, version: SNAPSHOT_CONSENT_VERSION },
          autopilot: {
            plan,
            ...(startOptions.excludeSectionIds?.length ? { excludeSectionIds: startOptions.excludeSectionIds } : {}),
            // Odlomci punog teksta po poglavlju: server ih provjerava i zamrzava uz run (privatni kontekst, isti TTL).
            ...(startOptions.evidence && Object.keys(startOptions.evidence).length ? { evidence: startOptions.evidence } : {}),
          },
        }),
      })
      body = await response.json().catch(() => null) as Record<string, unknown> | null
    } catch {
      return uncertain(await reconcile())
    }
    if (response.ok && typeof body?.runId === 'string') return adopt(body.runId)
    const message = typeof body?.error === 'string' ? body.error : undefined
    if (response.status === 403 && body?.reason === 'ACADEMIC_POLICY_BLOCK') {
      return { kind: 'policy', info: { message: message || 'Pravila fakulteta ne dopuštaju AI tekst.', capability: typeof body.capability === 'string' ? body.capability : undefined, stance: typeof body.stance === 'string' ? body.stance : undefined, mentorUnlockable: body.mentorUnlockable === true, block: parseAcademicPolicyBlock(body) } }
    }
    if (response.status === 402) return { kind: 'billing', message: message || 'Aktiviraj Pass za ovaj projekt.' }
    if (response.status === 503 && body?.reason === 'server_autopilot_unavailable') return { kind: 'fallback', message }
    // 4xx znaci odbijen zahtjev prije aktivacije; uspjeh bez runId-a i 5xx ne dokazuju da run nije aktivan.
    if (response.status >= 400 && response.status < 500) return { kind: 'fallback', message }
    return uncertain(await reconcile(message))
  }, [attach])

  /**
   * Nakon nejasnog pokretanja: je li run autopilota ovog projekta ipak aktivan? Aktivan se preuzima
   * (prikaz napretka), a studio ne pise ni na jednom mjestu dok se to ne zna.
   */
  const recheckStart = useCallback(async (signal?: AbortSignal): Promise<ServerRecheckOutcome> => {
    const project = optionsRef.current.manuscript?.projectId
    if (!project) return 'unknown'
    const take = async (id: string, active: boolean): Promise<ServerRecheckOutcome> => {
      if (signal?.aborted) {
        // Student je zaustavio pisanje dok se provjeravalo: aktivan run se otkazuje, ne preuzima.
        if (active) await cancelRun(id, project)
        return 'cancelled'
      }
      writeStorage(storage(), serverAutopilotStorageKey(project), id)
      attach(id)
      uncertainSinceRef.current = null
      return 'adopted'
    }
    const probe = await probeActiveRun(project)
    if (probe.kind === 'autopilot') return take(probe.runId, true)
    if (probe.kind === 'unknown') return 'unknown'
    const since = uncertainSinceRef.current
    if (since !== null) {
      const recent = await probeRecentRun(project, since, runIdRef.current)
      if (recent.kind === 'autopilot') return take(recent.runId, false)
      if (recent.kind === 'unknown') return 'unknown'
    }
    if (signal?.aborted) return 'cancelled'
    uncertainSinceRef.current = null
    return 'none'
  }, [attach])

  const control = useCallback(async (action: 'pause' | 'resume' | 'cancel'): Promise<boolean> => {
    const id = runIdRef.current
    const project = optionsRef.current.manuscript?.projectId
    if (!id || !project) return false
    try {
      const response = await fetch(`/api/agent-runs/${encodeURIComponent(id)}/${action}?projectId=${encodeURIComponent(project)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project }) })
      return response.ok
    } catch {
      return false
    }
  }, [])

  return { serverMode: enabled, setServerMode, serverRunId: runId, startServer, recheckStart, control, detach: () => attach(null) }
}
