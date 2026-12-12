import { isHttpUrl } from '../normalize'
import type { OaCopy } from './openalex'
import type { SearchContext } from '../types'
import { SourceError } from '../types'

export interface OaLocation { pdfUrl: string | null; landingUrl: string | null; license: string | null; oaStatus: string | null; version: string | null; hostType: string | null }

interface UnpaywallResponse {
  is_oa?: boolean
  oa_status?: string
  best_oa_location?: UnpaywallLocation | null
  oa_locations?: UnpaywallLocation[] | null
}

interface UnpaywallLocation { url_for_pdf?: string | null; url?: string | null; license?: string | null; version?: string | null; host_type?: string | null }

export function parseUnpaywall(json: UnpaywallResponse): OaLocation | null {
  if (!json.is_oa || !json.best_oa_location) return null
  const loc = json.best_oa_location
  return {
    pdfUrl: isHttpUrl(loc.url_for_pdf) ? loc.url_for_pdf : null,
    landingUrl: isHttpUrl(loc.url) ? loc.url : null,
    license: loc.license ?? null,
    oaStatus: json.oa_status ?? null,
    version: loc.version ?? null,
    hostType: loc.host_type ?? null,
  }
}

/** Unpaywall trazi e-postu u upitu (uvjet usluge). Bez KATEDRA_CONTACT_EMAIL ne zove. */
export async function unpaywallByDoi(http: SearchContext['http'], doi: string, env: SearchContext['env']): Promise<OaLocation | null> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  if (!email) throw new SourceError('missing_email', 'Unpaywall zahtijeva KATEDRA_CONTACT_EMAIL.')
  try {
    return parseUnpaywall(await http.getJson<UnpaywallResponse>(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`, { limiter: 'unpaywall' }))
  } catch (error) {
    if ((error as SourceError).code === 'http_error' && /404/.test((error as Error).message)) return null
    throw error
  }
}

/** Sve otvorene kopije (najbolja prva, pa ostale iz oa_locations); zatvoren rad daje prazan popis. */
export function parseUnpaywallCopies(json: UnpaywallResponse): OaCopy[] {
  if (!json.is_oa) return []
  const out: OaCopy[] = []
  const seen = new Set<string>()
  for (const loc of [json.best_oa_location, ...(json.oa_locations ?? [])]) {
    if (!loc) continue
    const pdfUrl = isHttpUrl(loc.url_for_pdf) ? loc.url_for_pdf : null
    const landingUrl = isHttpUrl(loc.url) ? loc.url : null
    const key = pdfUrl ?? landingUrl
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ pdfUrl, landingUrl, license: loc.license ?? null, version: loc.version ?? null, oaStatus: json.oa_status ?? null })
  }
  return out
}

export async function unpaywallCopiesByDoi(http: SearchContext['http'], doi: string, env: SearchContext['env']): Promise<OaCopy[]> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  if (!email) throw new SourceError('missing_email', 'Unpaywall zahtijeva KATEDRA_CONTACT_EMAIL.')
  try {
    return parseUnpaywallCopies(await http.getJson<UnpaywallResponse>(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`, { limiter: 'unpaywall' }))
  } catch (error) {
    if ((error as SourceError).code === 'http_error' && /404/.test((error as Error).message)) return []
    throw error
  }
}
