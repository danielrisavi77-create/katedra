// Tanki HTTP klijent za konektore: timeout, ogranicenje velicine, uljudan User-Agent, razmak
// izmedu poziva po konektoru, rucno slijedenje preusmjeravanja uz provjeru svakog odredista.
import { SourceError } from './types'

export const DEFAULT_TIMEOUT_MS = 12_000
export const DEFAULT_MAX_JSON_BYTES = 2 * 1024 * 1024

export const CROSSREF_PUBLIC_INTERVAL_MS = 1100

/** Najmanji razmak izmedu poziva (ms) po kljucu ogranicenja. */
export const DEFAULT_INTERVALS: Record<string, number> = {
  openalex: 120, crossref: 400, semanticscholar: 1100, pubmed: 340, europepmc: 150,
  unpaywall: 120, core: 1000, doaj: 600, robots: 100, download: 300,
  // Hrčak OAI-PMH GetRecord za pogotke web pretrage (jedan zapis po zahtjevu, pristojno: najvise jedan u sekundi).
  hrcak: 1000,
  // Puni tekst (perHost): razmak izmedu dvaju zahtjeva ISTOM hostu; razliciti hostovi idu usporedno.
  fulltext: 1000,
}

/** Najviše istodobnih zahtjeva po registru: Crossref u javnom bazenu dopušta jedan (inače vraća 429), u uljudnom (s e-poštom) tri. */
export const crossrefParallel = (env: Record<string, string | undefined>): number => (env.KATEDRA_CONTACT_EMAIL?.trim() ? 3 : 1)

export interface HttpClientOptions {
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
  intervals?: Record<string, number>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  timeoutMs?: number
  /** Stanje razmaka po konektoru. Zadano je zajednicko za cijeli proces (svi zahtjevi, svi korisnici). */
  throttleState?: ThrottleState
}

/** Red cekanja i zadnji poziv po kljucu ogranicenja. */
export interface ThrottleState { tails: Map<string, Promise<void>>; lastAt: Map<string, number>; /** Zauzeti hostovi (perHost): kraj zadnjeg zahtjeva u redu. */ hosts?: Map<string, Promise<void>>; /** Zauzeta mjesta i cekaci po registru (crossrefParallel). */ slots?: Map<string, { busy: number; waiting: Array<() => void> }> }

export function createThrottleState(): ThrottleState { return { tails: new Map(), lastAt: new Map(), hosts: new Map() } }

// Zajednicko stanje: klijent se stvara po zahtjevu, a razmak prema registru (Semantic Scholar 1 rps bez kljuca,
// NCBI 3 rps po IP-u) mora vrijediti za sve istodobne zahtjeve iste instance, ne samo unutar jednog.
const SHARED_THROTTLE: ThrottleState = createThrottleState()

export interface RequestOptions {
  limiter?: string
  headers?: Record<string, string>
  maxBytes?: number
  /** Funkcija se racuna tek kad zahtjev dode na red (cekanje istog hosta ne smije produljiti rok). */
  timeoutMs?: number | (() => number)
  /** Provjera svakog odredista (i nakon preusmjeravanja); baca SourceError za zabranjeno. */
  guard?: (url: URL) => void
  /** Asinkrona provjera svakog skoka prije zahtjeva (npr. robots.txt odredista preusmjeravanja). */
  beforeHop?: (url: URL) => Promise<void>
  accept?: string
  /**
   * Zahtjevi istom hostu idu jedan po jedan s razmakom `limiter`, a razlicitim hostovima usporedno. Bez toga je `limiter` zajednicki
   * red za sve hostove.
   */
  perHost?: boolean
  /** true: svaki skok ide preko https-a; http adresa (i iz preusmjeravanja) se podize na https, nikad ne salje nesifrirano. */
  httpsOnly?: boolean
  /** false: 429 je kraj (stranica je rekla stani), bez ponovnog pokusaja koji je namijenjen registrima. */
  retry429?: boolean
}

export interface BytesResponse { bytes: Uint8Array; contentType: string; finalUrl: string }

export interface HttpClient {
  userAgent: string
  getJson<T = unknown>(url: string, options?: RequestOptions): Promise<T>
  getText(url: string, options?: RequestOptions): Promise<string>
  getBytes(url: string, options?: RequestOptions): Promise<BytesResponse>
}

export function buildUserAgent(env: Record<string, string | undefined>): string {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  return email ? `Katedra/1.0 (academic source discovery; mailto:${email})` : 'Katedra/1.0 (academic source discovery)'
}

