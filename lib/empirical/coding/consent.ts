// Mentorova potvrda za kodiranje modelom (odjeljak 10 dizajna; odluka vlasnika 14.1, točka 4: obvezna, zasebna potvrda
// uz postojeću). Kodiranje jezičnim modelom je metoda istraživanja, ne pomoć u pisanju: bez potvrde modul nudi samo
// prikupljanje, statistiku nad studentovim kodovima i prikaze.
//
// Potvrda se sprema na retku projekta u `katedra_projects.gen.aiAck[EMPIRICAL_CODING_ACK_KEY]`, isto mjesto kao
// postojeće mentorove potvrde: /api/state ne smije ni postaviti ni obrisati `gen.aiAck` (ruta odbacuje klijentovu
// vrijednost i čuva spremljenu), pa potvrdu može upisati samo serverska ruta sa serverskim vremenom (T1). Ova datoteka
// daje samo provjeru; provedbu u rutama donosi T1. Vrijednost se uvijek čita sa serverskog retka, nikad iz tijela zahtjeva.
//
// Postojeća zaštita (pravilo fakulteta koje zabranjuje AI, lib/agents/policy-gate.ts) vrijedi i ovdje i ne zamjenjuje
// ovu potvrdu: obje moraju dopustiti kodiranje.
import { empiricalModuleEnabled, type EmpiricalEnv } from '../flag'

export const EMPIRICAL_CODING_ACK_KEY = 'empirical_llm_coding' as const
/** Verzija izjave koju student potvrđuje; nova formulacija traži novu potvrdu. */
export const EMPIRICAL_CODING_ACK_STATEMENT_VERSION = 'mentor-empirical-coding-v1' as const
export const EMPIRICAL_CODING_ACK_STATEMENT = 'Mentor zna da je građu kodirao jezični model i odobrava taj postupak.'

export type MentorCodingAckCheck = { ok: true; at: string } | { ok: false; reason: 'missing' | 'statement_version' | 'invalid_timestamp' }

/**
 * Provjera spremljene potvrde iz `gen` serverskog retka projekta. Vrijedi samo oblik sa serverskim vremenom (`at`, ISO)
 * i trenutnom verzijom izjave; sve ostalo (stari oblik, druga izjava, vrijeme u budućnosti) nije potvrda.
 */
export function checkMentorCodingAck(gen: unknown, now: Date = new Date()): MentorCodingAckCheck {
  const acks = gen && typeof gen === 'object' && !Array.isArray(gen) ? (gen as { aiAck?: unknown }).aiAck : undefined
  const record = acks && typeof acks === 'object' && !Array.isArray(acks) ? (acks as Record<string, unknown>)[EMPIRICAL_CODING_ACK_KEY] : undefined
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, reason: 'missing' }
  const { at, statementVersion } = record as { at?: unknown; statementVersion?: unknown }
  if (statementVersion !== EMPIRICAL_CODING_ACK_STATEMENT_VERSION) return { ok: false, reason: 'statement_version' }
  const time = typeof at === 'string' ? Date.parse(at) : NaN
  // Pet minuta tolerancije za razliku satova; potvrda "iz budućnosti" nije zapis serverske rute.
  if (!Number.isFinite(time) || time > now.getTime() + 5 * 60_000) return { ok: false, reason: 'invalid_timestamp' }
  return { ok: true, at: at as string }
}

/** Stanje pravila fakulteta iz lib/agents/policy-gate.ts (isti tri ishoda). */
export type FacultyAiPolicyState = 'allowed' | 'blocked' | 'unavailable'

export type EmpiricalCodingGate =
  | { allowed: true }
  | { allowed: false; reason: 'module_off' | 'academic_policy_block' | 'policy_unavailable' | 'mentor_confirmation_required' }

/**
 * Smije li se pokrenuti kodiranje modelom (koderi, arbitar, pilot, prijedlog kodne knjige). Redoslijed: zastavica modula,
 * pravilo fakulteta (kvar čitanja nikad nije dopuštenje), mentorova potvrda za kodiranje.
 */
export function empiricalCodingGate(input: { env?: EmpiricalEnv; facultyPolicy: FacultyAiPolicyState; gen: unknown; now?: Date }): EmpiricalCodingGate {
  if (!empiricalModuleEnabled(input.env)) return { allowed: false, reason: 'module_off' }
  if (input.facultyPolicy === 'unavailable') return { allowed: false, reason: 'policy_unavailable' }
  if (input.facultyPolicy !== 'allowed') return { allowed: false, reason: 'academic_policy_block' }
  if (!checkMentorCodingAck(input.gen, input.now).ok) return { allowed: false, reason: 'mentor_confirmation_required' }
  return { allowed: true }
}
