/**
 * Web pretraga modelom (zadatak source_web_search kroz /api/chat): oblik pogotka i strogo citanje, zajedno za klijent
 * (korak izvora u autopilotu) i server (/api/chat salje samo provjerene pogotke, /api/sources/discover ih prima).
 * Ovdje nema uputa modelu (gradi ih lib/server/sources/web-search.ts) ni mreze. Poveznica pogotka uvijek je poveznica
 * iz stvarnih rezultata alata web_search (server odbacuje svaku drugu); ostala polja su prijedlog modela dok ih
 * registar (Crossref, OpenAlex, Hrčak OAI) ne potvrdi u /api/sources/discover.
 */
import { trimDoi } from '../academic/doi'

export const WEB_HIT_TYPES = ['clanak', 'knjiga', 'poglavlje', 'pravni_akt', 'ocjenski_rad', 'izvjestaj', 'ostalo'] as const
export type WebHitType = typeof WEB_HIT_TYPES[number]

export interface WebHit {
  /** Poveznica tocno kako ju je vratio alat web_search (ne kako ju je model prepisao). */
  url: string
  /** Naslov: modelov kad se slaze s naslovom rezultata pretrage, inace naslov rezultata pretrage. */
  title: string
  /** Modelov naslov kad se ne slaže s naslovom rezultata pretrage ("scispace - formally typeset"): samo za traženje zapisa u registru. */
  altTitle?: string
  authors: string[]
  year: number | null
  venue: string | null
  doi: string | null
  /** ISO 639-1 (hr, en, ...) ili null. */
  language: string | null
  type: WebHitType
  /** Zasto je model izvor smatrao relevantnim (podatak, ne presuda: presuduju filtar relevantnosti i probir). */
  why: string
  /** Potpis poslužitelja da je poveznicu vratio alat pretrage (lib/server/sources/source-link.ts); klijent ga samo prenosi. */
  token?: string
}

export interface WebSearchAnswer {
  hits: WebHit[]
  /** Broj prijedloga modela koje je server odbacio (poveznica nije iz rezultata pretrage, blokirana domena, neispravno). */
  rejected: number
  /** Broj stvarnih pretraga (naplaceno po pretrazi). */
  searches: number
  /** Upiti koje je model poslao alatu (zapis pretrage za metodologiju). */
  queries: string[]
}

export const WEB_HIT_LIMITS = { hits: 12, urlChars: 600, titleChars: 300, authors: 12, authorChars: 120, venueChars: 200, whyChars: 300, queries: 10, queryChars: 200 } as const

/** Oblik potpisa poveznice (source-link.ts): prefiks, rok, HMAC. Sadržaj provjerava samo server. */
export const SOURCE_LINK_TOKEN = /^kl1\.[0-9a-z]{6,12}\.[\w-]{43}$/

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
/** Tekstno polje: bez poveznica (jedina poveznica pogotka je `url` iz rezultata pretrage), sazeto i skraceno. */
export const cleanWebText = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')
const clean = cleanWebText

/** DOI u kanonskom obliku (malim slovima, bez prefiksa), ili null. */
export function webDoi(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(raw.trim())
  return match ? trimDoi(match[1]).toLowerCase() : null
}

/** Http(s) poveznica bez lozinke u adresi; null za sve ostalo. */
export function webUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > WEB_HIT_LIMITS.urlChars) return null
  let url: URL
  try { url = new URL(raw.trim()) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  // Samo ASCII domene bez punycodea (xn--): homograf (cirilicno "а" u "hrсak") inace izgleda kao poznata domena.
  // Akademski izvori (Hrčak, repozitoriji, NN, EUR-Lex, izdavaci) imaju ASCII domene.
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || url.hostname.split('.').some((label) => label.startsWith('xn--'))) return null
  return url.href
}

/**
 * Kljuc poveznice za usporedbu s rezultatima pretrage: bez sheme, "www.", fragmenta i zavrsne kose crte; domena
 * malim slovima, put i upit doslovno. Model smije prepisati http u https ili ispustiti zavrsnu kosu crtu, ali ne i
 * promijeniti put (drugi put je druga stranica).
 */
export function webUrlKey(raw: string): string | null {
  const href = webUrl(raw)
  if (!href) return null
  const url = new URL(href)
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const path = url.pathname.replace(/\/+$/, '')
  return `${host}${url.port ? `:${url.port}` : ''}${path}${url.search}`
}

