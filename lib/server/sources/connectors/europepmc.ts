import { baseCandidate, cleanDoi, isHttpUrl, normalizeLanguage, registryPages, registryVolume, stripTags } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface EpmcResult {
  id?: string
  source?: string
  pmid?: string
  pmcid?: string
  doi?: string
  title?: string
  authorList?: { author?: Array<{ firstName?: string; lastName?: string; fullName?: string; collectiveName?: string }> }
  pubYear?: string
  journalInfo?: { journal?: { title?: string }; volume?: string; issue?: string }
  pageInfo?: string
  /** Knjiga ili smjernica (NCBI Bookshelf) nema časopis, nego izdavača. */
  bookOrReportDetails?: { publisher?: string }
  abstractText?: string
  isOpenAccess?: string
  citedByCount?: number
  language?: string
  pubTypeList?: { pubType?: string[] }
  fullTextUrlList?: { fullTextUrl?: Array<{ documentStyle?: string; availability?: string; url?: string }> }
}

export function pmcPdfUrl(pmcid: string): string {
  return `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${encodeURIComponent(pmcid)}&blobtype=pdf`
}

/** Puni tekst rada iz otvorenog podskupa kao JATS XML (sluzbeni REST servis Europe PMC-a). */
export function pmcXmlUrl(pmcid: string): string {
  return `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`
}

export function normalizeEpmcResult(r: EpmcResult, now: Date): SourceCandidate | null {
  const title = r.title?.replace(/\.$/, '').trim()
  if (!r.id || !r.source || !title) return null
  const types = r.pubTypeList?.pubType ?? []
  const preprint = r.source === 'PPR' || types.some((t) => /preprint/i.test(t))
  const report = !preprint && Boolean(r.bookOrReportDetails?.publisher) && !r.journalInfo?.journal?.title
  const type: SourceType = preprint ? 'preprint' : report ? 'report' : 'article'
  const [from, to] = (r.pageInfo ?? '').split(/\s*[-–]\s*/)
  const open = r.isOpenAccess === 'Y'
  const listed = r.fullTextUrlList?.fullTextUrl?.find((u) => u.documentStyle === 'pdf' && u.availability === 'Open access' && isHttpUrl(u.url))?.url
  return baseCandidate('europepmc', `${r.source}:${r.id}`, now, {
    title,
    doi: cleanDoi(r.doi),
    type,
    authors: (r.authorList?.author ?? []).filter((a) => a.lastName || a.fullName || a.collectiveName).map((a) => ({ family: a.lastName ?? a.fullName ?? a.collectiveName ?? '', given: a.firstName ?? '' })),
    year: Number(r.pubYear) || null,
    venue: r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? null,
    volume: registryVolume(r.journalInfo?.volume),
    issue: registryVolume(r.journalInfo?.issue),
    pages: registryPages(from, to) ?? undefined,
    url: r.source === 'MED' && r.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/` : `https://europepmc.org/article/${r.source}/${r.id}`,
    oaPdfUrl: listed ?? (open && r.pmcid ? pmcPdfUrl(r.pmcid) : null),
    abstract: r.abstractText ? stripTags(r.abstractText) : null,
    language: normalizeLanguage(r.language),
    citedBy: r.citedByCount ?? null,
    peerReviewed: !preprint && !report,
  })
}

export const europepmc: SourceConnector = {
  id: 'europepmc',
  label: 'Europe PMC',
  booleanQuery: true,
  async search(query: string, ctx: SearchContext) {
    const q = `${query}${ctx.yearFrom ? ` AND PUB_YEAR:[${ctx.yearFrom} TO ${ctx.now.getUTCFullYear()}]` : ''}`
    const params = new URLSearchParams({ query: q, format: 'json', resultType: 'core', pageSize: String(Math.min(ctx.limit, 50)) })
    const json = await ctx.http.getJson<{ resultList?: { result?: EpmcResult[] } }>(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, { limiter: 'europepmc' })
    return { candidates: (json.resultList?.result ?? []).map((r) => normalizeEpmcResult(r, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}

/** OA PDF i XML za PMC-ov rad po DOI-ju (samo kad Europe PMC kaze da je otvoren pristup). */
export async function epmcOaByDoi(http: SearchContext['http'], doi: string): Promise<{ pdfUrl: string | null; xmlUrl: string | null }> {
  const params = new URLSearchParams({ query: `DOI:"${doi}"`, format: 'json', resultType: 'core', pageSize: '1' })
  const json = await http.getJson<{ resultList?: { result?: EpmcResult[] } }>(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, { limiter: 'europepmc' })
  const first = json.resultList?.result?.[0]
  const c = first ? normalizeEpmcResult(first, new Date()) : null
  // Prvi pogodak mora biti bas taj rad: tude OA izdanje ne smije postati puni tekst trazenog DOI-ja.
  if (!first || !c || c.doi !== doi) return { pdfUrl: null, xmlUrl: null }
  return { pdfUrl: c.oaPdfUrl, xmlUrl: first.isOpenAccess === 'Y' && /^PMC\d+$/.test(first.pmcid ?? '') ? pmcXmlUrl(first.pmcid as string) : null }
}
