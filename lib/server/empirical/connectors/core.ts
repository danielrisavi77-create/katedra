/**
 * Zajednička jezgra statističkih konektora (WP-C1, docs/product/EMPIRIJSKI_MODUL.md, E2 i odjeljak 6.2).
 *
 * Svaki dohvat ide istim putem:
 * 1. zastavica KATEDRA_EMPIRICAL_MODULE i kontakt KATEDRA_CONTACT_EMAIL (bez kontakta nema automatskog dohvata);
 * 2. registar politika izvora za početni URL, i to za točno izvor konektora (URL drugog izvora je odbijen);
 * 3. HTTP klijent iz lib/server/sources/http.ts s vezom samo na javne adrese (safe-fetch), `guard` je
 *    `sourceAccessGuard` iz registra na SVAKOM skoku, i nakon preusmjeravanja, a robots.txt se provjerava
 *    za svaki skok (`beforeHop`);
 * 4. razmak zahtjeva po izvoru je `minIntervalMs` važećeg retka (zajednički za proces);
 * 5. zapis podrijetla samo za odgovor 200 s nepraznim tijelom i dopuštenom vrstom sadržaja. Izazov
 *    zaštite od botova (WAF, CAPTCHA) se nikad ne rješava: to je `fetch_failed` u dnevniku.
 *
 * Dnevnik nosi samo strukturirane metapodatke (izvor, kod skupa, razlog, kod greške, status, host),
 * nikad URL s upitom ni sadržaj odgovora.
 */
import {
  createProvenanceRecord,
  type ProvenanceRecord,
  type ProvenanceRobotsState,
} from '../../../empirical/provenance'
import {
  contentTypeAllowed,
  evaluateSourceAccess,
  hostInPolicy,
  sourceAccessGuard,
  SourceAccessRefusedError,
  type SourceAccessDecision,
  type SourceAccessMode,
  type SourcePolicyId,
  type SourcePolicyRow,
  type SourceRegister,
} from '../../../empirical/source-policy'
import type { DatasetMetadata, DatasetSearchHit, TidyDataset, TidyDatasetQuery, TidyObservation } from '../../../empirical/types'
import { createHttpClient, type HttpClient, type ThrottleState } from '../../sources/http'
import { robotsAllows } from '../../sources/robots'
import { createGuardedFetch } from '../../sources/safe-fetch'
import { SourceError } from '../../sources/types'

export type ConnectorOperation = 'search' | 'metadata' | 'series'

/**
 * Razlog pada u dnevniku prikupljanja (E2): `not_in_policy` (registar odbija, i za preusmjeravanje),
 * `robots_disallowed`, `fetch_failed` (mreža, status, prazno tijelo, WAF, vrsta sadržaja, neparsiran
 * odgovor) te preduvjeti `module_disabled` i `contact_missing`, zbog kojih se ništa ne dohvaća.
 */
export type CollectionFailureReason = 'module_disabled' | 'contact_missing' | 'not_in_policy' | 'robots_disallowed' | 'fetch_failed'

export interface CollectionLogEntry {
  at: string
  sourcePolicyId: SourcePolicyId
  operation: ConnectorOperation
  datasetCode: string | null
  reason: CollectionFailureReason
  /** Pobliži kod: razlog registra, kod HTTP klijenta ili provjere odgovora (npr. "waf_challenge"). */
  code: string
  httpStatus: number | null
  /** Samo host, bez putanje i upita. */
  host: string | null
  /** true kad je odbijen skok nakon preusmjeravanja. */
  redirected: boolean
}

/** Sirovi bajtovi odgovora za studentov lokalni spremnik (arhivska kopija, E2); server ih ne sprema. */
export interface ArchivedResponse {
  itemId: string
  contentType: string
  bytes: Uint8Array
}

export type ConnectorResult<T> =
  | { ok: true; value: T; provenance: ProvenanceRecord[]; log: CollectionLogEntry[]; archives: ArchivedResponse[] }
  | { ok: false; provenance: ProvenanceRecord[]; log: CollectionLogEntry[]; archives: ArchivedResponse[] }

