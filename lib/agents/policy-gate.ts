// Institucijska AI politika za agent run (autopilot), isto kao /api/chat.
//
// Odluka vlasnika 2026-12-11: generiranje je dopusteno osim kad ga blokira
// VERIFICIRANO pravilo fakulteta; studentova potvrda mentorova dopustenja,
// spremljena na retku projekta kroz /api/projects/ai-ack i vezana uz tocno
// to pravilo (factId), otkljucava blokadu. Agent run zato cita isti redak
// (unit_id i gen.aiAck) kao /api/chat, ne klijentski snimak rukopisa.
//
// Svaki kvar (nepročitan paket pravila, greska citanja retka) vraca
// "blokirano": agent tada dobiva institucijsku zastitu u promptu, nikad
// tiho dopustenje.
import { applyMentorAcknowledgement, resolveCapability, type MentorGateDecision, type ProcessFactPack, type ResolvedCapability } from '@/lib/academic-suite/process-facts'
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

export const ACADEMIC_POLICY_BLOCK_MESSAGE = 'Pravila tvog fakulteta ne dopuštaju da AI piše tekst rada. Ako ti je mentor dopustio korištenje AI-ja, potvrdi to i pokreni pisanje ponovno.'

/** Korak koji pise tekst rada zaustavljen je pravilom fakulteta; provider se ne poziva i nista se ne naplacuje. */
export class AcademicPolicyBlockedError extends AgentStepBlockedError {
  constructor() {
    super('academic_policy_block', ACADEMIC_POLICY_BLOCK_MESSAGE)
    this.name = 'AcademicPolicyBlockedError'
  }
}
