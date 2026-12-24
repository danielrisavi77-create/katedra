// Imena autora i čisti tekst sažetka iz registra. Čisto i bez uvoza iz lib/server/writing-engine, pa ga smiju
// koristiti i preglednik (pokrivenost dokazima, lib/academic/evidence-coverage) i server (izvori u uputi modelu,
// lib/server/writing-engine/source-context, koji ove funkcije ponovno izvozi).
import { institutionName, isInitials, normalizeAuthor, splitName } from '../server/sources/normalize'

/**
 * "Prezime, Ime" a ne popis punih imena: prezime ne počinje inicijalom, a jedna je riječ, počinje
 * česticom, ili je ime samo od inicijala ili ime s inicijalima iza imena ("Jeroen K. G."). Popis
 * "J. Smith, A. Jones" ostaje dva autora.
 */
function familyGivenPair(pieces: string[]): boolean {
  if (pieces.length !== 2) return false
  const family = pieces[0].split(' ')
  const given = pieces[1].split(' ')
  if (isInitials(family[0])) return false
  return family.length === 1 || given.length === 1 || /^\p{Ll}/u.test(family[0]) || given.every((token) => isInitials(token)) || (!isInitials(given[0]) && given.some((token) => isInitials(token)))
}

/**
 * Prezimena iz "Prezime, Ime; Prezime, Ime" ili studentova zapisa ("Ime Prezime, Ime Prezime").
 * Čestice ostaju u prezimenu ("de Vreese"), a inicijali nikad nisu prezime ("Hopster, Jeroen K. G.").
 */
export function familyNames(authors: string | undefined): string[] {
  const raw = (authors ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return []
  const listed = /;/.test(raw)
  const out: string[] = []
  // Ustanova ostaje cijela i kad u nazivu ima zarez ili "and" ("Ministry of Education, Science and Sports").
  const parts = raw.split(';').flatMap((item) => (institutionName(item.split(/&|\s+and\s+/i)[0]) ? [item] : item.split(/&|\s+and\s+/i)))
  for (const part of parts.map((item) => item.trim()).filter(Boolean)) {
    const institution = institutionName(part)
    if (institution) { out.push(institution); continue }
    if (!part.includes(',')) { out.push(splitName(part).family); continue }
    const pieces = part.split(',').map((item) => item.trim()).filter(Boolean)
    if (listed || familyGivenPair(pieces)) out.push(normalizeAuthor({ family: pieces[0], given: pieces.slice(1).join(' ') }).family)
    else for (const name of pieces) out.push(splitName(name).family)
  }
  return out.filter((family) => family && !isInitials(family))
}

/** Ključ za citat po hrvatskoj konvenciji: do tri prezimena, a za više od tri prvo prezime i "i sur.". */
export function authorKey(families: readonly string[], fpzg = false): string | null {
  if (!families.length) return null
  // Službena Pravila navođenja FPZG-a, "knjige s 3 i više autora/ica": (Babić i dr, 2008); točka se ispred zareza briše (bilj. 2).
  if (fpzg && families.length >= 3) return `${families[0]} i dr`
  if (families.length > 3) return `${families[0]} i sur.`
  if (families.length === 1) return families[0]
  return `${families.slice(0, -1).join(', ')} i ${families[families.length - 1]}`
}

/** Tekst iz registra kao čisti tekst (JATS i HTML oznake i nevidljivi znakovi smjera van, entiteti dekodirani). */
export function cleanAbstract(text: string | undefined): string {
  return (text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[name] ?? ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
}
