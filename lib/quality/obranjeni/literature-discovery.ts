import { registryAuthorsMatch } from '../../agents/source-verification'
import type { ObranjeniSource } from './checks'
import { auditSources, type RegistrySnapshot } from './source-audit'

interface SourceFields {
  title: string
  authors: string
  year: string
}

export interface CatalogLink extends SourceFields {
  work: string
  id: string
  url: string
  provider: string
  checkedAt: string
  catalogTitle: string
  catalogAuthors: string
  catalogYear: string
  venue?: string
  publisher?: string
  workUrl?: string
}

export interface LiteratureResult {
  work: string
  id: string
  title: string
  authors: string
  year: string
  status: string
  reason?: string
  candidates: (Partial<SourceFields> & { doi?: string; provider: string; url: string; exact: boolean })[]
}

export function discoveryIndex<T extends { work: string; id: string }>(rows: T[]) {
  const index = new Map<string, T>()
  for (const row of rows) {
    const key = JSON.stringify([row.work, row.id])
    if (!row.work || !row.id || index.has(key)) throw Error('Invalid or duplicate discovery key')
    index.set(key, row)
  }
  return index
}

/** Operator-supplied discovery suggestions cannot attest to their own identity. */
export async function resolveLiterature(work: string, sources: ObranjeniSource[],
  index: Map<string, LiteratureResult>, records: RegistrySnapshot, catalog = new Map<string, CatalogLink>()) {
  const decisions = []
  const resolved = []
  const seen = new Set<string>()
  for (const source of sources) {
    const key = JSON.stringify([work, source.id])
    if (source.id && seen.has(key)) throw Error('Duplicate source ID in manuscript')
    seen.add(key)
    const row = index.get(key)
    if (!row || source.urlOrDoi || source.doi || source.url) {
      resolved.push(source)
      continue
    }
    // Work-level Open Library suggestions do not identify a competing DOI.
    const lead = catalog.get(key)
    const edition = lead?.provider === 'openlibrary' && lead.venue === source.venue && !!lead.publisher &&
      /^https:\/\/openlibrary\.org\/books\/OL[1-9]\d*M$/.test(lead.url) &&
      /^https:\/\/openlibrary\.org\/works\/OL[1-9]\d*W$/.test(lead.workUrl || '') && row.candidates.length === 1
    const exact = row.candidates.filter(c => c.exact && (edition || c.provider !== 'openlibrary' || c.doi))
    const candidate = exact[0]
    const doi = candidate?.doi
    const stale = (['title', 'authors', 'year'] as const).some(k =>
      String(source[k] ?? '') !== row[k])
    if (!stale && lead && row.status === 'review' && row.reason === 'registry_required' &&
      lead.title === row.title && lead.authors === row.authors && lead.year === row.year &&
      Number.isFinite(Date.parse(lead.checkedAt)) && !candidate?.doi && exact.length === 1 &&
      candidate.provider === lead.provider && candidate.url === (edition ? lead.workUrl : lead.url) &&
      candidate.title === lead.catalogTitle && candidate.authors === lead.catalogAuthors &&
      String(candidate.year) === String(lead.catalogYear) &&
      (edition || (lead.provider === 'openalex' && /^https:\/\/openalex\.org\/W\d+$/.test(lead.url)) ||
       (lead.provider === 'openaire' && /^https:\/\/explore\.openaire\.eu\/search\/publication\?articleId=[a-zA-Z0-9_:.-]+$/.test(lead.url)))) {
      resolved.push({ ...source, urlOrDoi: lead.url, verified: false })
      decisions.push({ id: source.id, status: 'catalog_only', url: lead.url, provider: lead.provider, workUrl: lead.workUrl, publisher: lead.publisher })
      continue
    }
    let status = stale ? 'stale' : 'unresolved'
    let reason = stale ? 'metadata_changed' : row.reason || 'no_unique_registry_match'
    if (!stale && row.authors.trim() && /^\d{4}[a-z]?$/.test(row.year) &&
      row.title.trim().length >= 16 && row.title.trim().split(/\s+/).length >= 3 &&
      row.status === 'matched' && exact.length === 1 && candidate.provider === 'crossref' &&
      doi && /^10\.\d{4,9}\/[-a-z0-9._();/:]+$/i.test(doi) && candidate.url === 'https://doi.org/' + doi) {
      const proposed = { ...source, doi, urlOrDoi: candidate.url, verified: false }
      const [check] = await auditSources([proposed], records)
      const record = records['https://api.crossref.org/works/' + encodeURIComponent(doi).toLowerCase()]
      const ordered = registryAuthorsMatch(row.authors, row.title, record?.body)
      if (check.verified && ordered) {
        resolved.push(proposed)
        decisions.push({ id: source.id, status: 'linked', doi })
        continue
      }
      status = 'registry_rejected'
      reason = !record ? 'registry_missing' : !ordered ? 'author_mismatch' : 'registry_conflict'
    }
    resolved.push(source)
    decisions.push({ id: source.id, status, reason })
  }
  return { sources: resolved, decisions }
}
