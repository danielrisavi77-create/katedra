// Pomocnici za normalizaciju metapodataka. Ciste funkcije.
import type { ProviderId, SourceAuthor, SourceCandidate, SourceType } from './types'

export function cleanDoi(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const m = /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(raw.trim())
  if (!m) return null
  return m[1].replace(/[.,;)\]]+$/, '').toLowerCase()
}

export function parseYear(raw: unknown): number | null {
  const m = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(String(raw ?? ''))
  return m ? Number(m[1]) : null
}

export function stripTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
}

/** "Ivan Horvat" -> {family: Horvat, given: Ivan}; "Horvat, Ivan" -> isto. */
export function splitName(full: string): SourceAuthor {
  const name = full.replace(/\s+/g, ' ').trim()
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',')
    return { family: family.trim(), given: rest.join(',').trim() }
  }
  const parts = name.split(' ')
  if (parts.length === 1) return { family: parts[0], given: '' }
  return { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
}

export function normalizeLanguage(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const v = raw.trim().toLowerCase()
  // OpenAlex hrvatske radove cesto oznacava kao srpskohrvatske (sh/hbs); za filtar jezika to je hrvatski.
  if (v === 'hrv' || v === 'hr' || v.startsWith('hr-') || v === 'sh' || v === 'hbs' || v === 'scr') return 'hr'
  if (v === 'eng' || v === 'en' || v.startsWith('en-')) return 'en'
  return v.length === 3 || v.length === 2 ? v.slice(0, 2) : v
}

export function makeId(doi: string | null, provider: ProviderId, nativeId: string): string {
  return doi ? `doi:${doi}` : `${provider}:${nativeId}`
}

export function baseCandidate(provider: ProviderId, nativeId: string, now: Date, fields: Partial<SourceCandidate> & { title: string }): SourceCandidate {
  const doi = fields.doi ?? null
  return {
    id: makeId(doi, provider, nativeId),
    title: fields.title.replace(/\s+/g, ' ').trim(),
    authors: fields.authors ?? [],
    year: fields.year ?? null,
    venue: fields.venue ?? null,
    type: fields.type ?? 'other',
    doi,
    url: fields.url ?? null,
    oaPdfUrl: fields.oaPdfUrl ?? null,
    abstract: fields.abstract ?? null,
    language: fields.language ?? null,
    citedBy: fields.citedBy ?? null,
    provider: [provider],
    peerReviewed: fields.peerReviewed ?? false,
    retrievedAt: now.toISOString(),
  }
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

/** Ciscenje upita za API-je bez booleovih operatora. */
export function plainQuery(query: string): string {
  return query.replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/[*"()]/g, ' ').replace(/\s+/g, ' ').trim()
}

export const PEER_TYPES: ReadonlySet<SourceType> = new Set(['article', 'conference'])
