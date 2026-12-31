import { recoverScans } from './scan-ocr'
import { proveRecord } from './material-proof'
import { localPaper, desktopText } from './shared-library'
// Dohvat PUNOG TEKSTA samo kad je zakonito otvoren (OA): Unpaywall, OpenAlex (sve otvorene lokacije), Europe PMC, CORE.
// Bez zaobilazenja placenih zidova, bez sjenovitih knjiznica. Izvan API domena postuje se robots.txt.
import { ingestText, recordFromPdfPages, recordFromWebPage, type PdfPagesInput } from '../../evidence/ingest'
import { isFileNameTitle } from '../../evidence/file-title'
import { looksLikeReferences } from '../../evidence/passages'
import { stableHash } from '../../evidence/text'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { EVIDENCE_LIMITS, EvidenceIngestError } from '../../evidence/types'
import { runInTerminableWorker } from '../../materials/isolated-worker'
import { coreOaByDoi } from './connectors/core'
import { epmcOaByDoi } from './connectors/europepmc'
import { jatsText } from './connectors/jats'
import { OPENALEX_WORK_ID, openalexOaCopies, openalexWorkIdentity, type OaCopy } from './connectors/openalex'
import { unpaywallCopiesByDoi } from './connectors/unpaywall'
import { belongsToWork, titleOnFirstPage, hasCheckableTitle, isNoisyOcr, isUsableFullText, MIN_FULLTEXT_CHARS, paginationOf, withoutPagination, type Pagination } from './fulltext-quality'
import { decodeHtml, pageText, type PageText } from './html-text'
import { createHttpClient, type BytesResponse, type HttpClient } from './http'
import { isInstitutionUrl } from './web-resolve'
import { cellarDocument, dspaceItem, dspacePdfUuid, pdfUrlFromHtml } from './landing'
import { robotsAllows } from './robots'
import { createGuardedFetch, isPublicAddress } from './safe-fetch'
import { SourceError, type SourceCandidate } from './types'
import { isClientPdfAllowed, isLinkAllowed, registerRefusal } from './web-pdf-policy'
import { titleAgreement } from './web-search'

export const MAX_PDF_BYTES = 20 * 1024 * 1024
/** pdfjs u izoliranoj niti (memorija ogranicena u isolated-worker.ts); nakon ovoga se nit gasi. */
export const PDF_EXTRACT_TIMEOUT_MS = 12_000
/** Tekst po izvoru koji posluzitelj vraca klijentu (odgovor funkcije ima gornju granicu velicine). */
export const SERVER_MAX_TEXT_CHARS = 1_000_000

/** Najmanja duljina teksta knjige dohvacene s web poveznice (oko 30 stranica); kraci PDF je silabus, prikaz ili izvadak. */
export const MIN_WEB_BOOK_CHARS = 60_000

/** Domene s javnim API-jem/ugovorom o koristenju: robots.txt se ne provjerava. */
const API_HOSTS = new Set(['api.unpaywall.org', 'api.openalex.org', 'content.openalex.org', 'europepmc.org', 'www.ebi.ac.uk', 'api.core.ac.uk'])

/** Najmanje teksta web stranice koja je sama izvor (priopćenje, smjernica, članak na portalu); znanstveni rad mora imati puni tekst (MIN_FULLTEXT_CHARS). */
export const MIN_PAGE_CHARS = 600
/** Najmanje teksta kratkog PDF-a (letak, priopćenje) s potpisane poveznice; manje je naslovnica. */
const MIN_SHORT_PDF_CHARS = 1_500
const PAGE_IS_WORK: ReadonlySet<string> = new Set(['report', 'legal', 'dataset', 'other'])

export type FullTextFailure = 'needs_student' | 'not_open_access' | 'too_large' | 'wrong_content_type' | 'robots_disallowed' | 'forbidden_url' | 'fetch_failed' | 'deadline' | 'incomplete' | 'unreadable' | 'wrong_work'