export interface ConnectorContext {
  /** Način dohvata po registru; zadano API (statistički izvori), stranica s tekstom je 'html'. */
  mode?: SourceAccessMode
  env?: Record<string, string | undefined>
  /** Zadano createGuardedFetch() (veza samo na javne adrese). Testovi daju snimljene odgovore. */
  fetchImpl?: typeof fetch
  register?: SourceRegister
  /** Dan za važeći redak registra (YYYY-MM-DD); zadano danas. */
  asOf?: string
  /** Vrijeme preuzimanja u zapisu podrijetla. */
  now?: () => Date
  /** Za razmak zahtjeva (testovi bez čekanja). */
  sleep?: (ms: number) => Promise<void>
  clock?: () => number
  /** Zadano zajedničko stanje procesa iz http.ts, pa razmak vrijedi za sve istodobne zahtjeve. */
  throttleState?: ThrottleState
  timeoutMs?: number
  /** Predmemorija robots.txt po originu za jedan tijek prikupljanja. */
  robotsCache?: Map<string, RobotsEntry>
  /** Predmemorija kataloga za pretragu; zadano zajednička za proces (CATALOGUE_TTL_MS). */
  catalogueCache?: Map<string, CachedCatalogue>
}

export interface RobotsEntry { state: ProvenanceRobotsState; text: string }

export interface RegisteredFetchOptions {
  operation: ConnectorOperation
  datasetCode: string | null
  accept: string
  maxBytes: number
  /** Rok za cijeli zahtjev uključujući tijelo; zadano iz konteksta ili http.ts (12 s). */
  timeoutMs?: number
}

export type RegisteredFetchOutcome =
  | { ok: true; bytes: Uint8Array; contentType: string; finalUrl: string; policy: SourcePolicyRow; provenance: ProvenanceRecord }
  | { ok: false; log: CollectionLogEntry }

/** Greška zahtjeva (pogrešan kod skupa, dimenzije ili razdoblja); baca se prije bilo kakvog dohvata. */
export class EmpiricalRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmpiricalRequestError'
  }
}

const CONTACT = /^[^\s@<>()";,]+@[^\s@<>()";,]+\.[^\s@<>()";,]+$/

/** Kontakt iz KATEDRA_CONTACT_EMAIL ili null; bez njega se ništa ne dohvaća automatski. */
export function contactEmail(env: Record<string, string | undefined>): string | null {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim() ?? ''
  return CONTACT.test(email) ? email : null
}

/** User-Agent empirijskih konektora: "Katedra/1.0 (+mailto:kontakt)". */
export function empiricalUserAgent(email: string): string {
  return `Katedra/1.0 (+mailto:${email})`
}

export function limiterKey(id: SourcePolicyId): string {
  return `empirical:${id}`
}

function hostOf(raw: string): string | null {
  try { return new URL(raw).hostname.toLowerCase() } catch { return null }
}

function httpStatusOf(error: unknown): number | null {
  const match = /HTTP (\d{3})/.exec((error as Error)?.message ?? '')
  return match ? Number(match[1]) : null
}

/** Zaglavlja kojima zaštita od botova najavljuje izazov (AWS WAF, Cloudflare). Izazov se nikad ne rješava. */
export function isBotChallenge(status: number, headers: Headers | null): boolean {
  if (headers?.has('x-amzn-waf-action') || headers?.has('cf-mitigated') || headers?.get('cf-chl-bypass')) return true
  // AWS WAF izazov stiže kao 202 s praznim tijelom; 202 nikad nije cijeli sadržaj statističkog API-ja.
  return status === 202
}

function baseContentType(value: string | null): string {
  return (value ?? '').split(';')[0].trim().toLowerCase()
}

interface RecordedResponse { status: number; headers: Headers }

/** Omotač fetcha koji pamti status i zaglavlja svakog odgovora (klijent ih ne vraća). */
function recordingFetch(inner: typeof fetch): { fetch: typeof fetch; byUrl: Map<string, RecordedResponse>; last: () => RecordedResponse | null } {
  const byUrl = new Map<string, RecordedResponse>()
  let last: RecordedResponse | null = null
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await inner(input, init)
    last = { status: response.status, headers: response.headers }
    byUrl.set(String(input), last)
    return response
  }) as typeof fetch
  return { fetch: wrapped, byUrl, last: () => last }
}

function evaluateOptions(ctx: ConnectorContext, env: Record<string, string | undefined>) {
  return { mode: ctx.mode ?? ('api' as const), env, register: ctx.register, asOf: ctx.asOf }
}

