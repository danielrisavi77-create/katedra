// Dohvat PUNOG TEKSTA samo kad je zakonito otvoren (OA): Unpaywall, OpenAlex, Europe PMC, CORE.
// Bez zaobilazenja placenih zidova, bez sjenovitih knjiznica. Izvan API domena postuje se robots.txt.
import { recordFromPdfPages, type PdfPagesInput } from '../../evidence/ingest'
import { stableHash } from '../../evidence/text'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { EVIDENCE_LIMITS, EvidenceIngestError } from '../../evidence/types'
import { runInTerminableWorker } from '../../materials/isolated-worker'
import { coreOaByDoi } from './connectors/core'
import { epmcOaByDoi } from './connectors/europepmc'
import { openalexOaByDoi } from './connectors/openalex'
import { unpaywallByDoi } from './connectors/unpaywall'
import { createHttpClient, type HttpClient } from './http'
import { robotsAllows } from './robots'
import { createGuardedFetch, isPublicAddress } from './safe-fetch'
import { SourceError, type SourceCandidate } from './types'

export const MAX_PDF_BYTES = 20 * 1024 * 1024
/** pdfjs u izoliranoj niti (memorija ogranicena u isolated-worker.ts); nakon ovoga se nit gasi. */
export const PDF_EXTRACT_TIMEOUT_MS = 12_000
/** Tekst po izvoru koji posluzitelj vraca klijentu (odgovor funkcije ima gornju granicu velicine). */
export const SERVER_MAX_TEXT_CHARS = 1_000_000

/** Domene s javnim API-jem/ugovorom o koristenju: robots.txt se ne provjerava. */
const API_HOSTS = new Set(['api.unpaywall.org', 'api.openalex.org', 'content.openalex.org', 'europepmc.org', 'www.ebi.ac.uk', 'api.core.ac.uk'])

export type FullTextFailure = 'not_open_access' | 'too_large' | 'wrong_content_type' | 'robots_disallowed' | 'forbidden_url' | 'fetch_failed' | 'deadline'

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
  /** Apsolutni rok (ms, kao Date.now()): nakon njega se ne zapocinju novi dohvati. */
  deadline?: number
  clock?: () => number
  /** Ekstrakcija PDF-a; zadano u izoliranoj niti s vremenskim i memorijskim ogranicenjem. */
  extractPdf?: (bytes: Uint8Array) => Promise<PdfExtraction>
}

export type PdfExtraction = PdfPagesInput | { tooManyPages: true } | { tooMuchText: true }

/** Zadana ekstrakcija: isti samostalni bundle kao /api/materials (pdfjs ne radi u Next bundleu rute). */
export function extractPdfInWorker(bytes: Uint8Array): Promise<PdfExtraction> {
  return runInTerminableWorker<PdfExtraction>(
    { kind: 'pdf-items', buffer: bytes, maxPdfPages: EVIDENCE_LIMITS.maxPages, maxTextChars: SERVER_MAX_TEXT_CHARS },
    { timeoutMs: PDF_EXTRACT_TIMEOUT_MS },
  )
}

/** HTTP klijent za dohvat punog teksta: veza se spaja samo na javne adrese (vidi safe-fetch.ts). */
export function createFullTextHttpClient(env: Record<string, string | undefined>): HttpClient {
  return createHttpClient({ env, fetchImpl: createGuardedFetch() })
}

/** SSRF zastita: samo javni http(s) hostovi na standardnim vratima, bez IP literala privatnih mreza. */
export function assertPublicUrl(url: URL): void {
  const host = url.hostname.toLowerCase()
  const bad = () => { throw new SourceError('forbidden_url', 'Adresa nije dopuštena.') }
  if (url.username || url.password || (url.port && url.port !== '80' && url.port !== '443')) bad()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !host.includes(':')) bad()
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  // WHATWG URL vec normalizira decimalne/oktalne/heks IPv4 oblike (http://2130706433/ -> 127.0.0.1).
  if (v4 && !isPublicAddress(host)) bad()
  if (host.includes(':') || host.startsWith('[')) bad() // IPv6 literali se ne dopustaju
  // Imena koja se razrjesavaju u privatne adrese odbija tek veza (createGuardedFetch), jer ovdje nema DNS-a.
}