export interface OpenLocation {
  url: string
  via: 'candidate' | 'unpaywall' | 'openalex' | 'europepmc' | 'core' | 'web' | 'library'
  license: string | null
  oaStatus: string | null
  version: string | null
  /** Stranica repozitorija bez izravnog PDF-a: PDF se cita iz meta oznake citation_pdf_url (landing.ts). */
  landing?: boolean
  /** Tekst rada kao JATS XML (Europe PMC) ili obična web stranica umjesto PDF-a: bez stranica. */
  format?: 'jats' | 'html'
}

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
  /** true: `webPdfUrl` je poslao klijent, pa svaki skok mora biti https na domeni sluzbenog tijela ili PDF članka u Hrčku (web-pdf-policy.ts). */
  clientWebPdf?: boolean
  /**
   * true: `webPdfUrl` je poveznica s valjanim potpisom naše pretrage (source-link.ts): svaki javni https host, na svakom skoku
   * (isLinkAllowed), a stranica bez PDF-a čita se kao web stranica.
   */
  signedLink?: boolean
  maxBytes?: number
  /** Apsolutni rok (ms, kao Date.now()): nakon njega se ne zapocinju novi dohvati. */
  deadline?: number
  clock?: () => number
  /** Ekstrakcija PDF-a; zadano u izoliranoj niti s vremenskim i memorijskim ogranicenjem. */
  extractPdf?: (bytes: Uint8Array) => Promise<PdfExtraction>
  /**
   * Prosudba preuzetog PDF-a prije prihvata: vraca razlog odbijanja (npr. naslovnica umjesto teksta) pa se
   * proba sljedeca otvorena kopija, ili null za prihvat.
   */
  accept?: (got: { bytes: Uint8Array; location: OpenLocation; contentType: string; finalUrl: string }) => Promise<FullTextFailure | null>
}

export type PdfExtraction = PdfPagesInput | { tooManyPages: true } | { tooMuchText: true }

/** Zadana ekstrakcija: isti samostalni bundle kao /api/materials (pdfjs ne radi u Next bundleu rute). */
export function extractPdfInWorker(bytes: Uint8Array): Promise<PdfExtraction> {
  return runInTerminableWorker<PdfExtraction>(
    { kind: 'pdf-items', buffer: bytes, maxPdfPages: EVIDENCE_LIMITS.maxPages, maxTextChars: SERVER_MAX_TEXT_CHARS },
    { timeoutMs: PDF_EXTRACT_TIMEOUT_MS },
  )
}

/** Najviše istodobnih ekstrakcija PDF-a po instanci (svaka nit do oko 430 MB); ostale čekaju red. */
const MAX_EXTRACTIONS = 3
let extracting = 0
const extractQueue: Array<() => void> = []

