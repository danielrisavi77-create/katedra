// lib/agents/pack-profile.server.ts
// Server-only čitanje Lektine projekcije pravila (public/katedra-pack.json) za doktrinu.
// Informativno po ustavu §3: Katedra iz ovoga ne izvodi tvrdnju o usklađenosti.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { DoctrineProfileHint } from './doctrine'

export interface PackProfile {
  id: string; unitId: string; label?: string; status?: string; citation?: unknown
  wordMin?: number; wordMax?: number; pageMin?: number; pageMax?: number; minReferences?: number
  sections?: string[]; manualChecks?: string[]; submissionFacts?: string[]
}

let cache: Promise<PackProfile[]> | null = null

/**
 * Paket je dio uputa agenta, a upute su dio identiteta izvodenja (provider-worker). Zato ishod mora biti
 * deterministican za isti deploy: paket koji ne postoji (ENOENT) ili nije valjan JSON trajno daje prazan
 * popis, a prolazni pad citanja (EIO, EMFILE, ...) odbija se i NE pamti, da sljedeci poziv procita stvarni
 * paket umjesto da proces do kraja zivota tiho radi bez profila.
 */
async function loadPack(): Promise<PackProfile[]> {
  if (!cache) {
    const pending: Promise<PackProfile[]> = readFile(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')
      .then((raw) => {
        try {
          return (JSON.parse(raw) as { profiles?: PackProfile[] }).profiles ?? []
        } catch {
          return []
        }
      }, (error: unknown) => {
        if ((error as { code?: unknown })?.code === 'ENOENT') return []
        if (cache === pending) cache = null
        throw error
      })
    cache = pending
  }
  return cache
}

export async function packProfileHint(profileId?: string): Promise<DoctrineProfileHint | null> {
  return (await packProfileRecord(profileId))?.hint ?? null
}

/** Profil kao hint i Lektin unitId kojem pripada (za sloj fakulteta u lib/server/writing-engine). */
export async function packProfileRecord(profileId?: string): Promise<{ hint: DoctrineProfileHint; unitId: string } | null> {
  if (!profileId) return null
  const profile = (await loadPack()).find((item) => item.id === profileId)
  if (!profile) return null
  return { unitId: typeof profile.unitId === 'string' ? profile.unitId : '', hint: packProfileHintOf(profile) }
}

/**
 * Hint za doktrinu iz jednog profila paketa. Čisto: isti oblik dobivaju ruta (packProfileRecord) i benchmark u
 * načinu datoteka (scripts/evals/obranjeni.mjs), koji paket čita sam.
 */
export function packProfileHintOf(profile: PackProfile): DoctrineProfileHint {
  const { label, status, wordMin, wordMax, pageMin, pageMax, minReferences, sections, manualChecks, submissionFacts } = profile
  return {
    label, status, wordMin, wordMax, pageMin, pageMax, minReferences, sections, manualChecks, submissionFacts,
    citation: typeof profile.citation === 'string' ? profile.citation : undefined,
  }
}
