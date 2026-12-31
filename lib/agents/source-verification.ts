import type { CitationEvidence, CitationVerification, CitationVerificationMethod } from './contracts'
import { mapWithConcurrency } from '../async/map-limited'

const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/i
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_REGISTRY_RESPONSE_BYTES = 512 * 1024
const MAX_CONCURRENT_CITATION_VERIFICATIONS = 4

type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface IndependentCitationVerifier {
  verify: (citations: CitationEvidence[]) => Promise<CitationEvidence[]>
}

export function createIndependentCitationVerifier({
  fetchImpl = fetch,
  now = () => new Date().toISOString(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: {
  fetchImpl?: FetchImplementation
  now?: () => string
  timeoutMs?: number
} = {}): IndependentCitationVerifier {
  return {
    verify: async (citations) => {
      const cache = new Map<string, Promise<CitationEvidence>>()
      return mapWithConcurrency(citations, MAX_CONCURRENT_CITATION_VERIFICATIONS, async (citation) => {
        const key = citationVerificationKey(citation)
        if (!key) return verifyCitation(citation, { fetchImpl, now, timeoutMs })
        const pending = cache.get(key) || verifyCitation(citation, { fetchImpl, now, timeoutMs })
        cache.set(key, pending)
        const verified = await pending
        return {
          ...citation,
          ...(verified.doi ? { doi: verified.doi } : {}),
          verified: verified.verified,
          ...(verified.verification ? { verification: verified.verification } : {}),
        }
      })
    },
  }
}

async function verifyCitation(
  citation: CitationEvidence,
  input: { fetchImpl: FetchImplementation; now: () => string; timeoutMs: number },
): Promise<CitationEvidence> {
  const doi = citationDoi(citation)
  if (doi) return verifyDoi(citation, doi, input)

  if (isHttpUrl(citation.url)) {
    return withVerification(citation, {
      status: 'needs_review',
      method: 'url_fetch',
      checkedAt: input.now(),
      evidenceUrl: citation.url.trim(),
    })
  }

  return withVerification(citation, {
    status: 'blocked',
    method: 'url_fetch',
    checkedAt: input.now(),
  })
}

async function verifyDoi(
  citation: CitationEvidence,
  doi: string,
  input: { fetchImpl: FetchImplementation; now: () => string; timeoutMs: number },
): Promise<CitationEvidence> {
  const canonicalCitation = citation.doi === doi ? citation : { ...citation, doi }
  const verificationBase = { method: 'crossref' as const, checkedAt: input.now(), evidenceUrl: `https://api.crossref.org/works/${encodeURIComponent(doi)}` }
  try {
    const fetched = await fetchJsonWithTimeout(verificationBase.evidenceUrl, input)
    if (!fetched) return withVerification(canonicalCitation, { ...verificationBase, status: 'needs_review' })
    const { response, body } = fetched
    if (!response.ok) return withVerification(canonicalCitation, { ...verificationBase, status: 'needs_review' })
    const message = readCrossrefMessage(body)
    if (!message) return withVerification(canonicalCitation, { ...verificationBase, status: 'needs_review' })

    if (message.doi !== undefined && message.doi !== doi.toLowerCase()) {
      return withVerification(canonicalCitation, { ...verificationBase, status: 'blocked' })
    }
    const original = normalizeText(citation.title || '')
    const title = publicationTitle(citation.title || '')
    const yearMatch = citation.year === undefined || message.years.includes(citation.year)
    // Fold accents and abbreviated dates only with complete corroborating metadata.
    const ordered = Boolean(citation.authors && message.authors && citation.year && yearMatch &&
      title.length >= 16 && title.split(' ').length >= 3 &&
      orderedAuthorsMatch(citation.authors, message.authors, title))
    const titleMatch = Boolean(original) && message.titles.some(value =>
      normalizeText(value) === original || (ordered && publicationTitle(value) === title))
    const markedEditor = citation.authors?.endsWith(' (ur.)')
    const authorMatch = markedEditor
      ? Boolean(citation.year && yearMatch && titleMatch && message.editors &&
        citation.authors === message.editors + ' (ur.)')
      : !citation.authors || !citation.authors.trim() ||
      (ordered && titleMatch) || Boolean(message.authors && authorsMatch(citation.authors, message.authors))
    if (message.retracted) {
      return withVerification(canonicalCitation, { ...verificationBase, status: 'blocked', titleMatch, authorMatch, yearMatch, retracted: true })
    }
    const status = titleMatch && authorMatch && yearMatch ? 'verified' : 'needs_review'
    return withVerification(canonicalCitation, { ...verificationBase, status, titleMatch, authorMatch, yearMatch })
  } catch {
    return withVerification(canonicalCitation, { ...verificationBase, status: 'needs_review' })
  }
}

async function readJsonResponse(response: Response, maxBytes: number): Promise<unknown> {
  const contentLength = Number(response.headers.get('content-length') || 0)
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null
  const text = await response.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

async function fetchJsonWithTimeout(
  url: string,
  input: { fetchImpl: FetchImplementation; timeoutMs: number },
): Promise<{ response: Response; body: unknown } | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), normalizeTimeout(input.timeoutMs))
  try {
    const response = await input.fetchImpl(url, { signal: controller.signal })
    const body = response.ok ? await readJsonResponse(response, MAX_REGISTRY_RESPONSE_BYTES) : null
    return { response, body }
  } finally {
    clearTimeout(timeout)
  }
}

