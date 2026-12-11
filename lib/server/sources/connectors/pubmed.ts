import { baseCandidate, cleanDoi, normalizeLanguage, stripTags } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface PubmedSummary {
  uid?: string
  title?: string
  authors?: Array<{ name?: string }>
  pubdate?: string
  fulljournalname?: string
  articleids?: Array<{ idtype?: string; value?: string }>
  pubtype?: string[]
  lang?: string[]
}

/** "Smith AB" -> {family: Smith, given: AB}. */
function pubmedAuthor(name: string) {
  const parts = name.trim().split(' ')
  return parts.length > 1 ? { family: parts.slice(0, -1).join(' '), given: parts[parts.length - 1] } : { family: parts[0], given: '' }
}

export function normalizePubmedSummary(s: PubmedSummary, abstract: string | null, now: Date): SourceCandidate | null {
  const title = s.title?.replace(/\.$/, '').trim()
  if (!s.uid || !title) return null
  const doi = cleanDoi(s.articleids?.find((a) => a.idtype === 'doi')?.value)
  const types = s.pubtype ?? []
  const type: SourceType = types.some((t) => /preprint/i.test(t)) ? 'preprint' : 'article'
  return baseCandidate('pubmed', s.uid, now, {
    title, doi, type,
    authors: (s.authors ?? []).map((a) => a.name).filter((n): n is string => Boolean(n)).map(pubmedAuthor),
    year: Number(/\b(19|20)\d{2}\b/.exec(s.pubdate ?? '')?.[0]) || null,
    venue: s.fulljournalname ?? null,
    url: `https://pubmed.ncbi.nlm.nih.gov/${s.uid}/`,
    abstract,
    language: normalizeLanguage(s.lang?.[0]),
    peerReviewed: type === 'article',
  })
}

/** Izvlaci sazetke po PMID-u iz efetch XML-a (bez XML parsera: tekst unutar AbstractText). */
export function parseEfetchAbstracts(xml: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const block of xml.split('</PubmedArticle>')) {
    const pmid = /<PMID[^>]*>(\d+)<\/PMID>/.exec(block)?.[1]
    if (!pmid) continue
    const parts = [...block.matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)].map((m) => {
      const label = /Label="([^"]+)"/.exec(m[1])?.[1]
      const text = stripTags(m[2])
      return label ? `${label}: ${text}` : text
    })
    if (parts.length) out[pmid] = parts.join(' ')
  }
  return out
}

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'

export const pubmed: SourceConnector = {
  id: 'pubmed',
  label: 'PubMed',
  booleanQuery: true,
  async search(query: string, ctx: SearchContext) {
    const common = new URLSearchParams({ db: 'pubmed', tool: 'katedra' })
    const email = ctx.env.KATEDRA_CONTACT_EMAIL?.trim()
    if (email) common.set('email', email)
    const apiKey = ctx.env.NCBI_API_KEY?.trim()
    if (apiKey) common.set('api_key', apiKey)
    const search = new URLSearchParams(common)
    search.set('term', query); search.set('retmax', String(Math.min(ctx.limit, 50))); search.set('retmode', 'json')
    if (ctx.yearFrom) { search.set('datetype', 'pdat'); search.set('mindate', String(ctx.yearFrom)); search.set('maxdate', String(ctx.now.getUTCFullYear())) }
    const found = await ctx.http.getJson<{ esearchresult?: { idlist?: string[] } }>(`${EUTILS}/esearch.fcgi?${search}`, { limiter: 'pubmed' })
    const ids = found.esearchresult?.idlist ?? []
    if (!ids.length) return { candidates: [] }
    const summary = new URLSearchParams(common)
    summary.set('id', ids.join(',')); summary.set('retmode', 'json')
    const sums = await ctx.http.getJson<{ result?: Record<string, PubmedSummary> & { uids?: string[] } }>(`${EUTILS}/esummary.fcgi?${summary}`, { limiter: 'pubmed' })
    const fetchParams = new URLSearchParams(common)
    fetchParams.set('id', ids.join(',')); fetchParams.set('rettype', 'abstract'); fetchParams.set('retmode', 'xml')
    let abstracts: Record<string, string> = {}
    try { abstracts = parseEfetchAbstracts(await ctx.http.getText(`${EUTILS}/efetch.fcgi?${fetchParams}`, { limiter: 'pubmed', maxBytes: 4 * 1024 * 1024 })) } catch { /* sazetak nije obvezan */ }
    const result = sums.result ?? {}
    return { candidates: ids.map((id) => result[id]).filter((s): s is PubmedSummary => Boolean(s && typeof s === 'object')).map((s) => normalizePubmedSummary(s, abstracts[s.uid ?? ''] ?? null, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}
