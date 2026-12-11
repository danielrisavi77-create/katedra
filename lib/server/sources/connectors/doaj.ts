import { baseCandidate, cleanDoi, isHttpUrl, normalizeLanguage, plainQuery, splitName, stripTags } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector } from '../types'

interface DoajResult {
  id?: string
  bibjson?: {
    title?: string
    abstract?: string
    author?: Array<{ name?: string }>
    year?: string
    journal?: { title?: string; language?: string[] }
    identifier?: Array<{ type?: string; id?: string }>
    link?: Array<{ type?: string; url?: string }>
  }
}

export function normalizeDoajResult(r: DoajResult, now: Date): SourceCandidate | null {
  const b = r.bibjson
  if (!r.id || !b?.title) return null
  const doi = cleanDoi(b.identifier?.find((i) => i.type === 'doi')?.id)
  const full = b.link?.find((l) => l.type === 'fulltext' && isHttpUrl(l.url))?.url
  return baseCandidate('doaj', r.id, now, {
    title: b.title, doi, type: 'article',
    authors: (b.author ?? []).map((a) => a.name).filter((n): n is string => Boolean(n)).map(splitName),
    year: Number(b.year) || null,
    venue: b.journal?.title ?? null,
    url: full ?? (doi ? `https://doi.org/${doi}` : null),
    // fulltext poveznica DOAJ-a vodi na stranicu clanka, ne nuzno na PDF: ostaje url, ne oaPdfUrl.
    abstract: b.abstract ? stripTags(b.abstract) : null,
    language: normalizeLanguage(b.journal?.language?.[0]),
    // DOAJ indeksira samo casopise koji prolaze njegove kriterije; recenziju casopisa ne provjerava po clanku.
    peerReviewed: true,
  })
}

export const doaj: SourceConnector = {
  id: 'doaj',
  label: 'DOAJ',
  async search(query: string, ctx: SearchContext) {
    const q = plainQuery(query)
    const url = `https://doaj.org/api/search/articles/${encodeURIComponent(q)}?pageSize=${Math.min(ctx.limit, 50)}`
    const json = await ctx.http.getJson<{ results?: DoajResult[] }>(url, { limiter: 'doaj' })
    return { candidates: (json.results ?? []).map((r) => normalizeDoajResult(r, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}
