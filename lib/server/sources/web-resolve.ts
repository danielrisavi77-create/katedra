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
import { trimDoi } from '../../academic/doi'
import { crossref, crossrefLookupDoi } from './connectors/crossref'
import { hrcakCandidate, loadHrcakIndex, type HrcakIndex, type HrcakIndexRecord } from './connectors/hrcak'
import { openalexHeaders, openalexSearch } from './connectors/openalex'
import type { HttpClient } from './http'
import { isLandingHost, landingMetadata } from './landing'
import { baseCandidate, isCorporateName, normalizeLanguage, reconcileAuthors, splitName, stripTags } from './normalize'
import { robotsAllows } from './robots'
import { SourceError, type SourceAuthor, type SourceCandidate, type SourceType } from './types'
import { titleAgreement } from './web-search'
import { webUrlKey, type WebHit, type WebHitType } from '../../manuscript/source-web'
import { looksLikeChallenge, parseListRecords } from '../../../scripts/sources/hrcak-oai.mjs'

export const WEB_PROVIDER = 'web' as const
/** Izvor kandidata potvrdenog meta oznakama stranice rada (uz 'web'); to nije registar, ali metapodatke navodi sama stranica. */
export const WEB_LANDING_PROVIDER = 'web-landing' as const
/** Napomena uz kandidata kojeg nijedan registar nije potvrdio (vidi je student; brise se kad ga registar potvrdi). */
export const WEB_UNVERIFIED_NOTE = 'Pronađeno web pretragom modela: autore i godinu nije potvrdio nijedan registar, provjeri ih na poveznici.'
export const HRCAK_OAI = 'https://hrcak.srce.hr/oai'
/** Najmanje slaganje naslova zapisa registra i pogotka (oba smjera) da modelov DOI ili pretraga po naslovu vrijede. */
export const RESOLVE_TITLE_MIN = 0.8

const TYPE: Readonly<Record<WebHitType, SourceType>> = {
  clanak: 'article', knjiga: 'book', poglavlje: 'chapter', pravni_akt: 'legal', ocjenski_rad: 'thesis', izvjestaj: 'report', ostalo: 'other',
}

export type ResolvedVia = 'hrcak' | 'doi' | 'openalex' | 'landing' | null
export interface ResolvedWebHit { hit: WebHit; candidate: SourceCandidate; via: ResolvedVia }

export interface WebResolveContext {
  http: HttpClient
  env: Record<string, string | undefined>
  now: Date
  /** Epoha (ms) nakon koje se ne zapocinju novi pozivi registrima; preostali pogoci ostaju nepotvrdeni. */
  deadlineAt?: number
  hrcakIndex?: (env: Record<string, string | undefined>) => HrcakIndex | null
  /** Klijent za dohvat stranice rada (u produkciji SSRF-siguran, vidi safe-fetch.ts); zadano `http`. */
  landingHttp?: HttpClient
}

/** Isti oblik provjere adrese kao dohvat punog teksta (fulltext.ts assertPublicUrl): http(s), javni host, standardna vrata. */
function assertLandingUrl(url: URL): void {
  const host = url.hostname.toLowerCase()
  const bad = () => { throw new SourceError('forbidden_url', 'Adresa nije dopuštena.') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') bad()
  if (url.username || url.password || (url.port && url.port !== '80' && url.port !== '443')) bad()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (!host.includes('.') && !host.includes(':'))) bad()
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) bad()
}

const LANDING_TITLE_MIN = 0.7
const LANDING_MAX_BYTES = 1024 * 1024
const LANDING_KIND: Readonly<Record<string, SourceType>> = { thesis: 'thesis', doctoralthesis: 'thesis', masterthesis: 'thesis', bachelorthesis: 'thesis', book: 'book', bookpart: 'chapter', chapter: 'chapter', report: 'report', article: 'article', conferenceobject: 'conference' }