type Preflight =
  | { ok: true; email: string; policy: SourcePolicyRow }
  | { ok: false; reason: CollectionFailureReason; code: string }

/**
 * Provjere bez mreže prije svakog dohvata (i prije odgovora iz predmemorije kataloga): zastavica, registar
 * za točno izvor konektora i kontakt.
 */
export function preflight(sourcePolicyId: SourcePolicyId, rawUrl: string, ctx: ConnectorContext = {}): Preflight {
  const env = ctx.env ?? process.env
  const initial = evaluateSourceAccess(rawUrl, evaluateOptions(ctx, env))
  if (initial.allowed !== true) {
    const refused = initial as Extract<SourceAccessDecision, { allowed: false }>
    return refused.reason === 'module_disabled' ? { ok: false, reason: 'module_disabled', code: 'module_disabled' } : { ok: false, reason: 'not_in_policy', code: refused.reason }
  }
  if (initial.sourcePolicyId !== sourcePolicyId) return { ok: false, reason: 'not_in_policy', code: 'other_source' }
  const email = contactEmail(env)
  if (!email) return { ok: false, reason: 'contact_missing', code: 'contact_missing' }
  return { ok: true, email, policy: initial.policy }
}

/**
 * Dohvat jednog URL-a izvora iz registra s podrijetlom. Ne baca: svaki pad je redak dnevnika.
 * `sourcePolicyId` je izvor konektora; URL (i svaki skok) mora pripadati baš tom izvoru.
 */