function readCrossrefMessage(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const message = (value as { message?: unknown }).message
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null
  const candidate = message as Record<string, unknown>
  const strings = (field: unknown): string[] => Array.isArray(field)
    ? field.filter((v): v is string => typeof v === 'string').map((v) => v
      .replace(/^<scp>([A-Z])<\/scp>\s*(?=[a-z])/, '$1')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
      .replace(/<\/?(?:i|b|em|strong|sup|sub|jats:italic|jats:bold)>/gi, ' '))
    : []
  const primary = strings(candidate.title)
  const subtitles = strings(candidate.subtitle)
  const titles = [...primary, ...strings(candidate['original-title']),
    ...primary.map((title, i) => subtitles[i] ? title + ' ' + subtitles[i] : title)]
  const doi = candidate.DOI === undefined ? undefined : normalizeDoi(String(candidate.DOI))?.toLowerCase() ?? null
  const authors = Array.isArray(candidate.author)
    ? candidate.author.map((author) => {
      if (!author || typeof author !== 'object') return ''
      const value = author as { given?: unknown; family?: unknown; name?: unknown }
      return [value.given, value.family, value.name].filter((part): part is string => typeof part === 'string' && Boolean(part.trim())).join(' ')
    }).filter(Boolean).join('; ')
    : ''
  // A book editor is never silently treated as a personal author.
  const editorial = (!candidate.author || (Array.isArray(candidate.author) && !candidate.author.length)) &&
    ['book', 'edited-book', 'monograph'].includes(String(candidate.type)) && Array.isArray(candidate.ISBN) &&
    candidate.ISBN.length > 0 && Array.isArray(candidate.editor) ? candidate.editor : []
  const editorNames = editorial.map(item => typeof item?.given === 'string' && typeof item?.family === 'string' &&
    item.given.trim() && item.family.trim() ? [item.given, item.family].join(' ').replace(/\s+/g, ' ').trim() : '')
  const editors = editorNames.every(Boolean) ? editorNames.join('; ') : ''
  const years = ['published', 'issued', 'published-online', 'published-print'].flatMap((key) => {
    const parts = (candidate[key] as { 'date-parts'?: unknown } | null)?.['date-parts']
    const year = Array.isArray(parts) && Array.isArray(parts[0]) ? parts[0][0] : null
    return typeof year === 'number' ? [year] : []
  })
  // Some records append a table label to the article title. Permit the shorter
  // title only when an independent MEDLINE snapshot agrees on all coordinates.
  const med = (value as { medline?: Record<string, unknown> }).medline
  const issn = strings(candidate.ISSN)
  if (med?.source === 'MED' && /^\d+$/.test(String(med.pmid)) && doi && med.doi === doi &&
      candidate.type === 'journal-article' && typeof med.title === 'string' &&
      candidate.volume && med.journalVolume === candidate.volume && candidate.issue && med.issue === candidate.issue &&
      candidate.page && med.pageInfo === candidate.page && years.includes(Number(med.pubYear)) &&
      issn.some(id => String(med.journalIssn).split(/;\s*/).includes(id)) &&
      primary.length === 1 && /:\s*table\s+\d+$/i.test(primary[0]) &&
      normalizeText(primary[0].replace(/:\s*table\s+\d+$/i, '')) === normalizeText(med.title)) {
    titles.push(med.title)
  }
  const retracted = containsRetractionMarker(candidate.relation) || containsRetractionMarker(candidate['update-to']) || containsRetractionMarker(candidate['updated-by'])
  return { titles, authors, editors, years, doi, retracted }
}