/** Jedan pogodak iz nepouzdanog izvora (tijelo zahtjeva, odgovor rute): null kad oblik ne valja. */
export function readWebHit(raw: unknown, now: Date = new Date()): WebHit | null {
  if (!isObject(raw)) return null
  const url = webUrl(raw.url)
  const title = clean(raw.title, WEB_HIT_LIMITS.titleChars)
  if (!url || title.length < 3) return null
  const authors = (Array.isArray(raw.authors) ? raw.authors : []).map((a) => clean(a, WEB_HIT_LIMITS.authorChars)).filter(Boolean).slice(0, WEB_HIT_LIMITS.authors)
  const yearRaw = typeof raw.year === 'number' ? raw.year : typeof raw.year === 'string' ? Number(raw.year) : NaN
  const year = Number.isInteger(yearRaw) && yearRaw >= 1500 && yearRaw <= now.getUTCFullYear() + 1 ? yearRaw : null
  const language = typeof raw.language === 'string' && /^[a-z]{2}$/.test(raw.language.trim().toLowerCase()) ? raw.language.trim().toLowerCase() : null
  const type = (WEB_HIT_TYPES as readonly string[]).includes(raw.type as string) ? raw.type as WebHitType : 'ostalo'
  return {
    url, title, authors, year,
    venue: clean(raw.venue, WEB_HIT_LIMITS.venueChars) || null,
    doi: webDoi(raw.doi),
    language, type,
    why: clean(raw.why, WEB_HIT_LIMITS.whyChars),
    ...(clean(raw.altTitle, WEB_HIT_LIMITS.titleChars).length >= 12 ? { altTitle: clean(raw.altTitle, WEB_HIT_LIMITS.titleChars) } : {}),
    ...(typeof raw.token === 'string' && SOURCE_LINK_TOKEN.test(raw.token) ? { token: raw.token } : {}),
  }
}

/** Odgovor /api/chat za source_web_search (server ga vec provjerio; klijent ga ipak cita strogo). Neispravno je prazno. */
export function parseWebSearchAnswer(text: string): WebSearchAnswer {
  let raw: unknown
  try { raw = JSON.parse(text.trim()) } catch { return { hits: [], rejected: 0, searches: 0, queries: [] } }
  if (!isObject(raw)) return { hits: [], rejected: 0, searches: 0, queries: [] }
  const seen = new Set<string>()
  const hits: WebHit[] = []
  for (const entry of Array.isArray(raw.hits) ? raw.hits : []) {
    const hit = readWebHit(entry)
    const key = hit ? webUrlKey(hit.url) : null
    if (!hit || !key || seen.has(key)) continue
    seen.add(key)
    hits.push(hit)
    if (hits.length >= WEB_HIT_LIMITS.hits) break
  }
  const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
  const queries = (Array.isArray(raw.queries) ? raw.queries : []).map((q) => clean(q, WEB_HIT_LIMITS.queryChars)).filter(Boolean).slice(0, WEB_HIT_LIMITS.queries)
  return { hits, rejected: count(raw.rejected), searches: count(raw.searches), queries }
}

const plural = (n: number, one: string, few: string, many: string) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many)

export const WEB_SEARCH_FAILED_NOTE = 'Web pretraga izvora nije uspjela; izvori su traženi samo u registrima.'

/**
 * Korak web pretrage u autopilotu: jedan naplaćeni poziv (source_web_search kroz /api/chat). Pad nije kraj koraka izvora:
 * registri tada sami traže izvore (pričuvni put), a student vidi napomenu. Prekid (signal) se javlja pozivatelju.
 */
export async function searchWebForSources(
  search: (snapshot: { topic: string; researchQuestion?: string; concepts?: string[]; language?: string }) => Promise<string>,
  input: { topic: string; researchQuestion?: string; concepts?: readonly string[]; signal: AbortSignal },
): Promise<{ kind: 'ok'; answer: WebSearchAnswer; note: string } | { kind: 'aborted' }> {
  const concepts = [...new Set((input.concepts ?? []).map((c) => c.trim()).filter(Boolean))].slice(0, 16)
  try {
    const answer = parseWebSearchAnswer(await search({ topic: input.topic, ...(input.researchQuestion ? { researchQuestion: input.researchQuestion } : {}), ...(concepts.length ? { concepts } : {}), language: 'hr' }))
    if (input.signal.aborted) return { kind: 'aborted' }
    const note = answer.hits.length
      ? `Web pretraga: ${answer.hits.length} ${plural(answer.hits.length, 'pogodak', 'pogotka', 'pogodaka')} iz ${answer.searches} ${plural(answer.searches, 'pretrage', 'pretrage', 'pretraga')} (poveznice iz stvarnih rezultata).`
      : 'Web pretraga nije dala nijedan provjeren pogodak; izvori su traženi u registrima.'
    return { kind: 'ok', answer, note }
  } catch (error) {
    if (input.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return { kind: 'aborted' }
    return { kind: 'ok', answer: { hits: [], rejected: 0, searches: 0, queries: [] }, note: WEB_SEARCH_FAILED_NOTE }
  }
}