function hrcakPath(url: string): string | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  return parsed.hostname.toLowerCase().replace(/^www\./, '') === 'hrcak.srce.hr' ? parsed.pathname : null
}

/**
 * Id clanka (OAI identifikator) iz Hrčak poveznice oblika /<id>, /en/<id> i /hr/<id>. Poveznice /clanak/<id> i /file/<id> NISU
 * u tom prostoru id-eva (provjera 2026-12-20: /clanak/324788 je rad Gumzej i Dragičevic, a OAI 324788 je drugi rad), pa za njih
 * vrijedi hrcakPageUrl; null za njih i sve ostalo.
 */
export function hrcakArticleId(url: string): string | null {
  return /^\/(?:(?:en|hr)\/)?(\d{1,9})\/?$/.exec(hrcakPath(url) ?? '')?.[1] ?? null
}

/**
 * Stranica clanka na Hrčku za poveznicu oblika /clanak/<id> ili /file/<id> (PDF clanka ima isti id kao njegova stranica /clanak/<id>);
 * stranica nosi meta oznake clanka (naslov, autori, godina, DOI, PDF). Null za sve ostalo.
 */
export function hrcakPageUrl(url: string): string | null {
  const id = /^\/(?:(?:en|hr)\/)?(?:clanak|file)\/(\d{1,9})\/?$/.exec(hrcakPath(url) ?? '')?.[1]
  return id ? `https://hrcak.srce.hr/clanak/${id}` : null
}