export async function fetchRegistered(sourcePolicyId: SourcePolicyId, rawUrl: string, options: RegisteredFetchOptions, ctx: ConnectorContext = {}): Promise<RegisteredFetchOutcome> {
  const env = ctx.env ?? process.env
  const now = ctx.now ?? (() => new Date())
  const fail = (reason: CollectionFailureReason, code: string, extra: { httpStatus?: number | null; host?: string | null; redirected?: boolean } = {}): RegisteredFetchOutcome => ({
    ok: false,
    log: {
      at: now().toISOString(),
      sourcePolicyId,
      operation: options.operation,
      datasetCode: options.datasetCode,
      reason,
      code,
      httpStatus: extra.httpStatus ?? null,
      host: extra.host === undefined ? hostOf(rawUrl) : extra.host,
      redirected: extra.redirected ?? false,
    },
  })

  const pre = preflight(sourcePolicyId, rawUrl, ctx)
  if (pre.ok !== true) {
    const refused = pre as Extract<Preflight, { ok: false }>
    return fail(refused.reason, refused.code)
  }
  const { email, policy: row } = pre
  const userAgent = empiricalUserAgent(email)
  const limiter = limiterKey(sourcePolicyId)

  const recorder = recordingFetch(ctx.fetchImpl ?? createGuardedFetch())
  const http: HttpClient = createHttpClient({
    fetchImpl: recorder.fetch,
    env,
    intervals: { [limiter]: row.access.minIntervalMs },
    sleep: ctx.sleep,
    now: ctx.clock,
    timeoutMs: ctx.timeoutMs,
    throttleState: ctx.throttleState,
  })

  // Svaki skok: registar (sourceAccessGuard) i isti izvor kao konektor.
  const policyGuard = sourceAccessGuard(evaluateOptions(ctx, env))
  const guard = (url: URL) => {
    policyGuard(url)
    const decision = evaluateSourceAccess(url.toString(), evaluateOptions(ctx, env))
    if (decision.allowed === true && decision.sourcePolicyId !== sourcePolicyId) {
      throw new SourceAccessRefusedError({ allowed: false, reason: 'not_in_policy', sourcePolicyId: decision.sourcePolicyId, detail: 'Preusmjeravanje vodi na drugi izvor iz registra.' })
    }
  }

  // robots.txt za svaki skok; datoteka se dohvaća samo s hosta retka i samo kao /robots.txt.
  const robotsCache = ctx.robotsCache ?? new Map<string, RobotsEntry>()
  const robotsStateByUrl = new Map<string, ProvenanceRobotsState>()
  // Usporedba cijelog href-a: odbija http, port, korisničke podatke, upit i fragment jednom provjerom.
  const robotsGuard = (url: URL) => {
    if (url.href !== `https://${url.hostname}/robots.txt` || !hostInPolicy(row, url.hostname)) {
      throw new SourceError('robots_unavailable', 'robots.txt preusmjerava izvan izvora.')
    }
  }
  const beforeHop = async (hop: URL) => {
    let entry = robotsCache.get(hop.origin)
    if (!entry) {
      try {
        const text = await http.getText(`${hop.origin}/robots.txt`, { limiter, maxBytes: 512 * 1024, guard: robotsGuard, headers: { 'user-agent': userAgent }, accept: 'text/plain' })
        // Pravila vrijede samo iz pravog odgovora: 200, bez izazova zaštite od botova, text/plain. Izazov
        // (AWS WAF 202, Cloudflare cf-mitigated) ili HTML stranica nemaju pravila, pa bi prazan ili HTML
        // "robots.txt" tiho dopustio sve.
        const answered = recorder.last()
        if (!answered || answered.status !== 200 || isBotChallenge(answered.status, answered.headers) || baseContentType(answered.headers.get('content-type')) !== 'text/plain') {
          throw new SourceError('robots_unavailable', 'robots.txt nije valjan odgovor.')
        }
        entry = { state: 'allowed', text }
      } catch (error) {
        const status = httpStatusOf(error)
        // 404 i 410: nema pravila. Sve drugo: ne znamo, pa ne dohvaćamo (zatvoreno pri kvaru).
        if ((error as SourceError)?.code === 'http_error' && (status === 404 || status === 410) && !isBotChallenge(status ?? 0, recorder.last()?.headers ?? null)) entry = { state: 'not_found', text: '' }
        else throw new SourceError('robots_unavailable', 'robots.txt nije dostupan.')
      }
      robotsCache.set(hop.origin, entry)
    }
    if (!robotsAllows(entry.text, hop.pathname + hop.search, 'katedra')) throw new SourceError('robots_disallowed', 'robots.txt ne dopušta dohvat.')
    robotsStateByUrl.set(hop.toString(), entry.state)
  }

  let got: { bytes: Uint8Array; contentType: string; finalUrl: string }
  try {
    got = await http.getBytes(new URL(rawUrl).toString(), { limiter, maxBytes: options.maxBytes, timeoutMs: options.timeoutMs, guard, beforeHop, accept: options.accept, headers: { 'user-agent': userAgent } })
  } catch (error) {
    if (error instanceof SourceAccessRefusedError) return fail('not_in_policy', error.decision.reason, { redirected: true, host: null })
    const code = error instanceof SourceError ? error.code : 'unexpected'
    if (code === 'robots_disallowed') return fail('robots_disallowed', code)
    const last = recorder.last()
    if (last && isBotChallenge(last.status, last.headers)) return fail('fetch_failed', 'waf_challenge', { httpStatus: last.status })
    return fail('fetch_failed', code, { httpStatus: httpStatusOf(error) })
  }

  const finalHost = hostOf(got.finalUrl)
  const recorded = recorder.byUrl.get(got.finalUrl) ?? null
  const status = recorded?.status ?? 0
  if (isBotChallenge(status, recorded?.headers ?? null)) return fail('fetch_failed', 'waf_challenge', { httpStatus: status, host: finalHost })
  if (status !== 200) return fail('fetch_failed', 'non_200', { httpStatus: status, host: finalHost })
  if (got.bytes.byteLength === 0) return fail('fetch_failed', 'empty_body', { httpStatus: status, host: finalHost })

  // Licenca stavke je iz retka zadnjeg skoka (isti izvor, provjereno u guardu).
  const finalDecision = evaluateSourceAccess(got.finalUrl, evaluateOptions(ctx, env))
  if (finalDecision.allowed !== true || finalDecision.sourcePolicyId !== sourcePolicyId) return fail('not_in_policy', 'final_url', { host: finalHost, redirected: true })
  const policy = finalDecision.policy
  if (!contentTypeAllowed(policy, got.contentType)) return fail('fetch_failed', 'wrong_content_type', { httpStatus: status, host: finalHost })
  const robots = robotsStateByUrl.get(got.finalUrl)
  if (!robots) return fail('fetch_failed', 'robots_unknown', { httpStatus: status, host: finalHost })

  try {
    const provenance = await createProvenanceRecord({
      policy,
      url: got.finalUrl,
      retrievedAt: now(),
      httpStatus: status,
      contentType: got.contentType,
      body: got.bytes,
      archive: null,
      robots,
    })
    return { ok: true, bytes: got.bytes, contentType: got.contentType, finalUrl: got.finalUrl, policy, provenance }
  } catch {
    return fail('fetch_failed', 'provenance_rejected', { httpStatus: status, host: finalHost })
  }
}