async function withExtractionSlot<T>(run: () => Promise<T>): Promise<T> {
  if (extracting >= MAX_EXTRACTIONS) await new Promise<void>((resolve) => { extractQueue.push(resolve) })
  else extracting += 1
  try { return await run() } finally {
    // Mjesto se predaje sljedećem u redu; brojač pada tek kad nitko ne čeka.
    const next = extractQueue.shift()
    if (next) next()
    else extracting -= 1
  }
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

/** Najvise otvorenih kopija koje se probaju po radu (svaka je zahtjev prema repozitoriju). */
export const MAX_OPEN_LOCATIONS = 8

/** Izdavacka verzija prvo (stranice vrijede), zatim prihvaceni rukopis, nepoznata verzija, na kraju preprint/radna verzija. */
function versionRank({ version, format }: OpenLocation): number {
  // XML je tekst izdavačke verzije, ali bez stranica: iza njezina PDF-a, ispred rukopisa (koji stranice ionako gubi).
  if (format) return 0.5
  if (version === 'publishedVersion') return 0
  if (version === 'acceptedVersion') return 1
  if (version === 'submittedVersion') return 3
  return 2
}

export async function resolveOpenLocations(doi: string | null, candidateUrl: string | null, http: HttpClient, env: Record<string, string | undefined>, openalexId: string | null = null): Promise<OpenLocation[]> {
  const found: OpenLocation[] = []
  const seen = new Set<string>()
  const add = (via: OpenLocation['via'], copy: OaCopy) => {
    // PDF iz registra ima prednost; kopija samo sa stranicom repozitorija ide kao "landing" (PDF iz citation_pdf_url).
    const url = copy.pdfUrl ?? copy.landingUrl
    if (!url || seen.has(url)) return
    seen.add(url)
    found.push({ url, via, license: copy.license, oaStatus: copy.oaStatus ?? null, version: copy.version, ...(copy.pdfUrl ? {} : { landing: true }) })
  }
  if (doi) {
    // Registri se pitaju istodobno (svaki ima vlastiti razmak); svaki daje SVE otvorene kopije, ne samo najbolju.
    const attempt = async (fn: () => Promise<OaCopy[]>) => { try { return await fn() } catch { return [] /* registar nedostupan */ } }
    const single = (url: string | null): OaCopy[] => (url ? [{ pdfUrl: url, landingUrl: null, license: null, version: null }] : [])
    let xmlUrl: string | null = null
    const [uw, oa, epmc, core] = await Promise.all([
      env.KATEDRA_CONTACT_EMAIL?.trim() ? attempt(() => unpaywallCopiesByDoi(http, doi, env)) : Promise.resolve([] as OaCopy[]),
      attempt(() => openalexOaCopies(http, doi, env)),
      attempt(async () => { const got = await epmcOaByDoi(http, doi); xmlUrl = got.xmlUrl; return single(got.pdfUrl) }),
      attempt(async () => single((await coreOaByDoi(http, doi, env)).pdfUrl)),
    ])
    for (const [via, copies] of [['unpaywall', uw], ['openalex', oa], ['europepmc', epmc], ['core', core]] as const) for (const copy of copies) add(via, copy)
    if (xmlUrl) found.push({ url: xmlUrl, via: 'europepmc', license: null, oaStatus: null, version: 'publishedVersion', format: 'jats' })
  }
  // Djelo bez DOI-ja: lokacije daje sam registar po svojem ID-u; adresa se nikad ne prima od klijenta.
  if (!doi && openalexId && OPENALEX_WORK_ID.test(openalexId)) {
    try { for (const copy of await openalexOaCopies(http, openalexId, env)) add('openalex', copy) } catch { /* registar nedostupan */ }
  }
  // Stabilno razvrstavanje: verzija, pa izravni PDF prije stranice; redoslijed registara ostaje unutar iste ocjene.
  const ranked = found.map((loc, order) => ({ loc, order })).sort((x, y) => versionRank(x.loc) - versionRank(y.loc) || Number(x.loc.landing ?? false) - Number(y.loc.landing ?? false) || x.order - y.order).map((x) => x.loc)
  const out = ranked.slice(0, MAX_OPEN_LOCATIONS)
  if (candidateUrl && !out.some((o) => o.url === candidateUrl)) out.push({ url: candidateUrl, via: 'candidate', license: null, oaStatus: null, version: null })
  return out
}

async function robotsOk(url: URL, http: HttpClient, cache: Map<string, boolean | string>, guard: (url: URL) => void = assertPublicUrl): Promise<boolean> {
  if (API_HOSTS.has(url.hostname)) return true
  const origin = url.origin
  let txt = cache.get(origin)
  if (txt === undefined) {
    try {
      // Host je vec prosao provjeru uz samu adresu dokumenta, pa se njegov robots.txt smije procitati i kad politika izvora dopusta samo
      // odredene putanje (Hrčak /file/, Narodne novine /clanci/); preusmjeravanje s njega ide kroz punu provjeru.
      const own = `${origin}/robots.txt`
      txt = await http.getText(own, { limiter: 'robots', maxBytes: 256 * 1024, guard: (hop) => (hop.href === own ? assertPublicUrl(hop) : guard(hop)) })
    } catch (error) {
      // 404 = nema pravila; svaka druga greska = ne znamo, pa ne dohvacamo.
      txt = (error as SourceError).code === 'http_error' && /404|410/.test((error as Error).message) ? '' : false
    }
    cache.set(origin, txt)
  }
  if (txt === false) return false
  return robotsAllows(txt as string, url.pathname + url.search, 'katedra')
}

/** Zaglavlje Accept kao u obicnom pregledniku: neki repozitoriji (Apache content negotiation) vrate 404 na "samo PDF". */
const ACCEPT_PDF = 'application/pdf,application/octet-stream;q=0.9,text/html;q=0.6,*/*;q=0.1'
const ACCEPT_XML = 'application/xml,text/xml;q=0.9'
const MAX_HTML_BYTES = 1024 * 1024
/** Web stranica koja se čita kao izvor. */
const MAX_PAGE_BYTES = 4 * 1024 * 1024
/** Stranica zapisa smije trajati krace od datoteke: spora stranica inace potrosi rok koji pripada PDF-u ili sljedecoj kopiji. */
const LANDING_TIMEOUT_MS = 20_000
/** Stranica koja je rekla "ne" (zabrana, previse zahtjeva): na istom hostu se ne pokusava druga adresa. */
const REJECTED_BEFORE = 'rejected_before'
const REFUSAL = /HTTP (403|418|429)\b/
/** Prijava ili plaćanje: ne pokušava se drukčije, izvor dodaje student. */
const SIGN_IN = /HTTP (401|402|407)\b/
/** Provjera da posjetitelj nije robot (Dabar): ne zaobilazi se, izvor dodaje student. */
const BOT_CHECK = /HTTP 418\b/

export async function fetchOpenFullText(candidate: Pick<SourceCandidate, 'doi' | 'oaPdfUrl' | 'title' | 'webPdfUrl'> & { openalexId?: string | null }, options: FullTextOptions = {}): Promise<FullTextResult> {
  const env = options.env ?? process.env
  const http = options.http ?? createFullTextHttpClient(env)
  const clock = options.clock ?? (() => Date.now())
  const maxBytes = Math.min(options.maxBytes ?? MAX_PDF_BYTES, MAX_PDF_BYTES)
  const candidateUrl = options.trustCandidateUrl === false ? null : candidate.oaPdfUrl
  const locations = await resolveOpenLocations(candidate.doi, candidateUrl, http, env, candidate.openalexId ?? null)
  // PDF pogotka web pretrage (sluzbeni dokument ili izvor ocijenjen "da", discover.ts), nakon kopija iz registara. Adresa koju
  // je poslao klijent ide samo uz `clientWebPdf`.
  if (candidate.webPdfUrl && !locations.some((o) => o.url === candidate.webPdfUrl)) locations.push({ url: candidate.webPdfUrl, via: 'web', license: null, oaStatus: null, version: null })
  if (!locations.length) return { ok: false, code: 'not_open_access', attempts: [] }
  const attempts: FullTextAttempt[] = []
  const robotsCache = new Map<string, boolean | string>()
  const refusedHosts = new Set<string>()
  /** Datoteke koje su vec preuzete i odbijene: ista datoteka iza druge adrese registra ne preuzima se ponovno. */
  const rejectedFiles = new Map<string, FullTextFailure>()
  for (const location of locations) {
    // Ista provjera vrijedi za pocetnu adresu, svako preusmjeravanje, adresu iz citation_pdf_url i robots.txt.
    const guard = (hop: URL): void => {
      assertPublicUrl(hop)
      if (location.via === 'web' && (options.signedLink ? !isLinkAllowed(hop) : registerRefusal(hop) !== null || (options.clientWebPdf && !isClientPdfAllowed(hop)))) throw new SourceError('forbidden_url', 'Adresa nije dopuštena.')
    }
    let url: URL
    try { url = new URL(location.url); guard(url) } catch { attempts.push({ via: location.via, host: 'invalid', failure: 'forbidden_url' }); continue }
    const fail = (failure: FullTextFailure) => attempts.push({ via: location.via, host: url.hostname, failure })
    const left = () => (options.deadline === undefined ? Infinity : options.deadline - clock())
    if (left() <= 1000) { fail('deadline'); break }
    if (refusedHosts.has(url.hostname)) { fail('fetch_failed'); continue }
    // robots.txt se provjerava za SVAKI skok, i za odrediste preusmjeravanja (drugi put ili drugi host).
    // Svaki skok (i preusmjeravanje, i adresa iz citation_pdf_url) bilježi host na koji ide, da se odbijanje (403, 418, 429)
    // pripiše hostu koji je stvarno odbio, a host koji je već odbio ne dobiva novi zahtjev ni preko preusmjeravanja.
    const signedWeb = location.via === 'web' && options.signedLink === true
    let used: OpenLocation = location
    let respondingHost = url.hostname
    let lastHop = location.url
    let pdfError: unknown = null
    /** Odbijanje (403, 418, 429) pamti se za host koji je odbio; vraca je li greska odbijanje. */
    const noteRefusal = (error: unknown): boolean => {
      const { code, message } = error as SourceError
      const refused = code === 'rate_limited' || (code === 'http_error' && REFUSAL.test(message))
      if (refused) refusedHosts.add(respondingHost)
      return refused
    }
    const robotsGate = async (hop: URL) => {
      respondingHost = hop.hostname
      lastHop = hop.href
      const known = rejectedFiles.get(hop.href)
      if (known) throw new SourceError(REJECTED_BEFORE, known)
      if (refusedHosts.has(hop.hostname)) throw new SourceError('http_error', 'HTTP 403 (host je već odbio)')
      if (!(await robotsOk(hop, http, robotsCache, guard))) throw new SourceError('robots_disallowed', 'robots.txt ne dopušta dohvat.')
    }
    const get = (target: string, limit: number, accept = ACCEPT_PDF, timeoutMs = 30_000, headers?: Record<string, string>) => http.getBytes(target, { limiter: 'fulltext', perHost: true, ...(signedWeb ? { retry429: false, httpsOnly: true } : {}), maxBytes: limit, timeoutMs: () => Math.max(1, Math.min(timeoutMs, left())), guard, beforeHop: robotsGate, accept, headers })
    const getJson = async (target: string): Promise<unknown> => JSON.parse(new TextDecoder().decode((await get(target, MAX_HTML_BYTES, 'application/json', LANDING_TIMEOUT_MS)).bytes))
    const cellarPdf = async ({ url: work, language }: { url: string; language: string }): Promise<BytesResponse> => {
      try {
        return await get(work, maxBytes, 'application/pdf', undefined, { 'accept-language': language })
      } catch (error) {
        // Djelo s vise PDF-ova (za citanje i za tisak) vraca popis (HTTP 300) bez odredista: uzima se prva datoteka engleskog izdanja.
        if ((error as SourceError).code !== 'bad_redirect' || language !== 'en') throw error
        return get(`${work}.0001.01/DOC_1`, maxBytes, 'application/pdf')
      }
    }
    /** PDF zapisa DSpace preko javnog REST servisa istog hosta; zatvorena ili embargirana datoteka vraca 401 i ostaje zatvorena. */
    const dspacePdf = async (pageUrl: string): Promise<BytesResponse | null> => {
      const item = dspaceItem(pageUrl)
      if (!item) return null
      const api = `${item.origin}/server/api`
      try {
        const uuid = item.uuid ?? (await getJson(`${api}/pid/find?id=${encodeURIComponent(item.handle as string)}`) as { uuid?: unknown } | null)?.uuid
        if (typeof uuid !== 'string' || !/^[0-9a-f-]{36}$/i.test(uuid)) return null
        const file = dspacePdfUuid(await getJson(`${api}/core/items/${uuid}/bundles?embed=bitstreams`), maxBytes)
        if (!file) return null
        const got = await get(`${api}/core/bitstreams/${file}/content`, maxBytes)
        // Zapis zna drzati i rukopis i izdanje, a registar vidi samo zapis: verzija datoteke je nepoznata, pa stranice vrijede tek uz tiskane oznake.
        used = { ...location, version: null }
        return got
      } catch (error) {
        // Host nije DSpace 7 (nema servisa ili odgovor nije JSON): stranica ostaje bez PDF-a. Odbijanje i robots.txt se prijavljuju.
        if (error instanceof SyntaxError || ((error as SourceError).code === 'http_error' && /HTTP 404\b/.test((error as Error).message))) return null
        throw error
      }
    }
    try {
      if (location.format === 'jats') {
        const xml = await get(location.url, maxBytes, ACCEPT_XML)
        if (!/^(?:application|text)\/xml\b/.test(xml.contentType)) { fail('wrong_content_type'); continue }
        const refused = options.accept ? await options.accept({ bytes: xml.bytes, location, contentType: xml.contentType, finalUrl: xml.finalUrl }) : null
        if (refused) { fail(refused); continue }
        return { ok: true, bytes: xml.bytes, fileName: `${stableHash(candidate.doi ?? location.url).slice(0, 10)}.xml`, contentType: xml.contentType, location, retrievedAt: (options.now ?? new Date()).toISOString() }
      }
      let res: BytesResponse
      try {
        res = await get(location.url, maxBytes, ACCEPT_PDF, location.landing ? LANDING_TIMEOUT_MS : undefined)
      } catch (error) {
        const direct = location.landing && (error as SourceError).code === 'timeout' ? await dspacePdf(lastHop) : null
        if (!direct) throw error
        res = direct
      }
      const isHtml = res.contentType.startsWith('text/html') || res.contentType.startsWith('application/xhtml')
      const page = isHtml && signedWeb ? res : null
      if (isHtml) {
        try {
          // Stranica umjesto PDF-a: slijedi se samo meta oznaka citation_pdf_url (jedan skok), uz iste provjere i robots.txt.
          const next = res.bytes.byteLength <= MAX_HTML_BYTES ? pdfUrlFromHtml(new TextDecoder().decode(res.bytes), res.finalUrl) : null
          if (next && next !== location.url) {
            const target = new URL(next)
            if (signedWeb) target.protocol = 'https:'
            guard(target)
            res = await get(next, maxBytes)
          } else if (!next) {
            const cellar = cellarDocument(res.finalUrl)
            res = (cellar ? await cellarPdf(cellar) : await dspacePdf(res.finalUrl)) ?? res
          }
        } catch (error) {
          // PDF stranice nije dostupan (zabrana, robots.txt, veličina): sama stranica je već pročitana i može nositi cijeli tekst.
          if (!page) throw error
          noteRefusal(error)
          pdfError = error
          res = page
        }
      }
      const isPdfType = res.contentType.startsWith('application/pdf')
      const magic = new TextDecoder().decode(res.bytes.slice(0, 5)) === '%PDF-'
      const isPdf = magic && (isPdfType || res.contentType.startsWith('application/octet-stream'))
      /** Stranica pogotka kao izvor: razlog odbijanja, ili prihvaćen rezultat. */
      const readPage = async (got: BytesResponse): Promise<FullTextResult | FullTextFailure> => {
        const as: OpenLocation = { ...location, format: 'html', version: null }
        if (got.bytes.byteLength > MAX_PAGE_BYTES) return 'too_large'
        if (registerRefusal(new URL(got.finalUrl), 'html') !== null) return 'forbidden_url'
        const rejected = options.accept ? await options.accept({ bytes: got.bytes, location: as, contentType: got.contentType, finalUrl: got.finalUrl }) : 'wrong_content_type'
        return rejected ?? { ok: true, bytes: got.bytes, fileName: `${stableHash(got.finalUrl).slice(0, 10)}.html`, contentType: got.contentType, location: as, retrievedAt: (options.now ?? new Date()).toISOString() }
      }
      if (!isPdf && page) {
        const read = await readPage(page)
        if (typeof read !== 'string') return read
        // Stranica je samo zapis o radu: razlog je zašto se njezin PDF nije dao pročitati, kad ga je imala.
        if (read === 'incomplete' && pdfError) throw pdfError
        fail(read)
        continue
      }
      if (!isPdf) { fail('wrong_content_type'); continue }
      if (signedWeb && registerRefusal(new URL(res.finalUrl), 'pdf') !== null) { fail('forbidden_url'); continue }
      if (options.accept) {
        const rejected = await options.accept({ bytes: res.bytes, location: used, contentType: res.contentType, finalUrl: res.finalUrl })
        if (rejected) {
          rejectedFiles.set(res.finalUrl, rejected)
          const read = page ? await readPage(page) : rejected
          if (typeof read !== 'string') return read
          fail(rejected)
          continue
        }
      }
      const slug = stableHash(candidate.doi ?? location.url).slice(0, 10)
      return { ok: true, bytes: res.bytes, fileName: `${slug}.pdf`, contentType: res.contentType, location: used, retrievedAt: (options.now ?? new Date()).toISOString() }
    } catch (error) {
      const code = (error as SourceError).code
      if (code === REJECTED_BEFORE) { fail((error as Error).message as FullTextFailure); continue }
      const refused = noteRefusal(error)
      const message = (error as Error).message
      if ((code === 'http_error' && BOT_CHECK.test(message)) || ((refused || (code === 'http_error' && SIGN_IN.test(message))) && signedWeb)) { fail('needs_student'); continue }
      fail(code === 'too_large' || code === 'forbidden_url' || code === 'robots_disallowed' ? code : 'fetch_failed')
    }
  }
  return { ok: false, code: attempts[attempts.length - 1]?.failure ?? 'not_open_access', attempts }
}

export interface IngestedFullText {
  record: EvidenceSourceRecord
  location: OpenLocation
  retrievedAt: string
  /** listed: oznake stranica vrijede za navedeno izdanje; dropped: druga verzija rada, odlomci su bez paginacije. */
  pagination: Pagination
}
export type IngestFullTextResult = ({ ok: true } & IngestedFullText) | { ok: false; code: FullTextFailure | 'ingest_failed'; attempts: FullTextAttempt[]; message?: string }

/** Podaci o radu koji pomazu prosuditi vrijede li oznake stranica punog teksta (firstPage iz metapodataka). */
export type FullTextCandidate = Pick<SourceCandidate, 'doi' | 'oaPdfUrl' | 'title' | 'webPdfUrl'> & { /** OpenAlex ID djela bez DOI-ja (W i znamenke). */ openalexId?: string | null; type?: SourceCandidate['type']; firstPage?: string | null; /** Prezimena autora (provjera da PDF pripada djelu). */ authors?: readonly string[] }

/** Naslov stranice i traženo djelo su isto: naslov djela stoji u naslovu stranice, ili dijele gotovo sve riječi. */
function pageIsWork(page: PageText, title: string): boolean {
  const passages = page.titles.map((text) => ({ text })) as EvidenceSourceRecord['passages']
  return belongsToWork({ passages }, { title }) || page.titles.some((own) => titleAgreement(title, own) >= 0.8 && titleAgreement(own, title) >= 0.5)
}

/**
 * Zašto se web stranica ne uzima kao tekst izvora, ili null. Pripadnost se sudi SAMO po naslovu same stranice (title, og:title,
 * citation_title, h1): stranica koja djelo tek spominje, katalog ili vijest o njemu nije to djelo.
 */
function pageRefusal(page: PageText, candidate: FullTextCandidate): FullTextFailure | null {
  if (page.refusal) return page.refusal === 'paywall' ? 'not_open_access' : 'needs_student'
  if (!hasCheckableTitle(candidate.title) || !pageIsWork(page, candidate.title)) return 'wrong_work'
  // Stranica o knjizi nije knjiga (isto pravilo kao za PDF s web poveznice).
  if (candidate.type === 'book') return page.textChars < MIN_WEB_BOOK_CHARS ? 'incomplete' : null
  if (PAGE_IS_WORK.has(candidate.type ?? 'other') || (candidate.type === 'article' && !candidate.doi && !page.scholarly)) return page.textChars < MIN_PAGE_CHARS ? 'incomplete' : null
  // Zapis članka sa sažetkom i popisom literature nije puni tekst: broji se samo tekst koji nije bibliografija.
  const body = page.blocks.reduce((sum, block) => sum + (looksLikeReferences(block.text) ? 0 : block.text.length), 0)
  return body < MIN_FULLTEXT_CHARS ? 'incomplete' : null
}

/**
 * Dohvat + ekstrakcija odlomaka s tiskanim oznakama stranica (isti kod kao u pregledniku, lib/evidence).
 * Svaka otvorena kopija se ekstrahira i prosuduje: naslovnica ili prekratak tekst, nepročitljiv PDF ili prevelik izvor
 * ne zaustavljaju dohvat, nego se proba sljedeca kopija. Kopija koja nije izdavacka verzija (radna verzija, preprint,
 * prihvaceni rukopis) vrijedi kao tekst za tvrdnje, ali bez oznaka stranica (pagination: dropped).
 */
async function readOpenFullText(candidate: FullTextCandidate, options: FullTextOptions = {}): Promise<IngestFullTextResult> {
  const sourceId = `src_${stableHash(candidate.doi ?? candidate.openalexId ?? candidate.oaPdfUrl ?? candidate.webPdfUrl ?? candidate.title).slice(0, 10)}`
  const cached = (candidate.doi && localPaper(candidate.doi, options.env)) || desktopText(candidate.doi, candidate.oaPdfUrl, options.env)
  if (cached && (!candidate.title.trim() || titleAgreement(candidate.title, cached.title) >= 0.9)) {
    try {
      const record = ingestText(sourceId, 'library.txt', cached.title + '\n\n' + cached.body, options.now)
      if (isUsableFullText(record) && belongsToWork(record, { title:cached.title, families:[], doi:cached.doi })) {
        return {ok:true,record:withoutPagination(record),pagination:'dropped',retrievedAt:new Date(cached.updated*1000).toISOString(),
          location:{url:cached.url,via:'library',license:cached.license,oaStatus:null,version:null}}
      }
    } catch { /* prevelik ili nečitljiv zapis, nastavi uobičajenim putem */ }
  }
  let accepted: { record: EvidenceSourceRecord; pagination: Pagination } | null = null
  let hard: { message: string } | null = null
  // Identitet djela za provjeru PDF-a: naslov i autori kandidata, a bez naslova (ruta prima samo DOI) iz registra.
  let identity: { title: string | null; families: readonly string[] } = { title: candidate.title, families: candidate.authors ?? [] }
  // Potpisana poveznica nosi naslov bez autora; za djelo iz registra autori se dohvaćaju, jer provjera PDF-a ide i po potpisu autora.
  let identityLoaded = Boolean(candidate.title.trim()) && !(options.signedLink && !candidate.authors && (candidate.doi || candidate.openalexId))
  const accept: NonNullable<FullTextOptions['accept']> = async ({ bytes, location, contentType, finalUrl }) => {
    if (location.format === 'html') {
      const page = pageText(decodeHtml(bytes, contentType))
      const rejected = pageRefusal(page, candidate)
      if (rejected) return rejected
      try {
        accepted = { record: recordFromWebPage(sourceId, { url: finalUrl, title: page.titles[0] ?? null, blocks: page.blocks }, { now: options.now, maxTextChars: SERVER_MAX_TEXT_CHARS }), pagination: 'dropped' }
        return null
      } catch (error) { return error instanceof EvidenceIngestError && error.code === 'too_much_text' ? 'too_large' : 'incomplete' }
    }
    let extracted: PdfExtraction | null = null
    const jats = location.format === 'jats' ? jatsText(new TextDecoder().decode(bytes)) : null
    if (location.format === 'jats') {
      if (!jats || jats.bodyChars < MIN_FULLTEXT_CHARS) return 'incomplete'
      if (jats.text.length > SERVER_MAX_TEXT_CHARS) return 'too_large'
    } else {
      try {
        extracted = await withExtractionSlot(async () => {
          // Čekanje reda ne smije produljiti rok rute: ekstrakcija koja nije počela do roka više ne počinje.
          if (options.deadline !== undefined && (options.clock ?? Date.now)() > options.deadline) return null
          const parsed = await (options.extractPdf ?? extractPdfInWorker)(bytes)
          if (!("pages" in parsed)) return parsed
          const budget = options.deadline === undefined ? 155000 : options.deadline - (options.clock ?? Date.now)()
          return recoverScans(parsed, bytes, budget)
        })
        if (!extracted) return 'deadline'
      } catch {
        // Nit je pala, istekla ili prekoracila memoriju; pdfjs poruka se ne prosljeduje klijentu.
        return 'unreadable'
      }
    }
    if (extracted && 'tooManyPages' in extracted) { hard = { message: `PDF ima vise od ${EVIDENCE_LIMITS.maxPages} stranica.` }; return 'too_large' }
    if (extracted && 'tooMuchText' in extracted) { hard = { message: 'Izvor je preopsezan za automatski dohvat; preuzmi ga i dodaj rucno.' }; return 'too_large' }
    try {
      const record = !extracted ? ingestText(sourceId, 'x.xml', jats?.text ?? '', options.now) : recordFromPdfPages(sourceId, 'x.pdf', extracted as PdfPagesInput, { now: options.now, maxTextChars: SERVER_MAX_TEXT_CHARS })
      // Kratak PDF s nase poveznice moze biti cijeli dokument (letak, priopcenje tijela); clanak i rad ne mogu.
      const shortDocument = options.signedLink && location.via === 'web' && PAGE_IS_WORK.has(candidate.type ?? 'other') && record.textChars >= MIN_SHORT_PDF_CHARS
      if (!isUsableFullText(record) && !shortDocument) return 'incomplete'
      // Odlomci iz losog skena bili bi citirani s pokvarenim rijecima: kopija se odbija, pokusava se sljedeca.
      if (extracted && isNoisyOcr(record)) return 'unreadable'
      if (!identityLoaded) {
        identityLoaded = true
        const registryKey = candidate.doi ?? candidate.openalexId
        if (registryKey) {
          try {
            const found = await openalexWorkIdentity(options.http ?? createFullTextHttpClient(options.env ?? process.env), registryKey, options.env ?? process.env)
            identity = { title: found.title || identity.title, families: found.families }
          } catch { /* registar nedostupan: provjera se preskace */ }
        }
      }
      // Odlomci iz PDF-a drugog rada bili bi citirani kao ovaj rad: kopija se odbija, pokusava se sljedeca.
      // Web poveznicu nije potvrdio registar: bez naslova po kojem se pripadnost moze provjeriti tekst se ne prihvaca.
      if (location.via === 'web' && !hasCheckableTitle(identity.title ?? '')) return 'wrong_work'
      // Isto za dokument na domeni samog tijela: naslov iz pretrage je skraćen ("Smjernice radni odnosi"), a dokument je njegov.
      // Naslov izveden iz imena datoteke ne stoji u dokumentu; službeni dokument na toj potpisanoj adresi jest taj izvor.
      const byFile = options.signedLink === true && PAGE_IS_WORK.has(candidate.type ?? 'other') && isFileNameTitle(identity.title ?? '', candidate.webPdfUrl)
      const own = location.via === 'web' && (byFile || ((options.signedLink || isInstitutionUrl(candidate.webPdfUrl)) && titleOnFirstPage(record, identity.title ?? '')))
      if (!own && !belongsToWork(record, { title: identity.title, families: identity.families, doi: candidate.doi })) return 'wrong_work'
      // Web poveznica uz knjigu cesto vodi na silabus ili izvadak koji knjigu samo navodi: tekst krace duljine nije knjiga.
      if (location.via === 'web' && candidate.type === 'book' && record.textChars < MIN_WEB_BOOK_CHARS) return 'wrong_work'
      // Izvjesce, presuda ili smjernica s web stranice je sam izvor (nema drugog izdanja), pa njegove tiskane stranice vrijede; clanak ne.
      // PDF bez tiskanih oznaka zadrzava redni broj stranice s oznakom "fizicka" i provjerom (source-context.ts).
      const ownPages = location.via === 'web' && (record.pageKind === 'printed' || (options.signedLink && record.pageKind === 'physical')) && (candidate.type === 'report' || candidate.type === 'legal' || candidate.type === 'thesis')
      const pagination = !extracted ? 'dropped' : ownPages ? 'listed' : paginationOf(location.version, record, candidate.firstPage)
      accepted = { record: pagination === 'listed' ? record : withoutPagination(record), pagination }
      return null
    } catch (error) {
      if (error instanceof EvidenceIngestError && (error.code === 'empty' || error.code === 'unreadable')) return 'unreadable'
      hard = { message: error instanceof EvidenceIngestError ? error.message : '' }
      return 'too_large'
    }
  }
  const got = await fetchOpenFullText(candidate, { ...options, accept })
  if (got.ok === false) {
    if (hard) return { ok: false, code: 'ingest_failed', attempts: [], message: (hard as { message: string }).message || undefined }
    return { ok: false, code: got.code, attempts: got.attempts }
  }
  const done = accepted as { record: EvidenceSourceRecord; pagination: Pagination } | null
  if (!done) return { ok: false, code: 'ingest_failed', attempts: [] }
  return { ok: true, record: { ...done.record, fileName: got.fileName }, location: got.location, retrievedAt: got.retrievedAt, pagination: done.pagination }
}

export async function ingestOpenFullText(candidate: FullTextCandidate, options: FullTextOptions = {}): Promise<IngestFullTextResult> {
  const result = await readOpenFullText(candidate, options)
  return result.ok ? { ...result, record: proveRecord(result.record, candidate) } : result
}