/** DOI iz poveznice doi.org ili poveznice izdavaca s DOI-jem u putu. */
export function doiFromUrl(url: string): string | null {
  const match = /(?:^|\/)(10\.\d{4,9}\/[^\s?#]+)/i.exec(decodeURIComponent(url.replace(/^https?:\/\/[^/]+/i, '')))
  // Poveznica na datoteku izdavača ("/content/pdf/10.1007/978-1-4899-0227-6_4.pdf"): nastavak nije dio DOI-ja.
  return match ? trimDoi(match[1].replace(/\.(?:pdf|epub|html?)$/i, '')).toLowerCase() : null
}

const agree = (a: string, b: string) => Math.min(titleAgreement(a, b), titleAgreement(b, a))

function fnv(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}

/**
 * Sluzbena tijela i institucije ciji dokumenti nemaju osobu-autora (smjernice, vodici, izvjesca): autor je tijelo. Samo domene
 * koje su doista to tijelo; naziv tijela je izvor iz pogotka (npr. "Agencija za zaštitu osobnih podataka"), ne izmisljen.
 */
const INSTITUTION_HOSTS = /(?:^|\.)(?:azop\.hr|europa\.eu|eur-lex\.europa\.eu|eurofound\.europa\.eu|edpb\.europa\.eu|coe\.int|echr\.coe\.int|hnb\.hr|dzs\.hr|gov\.hr|ilo\.org|oecd\.org|ico\.org\.uk|worldbank\.org)$/i

/** Poveznica vodi na domenu sluzbenog tijela (AZOP, institucije EU, Vijece Europe...). */
export function isInstitutionUrl(url: string | null | undefined): boolean {
  try { return INSTITUTION_HOSTS.test(new URL(url ?? '').hostname) } catch { return false }
}

const foldName = (text: string): string => text.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** Domena nosi ime tijela: kraticu ("fes.de", Friedrich Ebert Stiftung) ili rijec iz naziva ("culture.gouv.fr", Ministère de la Culture). */
function hostNamesBody(host: string, body: string): boolean {
  if (!isCorporateName(body)) return false
  const words = foldName(body).split(' ')
  const acronym = words.map((w) => w[0]).join('')
  return host.toLowerCase().replace(/^www\./, '').split('.').some((label) => (acronym.length >= 3 && label === acronym) || words.some((w) => w.length >= 5 && label === w))
}

/**
 * Autori pogotka: naziv tijela ostaje cijel (isti kao "izvor" pogotka ili prepoznat kao ustanova), kratice tijela spaja kosa crta
 * ("OSCE ODIHR" u "OSCE/ODIHR") da ih popis literature ne procita kao ime i prezime; osobe se razdvajaju.
 */
export function hitAuthors(hit: Pick<WebHit, 'authors' | 'venue'>): SourceAuthor[] {
  return hit.authors.map((raw) => {
    const name = raw.replace(/\s+/g, ' ').trim()
    const isBody = !name.includes(',') && (isCorporateName(name) || (hit.venue !== null && foldName(hit.venue) === foldName(name)))
    if (!isBody) return splitName(name)
    return { family: /^\p{Lu}{2,}(?: \p{Lu}{2,})+$/u.test(name) ? name.replace(/ /g, '/') : name, given: '' }
  })
}

/** Poveznica pogotka vodi izravno na PDF (nastavak .pdf, islandora datastream, "/download/pdf/"). */
export function isPdfUrl(url: string | null | undefined): boolean {
  try { return /\.pdf$|-pdf-\d+$|\/datastream\/pdf(?:\/|$)|\/download\/pdf\//i.test(new URL(url ?? '').pathname) } catch { return false }
}

/** Autor tijela za pogodak bez osobe-autora: naziv tijela iz pogotka (izvor), samo za dokument sluzbene domene ili domene tog tijela. Inace null. */
export function institutionalAuthor(hit: Pick<WebHit, 'url' | 'authors' | 'venue' | 'type'>): string | null {
  if (hit.authors.length || hit.type === 'clanak' || hit.type === 'knjiga' || hit.type === 'poglavlje') return null
  let host: string
  try { host = new URL(hit.url).hostname } catch { return null }
  const name = hit.venue?.replace(/\s+/g, ' ').trim()
  if (!INSTITUTION_HOSTS.test(host) && !(name && hostNamesBody(host, name))) return null
  return name && name.length >= 3 && name.length <= 120 ? name : null
}

/** Godina iz putanje dokumenta (WordPress `/wp-content/uploads/2023/11/...`, `/system/files/2021-03/...`): samo kad pogodak godinu nema; oznaka da je iz poveznice. */
export function yearFromUrl(url: string): number | null {
  try {
    const path = new URL(url).pathname
    const m = /\/(?:uploads|files)\/((?:19|20)\d{2})(?:[-/]\d{2})?\//.exec(path)
    return m ? Number(m[1]) : null
  } catch { return null }
}

export const WEB_URL_YEAR_NOTE = 'Godina je iz putanje poveznice dokumenta (godina objave na stranici tijela), autor je tijelo: provjeri na dokumentu.'

export const WEB_MIRROR_NOTE = 'Dokument ustanove preuzet je s druge domene: pronađi izvornik na stranici ustanove i navedi njegovu poveznicu.'

/** Kandidat samo iz pogotka (nepotvrdeno): naslov i poveznica iz rezultata pretrage, ostalo modelov prijedlog. */
export function unverifiedWebCandidate(hit: WebHit, now: Date): SourceCandidate {
  const key = webUrlKey(hit.url) ?? hit.url
  const host = key.split(/[/:?]/)[0].slice(0, 60)
  const body = institutionalAuthor(hit)
  const authors = body ? [{ family: body, given: '' }] : hitAuthors(hit)
  const byBody = authors.length > 0 && authors.every((a) => isCorporateName(a.family))
  const urlYear = byBody && hit.year === null ? yearFromUrl(hit.url) : null
  const c = baseCandidate(WEB_PROVIDER, `${host}:${fnv(key)}`, now, {
    title: hit.title,
    authors,
    year: hit.year ?? urlYear,
    venue: hit.venue,
    type: TYPE[hit.type],
    url: hit.url,
    language: hit.language,
    peerReviewed: false,
  })
  // DOI ostaje izvan id-a i polja dok ga registar ne potvrdi: neprovjeren DOI ne smije spojiti dva razlicita rada.
  // Dokument ustanove na tudjoj domeni ("Flash Eurobarometer 545" na stranici portugalske televizije): moguce zrcalo, ne izvornik.
  const mirrored = byBody && isPdfUrl(hit.url) && !isInstitutionUrl(hit.url) && !authors.some((a) => hostNamesBody(new URL(hit.url).hostname, a.family))
  return { ...c, registryNote: [WEB_UNVERIFIED_NOTE, urlYear ? WEB_URL_YEAR_NOTE : '', mirrored ? WEB_MIRROR_NOTE : ''].filter(Boolean).join(' ') }
}

function confirmed(hit: WebHit, registry: SourceCandidate): SourceCandidate {
  const provider = [WEB_PROVIDER, ...registry.provider.filter((p) => p !== WEB_PROVIDER)] as SourceCandidate['provider']
  const out: SourceCandidate = { ...registry, authors: reconcileAuthors(registry.authors, hitAuthors(hit)), url: registry.url ?? hit.url, provider }
  // Izvještaj ustanove (DSTO, DTIC) koji OpenAlex vodi kao članak zbirke ("STIN 95"): bez DOI-ja nema časopisa ni sveska.
  if (hit.type === 'izvjestaj' && out.type === 'article' && !out.doi) {
    const { volume: _v, issue: _i, pages: _p, firstPage: _f, ...rest } = out
    return { ...rest, type: 'report', venue: hit.venue ?? out.venue, peerReviewed: false }
  }
  return out
}

/** Vrsta ocjenskog rada iz oznake stranice (DC.type) ispred ustanove; nepoznata vrsta ostaje neimenovana. */
function thesisVenue(kind: string | null, institution: string | null): string | null {
  const label = /doctoral|doktor/i.test(kind ?? '') ? 'Doktorski rad' : /master|diplomski/i.test(kind ?? '') ? 'Diplomski rad' : /bachelor|undergraduate|završni/i.test(kind ?? '') ? 'Završni rad' : null
  return [label, institution].filter(Boolean).join(', ') || null
}

/** OAI zapis Hrčka nema stranice članka: raspon daje stranica istog članka, čiji je identitet u poveznici. Bez nje ostaje zapis. */
async function withHrcakPages(c: SourceCandidate, hit: WebHit, ctx: WebResolveContext): Promise<SourceCandidate> {
  if (c.pages || late(ctx)) return c
  try {
    const page = await landingCandidate(hit, ctx, { url: hit.url, trusted: true })
    if (!page || agree(page.title, c.title) < LANDING_TITLE_MIN) return c
    return { ...c, volume: c.volume ?? page.volume, issue: c.issue ?? page.issue, pages: page.pages, ...(page.firstPage ? { firstPage: page.firstPage } : {}), oaPdfUrl: c.oaPdfUrl ?? page.oaPdfUrl }
  } catch { return c }
}

/** Broj izmjena slova između dvaju svedenih prezimena, do granice 3 (zamjena susjednih slova broji se kao dvije). */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]
}

/** Koliko puta više radova mora imati drugi zapis prezimena da vrijedi umjesto zapisa stranice. */
const SPELLING_RATIO = 10

/**
 * Stranica časopisa zna pogriješiti prezime ("Bodiroga-Vukobar"), a tekst rada u rezultatu pretrage ima drugo ("Bodiroga Vukobrat").
 * Odlučuje registar: vrijedi zapis pod kojim OpenAlex vodi barem deset puta više radova. Bez jasne razlike zapis stranice ostaje.
 */
async function withSettledSpelling(c: SourceCandidate, hit: WebHit, ctx: WebResolveContext): Promise<SourceCandidate> {
  const listed = hitAuthors(hit)
  const authors: SourceAuthor[] = []
  for (const author of c.authors) {
    const near = author.given ? listed.find((o) => {
      const [a, b] = [foldName(author.family), foldName(o.family)]
      const distance = editDistance(a, b)
      return a.length >= 6 && distance > 0 && distance <= 2 && foldName(o.given)[0] === foldName(author.given)[0]
    }) : undefined
    if (!near || late(ctx)) { authors.push(author); continue }
    try {
      const [own, other] = [await authorWorks(ctx, author.given, author.family), await authorWorks(ctx, author.given, near.family)]
      authors.push(other && other.works >= SPELLING_RATIO * Math.max(1, own?.works ?? 0) ? { family: other.family, given: author.given } : author)
    } catch { authors.push(author) }
  }
  return { ...c, authors }
}

/** Autor iz OpenAlexa s upravo tim imenom i prezimenom: najviše radova i zapis prezimena. */
async function authorWorks(ctx: WebResolveContext, given: string, family: string): Promise<{ works: number; family: string } | null> {
  const params = new URLSearchParams({ search: `${given} ${family}`, 'per-page': '10', select: 'display_name,works_count' })
  const json = await ctx.http.getJson<{ results?: Array<{ display_name?: string; works_count?: number }> }>(`https://api.openalex.org/authors?${params}`, { limiter: 'openalex', headers: openalexHeaders(ctx.env) })
  const wanted = foldName(`${given} ${family}`)
  const best = (json.results ?? []).filter((a) => foldName(a.display_name ?? '') === wanted).sort((a, b) => (b.works_count ?? 0) - (a.works_count ?? 0))[0]
  return best ? { works: best.works_count ?? 0, family: (best.display_name ?? '').trim().split(/\s+/).slice(given.trim().split(/\s+/).length).join(' ') || family } : null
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


/**
 * Potvrda citiranjem same stranice (Highwire/Dublin Core meta oznake): za Hrčak i repozitorije ustanova koje registri
 * (OpenAlex, Crossref) ne vode. Stranica se dohvaca samo uz provjeru adrese, robots.txt i ograniceno vrijeme; potvrdu daje
 * naslov stranice koji se slaze s naslovom pogotka i barem autor ili godina. Ostalo (autori, godina, DOI, PDF, sazetak) je
 * ono sto stranica sama navodi, nista se ne izvodi iz teksta.
 */
async function landingCandidate(hit: WebHit, ctx: WebResolveContext, page: { url: string; trusted: boolean } = { url: hit.url, trusted: false }): Promise<SourceCandidate | null> {
  const http = ctx.landingHttp ?? ctx.http
  const url = new URL(page.url)
  assertLandingUrl(url)
  const robots = new Map<string, string | false>()
  const gate = async (hop: URL) => {
    assertLandingUrl(hop)
    let txt = robots.get(hop.origin)
    if (txt === undefined) {
      try { txt = await http.getText(`${hop.origin}/robots.txt`, { limiter: 'robots', maxBytes: 256 * 1024, guard: assertLandingUrl }) } catch (error) {
        txt = (error as SourceError).code === 'http_error' && /404|410/.test((error as Error).message) ? '' : false
      }
      robots.set(hop.origin, txt)
    }
    if (txt === false || !robotsAllows(txt, hop.pathname + hop.search, 'katedra')) throw new SourceError('robots_disallowed', 'robots.txt ne dopušta dohvat.')
  }
  const html = await http.getText(page.url, { limiter: 'download', maxBytes: LANDING_MAX_BYTES, guard: assertLandingUrl, beforeHop: gate, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' })
  const meta = landingMetadata(html, page.url)
  // Stranica cije je identitet u samoj poveznici (Hrčak /clanak/<id>) ne trazi slaganje s naslovom pogotka: model ga je cesto samo pogodio.
  if (!meta.title || (!page.trusted && agree(meta.title, hit.title) < LANDING_TITLE_MIN)) return null
  if (!meta.authors.length && meta.year === null) return null
  const kind = LANDING_KIND[(meta.kind ?? '').toLowerCase().replace(/[^a-z]/g, '')]
  const key = webUrlKey(page.url) ?? page.url
  const host = key.split(/[/:?]/)[0].slice(0, 60)
  const c = baseCandidate(WEB_PROVIDER, `${host}:${fnv(key)}`, ctx.now, {
    title: meta.title,
    authors: meta.authors.length ? reconcileAuthors(meta.authors.map(splitName), hitAuthors(hit)) : hitAuthors(hit),
    year: meta.year ?? hit.year,
    venue: kind === 'thesis' || (!kind && hit.type === 'ocjenski_rad') ? thesisVenue(meta.kind, meta.venue ?? hit.venue) : meta.venue ?? hit.venue,
    type: kind ?? TYPE[hit.type],
    doi: meta.doi,
    url: page.url,
    oaPdfUrl: meta.pdfUrl,
    ...(meta.pdfUrl ? { openAccess: true } : {}),
    abstract: page.trusted ? fullHrcakAbstract(html, meta.abstract) : meta.abstract,
    volume: meta.volume ?? undefined,
    issue: meta.issue ?? undefined,
    pages: meta.pages ?? undefined,
    firstPage: meta.firstPage,
    language: normalizeLanguage(meta.language) ?? hit.language,
    peerReviewed: false,
  })
  return { ...c, provider: [WEB_PROVIDER, WEB_LANDING_PROVIDER] }
}

/**
 * Cijeli sazetak sa stranice clanka u Hrčku. Meta oznaka `description` je skracena na oko 250 znakova i zavrsava s "...", a stranica ga
 * ispod naslova "Sažetak" daje cijelog. Uzima se samo odlomak koji pocinje istim tekstom kao meta oznaka.
 */
export function fullHrcakAbstract(html: string, short: string | null): string | null {
  const start = short?.replace(/\s*(?:\.{3}|…)$/, '')
  if (!short || !start || start === short) return short
  for (const m of html.matchAll(/<h6[^>]*>\s*(?:Sažetak|Abstract)\s*<\/h6>\s*<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = landingMetadata(`<meta name="DC.description" content="${stripTags(m[1]).replace(/"/g, '&quot;')}">`, 'https://hrcak.srce.hr/').abstract
    if (text && text.length > start.length && text.startsWith(start)) return text
  }
  return short
}

/** DOI prefiks Ureda za publikacije EU (izdanja institucija EU). */
const EU_PUBLICATION_DOI = /^10\.(?:2766|2806)\//

/**
 * Anketa ili studija koju je institucija EU narucila: OpenAlex kao jedinog autora vodi izvodjaca ("Demoscopy"), a zapis DOI-ja Ureda za
 * publikacije navodi i instituciju. Kad su svi autori zapisa ustanove, autor je institucija, a izvodjac ide u napomenu. Studija s
 * imenovanim osobama ostaje kakva je; bez odgovora ostaje autor iz registra uz oznaku za provjeru.
 */
async function withCommissioningBody(c: SourceCandidate, ctx: WebResolveContext): Promise<SourceCandidate> {
  if (!c.doi || !EU_PUBLICATION_DOI.test(c.doi) || c.authors.some((a) => a.given || isCorporateName(a.family))) return c
  const named = c.authors.map((a) => a.family).join('; ')
  const unsure = { ...c, registryNote: [c.registryNote, `Publikacija institucije EU: navedeni autor (${named || 'nije naveden'}) može biti izvođač, a ne naručitelj. Provjeri autora na poveznici.`].filter(Boolean).join(' ') }
  if (late(ctx)) return unsure
  try {
    const csl = await ctx.http.getJson<{ author?: Array<{ literal?: string; family?: string }> }>(`https://doi.org/${c.doi}`, { limiter: 'download', accept: 'application/vnd.citationstyles.csl+json' })
    const names = (csl.author ?? []).map((a) => (a.family ? '' : (a.literal ?? '').trim()))
    // "European Commission. Directorate-General for ...": u citatu je institucija, bez uprave.
    const bodies = [...new Set(names.map((n) => n.split('. ')[0]).filter(isCorporateName))]
    if (!names.length || names.some((n) => !n) || !bodies.length) return unsure
    const contractors = names.filter((n) => !isCorporateName(n.split('. ')[0]))
    return { ...c, authors: bodies.map((family) => ({ family, given: '' })), ...(contractors.length ? { registryNote: [c.registryNote, `Izvođač prema zapisu Ureda za publikacije EU: ${contractors.join(', ')}.`].filter(Boolean).join(' ') } : {}) }
  } catch { return unsure }
}

/** Broj predmeta Suda EU ("C-34/21") u CELEX broj presude ("62021CJ0034"); null za sve ostalo. */
export function judgmentCelex(title: string): string | null {
  const m = /(?<![\p{L}\d])([CT])[-‑–](\d{1,4})\/(\d{2})(?!\d)/u.exec(title)
  if (!m) return null
  return `6${Number(m[3]) >= 50 ? '19' : '20'}${m[3]}${m[1]}J${m[2].padStart(4, '0')}`
}

/** Presuda Suda EU dobiva ECLI iz zapisa Cellara (isti servis kao puni tekst izdanja EU). Bez zapisa ostaje bez njega, ne sastavlja se. */
async function withEcli(c: SourceCandidate, ctx: WebResolveContext): Promise<SourceCandidate> {
  const celex = c.type === 'legal' && !/ECLI:/i.test(`${c.title} ${c.venue ?? ''}`) ? judgmentCelex(c.title) : null
  if (!celex || late(ctx)) return c
  try {
    const xml = await ctx.http.getText(`https://publications.europa.eu/resource/celex/${celex}`, { limiter: 'download', accept: 'application/xml;notice=object' })
    const ecli = /ECLI:EU:[CT]:\d{4}:\d+/.exec(xml)?.[0]
    return ecli ? { ...c, venue: [c.venue, ecli].filter(Boolean).join(', ') } : c
  } catch { return c }
}

const late = (ctx: WebResolveContext) => ctx.deadlineAt !== undefined && Date.now() > ctx.deadlineAt

/** Jedan pogodak: registar ako ga potvrdi, inace nepotvrdeni kandidat. Kandidat pamti poveznicu pogotka (webPageUrl). Kvar registra nikad ne baca. */
export async function resolveWebHit(hit: WebHit, ctx: WebResolveContext): Promise<ResolvedWebHit> {
  const resolved = await resolveHit(hit, ctx)
  return { ...resolved, candidate: { ...resolved.candidate, webPageUrl: hit.url } }
}

async function resolveHit(hit: WebHit, ctx: WebResolveContext): Promise<ResolvedWebHit> {
  const fallback: ResolvedWebHit = { hit, candidate: await withEcli(unverifiedWebCandidate(hit, ctx.now), ctx), via: null }
  // Simulirani pogoci (staging) su na rezerviranoj domeni .invalid: nikad poziv registru.
  if (/\.invalid$/i.test(new URL(hit.url).hostname)) return fallback
  // Hrčak /clanak/<id> i /file/<id>: id nije OAI identifikator, pa potvrdu daje stranica clanka (autoritativna po poveznici).
  const hrcakPage = hrcakPageUrl(hit.url)
  if (hrcakPage && !late(ctx)) {
    try {
      const landing = await landingCandidate(hit, ctx, { url: hrcakPage, trusted: true })
      if (landing) return { hit, candidate: await withSettledSpelling(landing, hit, ctx), via: 'landing' }
    } catch { /* stranica nedostupna: ostali putovi potvrde, pa nepotvrdeni pogodak */ }
  }
  try {
    const hrcakId = hrcakArticleId(hit.url)
    if (hrcakId && !late(ctx)) {
      const record = await hrcakRecord(hrcakId, ctx)
      if (record) return { hit, candidate: await withHrcakPages(confirmed(hit, hrcakCandidate(record, ctx.now)), hit, ctx), via: 'hrcak' }
    }
    const urlDoi = doiFromUrl(hit.url)
    const doi = urlDoi ?? hit.doi
    if (doi && !late(ctx)) {
      const found = await crossrefLookupDoi(ctx.http, doi, ctx.env, ctx.now)
      // DOI iz poveznice rezultata je stvaran; modelov DOI vrijedi samo uz isti naslov.
      if (found && (urlDoi || agree(found.title, hit.title) >= RESOLVE_TITLE_MIN)) return { hit, candidate: await withCommissioningBody(confirmed(hit, found), ctx), via: 'doi' }
    }
    if (hit.type !== 'pravni_akt' && hit.title.length >= 12 && !late(ctx)) {
      const res = await openalexSearch(hit.title, { http: ctx.http, env: ctx.env, limit: 5, now: ctx.now })
      const match = res.candidates.find((c) => agree(c.title, hit.title) >= RESOLVE_TITLE_MIN && (c.year === null || hit.year === null || Math.abs(c.year - hit.year) <= 1))
      if (match) return { hit, candidate: await withCommissioningBody(confirmed(hit, match), ctx), via: 'openalex' }
    }
    // Naslov rezultata nije naslov rada (naziv servisa, "core reader"): rad se traži po modelovu naslovu, a vrijedi samo zapis registra
    // s istim naslovom i još jednim podudarnim podatkom (godina ili mjesto objave).
    if (hit.altTitle && !late(ctx)) {
      const alt = hit.altTitle
      const found = await crossref.search(alt, { http: ctx.http, env: ctx.env, limit: 5, now: ctx.now })
      const match = found.candidates.find((c) => agree(c.title, alt) >= RESOLVE_TITLE_MIN && ((c.year !== null && hit.year !== null && Math.abs(c.year - hit.year) <= 1) || (hit.venue !== null && c.venue !== null && agree(c.venue, hit.venue) >= RESOLVE_TITLE_MIN)))
      if (match) return { hit, candidate: confirmed(hit, match), via: 'doi' }
    }
  } catch {
    // Kvar registra (mreza, 5xx, izazov): pogodak ostaje, ali nepotvrden i s napomenom.
  }
  // Registri ga ne vode (Hrčak bez zapisa, repozitorij ustanove) ili su pali: potvrda meta oznakama same stranice.
  if (!hrcakPage && isLandingHost(hit.url) && !late(ctx)) {
    try {
      const landing = await landingCandidate(hit, ctx)
      if (landing) return { hit, candidate: landing, via: 'landing' }
    } catch { /* stranica nedostupna, zabranjena robots.txt-om ili neispravna: pogodak ostaje nepotvrden */ }
  }
  return fallback
}

/** Koliko se pogodaka potvrdjuje istodobno; razmak izmedju zahtjeva istom registru i dalje drzi HTTP klijent. */
const RESOLVE_PARALLEL = 4

/** Svi pogoci, izlaz istim redom. Jedan po jedan nisu stizali do roka, pa je izvor na kraju popisa ostajao bez autora. */
export async function resolveWebHits(hits: readonly WebHit[], ctx: WebResolveContext): Promise<ResolvedWebHit[]> {
  const out: ResolvedWebHit[] = new Array(hits.length)
  let next = 0
  const worker = async () => { for (let i = next++; i < hits.length; i = next++) out[i] = await resolveWebHit(hits[i], ctx) }
  await Promise.all(Array.from({ length: Math.min(RESOLVE_PARALLEL, hits.length) }, worker))
  return out
}
