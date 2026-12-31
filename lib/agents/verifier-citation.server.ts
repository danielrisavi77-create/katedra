import { manuscriptCitationStyle } from '../academic/citation-style'
import type { DoctrineProfileHint } from '../academic/profile-hint'
import type { ManuscriptV1 } from '../manuscript/types'
import { AgentInputUnavailableError } from './billing-errors'
import { unitCitation } from './pack-profile.server'

/** Ne prepisuj "custom" ili prazan stil Lekte studentskim izborom. Python
 * treba i informaciju o podrijetlu i konkretan oblik za prepoznavanje citata. */
export async function verifierProfile(meta: ManuscriptV1['meta'], profile?: DoctrineProfileHint | null) {
  const unitId = meta?.unitId
  const shared = unitId && !profile?.citation && !profile?.draft?.citation
    ? await unitCitation(unitId).catch(() => { throw new AgentInputUnavailableError() })
    : null
  const choice = manuscriptCitationStyle(meta, profile, shared)
  if (choice.origin === 'profil' || !choice.known) return profile ?? null
  return { ...profile, citationChoice: choice.key, citationOrigin: choice.origin }
}