export async function resolveOpenLocations(doi: string | null, candidateUrl: string | null, http: HttpClient, env: Record<string, string | undefined>): Promise<OpenLocation[]> {
  const out: OpenLocation[] = []
  const push = (loc: OpenLocation) => { if (!out.some((o) => o.url === loc.url)) out.push(loc) }
  if (doi) {
    // Registri se pitaju istodobno (svaki ima vlastiti razmak), a redoslijed prednosti ostaje fiksan.
    const attempt = async (fn: () => Promise<OpenLocation | null>) => { try { return await fn() } catch { return null /* registar nedostupan */ } }
    const found = await Promise.all([
      env.KATEDRA_CONTACT_EMAIL?.trim()
        ? attempt(async () => { const uw = await unpaywallByDoi(http, doi, env); return uw?.pdfUrl ? { url: uw.pdfUrl, via: 'unpaywall', license: uw.license, oaStatus: uw.oaStatus, version: uw.version } : null })
        : Promise.resolve(null),
      attempt(async () => { const r = await openalexOaByDoi(http, doi, env); return r.pdfUrl ? { url: r.pdfUrl, via: 'openalex', license: r.license, oaStatus: null, version: null } : null }),
      attempt(async () => { const r = await epmcOaByDoi(http, doi); return r.pdfUrl ? { url: r.pdfUrl, via: 'europepmc', license: null, oaStatus: null, version: null } : null }),
      attempt(async () => { const r = await coreOaByDoi(http, doi, env); return r.pdfUrl ? { url: r.pdfUrl, via: 'core', license: null, oaStatus: null, version: null } : null }),
    ])
    for (const loc of found) if (loc) push(loc)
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
  const http = options.http ?? createFullTextHttpClient(env)
  const clock = options.clock ?? (() => Date.now())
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
    const left = () => (options.deadline === undefined ? Infinity : options.deadline - clock())
    if (left() <= 1000) { fail('deadline'); break }
    // robots.txt se provjerava za SVAKI skok, i za odrediste preusmjeravanja (drugi put ili drugi host).
    const robotsGate = async (hop: URL) => {
      if (!(await robotsOk(hop, http, robotsCache))) throw new SourceError('robots_disallowed', 'robots.txt ne dopušta dohvat.')
    }
    try {
      const res = await http.getBytes(location.url, { limiter: 'download', maxBytes, timeoutMs: Math.min(30_000, left()), guard: assertPublicUrl, beforeHop: robotsGate, accept: 'application/pdf' })
      const isPdfType = res.contentType.startsWith('application/pdf')
      const magic = new TextDecoder().decode(res.bytes.slice(0, 5)) === '%PDF-'
      if (!magic || !(isPdfType || res.contentType.startsWith('application/octet-stream'))) { fail('wrong_content_type'); continue }
      const slug = stableHash(candidate.doi ?? location.url).slice(0, 10)
      return { ok: true, bytes: res.bytes, fileName: `${slug}.pdf`, contentType: res.contentType, location, retrievedAt: (options.now ?? new Date()).toISOString() }
    } catch (error) {
      const code = (error as SourceError).code
      fail(code === 'too_large' || code === 'forbidden_url' || code === 'robots_disallowed' ? code : 'fetch_failed')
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
  let extracted: PdfExtraction
  try {
    extracted = await (options.extractPdf ?? extractPdfInWorker)(got.bytes)
  } catch {
    // Nit je pala, istekla ili prekoracila memoriju; pdfjs poruka se ne prosljeduje klijentu.
    return { ok: false, code: 'unreadable', attempts: [] }
  }
  if ('tooManyPages' in extracted) return { ok: false, code: 'ingest_failed', attempts: [], message: `PDF ima vise od ${EVIDENCE_LIMITS.maxPages} stranica.` }
  if ('tooMuchText' in extracted) return { ok: false, code: 'ingest_failed', attempts: [], message: 'Izvor je preopsezan za automatski dohvat; preuzmi ga i dodaj rucno.' }
  try {
    const record = recordFromPdfPages(sourceId, got.fileName, extracted, { now: options.now, maxTextChars: SERVER_MAX_TEXT_CHARS })
    return { ok: true, record, location: got.location, retrievedAt: got.retrievedAt }
  } catch (error) {
    if (error instanceof EvidenceIngestError) return { ok: false, code: error.code === 'empty' || error.code === 'unreadable' ? 'unreadable' : 'ingest_failed', attempts: [], message: error.message }
    return { ok: false, code: 'ingest_failed', attempts: [] }
  }
}
