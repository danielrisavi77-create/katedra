/**
 * Potpis podrijetla poveznice (samo server): dokaz da je adresu našla naša pretraga, a ne da ju je klijent izmislio. Bez toga bi
 * dohvat s bilo kojeg hosta (odluka vlasnika 2026-12-22) pretvorio /api/sources/fetch u otvoreni proxy.
 *
 * Lanac ima dvije karike, jer pogoci web pretrage između dvije rute prolaze kroz klijent:
 *   1. `hit`: /api/chat (source_web_search) potpisuje pogodak čiju je poveznicu stvarno vratio alat web_search;
 *   2. `read`: /api/sources/discover provjerava taj potpis i tek tada potpisuje poveznicu kandidata za /api/sources/fetch.
 * Pogodak bez valjanog potpisa i dalje je kandidat kao i prije, ali njegova adresa ne dobiva dopuštenje za dohvat.
 *
 * Potpis (HMAC-SHA256) veže korisnika, projekt, adresu, naslov, vrstu, DOI, OpenAlex ID i rok. Ključ je izveden iz postojeće tajne
 * SUPABASE_SERVICE_ROLE_KEY vlastitom oznakom (kao verdict-token.ts); nova tajna nije potrebna. Bez nje nema potpisa i vrijedi
 * dosadašnje pravilo: samo službena tijela i Hrčak (web-pdf-policy.ts).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { proveSource } from './material-proof'
import { cleanDoi } from './normalize'
import { SOURCE_LINK_TOKEN, WEB_HIT_LIMITS, webUrl, webUrlKey, type WebHit, type WebSearchAnswer } from '../../manuscript/source-web'
import type { SourceCandidate } from './types'
import { isHrcakFile, isLinkAllowed } from './web-pdf-policy'

const KEY_LABEL = 'katedra/source-link/v1'
const PREFIX = 'kl1'
/** Pretraga i čitanje su u istom radnom danu; nakon toga student pretragu ponavlja. */
export const LINK_TOKEN_TTL_MS = 24 * 60 * 60 * 1000

export interface LinkBinding { userId: string; projectId: string }
export interface LinkSubject { url: string; title: string; type?: string | null; doi?: string | null; openalex?: string | null }
type Stage = 'hit' | 'read'

export function linkKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const secret = env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!secret || secret.startsWith('REPLACE_')) return null
  return createHmac('sha256', secret).update(KEY_LABEL).digest()
}

/** Naslov u obliku u kojem ga i zahtjev prima (razmaci, granica duljine). */
export const linkTitle = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, WEB_HIT_LIMITS.titleChars).trim()

function mac(key: Buffer, stage: Stage, binding: LinkBinding, subject: LinkSubject, expires: string): Buffer {
  return createHmac('sha256', key).update(JSON.stringify([PREFIX, stage, binding.userId, binding.projectId, subject.url, linkTitle(subject.title), subject.type ?? null, subject.doi ?? null, subject.openalex ?? null, expires])).digest()
}

export function signLink(key: Buffer, stage: Stage, binding: LinkBinding, subject: LinkSubject, now = Date.now()): string {
  const expires = (now + LINK_TOKEN_TTL_MS).toString(36)
  return `${PREFIX}.${expires}.${mac(key, stage, binding, subject, expires).toString('base64url')}`
}

export function verifyLink(key: Buffer | null, stage: Stage, binding: LinkBinding, subject: LinkSubject, token: string | undefined, now = Date.now()): boolean {
  if (!key || typeof token !== 'string' || !SOURCE_LINK_TOKEN.test(token)) return false
  const [, expires, given] = token.split('.')
  if (!(parseInt(expires, 36) > now)) return false
  const expected = mac(key, stage, binding, subject, expires)
  const bytes = Buffer.from(given, 'base64url')
  return bytes.length === expected.length && timingSafeEqual(bytes, expected)
}

/** Pogodak bez vrste, DOI-ja i ostalog što je prijedlog modela: potpisuje se samo ono što je alat vratio. */
const hitSubject = (hit: Pick<WebHit, 'url' | 'title'>): LinkSubject => ({ url: hit.url, title: hit.title })

/** Odgovor web pretrage s potpisanim pogocima; bez ključa nepromijenjen. */
export function signWebAnswer(answer: WebSearchAnswer, binding: LinkBinding, key: Buffer | null = linkKey(), now = Date.now()): WebSearchAnswer {
  if (!key) return answer
  return { ...answer, hits: answer.hits.map((hit) => ({ ...hit, token: signLink(key, 'hit', binding, hitSubject(hit), now) })) }
}

/** Ključevi (webUrlKey) poveznica pogodaka čiji je potpis valjan za ovog korisnika i projekt. */
export function provenHits(hits: readonly WebHit[], binding: LinkBinding, key: Buffer | null = linkKey(), now = Date.now()): Set<string> {
  return new Set(hits.flatMap((hit) => (verifyLink(key, 'hit', binding, hitSubject(hit), hit.token, now) ? webUrlKey(hit.url) ?? [] : [])))
}

/** http poveznica rezultata čita se preko https-a (isti host i put); ostalo je null. */
function readableUrl(raw: string): string | null {
  const href = webUrl(raw)
  return href ? href.replace(/^http:/, 'https:') : null
}

/**
 * Kandidat s potpisanom poveznicom za čitanje (`readLink`) kad mu je poveznica iz dokazanog pogotka i politika je ne brani. PDF
 * članka u Hrčku čita se izravno (adresa datoteke), ostalo sa stranice pogotka. Interno polje `webPageUrl` ne ide klijentu.
 */
export function withReadLink<T extends SourceCandidate>(candidate: T, proven: ReadonlySet<string>, binding: LinkBinding, key: Buffer | null = linkKey(), now = Date.now()): T {
  const { webPageUrl, ...rest } = candidate
  const out = rest as T
  const pageKey = webPageUrl ? webUrlKey(webPageUrl) : null
  if (!key) return out
  // A web hit supplied by a client is not registry evidence.
  if (!webPageUrl || !pageKey || !proven.has(pageKey)) {
    return candidate.provider.some((p) => p !== 'web' && p !== 'web-landing') ? proveSource(out) : out
  }
  const url = isHrcakFile(candidate.webPdfUrl ?? null) ? candidate.webPdfUrl as string : readableUrl(webPageUrl)
  if (!url || !isLinkAllowed(url)) return out
  const openalex = !candidate.doi ? /^openalex:(W[1-9]\d{0,14})$/.exec(candidate.id)?.[1] ?? null : null
  const subject: LinkSubject = { url, title: candidate.title, type: candidate.type, doi: cleanDoi(candidate.doi), openalex }
  return proveSource({ ...out, readLink: { url, token: signLink(key, 'read', binding, subject, now), ...(openalex ? { openalex } : {}) } })
}