/** Neparsiran ili neočekivan odgovor: redak dnevnika, a zapis podrijetla se odbacuje. */
export function unparseable(sourcePolicyId: SourcePolicyId, operation: ConnectorOperation, datasetCode: string | null, code: string, host: string | null, now: () => Date = () => new Date()): CollectionLogEntry {
  return { at: now().toISOString(), sourcePolicyId, operation, datasetCode, reason: 'fetch_failed', code, httpStatus: 200, host, redirected: false }
}

export function parseJson(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return undefined }
}

/** Hrvatski zapis datuma u navodu: "12. 12. 2026." (redni broj godine nosi točku). */
export function croatianDate(iso: string): string {
  const date = new Date(iso)
  return `${date.getUTCDate()}. ${date.getUTCMonth() + 1}. ${date.getUTCFullYear()}.`
}

/**
 * Navod iz predloška retka registra: `{dataset}` je kod skupa, `{date}` dan preuzimanja. Kad predložak
 * iza datuma ima točku kraja rečenice, ona se ne udvostručuje.
 */
export function citationFor(policy: SourcePolicyRow, datasetCode: string, retrievedAt: string): string {
  const date = croatianDate(retrievedAt)
  return policy.attribution.replaceAll('{dataset}', datasetCode).replaceAll('{date}.', date).replaceAll('{date}', date)
}

// Kodovi koji ulaze u URL: slova, brojke i _ . - @ (SDMX id), bez ičega što mijenja putanju ili upit.
const CODE = /^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,79}$/
const VALUE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/
const PERIOD = /^\d{4}(?:-(?:Q[1-4]|S[12]|W\d{2}|\d{2}))?$/
export const MAX_VALUES_PER_DIMENSION = 60
/** Imena koja bi u običnom objektu promijenila prototip ili sakrila svojstvo. */
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export interface SeriesRequest {
  dataset: string
  /** Izričite dimenzije: kod dimenzije na popis kodova vrijednosti. Barem jedna dimenzija. */
  dimensions: Readonly<Record<string, readonly string[]>>
  timeFrom?: string | null
  timeTo?: string | null
}

export function assertDatasetCode(code: string): string {
  if (typeof code !== 'string' || !CODE.test(code)) throw new EmpiricalRequestError('Kod skupa smije imati samo slova, brojke i znakove _ . - @.')
  return code
}

/** Provjera zahtjeva serije; vraća normalizirani upit za tidy skup. */
export function normalizeSeriesRequest(request: SeriesRequest, required: readonly string[] = []): TidyDatasetQuery {
  assertDatasetCode(request.dataset)
  const entries = Object.entries(request.dimensions ?? {})
  if (!entries.length) throw new EmpiricalRequestError('Serija traži izričite dimenzije (barem jednu).')
  const dimensions: Record<string, readonly string[]> = {}
  for (const [key, values] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!CODE.test(key) || RESERVED_KEYS.has(key)) throw new EmpiricalRequestError(`Dimenzija "${key}" nije valjan kod.`)
    if (!Array.isArray(values) || !values.length) throw new EmpiricalRequestError(`Dimenzija "${key}" nema vrijednosti.`)
    if (values.length > MAX_VALUES_PER_DIMENSION) throw new EmpiricalRequestError(`Dimenzija "${key}" ima previše vrijednosti.`)
    for (const value of values) if (typeof value !== 'string' || !VALUE.test(value)) throw new EmpiricalRequestError(`Vrijednost dimenzije "${key}" nije valjan kod.`)
    dimensions[key] = [...new Set(values)]
  }
  for (const key of required) if (!dimensions[key]) throw new EmpiricalRequestError(`Serija traži izričitu dimenziju "${key}".`)
  const timeFrom = request.timeFrom ?? null
  const timeTo = request.timeTo ?? null
  for (const period of [timeFrom, timeTo]) if (period !== null && (typeof period !== 'string' || !PERIOD.test(period) || !periodRange(period))) throw new EmpiricalRequestError('Razdoblje mora biti oblika GGGG, GGGG-Qn, GGGG-Sn, GGGG-Wnn ili GGGG-MM.')
  if (timeFrom && timeTo && periodRange(timeFrom)![0] > periodRange(timeTo)![1]) throw new EmpiricalRequestError('Početak razdoblja je iza kraja.')
  return { dimensions, timeFrom, timeTo }
}

