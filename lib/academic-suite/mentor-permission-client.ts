// Klijentski dio potvrde mentorova dopuštenja (odluka vlasnika 2026-12-11).
//
// /api/chat vraća 403 ACADEMIC_POLICY_BLOCK s mentorUnlockable kad
// verificirano pravilo fakulteta blokira generiranje teksta. UI tada nudi
// MentorPermissionDialog; ovaj modul čita taj odgovor i sprema potvrdu kroz
// POST /api/projects/ai-ack. Server sam stavlja vrijeme potvrde i provjerava
// da je pravilo i dalje isto; potvrda koja postoji samo u pregledniku nikad
// ništa ne otključava.
import { MENTOR_ACK_STATEMENT_VERSION, MENTOR_UNLOCKABLE_CAPABILITIES, type AiCapabilityId, type AiCapabilityStance } from './process-facts'

export { MENTOR_ACK_STATEMENT_VERSION }

export interface AcademicPolicyBlock {
  reason: 'ACADEMIC_POLICY_BLOCK'
  capability: AiCapabilityId
  stance: AiCapabilityStance
  sourceFactId: string | null
  mentorUnlockable: boolean
  error?: string
}

const STANCES = new Set<AiCapabilityStance>(['allowed', 'conditional', 'banned', 'unspecified'])

/** Reads a /api/chat 403 body; returns null for anything that is not a well-formed policy block. */
export function parseAcademicPolicyBlock(body: unknown): AcademicPolicyBlock | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (value.reason !== 'ACADEMIC_POLICY_BLOCK') return null
  if (typeof value.capability !== 'string' || !MENTOR_UNLOCKABLE_CAPABILITIES.includes(value.capability as AiCapabilityId)) return null
  const stance = typeof value.stance === 'string' && STANCES.has(value.stance as AiCapabilityStance)
    ? value.stance as AiCapabilityStance
    : 'unspecified'
  const sourceFactId = typeof value.sourceFactId === 'string' && value.sourceFactId ? value.sourceFactId : null
  return {
    reason: 'ACADEMIC_POLICY_BLOCK',
    capability: value.capability as AiCapabilityId,
    stance,
    sourceFactId,
    // Without a fact id there is nothing the server would accept a confirmation for.
    mentorUnlockable: value.mentorUnlockable === true && sourceFactId !== null,
    ...(typeof value.error === 'string' ? { error: value.error } : {}),
  }
}

export interface SaveMentorPermissionInput {
  projectId: string
  capability: AiCapabilityId
  /** The sourceFactId from the 403 the student is answering. */
  factId: string
  /** True only when the student ticked the confirmation checkbox. */
  confirmed: boolean
  signal?: AbortSignal
}

export type SaveMentorPermissionResult =
  | { status: 'saved'; at: string; acknowledged: AiCapabilityId[] }
  | { status: 'policy-changed'; sourceFactId: string | null }
  | { status: 'not-required' }
  | { status: 'statement-outdated' }
  | { status: 'failed'; responseStatus?: number; error?: string }

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export async function saveMentorPermission(input: SaveMentorPermissionInput, fetcher: Fetcher = fetch): Promise<SaveMentorPermissionResult> {
  if (!input.confirmed) return { status: 'failed', error: 'Potvrda nije označena.' }
  let response: Response
  try {
    response = await fetcher('/api/projects/ai-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: input.signal,
      body: JSON.stringify({
        projectId: input.projectId,
        capability: input.capability,
        factId: input.factId,
        statementVersion: MENTOR_ACK_STATEMENT_VERSION,
        confirmed: true,
      }),
    })
  } catch {
    return { status: 'failed' }
  }
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null
  if (response.ok && payload?.ok === true && typeof payload.at === 'string') {
    const acknowledged = Array.isArray(payload.acknowledged)
      ? payload.acknowledged.filter((id): id is AiCapabilityId => typeof id === 'string' && MENTOR_UNLOCKABLE_CAPABILITIES.includes(id as AiCapabilityId))
      : []
    return { status: 'saved', at: payload.at, acknowledged }
  }
  if (response.status === 409 && payload?.reason === 'POLICY_CHANGED') {
    return { status: 'policy-changed', sourceFactId: typeof payload.sourceFactId === 'string' ? payload.sourceFactId : null }
  }
  if (response.status === 409 && payload?.reason === 'ACK_NOT_REQUIRED') return { status: 'not-required' }
  if (response.status === 409 && payload?.reason === 'STATEMENT_OUTDATED') return { status: 'statement-outdated' }
  return {
    status: 'failed',
    responseStatus: response.status,
    ...(typeof payload?.error === 'string' ? { error: payload.error } : {}),
  }
}