const MAX_REDIRECTS = 4

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const env = options.env ?? process.env
  // Crossref: javni bazen (bez mailto-a) 1 zahtjev u sekundi i 1 istodobno; uljudni bazen (s mailto-om) 3 u sekundi i 3 istodobno.
  const intervals: Record<string, number> = { ...DEFAULT_INTERVALS, ...(env.KATEDRA_CONTACT_EMAIL?.trim() ? {} : { crossref: CROSSREF_PUBLIC_INTERVAL_MS }), ...options.intervals }
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = options.now ?? (() => Date.now())
  const userAgent = buildUserAgent(env)
  // Red cekanja po kljucu: pozivi istog konektora idu jedan za drugim s najmanjim razmakom.
  const state = options.throttleState ?? SHARED_THROTTLE
  const { tails, lastAt } = state
  const hosts = state.hosts ?? (state.hosts = new Map<string, Promise<void>>())

  const slots = state.slots ?? (state.slots = new Map())
  const parallel: Record<string, number> = { crossref: crossrefParallel(env) }
  /** Mjesto u registru s ogranicenim brojem istodobnih zahtjeva; vraca otpustanje. */
  async function holdSlot(limiter: string | undefined): Promise<() => void> {
    const max = limiter ? parallel[limiter] : undefined
    if (!limiter || !max) return () => {}
    const slot = slots.get(limiter) ?? { busy: 0, waiting: [] }
    slots.set(limiter, slot)
    if (slot.busy >= max) await new Promise<void>((resolve) => slot.waiting.push(resolve))
    else slot.busy += 1
    let released = false
    // Oslobodjeno mjesto ide izravno sljedecem cekacu, pa `busy` ostaje isti.
    return () => { if (released) return; released = true; const next = slot.waiting.shift(); if (next) next(); else slot.busy -= 1 }
  }

  function throttle(limiter: string | undefined, host?: string): Promise<void> {
    const gap = limiter ? intervals[limiter] ?? 0 : 0
    if (!limiter || gap <= 0) return Promise.resolve()
    const key = host ? `${limiter}:${host}` : limiter
    pruneHosts(now(), gap)
    const prev = tails.get(key) ?? Promise.resolve()
    const next = prev.then(async () => {
      const wait = (lastAt.get(key) ?? 0) + gap - now()
      if (wait > 0) await sleep(wait)
      lastAt.set(key, now())
    })
    tails.set(key, next.catch(() => undefined))
    return next
  }

  /** Mapa po hostu ne smije rasti bez granice: stari zapisi hostova koji ne cekaju se brisu. */
  function pruneHosts(at: number, gap: number): void {
    if (lastAt.size < 500) return
    for (const [key, last] of lastAt) if (key.includes(':') && at - last > gap && !hosts.has(key.slice(key.indexOf(':') + 1))) { lastAt.delete(key); tails.delete(key) }
  }

  /** Ceka da prethodni zahtjev istom hostu zavrsi (i procita tijelo); vraca otpustanje. */
  async function holdHost(host: string): Promise<() => void> {
    const prev = hosts.get(host) ?? Promise.resolve()
    let release = () => {}
    const mine = new Promise<void>((resolve) => { release = resolve })
    const tail = prev.then(() => mine)
    hosts.set(host, tail)
    await prev
    return () => { release(); if (hosts.get(host) === tail) hosts.delete(host) }
  }

  /** Odgovor i `finish` koji gasi brojac: timeout vrijedi i za citanje tijela, ne samo do zaglavlja. */
  async function request(url: string, opt: RequestOptions, binary: boolean): Promise<{ response: Response; finalUrl: string; finish(): void }> {
    let current = url
    let retried429 = false
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let parsed: URL
      try { parsed = new URL(current) } catch { throw new SourceError('bad_url', 'Neispravna adresa.') }
      if (opt.httpsOnly && parsed.protocol === 'http:') { parsed.protocol = 'https:'; current = parsed.href }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new SourceError('bad_url', 'Dopusteni su samo http i https.')
      opt.guard?.(parsed)
      await opt.beforeHop?.(parsed)
      const release = opt.perHost ? await holdHost(parsed.hostname) : await holdSlot(opt.limiter)
      await throttle(opt.limiter, opt.perHost ? parsed.hostname : undefined)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), (typeof opt.timeoutMs === 'function' ? opt.timeoutMs() : opt.timeoutMs) ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      let handedOver = false
      try {
        const response = await fetchImpl(current, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'user-agent': userAgent, accept: opt.accept ?? (binary ? 'application/pdf' : 'application/json'), ...opt.headers },
        })
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location')
          await response.body?.cancel().catch(() => undefined)
          if (!location) throw new SourceError('bad_redirect', 'Preusmjeravanje bez odredista.')
          current = new URL(location, current).toString()
          continue
        }
        if (response.status === 429 && !retried429 && opt.retry429 !== false) {
          // Jedan ponovni pokusaj nakon Retry-After (najvise 3 s): registri dijele ogranicenje po IP-u.
          retried429 = true
          const after = Number(response.headers.get('retry-after'))
          await response.body?.cancel().catch(() => undefined)
          await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 3000) : 1200)
          hop -= 1
          continue
        }
        if (!response.ok) throw new SourceError(response.status === 429 ? 'rate_limited' : 'http_error', `HTTP ${response.status}`)
        handedOver = true
        return { response, finalUrl: current, finish: () => { clearTimeout(timer); release() } }
      } catch (error) {
        if (error instanceof SourceError) throw error
        if ((error as { name?: string })?.name === 'AbortError') throw new SourceError('timeout', 'Isteklo vrijeme zahtjeva.')
        throw new SourceError('network', 'Mrezna greska.')
      } finally {
        if (!handedOver) { clearTimeout(timer); release() }
      }
    }
    throw new SourceError('too_many_redirects', 'Previse preusmjeravanja.')
  }

  async function readBody(got: { response: Response; finish(): void }, maxBytes: number): Promise<Uint8Array> {
    try {
      return await readCapped(got.response, maxBytes)
    } catch (error) {
      if (error instanceof SourceError) throw error
      if ((error as { name?: string })?.name === 'AbortError') throw new SourceError('timeout', 'Isteklo vrijeme zahtjeva.')
      throw new SourceError('network', 'Mrezna greska.')
    } finally {
      got.finish()
    }
  }

  async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) throw new SourceError('too_large', 'Odgovor je prevelik.')
    const body = response.body
    if (!body) {
      const buf = new Uint8Array(await response.arrayBuffer())
      if (buf.byteLength > maxBytes) throw new SourceError('too_large', 'Odgovor je prevelik.')
      return buf
    }
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) { await reader.cancel().catch(() => undefined); throw new SourceError('too_large', 'Odgovor je prevelik.') }
      chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength }
    return out
  }

  return {
    userAgent,
    async getText(url, opt = {}) {
      const got = await request(url, { accept: 'text/plain, application/xml, text/xml, */*', ...opt }, false)
      return new TextDecoder().decode(await readBody(got, opt.maxBytes ?? DEFAULT_MAX_JSON_BYTES))
    },
    async getJson<T>(url: string, opt: RequestOptions = {}) {
      const got = await request(url, opt, false)
      const text = new TextDecoder().decode(await readBody(got, opt.maxBytes ?? DEFAULT_MAX_JSON_BYTES))
      try { return JSON.parse(text) as T } catch { throw new SourceError('bad_json', 'Odgovor nije valjan JSON.') }
    },
    async getBytes(url, opt = {}) {
      const got = await request(url, opt, true)
      const bytes = await readBody(got, opt.maxBytes ?? DEFAULT_MAX_JSON_BYTES)
      return { bytes, contentType: (got.response.headers.get('content-type') ?? '').toLowerCase(), finalUrl: got.finalUrl }
    },
  }
}

/**
 * Isti klijent s krajnjim rokom: nijedan zahtjev ne traje dulje od `endsAt()`, racunano kad dodje na red. Zahtjev koji na red dodje
 * nakon roka odmah istjece, pa cekanje u redu sporog registra ne produljuje rutu.
 */
export function withHardDeadline(http: HttpClient, endsAt: () => number): HttpClient {
  const bound = (opt: RequestOptions = {}): RequestOptions => ({ ...opt, timeoutMs: () => Math.max(1, Math.min((typeof opt.timeoutMs === 'function' ? opt.timeoutMs() : opt.timeoutMs) ?? DEFAULT_TIMEOUT_MS, endsAt() - Date.now())) })
  return { userAgent: http.userAgent, getJson: (url, opt) => http.getJson(url, bound(opt)), getText: (url, opt) => http.getText(url, bound(opt)), getBytes: (url, opt) => http.getBytes(url, bound(opt)) }
}