/**
 * Opažanja moraju odgovarati izričitom upitu: svaka tražena dimenzija (preslikana na polje opažanja)
 * ima samo tražene vrijednosti, a razdoblje je unutar granica. Inače izvor nije vratio ono što je
 * traženo i skup se ne koristi (`query_mismatch`).
 */
export function observationsMatchQuery(observations: readonly TidyObservation[], query: TidyDatasetQuery, field: (observation: TidyObservation, dimension: string) => string | null | undefined): boolean {
  const from = query.timeFrom ? periodRange(query.timeFrom) : null
  const to = query.timeTo ? periodRange(query.timeTo) : null
  if ((query.timeFrom && !from) || (query.timeTo && !to)) return false
  for (const observation of observations) {
    for (const [dimension, values] of Object.entries(query.dimensions)) {
      const actual = field(observation, dimension)
      if (actual === undefined || actual === null || !values.includes(actual)) return false
    }
    if (!from && !to) continue
    // Razdoblje opažanja mora cijelo biti unutar granica, u punoj granulaciji (2023-Q1 nije u 2023-Q3 do 2023-Q4).
    const period = typeof observation.time === 'string' ? periodRange(observation.time) : null
    if (!period) return false
    if (from && period[0] < from[0]) return false
    if (to && period[1] > to[1]) return false
  }
  return true
}

const DAY_MS = 86_400_000
const dayOf = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY_MS

/**
 * Razdoblje kao [prvi dan, zadnji dan] (dani od 1970.): godina, polugodište (S), tromjesečje (Q), mjesec
 * (GGGG-MM ili GGGGMmm), ISO tjedan (W) i dan. null za nepoznat ili nemoguć zapis.
 */
export function periodRange(raw: string): [number, number] | null {
  let m = /^(\d{4})$/.exec(raw)
  if (m) { const y = Number(m[1]); return [dayOf(y, 1, 1), dayOf(y + 1, 1, 1) - 1] }
  m = /^(\d{4})-?S([12])$/.exec(raw)
  if (m) { const y = Number(m[1]); const s = Number(m[2]); return [dayOf(y, 6 * s - 5, 1), dayOf(y, 6 * s + 1, 1) - 1] }
  m = /^(\d{4})-?Q([1-4])$/.exec(raw)
  if (m) { const y = Number(m[1]); const q = Number(m[2]); return [dayOf(y, 3 * q - 2, 1), dayOf(y, 3 * q + 1, 1) - 1] }
  m = /^(\d{4})-?M?(0[1-9]|1[0-2])$/.exec(raw)
  if (m) { const y = Number(m[1]); const mo = Number(m[2]); return [dayOf(y, mo, 1), dayOf(y, mo + 1, 1) - 1] }
  m = /^(\d{4})-?W(\d{2})$/.exec(raw)
  if (m) {
    const y = Number(m[1])
    const w = Number(m[2])
    // ISO 8601: 1. tjedan sadrži 4. siječnja; tjedan počinje ponedjeljkom.
    const jan4 = dayOf(y, 1, 4)
    const weekday = (new Date(jan4 * DAY_MS).getUTCDay() + 6) % 7
    const start = jan4 - weekday + (w - 1) * 7
    const weeksInYear = (() => { const dec28 = dayOf(y, 12, 28); const wd = (new Date(dec28 * DAY_MS).getUTCDay() + 6) % 7; return Math.round((dec28 - wd - (jan4 - weekday)) / 7) + 1 })()
    return w >= 1 && w <= weeksInYear ? [start, start + 6] : null
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3])
    const day = dayOf(y, mo, d)
    const back = new Date(day * DAY_MS)
    return back.getUTCFullYear() === y && back.getUTCMonth() + 1 === mo && back.getUTCDate() === d ? [day, day] : null
  }
  return null
}

