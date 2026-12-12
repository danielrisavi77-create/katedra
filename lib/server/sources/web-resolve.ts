// Pogoci web pretrage modelom (lib/server/sources/web-search.ts) u kandidate izvora. Registri su ovdje SEKUNDARNI
// izvor istine za metapodatke (odluka vlasnika 2026-12-12): sto je web pretraga nasla, registar potvrduje i dopunjuje
// (autori, godina, DOI, stranice, sazetak) deterministicki, bez modela:
//   1. Hrčak (hrcak.srce.hr/<id> ili /clanak/<id>): lokalni indeks, inace OAI-PMH GetRecord po identifikatoru
//      (robots.txt dopusta /oai; /pretraga se nikad ne dira). Poveznica je iz rezultata pretrage, pa je zapis autoritativan.
//   2. DOI (iz poveznice ili modelov): Crossref. Modelov DOI vrijedi samo kad se naslov zapisa slaze s naslovom pogotka
//      (model je DOI mogao izmisliti; poveznica iz rezultata pretrage je jedino sto je sigurno stvarno).
//   3. Naslov: OpenAlex pretraga, prihvaca se samo isti naslov (i godina +-1 kad su obje poznate).
//   4. Inace kandidat ostaje "pronaden web pretragom" s naslovom i poveznicom iz rezultata pretrage, a autori i godina
//      su modelov prijedlog uz vidljivu napomenu (provjeri na poveznici).
// Svaki kandidat zatim prolazi isti filtar relevantnosti, izuzece i probir kao kandidati registara (discover.ts).
import { crossrefLookupDoi } from './connectors/crossref'
import { hrcakCandidate, loadHrcakIndex, type HrcakIndex, type HrcakIndexRecord } from './connectors/hrcak'
import { openalexSearch } from './connectors/openalex'
import type { HttpClient } from './http'
import { baseCandidate, splitName } from './normalize'
import type { SourceCandidate, SourceType } from './types'
import { titleAgreement } from './web-search'
import { webUrlKey, type WebHit, type WebHitType } from '../../manuscript/source-web'
import { looksLikeChallenge, parseListRecords } from '../../../scripts/sources/hrcak-oai.mjs'

export const WEB_PROVIDER = 'web' as const
/** Napomena uz kandidata kojeg nijedan registar nije potvrdio (vidi je student; brise se kad ga registar potvrdi). */
export const WEB_UNVERIFIED_NOTE = 'Pronađeno web pretragom modela: autore i godinu nije potvrdio nijedan registar, provjeri ih na poveznici.'
export const HRCAK_OAI = 'https://hrcak.srce.hr/oai'
/** Najmanje slaganje naslova zapisa registra i pogotka (oba smjera) da modelov DOI ili pretraga po naslovu vrijede. */
export const RESOLVE_TITLE_MIN = 0.8

const TYPE: Readonly<Record<WebHitType, SourceType>> = {
  clanak: 'article', knjiga: 'book', poglavlje: 'chapter', pravni_akt: 'legal', ocjenski_rad: 'thesis', izvjestaj: 'report', ostalo: 'other',
}

export type ResolvedVia = 'hrcak' | 'doi' | 'openalex' | null
export interface ResolvedWebHit { hit: WebHit; candidate: SourceCandidate; via: ResolvedVia }

export interface WebResolveContext {
  http: HttpClient
  env: Record<string, string | undefined>
  now: Date
  /** Epoha (ms) nakon koje se ne zapocinju novi pozivi registrima; preostali pogoci ostaju nepotvrdeni. */
  deadlineAt?: number
  hrcakIndex?: (env: Record<string, string | undefined>) => HrcakIndex | null
}

/** Id clanka iz Hrčak poveznice (stari i novi oblik); null za PDF (/file/...) i sve ostalo. */
export function hrcakArticleId(url: string): string | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.hostname.toLowerCase().replace(/^www\./, '') !== 'hrcak.srce.hr') return null
  return /^\/(?:(?:en|hr)\/)?(?:clanak\/)?(\d{1,9})\/?$/.exec(parsed.pathname)?.[1] ?? null
}

/** DOI iz poveznice doi.org ili poveznice izdavaca s DOI-jem u putu. */
export function doiFromUrl(url: string): string | null {
  const match = /(?:^|\/)(10\.\d{4,9}\/[^\s?#]+)/i.exec(decodeURIComponent(url.replace(/^https?:\/\/[^/]+/i, '')))
  return match ? match[1].replace(/[.,;)\]]+$/, '').toLowerCase() : null
}

const agree = (a: string, b: string) => Math.min(titleAgreement(a, b), titleAgreement(b, a))

