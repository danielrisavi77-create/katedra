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
import { applyMentorAcknowledgement, resolveCapability, type ProcessFactPack } from '@/lib/academic-suite/process-facts'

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

export async function isAgentGenerationPolicyBlocked(input: AgentPolicyGateInput): Promise<boolean> {
  try {
    const facts = await input.loadFacts()
    if (!facts) return true
    const row = await input.loadProjectRow()
    const unitId = row
      ? (typeof row.unit_id === 'string' ? row.unit_id : '')
      : (input.fallbackUnitId || '')
    const resolved = resolveCapability(facts, unitId, AGENT_GENERATION_CAPABILITY, input.now)
    return applyMentorAcknowledgement(resolved, row ? savedAck(row.gen) : undefined).effective === 'blocked'
  } catch {
    return true
  }
}