export function buildTidyDataset(input: {
  policy: SourcePolicyRow
  datasetCode: string
  title: string
  query: TidyDatasetQuery
  dimensionLabels: Record<string, string>
  observations: TidyObservation[]
  provenance: readonly ProvenanceRecord[]
  notes?: string[]
}): TidyDataset {
  const retrievedAt = input.provenance.map((p) => p.retrievedAt).sort().at(-1) ?? new Date(0).toISOString()
  return {
    schemaVersion: 1,
    sourcePolicyId: input.policy.id,
    datasetCode: input.datasetCode,
    title: input.title,
    query: input.query,
    dimensionLabels: input.dimensionLabels,
    observations: input.observations,
    citation: citationFor(input.policy, input.datasetCode, retrievedAt),
    licence: input.policy.licence,
    conditions: [...input.policy.conditions],
    policyVerifiedAt: input.policy.verifiedAt,
    retrievedAt,
    provenanceItemIds: input.provenance.map((p) => p.itemId),
    notes: input.notes ?? [],
  }
}

export interface JsonResponse {
  data: unknown
  provenance: ProvenanceRecord
  policy: SourcePolicyRow
  bytes: Uint8Array
  contentType: string
  finalUrl: string
}

export interface CatalogueEntry { code: string; title: string; updated: string | null }
export interface CachedCatalogue { at: number; entries: CatalogueEntry[]; provenance: ProvenanceRecord }
/** Katalozi se mijenjaju najviše dnevno; Eurostatov ima oko 20 MB, pa se ne dohvaća za svaku pretragu. */
export const CATALOGUE_TTL_MS = 6 * 60 * 60 * 1000
const SHARED_CATALOGUES = new Map<string, CachedCatalogue>()

/** Pogoci pretrage iz kataloga: sve riječi upita u kodu ili nazivu, najviše MAX_SEARCH_HITS. */
export function searchCatalogue(sourcePolicyId: SourcePolicyId, entries: readonly CatalogueEntry[], query: string): DatasetSearchHit[] {
  const hits: DatasetSearchHit[] = []
  for (const entry of entries) {
    if (!matchesQuery(query, entry.code, entry.title)) continue
    hits.push({ sourcePolicyId, code: entry.code, title: entry.title, updated: entry.updated })
    if (hits.length >= MAX_SEARCH_HITS) break
  }
  return hits
}

/** Mali sakupljač rezultata za konektore: podrijetlo, dnevnik i arhive jednog poziva. */
export class Collection {
  readonly provenance: ProvenanceRecord[] = []
  readonly log: CollectionLogEntry[] = []
  readonly archives: ArchivedResponse[] = []
  readonly ctx: ConnectorContext
  constructor(readonly sourcePolicyId: SourcePolicyId, readonly operation: ConnectorOperation, readonly datasetCode: string | null, ctx: ConnectorContext) {
    // Jedna predmemorija robots.txt po pozivu konektora, pa se robots.txt ne dohvaća prije svakog zahtjeva.
    this.ctx = ctx.robotsCache ? ctx : { ...ctx, robotsCache: new Map() }
  }

  /**
   * Dohvat i parsiranje JSON-a. Podrijetlo se ne bilježi ovdje: konektor ga prihvaća (`accept`) tek kad
   * odgovor ima očekivani oblik, inače je odgovor `reject` u dnevniku.
   */
  async json(url: string, options: { accept?: string; maxBytes: number; timeoutMs?: number }): Promise<JsonResponse | null> {
    const outcome = await fetchRegistered(this.sourcePolicyId, url, { operation: this.operation, datasetCode: this.datasetCode, accept: options.accept ?? 'application/json', maxBytes: options.maxBytes, timeoutMs: options.timeoutMs }, this.ctx)
    if (outcome.ok !== true) { this.log.push((outcome as Extract<RegisteredFetchOutcome, { ok: false }>).log); return null }
    const data = parseJson(outcome.bytes)
    if (data === undefined) { this.reject('unparseable', outcome.finalUrl); return null }
    return { data, provenance: outcome.provenance, policy: outcome.policy, bytes: outcome.bytes, contentType: outcome.contentType, finalUrl: outcome.finalUrl }
  }

