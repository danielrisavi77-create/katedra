// Dohvat PUNOG TEKSTA samo kad je zakonito otvoren (OA): Unpaywall, OpenAlex, Europe PMC, CORE.
// Bez zaobilazenja placenih zidova, bez sjenovitih knjiznica. Izvan API domena postuje se robots.txt.
import { ingestPdf } from '../../evidence/ingest'
import { stableHash } from '../../evidence/text'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { EvidenceIngestError } from '../../evidence/types'
import { coreOaByDoi } from './connectors/core'
import { epmcOaByDoi } from './connectors/europepmc'
import { openalexOaByDoi } from './connectors/openalex'
import { unpaywallByDoi } from './connectors/unpaywall'
import { createHttpClient, type HttpClient } from './http'
import { robotsAllows } from './robots'
import { SourceError, type SourceCandidate } from './types'

export const MAX_PDF_BYTES = 20 * 1024 * 1024

/** Domene s javnim API-jem/ugovorom o koristenju: robots.txt se ne provjerava. */
const API_HOSTS = new Set(['api.unpaywall.org', 'api.openalex.org', 'content.openalex.org', 'europepmc.org', 'www.ebi.ac.uk', 'api.core.ac.uk'])

export type FullTextFailure = 'not_open_access' | 'too_large' | 'wrong_content_type' | 'robots_disallowed' | 'forbidden_url' | 'fetch_failed'

export interface OpenLocation { url: string; via: 'candidate' | 'unpaywall' | 'openalex' | 'europepmc' | 'core'; license: string | null; oaStatus: string | null; version: string | null }

export interface FullTextAttempt { via: OpenLocation['via']; host: string; failure: FullTextFailure }

export type FullTextResult =
  | { ok: true; bytes: Uint8Array; fileName: string; contentType: string; location: OpenLocation; retrievedAt: string }
  | { ok: false; code: FullTextFailure; attempts: FullTextAttempt[] }

export interface FullTextOptions {
  http?: HttpClient
  env?: Record<string, string | undefined>
  now?: Date
  /** false: ignorira candidate.oaPdfUrl i trazi OA samo preko DOI-ja u registrima (za adrese koje stizu od klijenta). */
  trustCandidateUrl?: boolean
  maxBytes?: number
}

/** SSRF zastita: samo javni http(s) hostovi na standardnim vratima, bez IP literala privatnih mreza. */
export function assertPublicUrl(url: URL): void {
  const host = url.hostname.toLowerCase()
  const bad = () => { throw new SourceError('forbidden_url', 'Adresa nije dopuštena.') }
  if (url.username || url.password || (url.port && url.port !== '80' && url.port !== '443')) bad()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !host.includes(':')) bad()
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) bad()
  }
  if (host.includes(':')) bad() // IPv6 literali se ne dopustaju
}

export async function resolveOpenLocations(doi: string | null, candidateUrl: string | null, http: HttpClient, env: Record<string, string | undefined>): Promise<OpenLocation[]> {
  const out: OpenLocation[] = []
  const push = (loc: OpenLocation) => { if (!out.some((o) => o.url === loc.url)) out.push(loc) }
  if (doi) {
    const attempt = async (fn: () => Promise<void>) => { try { await fn() } catch { /* registar nedostupan: probaj sljedeci */ } }
    if (env.KATEDRA_CONTACT_EMAIL?.trim()) {
      await attempt(async () => {
        const uw = await unpaywallByDoi(http, doi, env)
        if (uw?.pdfUrl) push({ url: uw.pdfUrl, via: 'unpaywall', license: uw.license, oaStatus: uw.oaStatus, version: uw.version })
      })
    }
    await attempt(async () => { const r = await openalexOaByDoi(http, doi, env); if (r.pdfUrl) push({ url: r.pdfUrl, via: 'openalex', license: r.license, oaStatus: null, version: null }) })
    await attempt(async () => { const r = await epmcOaByDoi(http, doi); if (r.pdfUrl) push({ url: r.pdfUrl, via: 'europepmc', license: null, oaStatus: null, version: null }) })
    await attempt(async () => { const r = await coreOaByDoi(http, doi, env); if (r.pdfUrl) push({ url: r.pdfUrl, via: 'core', license: null, oaStatus: null, version: null }) })
  }
  if (candidateUrl) push({ url: candidateUrl, via: 'candidate', license: null, oaStatus: null, version: null })
  return out
}