function folded(value: string) {
  return normalizeText(value.normalize('NFKD').replace(/ı\u0301/g, 'i').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd'))
}

function publicationTitle(value: string) {
  return folded(value.replace(/\b(?:[A-Z]\.){2,}/g, a => a.replaceAll('.', ''))
    .replace(/\b((?:18|19|20)\d\d)[–—-](\d\d)\b/g, (all, from: string, end: string) =>
      end > from.slice(2) ? from + '-' + from.slice(0, 2) + end : all))
}

function personMatches(part: string, name: string, full = false) {
  const comma = part.indexOf(',')
  const cited = folded(comma < 0 ? part : part.slice(comma + 1) + ' ' + part.slice(0, comma)).split(' ')
  const actual = folded(name).split(' ')
  if (Math.min(cited.length, actual.length) < 2) return false
  if (comma < 0 && cited.length === 2 && actual.length === 2 && cited.every(w => w.length > 1)
      && cited[0] === actual[1] && cited[1] === actual[0]) cited.reverse()
  if (full) return cited.join(' ') === actual.join(' ') && cited[0].length > 1 && cited.at(-1)!.length > 1
  if (actual.length === 2 && actual.every(w => w.length > 1) && cited.length > 2 &&
      cited.slice(1, -1).every(w => w.length === 1)) cited.splice(1, cited.length - 2)
  if (cited.length === 2 && actual.length === 3 && cited[1] === actual[2]) actual.splice(1, 1)
  return cited.length === actual.length && cited.at(-1)!.length > 1 && cited.at(-1) === actual.at(-1)
    && cited.every((a, i) => a === actual[i] ||
      (Math.min(a.length, actual[i].length) === 1 && a[0] === actual[i][0]))
}

function orderedAuthorsMatch(cited: string, registry: string, title: string) {
  const names = registry.split(';')
  const abbreviated = /\s+(?:i\s+(?:dr\.?|drugi|sur\.?)|et\s+al\.?)$/i
  if (abbreviated.test(cited.trim())) {
    const lead = cited.trim().replace(abbreviated, '').replace(/,\s*$/, '')
    return names.length >= 2 && title.length >= 32 && title.split(' ').length >= 5
      && personMatches(lead, names[0], true)
  }
  const chunks = cited.trim().split(/\s+(?:i|and|&|\/)\s+|;/)
    .map(g => g.trim().replace(/,$/, '').split(',').map(p => p.trim()))
  const variants = [chunks.map(g => g.join(', ')), chunks.flat()]
  if (chunks.every(g => g.length === 1 || g.length % 2 === 0)) {
    variants.push(chunks.flatMap(g => g.flatMap((_, i) => i % 2 ? [] : [g.slice(i, i + 2).join(', ')])))
  }
  return variants.some(parts => parts.length === names.length && parts.every((p, i) => personMatches(p, names[i])))
}

/** Discovery has no pre-existing locator: require independent, ordered names including initials. */
export function registryAuthorsMatch(cited: string, title: string, body: unknown) {
  const registry = readCrossrefMessage(body)
  return Boolean(registry?.authors && orderedAuthorsMatch(cited, registry.authors, publicationTitle(title)))
}

function authorsMatch(cited: string, registry: string): boolean {
  const citedTokens = new Set(normalizeText(cited).split(' ').filter((token) => token.length >= 2))
  const registryTokens = new Set(normalizeText(registry).split(' ').filter((token) => token.length >= 2))
  return citedTokens.size > 0 && [...citedTokens].every((token) => registryTokens.has(token))
}

function containsRetractionMarker(value: unknown): boolean {
  if (value === undefined || value === null) return false
  try {
    return /retract/i.test(JSON.stringify(value))
  } catch {
    return false
  }
}

function withVerification(citation: CitationEvidence, verification: CitationVerification): CitationEvidence {
  return { ...citation, verified: verification.status === 'verified', verification }
}

function normalizeDoi(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
  return DOI_PATTERN.test(normalized) ? normalized : null
}

function citationDoi(citation: CitationEvidence): string | null {
  const direct = normalizeDoi(citation.doi)
  const linked = normalizeDoi(citation.url)
  if (citation.doi?.trim() && (!direct || (linked && direct.toLowerCase() !== linked.toLowerCase()))) return null
  return direct || linked
}

function citationVerificationKey(citation: CitationEvidence): string | null {
  const locator = citationDoi(citation)
    ? `doi:${citationDoi(citation)!.toLowerCase()}`
    : isHttpUrl(citation.url)
      ? `url:${citation.url!.trim().toLocaleLowerCase()}`
      : ''
  if (!locator) return null
  return [
    locator,
    normalizeText(citation.title || ''),
    citation.authors?.endsWith(' (ur.)') ? citation.authors : normalizeText(citation.authors || ''),
    citation.year === undefined ? '' : String(citation.year),
  ].join('|')
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value.trim())
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname)
  } catch {
    return false
  }
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function normalizeTimeout(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(Math.trunc(value), 30_000)) : DEFAULT_TIMEOUT_MS
}

export function citationVerificationMethod(value: unknown): value is CitationVerificationMethod {
  return value === 'crossref' || value === 'url_fetch'
}
