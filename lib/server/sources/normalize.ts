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

/** Prezimenske čestice (de Vreese, van der Berg, von Beyme, di Maggio, da Silva, le Bon). */
const PARTICLES = new Set(['de', 'del', 'della', 'der', 'den', 'des', 'di', 'da', 'das', 'do', 'dos', 'du', 'la', 'le', 'van', 'von', 'ter', 'ten', 'zu'])
const isParticle = (token: string) => PARTICLES.has(token.toLowerCase())
/** Samo inicijali s točkom ("G.", "J. K.", "J.-K."): to nije prezime. */
export function isInitials(text: string): boolean {
  return /^(?:\p{Lu}\.[\s-]?)+$/u.test(text.trim())
}

/**
 * Prezime i ime iz registra s česticama u prezimenu: čestice na kraju imena ("Claes H. de") idu
 * ispred prezimena, a zamijenjeni podaci (prezime su samo inicijali) se vraćaju na mjesto.
 */
export function normalizeAuthor(author: SourceAuthor): SourceAuthor {
  let family = author.family.replace(/\s+/g, ' ').trim()
  let given = author.given.replace(/\s+/g, ' ').trim()
  if (isInitials(family) && given && !isInitials(given)) {
    const swapped = splitName(given)
    return { family: swapped.family, given: [swapped.given, family].filter(Boolean).join(' ') }
  }
  const tokens = given ? given.split(' ') : []
  const moved: string[] = []
  // Samo mala slova: "de" na kraju imena je čestica, "De" bi moglo biti dio imena.
  while (tokens.length > 1 && /^\p{Ll}/u.test(tokens[tokens.length - 1]) && isParticle(tokens[tokens.length - 1])) moved.unshift(tokens.pop() as string)
  if (moved.length) { family = `${moved.join(' ')} ${family}`; given = tokens.join(' ') }
  return { family, given }
}

/** "Ivan Horvat" -> {family: Horvat, given: Ivan}; "Horvat, Ivan" -> isto; "Claes H. de Vreese" -> {family: "de Vreese"}. */
export function splitName(full: string): SourceAuthor {
  const name = full.replace(/\s+/g, ' ').trim()
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',')
    return normalizeAuthor({ family: family.trim(), given: rest.join(',').trim() })
  }
  const parts = name.split(' ')
  if (parts.length === 1) return { family: parts[0], given: '' }
  let start = parts.length - 1
  // Čestice ispred prezimena, ali ne prva riječ (ona je ime: "Van Morrison" ostaje Morrison).
  while (start > 1 && isParticle(parts[start - 1])) start -= 1
  return { family: parts.slice(start).join(' '), given: parts.slice(0, start).join(' ') }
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
    authors: (fields.authors ?? []).map(normalizeAuthor).filter((author) => author.family),
    year: fields.year ?? null,
    venue: fields.venue ?? null,
    type: fields.type ?? 'other',
    doi,
    url: fields.url ?? null,
    oaPdfUrl: fields.oaPdfUrl ?? null,
    ...(fields.openAccess ? { openAccess: true } : {}),
    abstract: fields.abstract ?? null,
    // Neobavezno polje: samo kad je registar dao prvu stranicu (stari kandidati i ostali konektori bez njega).
    ...(fields.firstPage ? { firstPage: fields.firstPage } : {}),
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

/**
 * Prva stranica iz zapisa stranica u metapodacima (Crossref `page` "338-355", OpenAlex `biblio.first_page`,
 * "338–355", "e1234"); null kad nije jasna. FPZG pravilo stranice iz sažetka članka (source-context.ts).
 */
export function firstPageOf(pages: string | null | undefined): string | null {
  const first = String(pages ?? '').trim().split(/\s*[-–]\s*/)[0]
  return /^[A-Za-z]?\d{1,6}$/.test(first) ? first : null
}
