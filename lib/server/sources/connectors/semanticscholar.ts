import { baseCandidate, cleanDoi, isHttpUrl, normalizeLanguage, plainQuery, splitName } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface S2Paper {
  paperId?: string
  title?: string
  abstract?: string | null
  year?: number | null
  venue?: string | null
  authors?: Array<{ name?: string }>
  externalIds?: { DOI?: string; ArXiv?: string } | null
  citationCount?: number | null
  openAccessPdf?: { url?: string } | null
  publicationTypes?: string[] | null
  url?: string
}

export function normalizeS2Paper(p: S2Paper, now: Date): SourceCandidate | null {
  if (!p.paperId || !p.title) return null
  const types = p.publicationTypes ?? []
  const arxivOnly = Boolean(p.externalIds?.ArXiv) && !p.externalIds?.DOI || /^arxiv/i.test(p.venue ?? '')
  let type: SourceType = 'other'
  if (arxivOnly) type = 'preprint'
  else if (types.includes('JournalArticle') || types.includes('Review')) type = 'article'
  else if (types.includes('Conference')) type = 'conference'
  else if (types.includes('Book')) type = 'book'
  else if (types.includes('BookSection')) type = 'chapter'
  const pdf = p.openAccessPdf?.url
  return baseCandidate('semanticscholar', p.paperId, now, {
    title: p.title,
    doi: cleanDoi(p.externalIds?.DOI),
    authors: (p.authors ?? []).map((a) => a.name).filter((n): n is string => Boolean(n)).map(splitName),
    year: p.year ?? null,
    venue: p.venue || null,
    type,
    url: isHttpUrl(p.url) ? p.url : null,
    oaPdfUrl: isHttpUrl(pdf) ? pdf : null,
    abstract: p.abstract ?? null,
    language: normalizeLanguage(null),
    citedBy: p.citationCount ?? null,
    peerReviewed: type === 'article' || type === 'conference',
  })
}

export const semanticscholar: SourceConnector = {
  id: 'semanticscholar',
  label: 'Semantic Scholar',
  async search(query: string, ctx: SearchContext) {
    const params = new URLSearchParams({
      query: plainQuery(query), limit: String(Math.min(ctx.limit, 50)),
      fields: 'title,abstract,year,authors,venue,externalIds,citationCount,openAccessPdf,publicationTypes,url',
    })
    if (ctx.yearFrom) params.set('year', `${ctx.yearFrom}-`)
    const key = ctx.env.SEMANTIC_SCHOLAR_API_KEY?.trim()
    const json = await ctx.http.getJson<{ data?: S2Paper[] }>(`https://api.semanticscholar.org/graph/v1/paper/search?${params}`, {
      limiter: 'semanticscholar', headers: key ? { 'x-api-key': key } : undefined,
    })
    return { candidates: (json.data ?? []).map((p) => normalizeS2Paper(p, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}
