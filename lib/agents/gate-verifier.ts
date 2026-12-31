import { hasCompleteSupport } from './claim-coverage'
/**
 * Klijent za katedra-pkg service/ (deterministički gate po fazi) i spajanje s postojećim
 * verifyAgentResult. Oba moraju proći: Katedrina provjera citata (evidence) i gate paketa.
 *
 * Fail-closed: ako servis nije konfiguriran, korak dobiva needs_revision s kodom gate_unavailable
 * samo kad je KATEDRA_GATE_VERIFIER_REQUIRED=true; inače se gate preskače i to se zapiše u issues
 * kao informacija (gate_skipped), da se postojeći runovi ne sruše prije deploya servisa.
 *
 * Granica Lekte (RP11): GATE_EXCLUDED_STEPS je ista lista kao ISKLJUCENI_KORACI u katedra-pkg
 * service/app.py. Servis te korake ne pokreće (gate.py --iskljuci); odgovor u kojem je takav korak
 * ipak pokrenut znači da je servis prešao granicu forme i njegov se rezultat ne koristi.
 * Ništa se ovdje ne uključuje: URL, token i REQUIRED postavlja samo vlasnik (docs/release/GATE_VERIFIER.md).
 */

import contract from './gate-contract.json'
import type { AgentId, AgentResultV1, ClaimEvidence, VerificationIssue, VerificationResultV1 } from './contracts'
import type { AgentStepRecord } from './run-state'
import type { ManuscriptV1 } from '../manuscript/types'
import type { VerifiedAgentArtifactContext } from './artifact-chain'
import type { DoctrineProfileHint } from './doctrine'
import type { PlanArtifactV1 } from './plan-artifact'
import { buildPlanReview, isPlanApprovalCurrent } from './plan-approval'
import { verifierProfile } from './verifier-citation.server'
import { AgentInputUnavailableError } from './billing-errors'

export type GatePhase = 'plan' | 'pisanje' | 'audit' | 'predaja'

/** Izvoz iz katedra-pkg/service/export_gate_contract.py. Ugovor se mijenja u oba repozitorija. */
export const GATE_EXCLUDED_STEPS: Readonly<Record<string, string>> = Object.freeze(contract.excluded)

/** Stanje koje gate.py daje koraku pokrenutom s --iskljuci; servis ga preslikava u gate_step_excluded. */
const EXCLUDED_STATE = 'iskljuceno'
const EXCLUDED_CODE = 'gate_step_excluded'

export function isGateExcludedStep(step: string | undefined): boolean {
  return typeof step === 'string' && Object.hasOwn(GATE_EXCLUDED_STEPS, step)
}

/** Isključeni koraci koje je odgovor servisa ipak pokrenuo ili prijavio kao nalaz (prazno: granica drži). */
export function gateBoundaryViolations(response: GateVerifierResponse): string[] {
  const ran = (response.gate?.koraci || [])
    .filter((k) => isGateExcludedStep(k.korak) && k.stanje !== EXCLUDED_STATE)
    .map((k) => k.korak)
  const reported = response.issues
    .filter((issue) => isGateExcludedStep(issue.step) && issue.code !== EXCLUDED_CODE)
    .map((issue) => issue.step as string)
  return [...new Set([...ran, ...reported])].sort()
}

/**
 * Tvrdnja u obliku koji čita katedra-pkg service/claims_bridge.py (agentResult.claims). Sučelje za RP7:
 * autopilot predaje svoje tvrdnje kroz GateVerifyInput.claims, a ovdje se samo prevode.
 */
export interface GateClaimV1 {
  id: string
  text: string
  citationIds: string[]
  support: Array<{ citationId: string; quote: string; locator: string; verification: { method: 'independent_gateway'; status: 'verified'; claimSupported: 'supported'; checkedAt: string } }>
}

/**
 * claims_bridge pretvara svaki quote u evidence zapis strict evidence gatea. Quote koji je model sam
 * napisao nije dokaz, pa prolazi samo odlomak koji je passage verifikacija potvrdila (status verified).
 * Tvrdnja bez potvrđenog odlomka ide bez supporta, ostaje unsupported i blokira gate.
 */
