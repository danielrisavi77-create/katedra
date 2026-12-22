// lib/agents/pack-profile.server.ts
// Server-only čitanje Lektine projekcije pravila (public/katedra-pack.json) za doktrinu.
// Informativno po ustavu §3: Katedra iz ovoga ne izvodi tvrdnju o usklađenosti.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { DoctrineProfileHint } from './doctrine'
import { normalizeProfileDraft, normalizeProfileWriting } from '../academic/profile-hint'

export interface PackProfile {
  id: string; unitId: string; label?: string; status?: string; citation?: unknown
  wordMin?: number; wordMax?: number; pageMin?: number; pageMax?: number; charMin?: number; charMax?: number; minReferences?: number
  sections?: string[]; manualChecks?: string[]; submissionFacts?: string[]; facts?: string[]; writing?: unknown; draft?: unknown
}

let cache: Promise<PackProfile[]> | null = null

/** Pauze između ponovnih čitanja paketa nakon prolaznog pada; ukupno najviše 3 čitanja po pozivu. */
export const PACK_READ_RETRY_DELAYS_MS: readonly number[] = [50, 200]

const isMissing = (error: unknown) => (error as { code?: unknown })?.code === 'ENOENT'

/** Čitanje paketa s ograničenim brojem ponavljanja: prolazni pad (EIO, EMFILE, ...) ne zaustavlja korak odmah. */
async function readPackText(): Promise<string> {
  const file = path.join(process.cwd(), 'public', 'katedra-pack.json')
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readFile(file, 'utf8')
    } catch (error) {
      if (isMissing(error) || attempt >= PACK_READ_RETRY_DELAYS_MS.length) throw error
      await new Promise((resolve) => setTimeout(resolve, PACK_READ_RETRY_DELAYS_MS[attempt]))
    }
  }
}

/**
 * Paket je dio uputa agenta, a upute su dio identiteta izvodenja (provider-worker). Zato ishod mora biti
 * deterministican za isti deploy: paket koji ne postoji (ENOENT) ili nije valjan JSON trajno daje prazan
 * popis, a prolazni pad citanja (EIO, EMFILE, ...) nakon ogranicenog broja ponavljanja odbija se i NE
 * pamti, da sljedeci poziv procita stvarni paket umjesto da proces do kraja zivota tiho radi bez profila.
 * Pozivatelj koji gradi upute (provider-worker, resolveEngineProfile) odbijanje pretvara u
 * AgentInputUnavailableError, nikad u upute bez profila.
 */
async function loadPack(): Promise<PackProfile[]> {
  if (!cache) {
    const pending: Promise<PackProfile[]> = readPackText()
      .then((raw) => {
        try {
          return (JSON.parse(raw) as { profiles?: PackProfile[] }).profiles ?? []
        } catch {
          return []
        }
      }, (error: unknown) => {
        if (isMissing(error)) return []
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

/** Najmanje profila iste ustanove koji se moraju slagati; jedan studij nije pravilo ustanove. */
const MIN_AGREEING_PROFILES = 2

/**
 * Citatni stil na kojem se slažu svi profili ustanove koji stil navode (potpisani sloj, najmanje dva). Opće pravilo ustanove za vrstu rada
 * ili studij o kojem Lekta nema podatak; nije potvrda za tu vrstu rada. Neslaganje, vlastiti stil ("custom") ili premalo profila: null.
 */
export async function unitCitation(unitId?: string | null): Promise<{ citation: string; profiles: number } | null> {
  if (!unitId) return null
  const stated = (await loadPack()).filter((item) => item.unitId === unitId && typeof item.citation === 'string' && item.citation.trim()).map((item) => String(item.citation).trim().toLowerCase())
  return stated.length >= MIN_AGREEING_PROFILES && new Set(stated).size === 1 && stated[0] !== 'custom' ? { citation: stated[0], profiles: stated.length } : null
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
  const { label, status, wordMin, wordMax, pageMin, pageMax, charMin, charMax, minReferences, sections, manualChecks, submissionFacts } = profile
  return {
    id: profile.id, label, status, wordMin, wordMax, pageMin, pageMax, charMin, charMax, minReferences, sections, manualChecks, submissionFacts,
    facts: Array.isArray(profile.facts) ? profile.facts.filter((item): item is string => typeof item === 'string') : undefined,
    citation: typeof profile.citation === 'string' ? profile.citation : undefined,
    writing: normalizeProfileWriting(profile.writing),
    draft: normalizeProfileDraft(profile.draft),
  }
}