function fnv(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}

/** Kandidat samo iz pogotka (nepotvrdeno): naslov i poveznica iz rezultata pretrage, ostalo modelov prijedlog. */
export function unverifiedWebCandidate(hit: WebHit, now: Date): SourceCandidate {
  const key = webUrlKey(hit.url) ?? hit.url
  const host = key.split(/[/:?]/)[0].slice(0, 60)
  const c = baseCandidate(WEB_PROVIDER, `${host}:${fnv(key)}`, now, {
    title: hit.title,
    authors: hit.authors.map(splitName),
    year: hit.year,
    venue: hit.venue,
    type: TYPE[hit.type],
    url: hit.url,
    language: hit.language,
    peerReviewed: false,
  })
  // DOI ostaje izvan id-a i polja dok ga registar ne potvrdi: neprovjeren DOI ne smije spojiti dva razlicita rada.
  return { ...c, registryNote: WEB_UNVERIFIED_NOTE }
}

function confirmed(hit: WebHit, registry: SourceCandidate): SourceCandidate {
  const provider = [WEB_PROVIDER, ...registry.provider.filter((p) => p !== WEB_PROVIDER)] as SourceCandidate['provider']
  return { ...registry, url: registry.url ?? hit.url, provider }
}

async function hrcakRecord(id: string, ctx: WebResolveContext): Promise<HrcakIndexRecord | null> {
  const index = (ctx.hrcakIndex ?? loadHrcakIndex)(ctx.env)
  const local = index?.prepared.find((p) => p.record.id === id)?.record
  if (local) return local
  const params = new URLSearchParams({ verb: 'GetRecord', metadataPrefix: 'oai_dc', identifier: `oai:hrcak.srce.hr:${id}` })
  const xml = await ctx.http.getText(`${HRCAK_OAI}?${params}`, { limiter: 'hrcak', accept: 'application/xml, text/xml' })
  if (looksLikeChallenge(xml)) return null
  const page = parseListRecords(xml)
  return (page.records[0] as HrcakIndexRecord | undefined) ?? null
}

const late = (ctx: WebResolveContext) => ctx.deadlineAt !== undefined && Date.now() > ctx.deadlineAt

/** Jedan pogodak: registar ako ga potvrdi, inace nepotvrdeni kandidat. Kvar registra nikad ne baca. */
export async function resolveWebHit(hit: WebHit, ctx: WebResolveContext): Promise<ResolvedWebHit> {
  const fallback: ResolvedWebHit = { hit, candidate: unverifiedWebCandidate(hit, ctx.now), via: null }
  // Simulirani pogoci (staging) su na rezerviranoj domeni .invalid: nikad poziv registru.
  if (/\.invalid$/i.test(new URL(hit.url).hostname)) return fallback
  try {
    const hrcakId = hrcakArticleId(hit.url)
    if (hrcakId && !late(ctx)) {
      const record = await hrcakRecord(hrcakId, ctx)
      if (record) return { hit, candidate: confirmed(hit, hrcakCandidate(record, ctx.now)), via: 'hrcak' }
    }
    const urlDoi = doiFromUrl(hit.url)
    const doi = urlDoi ?? hit.doi
    if (doi && !late(ctx)) {
      const found = await crossrefLookupDoi(ctx.http, doi, ctx.env, ctx.now)
      // DOI iz poveznice rezultata je stvaran; modelov DOI vrijedi samo uz isti naslov.
      if (found && (urlDoi || agree(found.title, hit.title) >= RESOLVE_TITLE_MIN)) return { hit, candidate: confirmed(hit, found), via: 'doi' }
    }
    if (hit.type !== 'pravni_akt' && hit.title.length >= 12 && !late(ctx)) {
      const res = await openalexSearch(hit.title, { http: ctx.http, env: ctx.env, limit: 5, now: ctx.now })
      const match = res.candidates.find((c) => agree(c.title, hit.title) >= RESOLVE_TITLE_MIN && (c.year === null || hit.year === null || Math.abs(c.year - hit.year) <= 1))
      if (match) return { hit, candidate: confirmed(hit, match), via: 'openalex' }
    }
  } catch {
    // Kvar registra (mreza, 5xx, izazov): pogodak ostaje, ali nepotvrden i s napomenom.
  }
  return fallback
}

/** Svi pogoci redom (pristojno: jedan po jedan, razmak po registru drzi HTTP klijent). */
export async function resolveWebHits(hits: readonly WebHit[], ctx: WebResolveContext): Promise<ResolvedWebHit[]> {
  const out: ResolvedWebHit[] = []
  for (const hit of hits) out.push(await resolveWebHit(hit, ctx))
  return out
}