async function robotsOk(url: URL, http: HttpClient, cache: Map<string, boolean | string>): Promise<boolean> {
  if (API_HOSTS.has(url.hostname)) return true
  const origin = url.origin
  let txt = cache.get(origin)
  if (txt === undefined) {
    try {
      txt = await http.getText(`${origin}/robots.txt`, { limiter: 'robots', maxBytes: 256 * 1024, guard: assertPublicUrl })
    } catch (error) {
      // 404 = nema pravila; svaka druga greska = ne znamo, pa ne dohvacamo.
      txt = (error as SourceError).code === 'http_error' && /404|410/.test((error as Error).message) ? '' : false
    }
    cache.set(origin, txt)
  }
  if (txt === false) return false
  return robotsAllows(txt as string, url.pathname + url.search, 'katedra')
}

export async function fetchOpenFullText(candidate: Pick<SourceCandidate, 'doi' | 'oaPdfUrl' | 'title'>, options: FullTextOptions = {}): Promise<FullTextResult> {
  const env = options.env ?? process.env
  const http = options.http ?? createHttpClient({ env })
  const maxBytes = Math.min(options.maxBytes ?? MAX_PDF_BYTES, MAX_PDF_BYTES)
  const candidateUrl = options.trustCandidateUrl === false ? null : candidate.oaPdfUrl
  const locations = await resolveOpenLocations(candidate.doi, candidateUrl, http, env)
  if (!locations.length) return { ok: false, code: 'not_open_access', attempts: [] }
  const attempts: FullTextAttempt[] = []
  const robotsCache = new Map<string, boolean | string>()
  for (const location of locations) {
    let url: URL
    try { url = new URL(location.url); assertPublicUrl(url) } catch { attempts.push({ via: location.via, host: 'invalid', failure: 'forbidden_url' }); continue }
    const fail = (failure: FullTextFailure) => attempts.push({ via: location.via, host: url.hostname, failure })
    if (!(await robotsOk(url, http, robotsCache))) { fail('robots_disallowed'); continue }
    try {
      const res = await http.getBytes(location.url, { limiter: 'download', maxBytes, timeoutMs: 30_000, guard: assertPublicUrl, accept: 'application/pdf' })
      const isPdfType = res.contentType.startsWith('application/pdf')
      const magic = new TextDecoder().decode(res.bytes.slice(0, 5)) === '%PDF-'
      if (!magic || !(isPdfType || res.contentType.startsWith('application/octet-stream'))) { fail('wrong_content_type'); continue }
      const slug = stableHash(candidate.doi ?? location.url).slice(0, 10)
      return { ok: true, bytes: res.bytes, fileName: `${slug}.pdf`, contentType: res.contentType, location, retrievedAt: (options.now ?? new Date()).toISOString() }
    } catch (error) {
      const code = (error as SourceError).code
      fail(code === 'too_large' ? 'too_large' : code === 'forbidden_url' ? 'forbidden_url' : 'fetch_failed')
    }
  }
  return { ok: false, code: attempts[attempts.length - 1]?.failure ?? 'not_open_access', attempts }
}

export interface IngestedFullText { record: EvidenceSourceRecord; location: OpenLocation; retrievedAt: string }
export type IngestFullTextResult = ({ ok: true } & IngestedFullText) | { ok: false; code: FullTextFailure | 'unreadable' | 'ingest_failed'; attempts: FullTextAttempt[]; message?: string }

/** Dohvat + ekstrakcija odlomaka s tiskanim oznakama stranica (isti kod kao u pregledniku, lib/evidence). */
export async function ingestOpenFullText(candidate: Pick<SourceCandidate, 'doi' | 'oaPdfUrl' | 'title'>, options: FullTextOptions = {}): Promise<IngestFullTextResult> {
  const got = await fetchOpenFullText(candidate, options)
  if (got.ok === false) return { ok: false, code: got.code, attempts: got.attempts }
  const sourceId = `src_${stableHash(candidate.doi ?? got.location.url).slice(0, 10)}`
  try {
    const record = await ingestPdf(sourceId, got.fileName, got.bytes, { now: options.now })
    return { ok: true, record, location: got.location, retrievedAt: got.retrievedAt }
  } catch (error) {
    if (error instanceof EvidenceIngestError) return { ok: false, code: error.code === 'empty' || error.code === 'unreadable' ? 'unreadable' : 'ingest_failed', attempts: [], message: error.message }
    return { ok: false, code: 'ingest_failed', attempts: [] }
  }
}