  /**
   * Katalog izvora za pretragu, iz predmemorije procesa do CATALOGUE_TTL_MS. Provjere bez mreže
   * (zastavica, registar, kontakt) vrijede i za odgovor iz predmemorije, a predmemorija vrijedi samo za
   * isti redak registra (`policyVerifiedAt`). Podrijetlo je zapis odgovora iz kojeg je katalog nastao.
   */
  async catalogue(url: string, options: { maxBytes: number; timeoutMs?: number }, extract: (data: unknown) => CatalogueEntry[] | null): Promise<CatalogueEntry[] | null> {
    const pre = preflight(this.sourcePolicyId, url, this.ctx)
    if (pre.ok !== true) {
      const refused = pre as Extract<Preflight, { ok: false }>
      this.log.push({ at: (this.ctx.now ?? (() => new Date()))().toISOString(), sourcePolicyId: this.sourcePolicyId, operation: this.operation, datasetCode: this.datasetCode, reason: refused.reason, code: refused.code, httpStatus: null, host: hostOf(url), redirected: false })
      return null
    }
    const cache = this.ctx.catalogueCache ?? SHARED_CATALOGUES
    const key = `${this.sourcePolicyId} ${url}`
    const nowMs = (this.ctx.clock ?? (() => Date.now()))()
    const hit = cache.get(key)
    if (hit && nowMs - hit.at >= 0 && nowMs - hit.at < CATALOGUE_TTL_MS && hit.provenance.policyVerifiedAt === pre.policy.verifiedAt) {
      if (!this.provenance.some((p) => p.itemId === hit.provenance.itemId)) this.provenance.push(hit.provenance)
      return hit.entries
    }
    const got = await this.json(url, options)
    if (!got) return null
    const entries = extract(got.data)
    if (!entries) { this.reject('unexpected_shape', got.finalUrl); return null }
    this.accept(got)
    cache.set(key, { at: nowMs, entries, provenance: got.provenance })
    return entries
  }

  /** Prihvaća odgovor kao stavku: podrijetlo i, za seriju, sirovi bajtovi za studentovu lokalnu kopiju. */
  accept(response: JsonResponse, options: { archive?: boolean } = {}): void {
    const { provenance } = response
    if (!this.provenance.some((p) => p.itemId === provenance.itemId)) this.provenance.push(provenance)
    if (options.archive && !this.archives.some((a) => a.itemId === provenance.itemId)) {
      this.archives.push({ itemId: provenance.itemId, contentType: response.contentType, bytes: response.bytes })
    }
  }

  reject(code: string, url: string | null): void {
    this.log.push(unparseable(this.sourcePolicyId, this.operation, this.datasetCode, code, url ? hostOf(url) : null, this.ctx.now))
  }

  done<T>(value: T): ConnectorResult<T> {
    return { ok: true, value, provenance: this.provenance, log: this.log, archives: this.archives }
  }

  fail<T>(): ConnectorResult<T> {
    return { ok: false, provenance: this.provenance, log: this.log, archives: this.archives }
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** Pretraga naslova i koda: sve riječi upita moraju se pojaviti (bez obzira na velika slova). */
export function matchesQuery(query: string, ...fields: Array<string | null>): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  const haystack = fields.filter(Boolean).join(' ').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

export const MAX_SEARCH_HITS = 50

export function assertSearchQuery(query: string): string {
  const trimmed = typeof query === 'string' ? query.trim() : ''
  if (trimmed.length < 2 || trimmed.length > 120) throw new EmpiricalRequestError('Upit pretrage mora imati 2 do 120 znakova.')
  return trimmed
}

/** Statistički konektor (WP-C1): pretraga, metapodaci i serija s izričitim dimenzijama. */
export interface StatisticalConnector {
  id: SourcePolicyId
  /** false: izvor nema potvrđen strojni pristup; svaki poziv je odbijanje u dnevniku. */
  automated: boolean
  search(query: string, ctx?: ConnectorContext): Promise<ConnectorResult<DatasetSearchHit[]>>
  metadata(code: string, ctx?: ConnectorContext): Promise<ConnectorResult<DatasetMetadata>>
  fetchSeries(request: SeriesRequest, ctx?: ConnectorContext): Promise<ConnectorResult<TidyDataset>>
}

/** Gornja granica broja opažanja u jednom skupu; veći upit se dijeli (dimenzije, razdoblje). */
export const MAX_OBSERVATIONS = 100_000
