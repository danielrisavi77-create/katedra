/**
 * Preglednik: učitaj Lektin profil iz public/katedra-pack.json kao DoctrineProfileHint.
 * Paket se dohvaća jednom i čuva u memoriji; neuspjeh ne ostaje u predmemoriji.
 */

import type { DoctrineProfileHint } from '../agents/doctrine'

const PACK_URL = '/katedra-pack.json'

type PackProfile = {
  id?: string
  label?: string
  status?: string
  citation?: string
  wordMin?: number
  wordMax?: number
  pageMin?: number
  pageMax?: number
  minReferences?: number
  sections?: string[]
  manualChecks?: string[]
  submissionFacts?: string[]
}

let packPromise: Promise<Map<string, PackProfile>> | null = null

async function fetchPack(): Promise<Map<string, PackProfile>> {
  const response = await fetch(PACK_URL, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`katedra-pack: ${response.status}`)
  const data = (await response.json()) as { profiles?: PackProfile[] }
  const map = new Map<string, PackProfile>()
  for (const profile of Array.isArray(data.profiles) ? data.profiles : []) {
    if (profile?.id) map.set(profile.id, profile)
  }
  return map
}

function toHint(p: PackProfile): DoctrineProfileHint {
  const hint: DoctrineProfileHint = {}
  if (p.label) hint.label = p.label
  if (p.status) hint.status = p.status
  if (p.citation) hint.citation = p.citation
  if (typeof p.wordMin === 'number') hint.wordMin = p.wordMin
  if (typeof p.wordMax === 'number') hint.wordMax = p.wordMax
  if (typeof p.pageMin === 'number') hint.pageMin = p.pageMin
  if (typeof p.pageMax === 'number') hint.pageMax = p.pageMax
  if (typeof p.minReferences === 'number') hint.minReferences = p.minReferences
  if (Array.isArray(p.sections)) hint.sections = p.sections
  if (Array.isArray(p.manualChecks)) hint.manualChecks = p.manualChecks
  if (Array.isArray(p.submissionFacts)) hint.submissionFacts = p.submissionFacts
  return hint
}

export async function loadProfileHint(profileId?: string | null): Promise<DoctrineProfileHint | null> {
  if (!profileId) return null
  if (!packPromise) {
    packPromise = fetchPack()
    packPromise.catch(() => { packPromise = null })
  }
  try {
    const pack = await packPromise
    const profile = pack.get(profileId)
    return profile ? toHint(profile) : null
  } catch {
    packPromise = null
    return null
  }
}

/** Samo za testove. */
export function resetProfileHintCache(): void {
  packPromise = null
}
