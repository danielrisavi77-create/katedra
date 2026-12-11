import { baseCandidate, cleanDoi, isHttpUrl, normalizeLanguage, plainQuery, stripTags } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface CoreWork {
  id?: number | string
  doi?: string | null
  title?: string
  authors?: Array<{ name?: string }>
  yearPublished?: number | null
  abstract?: string | null
  downloadUrl?: string | null
  language?: { code?: string } | null
  documentType?: string | null
  journals?: Array<{ title?: string }>
  publisher?: string | null
  citationCount?: number | null
}

export function normalizeCoreWork(w: CoreWork, now: Date): SourceCandidate | null {
  if (w.id === undefined || !w.title) return null
  const docType = (w.documentType ?? '').toLowerCase()
  const type: SourceType = docType.includes('thesis') ? 'thesis' : docType.includes('book') ? 'book' : docType.includes('research') || docType.includes('article') ? 'article' : 'other'
  const dl = w.downloadUrl
  return baseCandidate('core', String(w.id), now, {
    title: w.title,
    doi: cleanDoi(w.doi),
    authors: (w.authors ?? []).map((a) => a.name).filter((n): n is string => Boolean(n)).map((name) => {
      const parts = name.trim().split(' ')
      return { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
    }),
    year: w.yearPublished ?? null,
    venue: w.journals?.[0]?.title ?? w.publisher ?? null,
    type,
    url: `https://core.ac.uk/works/${w.id}`,
    oaPdfUrl: isHttpUrl(dl) ? dl : null,
    abstract: w.abstract ? stripTags(w.abstract) : null,
    language: normalizeLanguage(w.language?.code),
    citedBy: w.citationCount ?? null,
    // CORE agregira repozitorije: tip clanka ne znaci recenziju, pa je bez DOI-ja/Crossrefa nepotvrdeno.
    peerReviewed: false,
  })
}

export const core: SourceConnector = {
  id: 'core',
  label: 'CORE',
  requiresEnv: 'CORE_API_KEY',
  async search(query: string, ctx: SearchContext) {
    const key = ctx.env.CORE_API_KEY?.trim()
    const params = new URLSearchParams({ q: plainQuery(query), limit: String(Math.min(ctx.limit, 50)) })
    const json = await ctx.http.getJson<{ results?: CoreWork[] }>(`https://api.core.ac.uk/v3/search/works?${params}`, {
      limiter: 'core', headers: key ? { authorization: `Bearer ${key}` } : undefined,
    })
    return { candidates: (json.results ?? []).map((w) => normalizeCoreWork(w, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}

export async function coreOaByDoi(http: SearchContext['http'], doi: string, env: SearchContext['env']): Promise<{ pdfUrl: string | null }> {
  const key = env.CORE_API_KEY?.trim()
  if (!key) return { pdfUrl: null }
  const params = new URLSearchParams({ q: `doi:"${doi}"`, limit: '1' })
  const json = await http.getJson<{ results?: CoreWork[] }>(`https://api.core.ac.uk/v3/search/works?${params}`, { limiter: 'core', headers: { authorization: `Bearer ${key}` } })
  const w = json.results?.[0]
  return { pdfUrl: w && isHttpUrl(w.downloadUrl) && cleanDoi(w.doi) === doi ? w.downloadUrl : null }
}