export function gateClaims(claims: readonly ClaimEvidence[] | undefined): GateClaimV1[] {
  return (claims || [])
    .filter((claim) => claim && typeof claim.id === 'string' && typeof claim.text === 'string' && claim.text.trim())
    .map((claim) => ({
      id: claim.id,
      text: claim.text,
      citationIds: Array.isArray(claim.citationIds) ? claim.citationIds.filter((id) => typeof id === 'string') : [],
      support: (hasCompleteSupport(claim.citationIds || [], claim.support || []) ? claim.support || [] : [])
        .map((support) => ({ citationId: support.citationId, quote: support.quote, locator: support.locator!,
          verification: { method: 'independent_gateway' as const, status: 'verified' as const, claimSupported: 'supported' as const, checkedAt: support.verification!.checkedAt } })),
    }))
}

export const GATE_PHASE_FOR_AGENT: Record<AgentId, GatePhase> = {
  intake: 'plan', sources: 'plan', structure: 'plan', planning: 'plan',
  writing: 'pisanje', citation: 'pisanje', review: 'audit', export: 'predaja',
}

export interface GateIssue { code: string; step?: string; message: string; blocking: boolean }
export interface GateStep { korak: string; naziv: string; stanje: string; blokira: boolean }
export interface GateVerifierResponse {
  status: 'verified' | 'needs_revision' | 'blocked' | 'failed'
  issues: GateIssue[]
  gate?: { schemaVersion?: number; faza: GatePhase; prolaz: boolean; koraci: GateStep[]; sazetak?: Record<string, unknown> }
  gateExitCode?: number
}

