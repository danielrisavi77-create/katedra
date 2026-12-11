// Institucijska AI politika za agent run (autopilot), isto kao /api/chat.
//
// Odluka vlasnika 2026-12-11: generiranje je dopusteno osim kad ga blokira
// VERIFICIRANO pravilo fakulteta; studentova potvrda mentorova dopustenja,
// spremljena na retku projekta kroz /api/projects/ai-ack i vezana uz tocno
// to pravilo (factId), otkljucava blokadu. Agent run zato cita isti redak
// (unit_id i gen.aiAck) kao /api/chat, ne klijentski snimak rukopisa.
//
// Svaki kvar (nepročitan paket pravila, greska citanja retka) je
// `unavailable`: korak koji pise tekst rada tada ne pokrece novi poziv
// (privremena blokada), nikad tiho dopustenje. Stanje pravila nikad ne
// mijenja upute modelu (ulaz je identitet naplacenog izvodenja).
import { applyMentorAcknowledgement, MENTOR_ACK_STATEMENT_VERSION, resolveCapability, type MentorGateDecision, type ProcessFactPack, type ResolvedCapability } from '@/lib/academic-suite/process-facts'
import type { AgentPolicyBlockFact } from './contracts'
import { AgentStepBlockedError } from './step-errors'

export interface AgentPolicyProjectRow {
  unit_id?: unknown
  gen?: unknown
}

export interface AgentPolicyGateInput {
  loadFacts: () => Promise<ProcessFactPack | null>
  /** Server-side project row; resolves null when there is no row, throws on a read error. */
  loadProjectRow: () => Promise<AgentPolicyProjectRow | null>
  /** Unit from the run's manuscript snapshot, used only when the project has no row. */
  fallbackUnitId?: string
  now?: Date
}

const AGENT_GENERATION_CAPABILITY = 'generate_large_sections' as const

function savedAck(gen: unknown): unknown {
  if (!gen || typeof gen !== 'object' || Array.isArray(gen)) return undefined
  const acks = (gen as { aiAck?: unknown }).aiAck
  if (!acks || typeof acks !== 'object' || Array.isArray(acks)) return undefined
  return (acks as Record<string, unknown>)[AGENT_GENERATION_CAPABILITY]
}

export type AgentGenerationPolicy = 'allowed' | 'blocked' | 'unavailable'

export interface AgentGenerationPolicyEvaluation {
  state: AgentGenerationPolicy
  resolved?: ResolvedCapability
  decision?: MentorGateDecision
}

/** Isto kao resolveAgentGenerationPolicy, uz rjesenje pravila za odgovor 403 (mentorov dijalog). */
export async function evaluateAgentGenerationPolicy(input: AgentPolicyGateInput): Promise<AgentGenerationPolicyEvaluation> {
  let facts: ProcessFactPack | null
  let row: AgentPolicyProjectRow | null
  try {
    facts = await input.loadFacts()
    if (!facts) return { state: 'unavailable' }
    row = await input.loadProjectRow()
  } catch {
    return { state: 'unavailable' }
  }
  try {
    const unitId = row
      ? (typeof row.unit_id === 'string' ? row.unit_id : '')
      : (input.fallbackUnitId || '')
    const resolved = resolveCapability(facts, unitId, AGENT_GENERATION_CAPABILITY, input.now)
    const decision = applyMentorAcknowledgement(resolved, row ? savedAck(row.gen) : undefined)
    return { state: decision.effective === 'blocked' ? 'blocked' : 'allowed', resolved, decision }
  } catch {
    return { state: 'unavailable' }
  }
}

/**
 * Tri ishoda za korak koji pise tekst rada (autopilot na serveru): `blocked` je potvrdeno pravilo
 * bez mentorove potvrde, `unavailable` je kvar citanja (paket pravila ili redak projekta). Kao u
 * /api/chat, kvar nikad nije dopustenje; pozivatelj ga tretira kao privremenu blokadu.
 */
export async function resolveAgentGenerationPolicy(input: AgentPolicyGateInput): Promise<AgentGenerationPolicy> {
  return (await evaluateAgentGenerationPolicy(input)).state
}

export async function isAgentGenerationPolicyBlocked(input: AgentPolicyGateInput): Promise<boolean> {
  return (await resolveAgentGenerationPolicy(input)) !== 'allowed'
}

/** Uz odgovor koji je nastao i naplacen dok je pravilo dopustalo pisanje, a isporucen je pod blokadom. */
export const PRODUCED_BEFORE_POLICY_BLOCK = 'Ovaj tekst nastao je i naplaćen prije nego što su pravila fakulteta zaustavila pisanje. Prije nego što ga prihvatiš, provjeri smiješ li ga koristiti.'

export const ACADEMIC_POLICY_BLOCK_MESSAGE = 'Pravila tvog fakulteta ne dopuštaju da AI piše tekst rada. Ako ti je mentor dopustio korištenje AI-ja, potvrdi to i pokreni pisanje ponovno.'

/**
 * Cinjenica za studio iz iste evaluacije koja je blokirala korak (isti oblik kao 403 iz /api/chat).
 * Bez rjesenja pravila nema cinjenice: studio tada ne nudi mentorovu potvrdu.
 */
export function policyBlockFact(evaluation: AgentGenerationPolicyEvaluation): AgentPolicyBlockFact | null {
  if (evaluation.state !== 'blocked' || !evaluation.resolved || !evaluation.decision) return null
  const sourceFactId = typeof evaluation.resolved.sourceFactId === 'string' && evaluation.resolved.sourceFactId ? evaluation.resolved.sourceFactId : null
  return {
    capability: AGENT_GENERATION_CAPABILITY,
    stance: evaluation.resolved.stance,
    sourceFactId,
    // Bez id-a pravila server ne bi prihvatio potvrdu, pa je ni studio ne nudi.
    mentorUnlockable: evaluation.decision.mentorUnlockable && sourceFactId !== null,
    statementVersion: MENTOR_ACK_STATEMENT_VERSION,
  }
}

/** Korak koji pise tekst rada zaustavljen je pravilom fakulteta; provider se ne poziva i nista se ne naplacuje. */
export class AcademicPolicyBlockedError extends AgentStepBlockedError {
  readonly policy: AgentPolicyBlockFact | null

  constructor(policy: AgentPolicyBlockFact | null = null) {
    super('academic_policy_block', ACADEMIC_POLICY_BLOCK_MESSAGE)
    this.name = 'AcademicPolicyBlockedError'
    this.policy = policy
  }
}