export interface GateVerifierConfig {
  url?: string
  token?: string
  required?: boolean
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export interface GateVerifyInput {
  step: AgentStepRecord
  runId: string
  result: AgentResultV1
  manuscript: ManuscriptV1
  artifacts: readonly VerifiedAgentArtifactContext[]
  profile?: DoctrineProfileHint | null
  mentorComments?: Array<Record<string, unknown>>
  userId?: string
  planApproval?: unknown
  /** RP7 (samo sučelje): tvrdnje koje autopilot želi provjeriti; zadano su result.claims. */
  claims?: readonly ClaimEvidence[]
}

export function resolveGateVerifierConfig(env: Record<string, string | undefined>): GateVerifierConfig {
  return {
    url: env.KATEDRA_GATE_VERIFIER_URL,
    token: env.KATEDRA_GATE_VERIFIER_TOKEN,
    required: env.KATEDRA_GATE_VERIFIER_REQUIRED === 'true',
    timeoutMs: Number(env.KATEDRA_GATE_VERIFIER_TIMEOUT_MS || 120_000),
  }
}

export function isGateVerifierConfigured(config: GateVerifierConfig): boolean {
  return Boolean(config.url && /^https?:\/\//.test(config.url) && config.token)
}

/** Sažetak koji smije u agent_steps.last_verification (zajednička tablica): bez teksta rada. */
export function gateSummaryForStorage(response: GateVerifierResponse): Record<string, unknown> {
  return {
    faza: response.gate?.faza,
    prolaz: verifiedReport(response),
    koraci: (response.gate?.koraci || []).map((k) => ({ korak: k.korak, stanje: k.stanje, blokira: k.blokira })),
    exitCode: response.gateExitCode,
  }
}

export async function callGateVerifier(config: GateVerifierConfig, input: GateVerifyInput): Promise<GateVerifierResponse> {
  const fetchImpl = config.fetchImpl || fetch
  const { plan, planRevision, ready } = buildPlanReview(input.manuscript, input.artifacts)
  const approved = ready && isPlanApprovalCurrent(input.planApproval, {
    userId: input.userId, projectId: input.manuscript.projectId, runId: input.runId, planRevision,
  })
  const body = {
    runId: input.runId,
    stepId: input.step.id,
    sectionId: input.step.sectionId ?? input.result.sectionId,
    agent: input.step.agent,
    attempt: input.step.attempt,
    manuscript: input.manuscript,
    profile: await verifierProfile(input.manuscript.meta, input.profile),
    planReady: ready,
    planRevision,
    planApproved: approved,
    planApproval: approved ? input.planApproval : null,
    plan: plan ? toServicePlan(plan) : null,
    mentorComments: input.mentorComments ?? null,
    agentResult: { ...input.result, claims: gateClaims(input.claims ?? input.result.claims) },
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeoutMs || 120_000)
  try {
    const response = await fetchImpl(`${config.url!.replace(/\/$/, '')}/v1/verify?wait=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-katedra-worker-token': config.token! },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`gate verifier HTTP ${response.status}`)
    const parsed = await response.json().catch(() => { throw new InvalidGateReport() }) as { status?: string; result?: GateVerifierResponse }
    if (parsed?.status !== 'done' || !isGateResponse(parsed.result)) throw new InvalidGateReport()
    if (gateBoundaryViolations(parsed.result).length) {
      return { ...parsed.result, status: 'blocked' }
    }
    const phase = GATE_PHASE_FOR_AGENT[input.step.agent]
    if (!parsed.result.gate || parsed.result.gate.faza !== phase || (parsed.result.status === 'verified'
      ? !verifiedReport(parsed.result)
      : parsed.result.gate.prolaz)) throw new InvalidGateReport()
    return parsed.result
  } finally {
    clearTimeout(timer)
  }
}

function toServicePlan(plan: PlanArtifactV1): Record<string, unknown> {
  return {
    thesis: plan.thesis,
    question: plan.question,
    perspectives: plan.perspectives,
    chapters: plan.chapters.map((c) => ({ sectionId: c.sectionId, title: c.title, pages: c.pages, content: c.content, sources: c.sources })),
  }
}

class InvalidGateReport extends Error {
  constructor() { super('gate verifier: neispravan odgovor') }
}

function verifiedReport(response: GateVerifierResponse): boolean {
  const { gate } = response
  if (response.status !== 'verified' || !gate?.prolaz || gate.schemaVersion !== contract.schemaVersion
      || response.gateExitCode !== 0 || response.issues.some((issue) => issue.blocking)) return false
  const summary = gate.sazetak
  if (!summary || !Array.isArray(summary.blokira) || summary.blokira.length
      || !Array.isArray(summary.nepokrenuto) || summary.nepokrenuto.length) return false
  const expected = Object.entries(contract.phases[gate.faza])
  if (!expected.length || expected.length !== gate.koraci.length ||
      !gate.koraci.some(step => step.blokira && step.stanje === 'ok')) return false
  const counts = new Map(['ok', 'nalaz', 'pukao', 'preskoceno'].map((state) => [state, 0]))
  for (const [index, [name, blocking]] of expected.entries()) {
    const step = gate.koraci[index]
    if (step.korak !== name || step.blokira !== blocking) return false
    if (isGateExcludedStep(name)) {
      if (step.stanje !== EXCLUDED_STATE) return false
      continue
    }
    if (step.stanje === 'neprimjenjivo') continue
    const count = counts.get(step.stanje)
    if (count === undefined || (blocking && step.stanje !== 'ok')) return false
    counts.set(step.stanje, count + 1)
  }
  return [...counts].every(([key, count]) => summary[key] === count)
}

function isGateResponse(value: unknown): value is GateVerifierResponse {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (typeof v.status !== 'string' || !['verified', 'needs_revision', 'blocked', 'failed'].includes(v.status) || !Array.isArray(v.issues)) return false
  if (!v.issues.every((issue) => issue && typeof issue === 'object'
    && typeof issue.code === 'string' && typeof issue.message === 'string' && typeof issue.blocking === 'boolean'
    && (issue.step === undefined || typeof issue.step === 'string'))) return false
  if (v.gate !== undefined) {
    if (!v.gate || typeof v.gate !== 'object') return false
    const gate = v.gate as Record<string, unknown>
    if (typeof gate.faza !== 'string' || !['plan', 'pisanje', 'audit', 'predaja'].includes(gate.faza) || typeof gate.prolaz !== 'boolean' || !Array.isArray(gate.koraci)) return false
    if (!gate.koraci.every((step) => step && typeof step === 'object' && typeof step.korak === 'string'
      && typeof step.stanje === 'string' && typeof step.blokira === 'boolean')) return false
  }
  return v.gateExitCode === undefined || (typeof v.gateExitCode === 'number' && Number.isInteger(v.gateExitCode))
}

const RANK: Record<VerificationResultV1['status'], number> = { verified: 0, needs_revision: 1, blocked: 2, failed: 3 }

/** Spoji Katedrinu (citati, evidence) i gate (sadržaj, proces) verifikaciju: stroži status pobjeđuje, issues se zbrajaju. */
export function mergeVerification(base: VerificationResultV1, gate: GateVerifierResponse): VerificationResultV1 {
  // Isključeni korak forme nije Katedrin nalaz: ne prikazuje se kao issue (ni kao verifier_error).
  const gateIssues: VerificationIssue[] = gate.issues.filter((issue) => !(isGateExcludedStep(issue.step) && issue.code === EXCLUDED_CODE)).map((issue) => ({
    code: mapGateCode(issue.code),
    message: issue.step ? `[gate:${issue.step}] ${issue.message}` : issue.message,
  }))
  const status = RANK[gate.status] > RANK[base.status] ? gate.status : base.status
  return { ...base, status, issues: [...base.issues, ...gateIssues] }
}

function mapGateCode(code: string): VerificationIssue['code'] {
  switch (code) {
    case 'gate_finding': return 'gate_finding'
    case 'gate_step_skipped': return 'gate_step_skipped'
    case 'gate_step_failed': return 'gate_step_failed'
    case 'gate_step_not_applicable':
    case 'gate_step_planned': return 'gate_step_skipped'
    default: return 'verifier_error'
  }
}

/**
 * Tvornica async verify handlera za processClaimedAgentStep. `baseVerify` je postojeći
 * verifyAgentResult; `loadContext` daje rukopis i artefakte (isti loaderi kao u provider-workeru).
 */
export function createGateBackedVerifier(input: {
  config: GateVerifierConfig
  runId: string
  userId?: string
  baseVerify: (result: AgentResultV1) => VerificationResultV1
  loadContext: (context: { step: AgentStepRecord }) => Promise<{ manuscript: ManuscriptV1; artifacts: VerifiedAgentArtifactContext[]; planApproval?: unknown }>
  loadProfileHint?: (manuscript: ManuscriptV1) => Promise<DoctrineProfileHint | null>
  onGateResult?: (summary: Record<string, unknown>) => void
}) {
  return async (result: AgentResultV1, context: { step: AgentStepRecord }): Promise<VerificationResultV1> => {
    const base = input.baseVerify(result)
    if (base.status === 'failed') return base
    if (!isGateVerifierConfigured(input.config)) {
      if (input.config.required) {
        return { ...base, status: RANK[base.status] > RANK.needs_revision ? base.status : 'needs_revision', issues: [...base.issues, { code: 'verifier_error', message: 'Gate verifikator nije konfiguriran; korak se ne može potvrditi.' }] }
      }
      return { ...base, issues: [...base.issues, { code: 'gate_step_skipped', message: 'Gate verifikator nije konfiguriran; provjeren je samo citatni sloj.' }] }
    }
    try {
      const { manuscript, artifacts, planApproval } = await input.loadContext(context)
      // Pad čitanja profila ne smije tiho dati gate bez profila (drugi profil, drugi nalazi), a ni
      // needs_revision: to bi pokrenulo novi, ponovno naplaćen pokušaj zbog prolaznog pada datoteke.
      // AgentInputUnavailableError ostavlja ISTI pokušaj (worker: reconciliation_pending); nakon isteka
      // leasea izvršitelj vraća već plaćeni odgovor bez nove naplate i verifikacija se ponavlja.
      let profile: DoctrineProfileHint | null = null
      if (input.loadProfileHint) {
        try {
          profile = await input.loadProfileHint(manuscript)
        } catch {
          throw new AgentInputUnavailableError()
        }
      }
      const gate = await callGateVerifier(input.config, { step: context.step, runId: input.runId, result, manuscript, artifacts, profile, planApproval, userId: input.userId })
      input.onGateResult?.(gateSummaryForStorage(gate))
      if (gateBoundaryViolations(gate).length) {
        // Prijelaz granice je kvar konfiguracije servisa, ne prolazni pad: ponovni pokušaj bio bi novi
        // plaćeni poziv s istim ishodom, pa korak staje (blocked) dok vlasnik ne ispravi servis.
        return { ...base, status: 'blocked', issues: [...base.issues, { code: 'verifier_error', message: 'Gate servis je pokrenuo korak forme dokumenta, koji pripada Lekti; njegov rezultat se ne koristi i korak se ne ponavlja dok se servis ne ispravi.' }] }
      }
      return mergeVerification(base, gate)
    } catch (error) {
      if (error instanceof AgentInputUnavailableError) throw error
      if (error instanceof InvalidGateReport) {
        return { ...base, status: 'blocked', issues: [...base.issues, { code: 'verifier_error', message: 'Izvještaj provjere je nepotpun ili nedosljedan. Korak nije potvrđen.' }] }
      }
      return { ...base, status: RANK[base.status] > RANK.needs_revision ? base.status : 'needs_revision', issues: [...base.issues, { code: 'verifier_error', message: 'Gate verifikator nije dostupan; korak se ne može potvrditi.' }] }
    }
  }
}
