// Orkestrator: baze iz plana istrazivanja redom, dedupe, filtri, bodovanje, uravnotezenje po sourceMix,
// izvjestaj o pokrivenosti (zapis pretrage za metodologiju).
import type { PaperSpec, SourceMix } from '../writing-engine/paper-spec'
import { CONNECTORS, connectorsForDatabase } from './connectors'
import { applyExclusion, type SourceExclusion } from './exclusion'
import { createHttpClient, DEFAULT_TIMEOUT_MS, type HttpClient } from './http'
import { openalexSearch } from './connectors/openalex'
import { crossrefSearchBooks } from './connectors/crossref'
import { plainQuery } from './normalize'
import { buildQueries, coreConcept } from './queries'
import { inclusionWithStudyLanguages, studyLanguageQueries, studyLanguages } from './study-language'
import { foldDiacritics, tokenize } from '../../evidence/text'
import { keywordTokens, queryTokens, scoreCandidate } from './score'
import { createFullTextHttpClient } from './fulltext'
import { expandQueries, isLegalWork, isOffTopicReason, screenCandidates, ScreenPending, type ExpandFn, type ScreenFn, type ScreenVerdict } from './screen'
import { bookQueries as conceptBookQueries, conceptCoverage, legalQueries, conceptQueries, conceptVerdict, croatianQueries, topicConcepts, withStudyForms, type ProposedConcept, type RelevanceLevel, type RelevanceVerdict, type TopicConcepts } from './concepts'
import { classicReason, findClassics, type ClassicEvidence } from './classics'
import { countOpenCopies, hasOpenCopy } from './open-access'
import { legalActCandidates, legalCaseSuggestions } from './legal-catalog'
import { officialSuggestions, treatyCandidates } from './primary'
import { SourceError, type ProviderId, type SourceCandidate, type SourceConnector } from './types'
import { isInstitutionUrl, resolveWebHits, WEB_PROVIDER, WEB_UNVERIFIED_NOTE, type ResolvedWebHit, type WebResolveContext } from './web-resolve'
import type { WebHit } from '../../manuscript/source-web'

export type MixBucket = keyof SourceMix

export interface DiscoverFilters {
  /** Najranija godina objave (ukljucivo). */
  yearFrom: number | null
  /** Dopusteni jezici; kandidat s nepoznatim jezikom prolazi. */
  languages: string[] | null
  requireAuthor: boolean
  minRelevance: number
}

export interface CoverageRow {
  database: string
  connector: ProviderId | null
  query: string | null
  status: 'ok' | 'error' | 'skipped' | 'manual'
  hits: number
  passedFilters: number
  kept: number
  error?: string
  manualLink?: string
  note?: string
}

export interface RankedSource extends SourceCandidate {
  score: number
  relevance: number
  bucket: MixBucket
  screening?: ScreenVerdict
  /** Presuda o relevantnosti: u rad ide samo 'relevant'; 'maybe' je zaseban popis koji student moze prihvatiti. */
  relevanceLevel?: RelevanceLevel
  /** Obrazlozenje presude za studenta (pojmovi teme, dokaz temeljnog rada, pravna osnova ili razlog modela). */
  relevanceReason?: string
  relevanceBasis?: RelevanceVerdict['basis']
  /** Redoslijed temeljnog rada (manji je jaci dokaz); samo za temeljne radove. */
  classicRank?: number
  /** Glavni pojam teme je u naslovu ili sazetku (bez ocjene modelom uvjet za relevantnost). */
  headHit?: boolean
  /**
   * Temeljno djelo (korak temeljnih radova: najcitiraniji s pojmom ili zajednicko citiranje). Prozor godina iz
   * kriterija ukljucivanja za njega ne vrijedi (paket: klasici su dopusteni kad su opravdani), ni u filtru ni u probiru.
   */
  foundational?: boolean
}

export interface MixReport {
  target: Record<MixBucket, number>
  actual: Record<MixBucket, number>
  shortfall: Record<MixBucket, number>
}

export interface DiscoverResult {
  candidates: RankedSource[]
  coverage: CoverageRow[]
  mix: MixReport
  queries: string[]
  filters: DiscoverFilters
  meetsMinSources: boolean
  warnings: string[]
  retrievedAt: string
  /** Izvori izbaceni popisom izuzeća (prazno kad popisa nema). */
  excluded: Array<{ id: string; title: string; reason: string }>
  /** "Mozda relevantno": djelomicno pogadaju temu; nikad ne ulaze u rad sami, student ih moze prihvatiti. */
  maybe: RankedSource[]
  /** Pojmovi teme po kojima se presudivalo (hrvatski oblici), glavni prvi. */
  concepts: string[]
  /**
   * Pricuva za probir modelom: ostali izvori koji pogadaju jezgru teme (i oni bez glavnog pojma), redom bodova, a nisu u
   * `candidates`. Nikad ne ulaze u rad sami: klijent ih smije uzeti samo kad ih model prihvati ("da" s razlogom).
   */
  reserve: RankedSource[]
  /** Koliko odabranih izvora ima vjerojatno otvoren puni tekst (otvorena kopija u registru, Hrcak, sluzbeni pravni tekst). */
  openCopies?: number
  /** Prijedlog pojmova modela nakon provjere: prihvaceni (hrvatski oblici) i odbijeni s razlogom. Bez prijedloga nema polja. */
  conceptProposal?: TopicConcepts['proposal']
}

/** Skup kandidata prije odabira (mreza je gotova): benchmark ga sprema da ocjena modelom bude ponovljiva. */
export interface DiscoverPool {
  ranked: RankedSource[]
  coverage: CoverageRow[]
  queries: string[]
  filters: DiscoverFilters
  warnings: string[]
  retrievedAt: string
  excluded: DiscoverResult['excluded']
  concepts: string[]
  /** coverage indeksi po id-u kandidata (za brojac `kept`). */
  rows: Record<string, number[]>
  conceptProposal?: TopicConcepts['proposal']
}

export interface DiscoverOptions {
  spec: PaperSpec
  topic: string
  /** Istrazivacko pitanje: dopunjuje pojmove upita iz teme. */
  researchQuestion?: string
  /** Pojmovi koje je predlozio model (korak pojmova, naplacen kroz /api/chat); vrijede samo nakon provjere u concepts.ts. */
  proposedConcepts?: readonly ProposedConcept[]
  extraQueries?: string[]
  /** Profil i program studija (id, naziv, program): za studij stranog jezika ili filologije dodaje taj jezik u filtar i upite. */
  studyText?: string
  limit?: number
  filters?: Partial<DiscoverFilters>
  http?: HttpClient
  env?: Record<string, string | undefined>
  now?: Date
  /** Zamjena za testove i usmjerivac modela. */
  connectors?: Partial<Record<ProviderId, SourceConnector>>
  screen?: ScreenFn
  expand?: ExpandFn
  /** Zastita od curenja: kandidati koji odgovaraju popisu izbacuju se prije filtriranja i ocjene. */
  exclude?: SourceExclusion
  maxQueriesPerDatabase?: number
  perQueryLimit?: number
  /** Nakon ovoliko ms ne zapocinju se novi pozivi (preostale baze oznacene kao preskocene). */
  deadlineMs?: number
  /** Korak temeljnih radova (OpenAlex, najcitiraniji i zajednicko citiranje). Zadano ukljuceno kad plan ima OpenAlex. */
  classics?: boolean
  /**
   * Pogoci web pretrage modelom (source_web_search kroz /api/chat; poveznice su iz stvarnih rezultata alata). Web pretraga
   * je PRVI put do izvora: pogoci imaju prednost u poretku, a registri potvrduju njihove metapodatke (web-resolve.ts),
   * dopunjuju popis do najmanjeg broja izvora i sami nose pretragu kad web pretrage nema (pad, nema kljuca, simulacija).
   */
  web?: readonly WebHit[]
  /** Rok potvrde web pogodaka u registrima (ms od pocetka); zadano 25 s. */
  webResolveMs?: number
  /** Zamjena za testove: lokalni indeks Hrčka za potvrdu pogodaka. */
  webResolve?: Pick<WebResolveContext, 'hrcakIndex' | 'landingHttp'>
}

function withoutNote(c: SourceCandidate): SourceCandidate {
  const { registryNote: _note, ...rest } = c
  return rest
}

/**
 * Zasto katalog akata nema sluzbeni tekst clanaka (provjereno 2026-12-20): zakon.hr uvjetima zabranjuje robote i skrejpere i sam
 * kaze da nije sluzbeni izvor (robots.txt dopusta sve, ali uvjeti vrijede); narodne-novine.nn.hr nema provjerene uvjete ponovne
 * uporabe (nije u lib/empirical/source-policy.ts) i objavljuje izvorni tekst glasila, ne vazece procisceni tekst izmijenjenog
 * zakona; EUR-Lex automatskom klijentu vraca WAF izazov (HTTP 202). Zato je akt zapis s provjerenim identitetom i poveznicom.
 */
export const LEGAL_CATALOG_NOTE = 'Katalog najčešćih akata po pojmovima teme. Službeni tekst članaka Katedra ima samo za akte EU iz vlastite snimke (Opća uredba o zaštiti podataka, Povelja, dijelovi UEU-a i UFEU-a); za propise RH ga nema: zakon.hr uvjetima zabranjuje automatsko preuzimanje (i nije službeni izvor), Narodne novine nemaju provjerene uvjete ponovne uporabe, a EUR-Lex automatskom klijentu vraća WAF izazov. Otvori poveznicu, citiraj akt u verziji važećoj na datum rada, a članak navedi kao lokator.'

/** Prednost web pogotka u poretku (bodovi registra su od 0 do oko 1,3): web pretraga je prvi put do izvora. */
export const WEB_PRIORITY_BONUS = 1
/** OpenAlex polje "Social Sciences" (primary_topic.field.id), koje sadrzi i pravo. */
export const LAW_FIELD_ID = 33

const BUCKETS: MixBucket[] = ['primary', 'peerReviewed', 'books', 'other']

export function filtersFromSpec(spec: PaperSpec, now: Date, studyText?: string | null): DiscoverFilters {
  const text = spec.researchPlan.inclusion.join(' | ').toLowerCase()
  const years = /zadnjih\s+(\d{1,2})\s+godin/.exec(text)?.[1]
  return {
    yearFrom: years ? now.getUTCFullYear() - Number(years) : null,
    languages: /hrvatski ili engleski/.test(text) ? ['hr', 'en', ...studyLanguages(studyText).map((l) => l.code)] : null,
    requireAuthor: /tekstovi bez autora/.test(spec.researchPlan.exclusion.join(' | ').toLowerCase()),
    minRelevance: 0.1,
  }
}

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
export function titleKey(title: string): string { return fold(title).replace(/[^a-z0-9]+/g, ' ').trim() }

/**
 * Pravo: izvjesce, smjernica ili vodic nadleznog tijela sa sluzbene domene (AZOP, EDPB, institucije EU) je primarna gradja kad pogada
 * glavni pojam teme (vrsta `report` ili `legal`). Autor je tijelo, pa ga "bez autora" ne izbacuje, a u mjesavini broji kao primarni izvor.
 */
export function isOfficialPrimary(c: Pick<SourceCandidate, 'type' | 'url' | 'oaPdfUrl'>): boolean {
  return (c.type === 'report' || c.type === 'legal') && (isInstitutionUrl(c.url) || isInstitutionUrl(c.oaPdfUrl))
}
const officialPrimaryReason = (c: Pick<SourceCandidate, 'title' | 'url'>): string => {
  let host = ''
  try { host = new URL(c.url ?? '').hostname.replace(/^www\./, '') } catch { /* bez poveznice */ }
  return `Primarna građa: dokument nadležnog tijela${host ? ` (${host})` : ''} o glavnom pojmu teme.`
}

export function bucketOf(c: SourceCandidate): MixBucket {
  if (c.peerReviewed) return 'peerReviewed'
  if (c.type === 'book' || c.type === 'chapter') return 'books'
  if (c.type === 'legal' || c.type === 'report') return 'primary'
  return 'other'
}

export function mergeCandidates(a: SourceCandidate, b: SourceCandidate): SourceCandidate {
  const doi = a.doi ?? b.doi
  const preprint = a.type === 'preprint' || b.type === 'preprint'
  const type = a.type !== 'other' ? a.type : b.type
  const abstract = (b.abstract?.length ?? 0) > (a.abstract?.length ?? 0) ? b.abstract : a.abstract
  const provider = [...a.provider, ...b.provider.filter((p) => !a.provider.includes(p))]
  return {
    ...a,
    id: doi ? `doi:${doi}` : a.id,
    doi,
    type: preprint ? 'preprint' : type,
    authors: a.authors.length >= b.authors.length ? a.authors : b.authors,
    year: a.year ?? b.year,
    venue: a.venue ?? b.venue,
    url: a.url ?? b.url,
    oaPdfUrl: a.oaPdfUrl ?? b.oaPdfUrl,
    ...(a.openAccess || b.openAccess ? { openAccess: true } : {}),
    abstract,
    language: a.language ?? b.language,
    citedBy: a.citedBy === null ? b.citedBy : b.citedBy === null ? a.citedBy : Math.max(a.citedBy, b.citedBy),
    provider,
    peerReviewed: !preprint && (a.peerReviewed || b.peerReviewed),
    ...(a.firstPage || b.firstPage ? { firstPage: a.firstPage || b.firstPage } : {}),
    ...(a.registryNote || b.registryNote ? { registryNote: a.registryNote || b.registryNote } : {}),
  }
}

interface Group { candidate: SourceCandidate; rows: Set<number> }

/** Dedupe po DOI-ju, zatim po normaliziranom naslovu s godinom (razlika do 1). Redoslijed prvog pojavljivanja se cuva. */
export function dedupe(entries: Array<{ candidate: SourceCandidate; row: number }>): Group[] {
  const groups: Group[] = []
  const byDoi = new Map<string, Group>()
  const byTitle = new Map<string, Group[]>()
  for (const { candidate, row } of entries) {
    const tk = titleKey(candidate.title)
    let hit: Group | undefined = candidate.doi ? byDoi.get(candidate.doi) : undefined
    if (!hit && tk) {
      hit = byTitle.get(tk)?.find((g) => {
        const sameYear = g.candidate.year === null || candidate.year === null || Math.abs(g.candidate.year - candidate.year) <= 1
        const doiClash = g.candidate.doi && candidate.doi && g.candidate.doi !== candidate.doi
        return sameYear && !doiClash
      })
    }
    if (hit) {
      hit.candidate = mergeCandidates(hit.candidate, candidate)
      hit.rows.add(row)
    } else {
      hit = { candidate, rows: new Set([row]) }
      groups.push(hit)
      if (tk) byTitle.set(tk, [...(byTitle.get(tk) ?? []), hit])
    }
    if (hit.candidate.doi) byDoi.set(hit.candidate.doi, hit)
  }
  return groups
}

export function passesFilters(c: SourceCandidate, f: DiscoverFilters, opts: { foundational?: boolean } = {}): boolean {
  const manualKind = c.type === 'legal' || c.type === 'dataset' || c.type === 'report'
  if (c.year === null && !manualKind) return false
  // Temeljni rad i osnivacki ugovor su stari po naravi: granica godine ih ne izbacuje.
  // Propis i presuda (vrsta legal) nisu literatura: vremenski prozor za njih ne vrijedi.
  if (f.yearFrom !== null && c.year !== null && c.year < f.yearFrom && !opts.foundational && c.type !== 'legal') return false
  if (f.languages && c.language && !f.languages.includes(c.language)) return false
  if (f.requireAuthor && !c.authors.length && !manualKind) return false
  return true
}

/** Najveci ostatak: ukupno `n` mjesta po postocima. */
export function allocate(mix: SourceMix, n: number): Record<MixBucket, number> {
  const raw = BUCKETS.map((b) => ({ b, exact: (mix[b] / 100) * n }))
  const out = Object.fromEntries(raw.map((r) => [r.b, Math.floor(r.exact)])) as Record<MixBucket, number>
  let left = n - BUCKETS.reduce((s, b) => s + out[b], 0)
  for (const r of [...raw].sort((x, y) => (y.exact - Math.floor(y.exact)) - (x.exact - Math.floor(x.exact)) || BUCKETS.indexOf(x.b) - BUCKETS.indexOf(y.b))) {
    if (left <= 0) break
    out[r.b] += 1
    left -= 1
  }
  return out
}

export function balance(ranked: RankedSource[], mix: SourceMix, limit: number): { picked: RankedSource[]; report: MixReport } {
  const target = allocate(mix, limit)
  const picked: RankedSource[] = []
  const used = new Set<string>()
  for (const b of BUCKETS) {
    for (const c of ranked.filter((r) => r.bucket === b).slice(0, target[b])) { picked.push(c); used.add(c.id) }
  }
  for (const c of ranked) {
    if (picked.length >= limit) break
    if (!used.has(c.id)) { picked.push(c); used.add(c.id) }
  }
  picked.sort(rankOrder)
  const actual = Object.fromEntries(BUCKETS.map((b) => [b, picked.filter((p) => p.bucket === b).length])) as Record<MixBucket, number>
  const shortfall = Object.fromEntries(BUCKETS.map((b) => [b, Math.max(0, target[b] - actual[b])])) as Record<MixBucket, number>
  return { picked, report: { target, actual, shortfall } }
}

/**
 * Zamjena unutar kosare: svaki novi kandidat istiskuje najslabijeg zamjenjivog iz SVOJE kosare (sourceMix kvote ostaju),
 * a ako te kosare nema medu odabranima, ne ulazi. `protectedIds` su vec zajamceni i ne istiskuju se.
 */
function swapWithinBucket(picked: RankedSource[], incoming: RankedSource[], protectedIds: Set<string>, canDrop: (p: RankedSource) => boolean): RankedSource[] {
  let out = [...picked]
  for (const inc of incoming) {
    const victim = out.filter((p) => p.bucket === inc.bucket && !protectedIds.has(p.id) && canDrop(p)).sort((a, b) => a.score - b.score || (a.id < b.id ? 1 : -1))[0]
    if (!victim) continue
    out = out.filter((p) => p.id !== victim.id)
    out.push(inc)
    protectedIds.add(inc.id)
  }
  return out.sort(rankOrder)
}

/** Hrvatski rad je ocekivan izvor hrvatskog fakulteta: kad filtar dopusta hr, bar petina popisa (najmanje 3) je hrvatska ako ih ima. */
export function ensureLanguageShare(picked: RankedSource[], pool: RankedSource[], filters: DiscoverFilters, limit: number): RankedSource[] {
  if (!filters.languages?.includes('hr')) return picked
  // Hrvatski RAD: primarni izvor (ugovor EU na hrvatskom iz kataloga) nije hrvatska literatura i ne puni udio.
  const hrWork = (r: RankedSource) => r.language === 'hr' && r.bucket !== 'primary'
  const want = Math.max(3, Math.ceil(limit * 0.2))
  const have = picked.filter(hrWork).length
  if (have >= want) return picked
  const used = new Set(picked.map((p) => p.id))
  const extra = pool.filter((r) => hrWork(r) && !used.has(r.id)).slice(0, want - have)
  if (!extra.length) return picked
  return swapWithinBucket(picked, extra, new Set(picked.filter((p) => p.language === 'hr').map((p) => p.id)), (p) => p.language !== 'hr')
}

/**
 * Temeljni radovi o pojmu teme: najmanje 10% popisa (najmanje 2) su pojmovni radovi (naslov ima temeljni pojam, a ne i druge pojmove teme),
 * po citiranosti; rangiranje inace daje prednost uskim, svjezim radovima. Pojam dolazi iz teme, ne iz popisa naslova.
 */
export function ensureTheoryShare(picked: RankedSource[], pool: RankedSource[], concept: string[], limit: number, context: string[] = []): RankedSource[] {
  if (!concept.length) return picked
  // Temeljni = naslov ima pojam, a nema nijednog drugog pojma teme (druzvene mreze, kampanja...): to je pojmovni, ne primijenjeni rad.
  const matches = (c: RankedSource) => { const t = new Set(tokenize(c.title)); return concept.some((k) => t.has(k)) && !context.some((k) => t.has(k)) }
  const want = Math.max(2, Math.ceil(limit * 0.1))
  const have = picked.filter(matches).length
  if (have >= want) return picked
  const used = new Set(picked.map((p) => p.id))
  const extra = pool.filter((r) => !used.has(r.id) && matches(r) && !/^(book )?review\b/i.test(r.title)).sort((a, b) => (b.citedBy ?? 0) - (a.citedBy ?? 0) || (a.id < b.id ? -1 : 1)).slice(0, want - have)
  return swapWithinBucket(picked, extra, new Set(picked.filter(matches).map((p) => p.id)), (p) => !matches(p) && p.language !== 'hr')
}

/** Najveci zaostatak u bodovima i relevantnosti pri kojem otvoreni izvor jos smije zamijeniti zatvoreni (istu vrstu, isti jezik). */
export const OPEN_SCORE_MARGIN = 0.15
export const OPEN_RELEVANCE_MARGIN = 0.1

/**
 * Prednost otvorenog pristupa medu jednako relevantnima: zatvoreni izvor zamjenjuje otvoreni SAMO ako je otvoreni vec presudom
 * relevantan (ulazi iz `pool`), iz iste kosare i istog jezika, bez bitno slabijeg ranga i relevantnosti, a glavni pojam teme ne gubi.
 * Temeljni radovi, primarni izvori, izvori s web pretrage (plan) i pojmovni radovi ostaju. Broj izvora se ne mijenja (bez dopune slabijima).
 */
export function preferOpenCopies(picked: RankedSource[], pool: RankedSource[], conceptTokens: string[] = []): RankedSource[] {
  const used = new Set(picked.map((p) => p.id))
  const concept = (c: RankedSource) => { const t = new Set(tokenize(c.title)); return conceptTokens.some((k) => t.has(k)) }
  const keep = (p: RankedSource) => p.classicRank !== undefined || p.foundational === true || p.bucket === 'primary' || p.relevanceBasis === 'primarni' || p.relevanceBasis === 'temeljni' || p.provider.includes(WEB_PROVIDER)
  const incoming = pool.filter((r) => !used.has(r.id) && hasOpenCopy(r) && !/^(book )?review\b/i.test(r.title)).sort(rankOrder)
  let out = [...picked]
  for (const inc of incoming) {
    const victim = out
      .filter((p) => p.bucket === inc.bucket && !hasOpenCopy(p) && !keep(p) && (p.language === 'hr') === (inc.language === 'hr')
        && inc.score >= p.score - OPEN_SCORE_MARGIN && inc.relevance >= p.relevance - OPEN_RELEVANCE_MARGIN
        && (!p.headHit || inc.headHit) && (!concept(p) || concept(inc)))
      .sort((a, b) => a.score - b.score || (a.id < b.id ? 1 : -1))[0]
    if (!victim) continue
    out = out.filter((p) => p.id !== victim.id)
    out.push(inc)
  }
  return out.sort(rankOrder)
}

const rankOrder = (a: RankedSource, b: RankedSource) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Zadnja zaštita: nikad cijela recenica; najviše prvih pet pojmova teme. */
function contentFallback(topic: string): string[] {
  const terms = topic.replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter((w) => w.length >= 4).slice(0, 5)
  return terms.length ? [terms.join(' ')] : []
}

function interleave(hr: string[], en: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < Math.max(hr.length, en.length); i += 1) { if (hr[i]) out.push(hr[i]); if (en[i]) out.push(en[i]) }
  return out
}

/** Upiti bez ponavljanja: isti skup pojmova (npr. s "and" i bez njega) je isti upit. */
function uniqueQueries(list: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const q of list) {
    // Pune rijeci (ne korijeni): hrvatski i engleski oblik istog pojma su razliciti upiti za razlicite baze.
    const key = [...new Set(foldDiacritics(q).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== 'and' && w !== 'the'))].sort().join(' ') || q.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(q)
  }
  return out
}

/** Temeljni radovi: najvise `want` mjesta (najmanje 3, sestina popisa), redom dokaza; bez praznih mjesta zamjena unutar kosare. */
export function ensureClassics(picked: RankedSource[], pool: RankedSource[], limit: number): RankedSource[] {
  const classics = pool.filter((r) => r.classicRank !== undefined).sort((a, b) => (a.classicRank ?? 0) - (b.classicRank ?? 0))
  if (!classics.length) return picked
  const want = Math.min(classics.length, Math.max(3, Math.ceil(limit / 6)))
  const have = picked.filter((p) => p.classicRank !== undefined).length
  if (have >= want) return picked
  const used = new Set(picked.map((p) => p.id))
  const extra = classics.filter((c) => !used.has(c.id)).slice(0, want - have)
  let out = [...picked]
  while (out.length < limit && extra.length) out.push(extra.shift()!)
  if (extra.length) out = swapWithinBucket(out, extra, new Set(out.filter((p) => p.classicRank !== undefined || p.bucket === 'primary').map((p) => p.id)), (p) => p.classicRank === undefined && p.language !== 'hr')
  return out.sort(rankOrder)
}

export const GENERAL_REGISTRIES = 'Crossref i OpenAlex (opći registri, nadopuna plana)'

/** Baze pretrage redom plana; bez OpenAlexa u planu dodaju se opci registri na kraj. */
export function searchDatabases(spec: PaperSpec): PaperSpec['researchPlan']['databases'] {
  const planned = [...spec.researchPlan.databases].sort((a, b) => a.order - b.order)
  if (planned.some((db) => connectorsForDatabase(db.name).includes('openalex'))) return planned
  const last = planned.reduce((max, db) => Math.max(max, db.order), 0)
  return [...planned, { order: last + 1, name: GENERAL_REGISTRIES, role: 'recenzirani', access: 'otvoreno', note: 'Nadopuna: plan struke nema opći registar s API-jem.' }]
}

/**
 * Granica po zahtjevu koraka temeljnih radova (dva zahtjeva OpenAlexu u nizu). Rok pretrage (`deadlineMs`) se provjerava
 * samo prije zahtjeva, pa korak zapocet tik pred rokom s punih 12 s po zahtjevu traje do roka + 24 s i ruta
 * (/api/sources/discover, maxDuration 60 s uz rok 40 s) pada. Oba zahtjeva zato zavrsavaju do roka + jednog zadanog
 * timeouta (isti strop kao zadnji zahtjev petlje registara); nikad krace od 3 s. Bez roka vrijedi zadani timeout.
 */
export function classicsTimeoutMs(elapsedMs: number, deadlineMs: number | undefined): number | undefined {
  if (deadlineMs === undefined) return undefined
  const left = deadlineMs + DEFAULT_TIMEOUT_MS - elapsedMs
  return Math.max(3_000, Math.min(DEFAULT_TIMEOUT_MS, Math.floor(left / 2)))
}

/** Mreza: upiti, registri, temeljni radovi, primarni izvori, izuzece, filtri i presuda o relevantnosti. Bez odabira. */
export async function gatherPool(opts: DiscoverOptions): Promise<DiscoverPool> {
  const { spec, topic } = opts
  const now = opts.now ?? new Date()
  const env = opts.env ?? process.env
  const http = opts.http ?? createHttpClient({ env })
  const filters: DiscoverFilters = { ...filtersFromSpec(spec, now, opts.studyText), ...opts.filters }
  const study = studyLanguages(opts.studyText).filter((l) => !filters.languages || filters.languages.includes(l.code))
  const studyQueryList = study.map((l) => ({ language: l, queries: studyLanguageQueries(l, `${topic} ${opts.researchQuestion ?? ''}`) }))
  const perQuery = opts.perQueryLimit ?? 25
  const maxQ = opts.maxQueriesPerDatabase ?? 8
  const registry = { ...CONNECTORS, ...opts.connectors } as Record<ProviderId, SourceConnector>
  const started = Date.now()
  const warnings: string[] = []
  const concepts = withStudyForms(topicConcepts(topic, opts.researchQuestion, opts.proposedConcepts), study)
  const refused = concepts.proposal?.rejected.filter((r) => r.reason !== 'već je pojam teme').length ?? 0
  if (refused) warnings.push(`Odbijeno ${refused} predloženih pojmova teme (nisu u temi ni pitanju ili nisu prijevod iz rječnika).`)

  // Kratki kljucni upiti iz teme uvijek postoje (deterministicki); cijela recenica teme nikad nije jedini upit.
  const built = buildQueries({ topic, researchQuestion: opts.researchQuestion })
  const fromConcepts = conceptQueries(concepts)
  const seeds = interleave(spec.researchPlan.queries.hr, spec.researchPlan.queries.en)
  let extras = (opts.extraQueries ?? []).map((q) => q.trim()).filter(Boolean)
  if (opts.expand) {
    try { extras = [...extras, ...(await expandQueries(opts.expand, { topic, seeds: [...seeds, ...interleave(built.hr, built.en)], max: 6 }))] } catch { warnings.push('Prosirenje upita modelom nije uspjelo; koristim upite iz teme i plana.') }
  }
  // Redoslijed (najvise `maxQ` po bazi): pojmovni upiti (jezgra teme, hr i en) naizmjence s upitima korisnika i modela,
  // zatim prvi upiti plana, upiti iz teme i ostatak. Opce rijeci same nikad nisu upit (queries.ts).
  // Pravo: glavni pojam s pravnim kvalifikatorom ide ispred golog pojma ("employee monitoring" sam vraca tehnicke naslove).
  const legal = spec.discipline === 'pravo' ? legalQueries(concepts, `${topic} ${opts.researchQuestion ?? ''}`) : null
  const bareHead = new Set([concepts.head?.en, concepts.head?.hr].filter((q): q is string => Boolean(q)).map((q) => q.toLowerCase()))
  const conceptual = legal ? [...interleave(legal.en, legal.hr), ...interleave(fromConcepts.en, fromConcepts.hr).filter((q) => !bareHead.has(q.toLowerCase()))] : interleave(fromConcepts.en, fromConcepts.hr)
  const fromTopic = interleave(built.hr, built.en)
  const head: string[] = []
  for (let i = 0; i < Math.max(conceptual.length, extras.length); i += 1) { if (conceptual[i]) head.push(conceptual[i]); if (extras[i]) head.push(extras[i]) }
  const queries = uniqueQueries([...head, ...seeds.slice(0, 3), ...fromTopic.slice(0, 2), ...seeds.slice(3), ...fromTopic.slice(2)])
  if (!queries.length && topic.trim()) queries.push(...contentFallback(topic))
  const coverage: CoverageRow[] = []
  const entries: Array<{ candidate: SourceCandidate; row: number }> = []
  const done = new Set<string>()
  const ctxFor = { http, env, limit: perQuery, yearFrom: filters.yearFrom ?? undefined, now }
  let planHasOpenAlex = false
  let planHasHrcak = false
  // Potvrda web pogodaka u registrima tece usporedo s pretragom registara (vlastiti rok), rezultati se spajaju prije dedupea.
  const webResolved: Promise<ResolvedWebHit[]> = opts.web?.length
    ? resolveWebHits(opts.web, { http, env, now, ...(opts.http ? {} : { landingHttp: createFullTextHttpClient(env) }), deadlineAt: started + (opts.webResolveMs ?? 25_000), ...opts.webResolve })
    : Promise.resolve([])

  // Plan bez ijednog opceg registra (pravo: HeinOnline, sudska praksa; tehnika: IEEE, ACM, arXiv; medicina samo PubMed)
  // ne bi dao nijedan automatski izvor. OpenAlex i Crossref pokrivaju sve struke, pa idu na kraj kao nadopuna plana
  // (vidljivo u zapisu pretrage), nikad ispred baza koje plan struke navodi.
  const databases = searchDatabases(spec)
  for (const db of databases) {
    const ids = connectorsForDatabase(db.name)
    if (ids.includes('openalex')) planHasOpenAlex = true
    if (ids.includes('hrcak')) planHasHrcak = true
    if (!ids.length) {
      coverage.push({ database: db.name, connector: null, query: null, status: 'skipped', hits: 0, passedFilters: 0, kept: 0,
        note: db.access === 'institucijski' ? 'Institucijska baza: pretrazi ručno preko ustanove.' : 'Nema automatskog konektora: pretrazi ručno.' })
      continue
    }
    // Konektori jedne baze rade istodobno, ali se rezultati spajaju redoslijedom plana (deterministicki).
    const results = await Promise.all(ids.map(async (id) => {
      const rows: CoverageRow[] = []
      const found: Array<{ candidate: SourceCandidate; local: number }> = []
      const connector = registry[id]
      if (connector.manual) {
        const res = await connector.search(queries[0] ?? topic, ctxFor)
        rows.push({ database: db.name, connector: id, query: null, status: 'manual', hits: 0, passedFilters: 0, kept: 0, manualLink: res.manualLink, note: res.note })
        return { rows, found }
      }
      if (connector.requiresEnv && !env[connector.requiresEnv]?.trim()) {
        rows.push({ database: db.name, connector: id, query: null, status: 'skipped', hits: 0, passedFilters: 0, kept: 0, note: `Preskočeno: nedostaje ${connector.requiresEnv}.` })
        return { rows, found }
      }
      for (const q of queries.slice(0, maxQ)) {
        const key = `${id}\u0000${q}`
        if (done.has(key)) continue
        done.add(key)
        if (opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs) {
          rows.push({ database: db.name, connector: id, query: q, status: 'skipped', hits: 0, passedFilters: 0, kept: 0, note: 'Preskočeno: isteklo vrijeme pretrage.' })
          continue
        }
        const row: CoverageRow = { database: db.name, connector: id, query: q, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }
        const local = rows.push(row) - 1
        try {
          const res = await connector.search(connector.booleanQuery ? q : plainQuery(q), ctxFor)
          // Registar bez dostupnog indeksa (Hrčak) vraca poveznicu za rucnu pretragu: to nije "ok s 0 pogodaka".
          if (res.manualLink && !res.candidates.length) {
            row.status = 'manual'; row.manualLink = res.manualLink; row.note = res.note; row.query = null
            break
          }
          row.hits = res.candidates.length
          for (const candidate of res.candidates) found.push({ candidate, local })
        } catch (error) {
          row.status = 'error'
          row.error = error instanceof SourceError ? error.code : 'unknown'
        }
      }
      return { rows, found }
    }))
    for (const r of results) {
      const offset = coverage.length
      coverage.push(...r.rows)
      for (const f of r.found) entries.push({ candidate: f.candidate, row: offset + f.local })
    }
  }

  // Hrčak: lokalni indeks metapodataka (OAI-PMH, connectors/hrcak.ts) za sve discipline, i kad ga plan ne navodi.
  // Kandidati idu kroz isti filter relevantnosti kao ostali registri.
  if (!planHasHrcak) {
    for (const q of uniqueQueries([topic, ...croatianQueries(concepts), ...fromConcepts.en]).slice(0, 5)) {
      const res = await registry.hrcak.search(q, ctxFor)
      if (res.manualLink) { coverage.push({ database: 'Hrčak (hrvatski časopisi, lokalni indeks)', connector: 'hrcak', query: null, status: 'manual', hits: 0, passedFilters: 0, kept: 0, manualLink: res.manualLink, ...(res.note ? { note: res.note } : {}) }); break }
      const row = coverage.push({ database: 'Hrčak (hrvatski časopisi, lokalni indeks)', connector: 'hrcak', query: q, status: 'ok', hits: res.candidates.length, passedFilters: 0, kept: 0, ...(res.note ? { note: res.note } : {}) }) - 1
      for (const candidate of res.candidates) entries.push({ candidate, row })
    }
  }

  // Hrvatski radovi: Hrčak nema API za pretragu (OAI-PMH je samo za skupljanje, /pretraga je zabranjena u robots.txt),
  // a OpenAlex indeksira hrvatske casopise i repozitorije. Pojmovni hrvatski upiti uz filtar jezika `hr|sh` (OpenAlex
  // hrvatske radove cesto vodi kao srpskohrvatske), te isti upiti u Crossrefu (Hrčak casopisi imaju DOI-je preko Srca).
  const hrAllowed = !filters.languages || filters.languages.includes('hr')
  const crossrefInPlan = databases.some((db) => connectorsForDatabase(db.name).includes('crossref'))
  if (hrAllowed && (planHasOpenAlex || crossrefInPlan)) {
    const hrRuns: Array<{ database: string; connector: ProviderId; run: (q: string) => Promise<{ candidates: SourceCandidate[] }> }> = []
    if (planHasOpenAlex && !opts.connectors?.openalex) hrRuns.push({ database: 'OpenAlex (hrvatski radovi)', connector: 'openalex', run: (q) => openalexSearch(q, ctxFor, { language: ['hr', 'sh'] }) })
    if (crossrefInPlan) hrRuns.push({ database: 'Crossref (hrvatski radovi)', connector: 'crossref', run: (q) => registry.crossref.search(plainQuery(q), ctxFor) })
    for (const q of croatianQueries(concepts)) {
      for (const r of hrRuns) {
        if (opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs) break
        // OpenAlex s filtrom jezika je drugi zahtjev od istog upita bez filtra; Crossref je isti zahtjev kao u petlji baza.
        const key = `${r.connector}${r.connector === 'openalex' ? ':hr' : ''}\u0000${q}`
        if (done.has(key)) continue
        done.add(key)
        const row = coverage.push({ database: r.database, connector: r.connector, query: q, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }) - 1
        try {
          const res = await r.run(q)
          coverage[row].hits = res.candidates.length
          for (const candidate of res.candidates) entries.push({ candidate, row })
        } catch (error) {
          coverage[row].status = 'error'
          coverage[row].error = error instanceof SourceError ? error.code : 'unknown'
        }
      }
    }
  }

  // Pravo: isti pravni upiti u OpenAlexu s filtrom podrucja "drustvene znanosti" (uklj. pravo, polje 33): bez njega upiti o nadzoru
  // zaposlenika vracaju radove iz racunarstva (Android, IoT). Zasebna baza u zapisu pretrage, vidljiva studentu.
  if (legal && planHasOpenAlex && !opts.connectors?.openalex) {
    for (const q of uniqueQueries([...legal.en, ...legal.hr]).slice(0, 5)) {
      if (opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs) break
      const key = `openalex:law\u0000${q}`
      if (done.has(key)) continue
      done.add(key)
      const row = coverage.push({ database: 'OpenAlex (pravo i društvene znanosti)', connector: 'openalex', query: q, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }) - 1
      try {
        const res = await openalexSearch(q, ctxFor, { fields: [LAW_FIELD_ID] })
        coverage[row].hits = res.candidates.length
        for (const candidate of res.candidates) entries.push({ candidate, row })
      } catch (error) {
        coverage[row].status = 'error'
        coverage[row].error = error instanceof SourceError ? error.code : 'unknown'
      }
    }
  }

  // Knjige i poglavlja: opci upiti vracaju uglavnom clanke, pa profil koji trazi knjige (spec.minSources.books) i kosara "knjige" ostaju
  // prazni. Isti pojmovni upiti (hr i en) idu u OpenAlex (type book, book-chapter) i Crossref (type book, monograph, edited-book, book-chapter).
  if (spec.sourceMix.books > 0 || (spec.minSources.books ?? 0) > 0) {
    // Upiti za knjige: glavni pojam uz svaki jak pojam teme (concepts.ts bookQueries), tek zatim opci upiti iz teme.
    const forBooks = conceptBookQueries(concepts, 3)
    const bookQueries = uniqueQueries([...interleave(forBooks.en, forBooks.hr).slice(0, 4), ...fromConcepts.en.slice(0, 1), ...croatianQueries(concepts).slice(0, 1), ...built.en.slice(0, 1), ...built.hr.slice(0, 1)]).slice(0, 5)
    const runs: Array<{ database: string; connector: ProviderId; run: (q: string) => Promise<{ candidates: SourceCandidate[] }> }> = []
    if ((planHasOpenAlex || !databases.some((db) => connectorsForDatabase(db.name).includes('crossref'))) && !opts.connectors?.openalex) runs.push({ database: 'OpenAlex (knjige i poglavlja)', connector: 'openalex', run: (q) => openalexSearch(q, ctxFor, { types: ['book', 'book-chapter'] }) })
    if (!opts.connectors?.crossref) runs.push({ database: 'Crossref (knjige i poglavlja)', connector: 'crossref', run: (q) => crossrefSearchBooks(plainQuery(q), ctxFor) })
    const booksBefore = entries.length
    for (const q of bookQueries) for (const r of runs) {
      if (opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs) break
      const key = `${r.connector}:books\u0000${q}`
      if (done.has(key)) continue
      done.add(key)
      const row = coverage.push({ database: r.database, connector: r.connector, query: q, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }) - 1
      try {
        const res = await r.run(q)
        coverage[row].hits = res.candidates.length
        for (const candidate of res.candidates) entries.push({ candidate, row })
      } catch (error) {
        coverage[row].status = 'error'
        coverage[row].error = error instanceof SourceError ? error.code : 'unknown'
      }
    }
    if (runs.length && entries.length === booksBefore) warnings.push('Pretraga knjiga (OpenAlex, Crossref) nije vratila nijednu knjigu ni poglavlje: dodaj knjige ručno (knjižnica fakulteta, Google Scholar).')
  }

  // Jezik studija (strani jezik, filologija): upiti na tom jeziku iz rjecnika strucnih pojmova, OpenAlex s filtrom jezika.
  for (const { language, queries: studyQs } of studyQueryList) {
    if (!studyQs.length) { warnings.push(`Nema rječnika pojmova za pretragu na jeziku studija (${language.adjective}) iz teme; dodaj upite na tom jeziku ručno.`); continue }
    const runs: Array<{ database: string; connector: ProviderId; run: (q: string) => Promise<{ candidates: SourceCandidate[] }> }> = []
    if (planHasOpenAlex && !opts.connectors?.openalex) runs.push({ database: `OpenAlex (${language.adjective} radovi)`, connector: 'openalex', run: (q) => openalexSearch(q, ctxFor, { language: [language.code] }) })
    if (databases.some((db) => connectorsForDatabase(db.name).includes('crossref'))) runs.push({ database: `Crossref (${language.adjective} radovi)`, connector: 'crossref', run: (q) => registry.crossref.search(plainQuery(q), ctxFor) })
    for (const q of studyQs) for (const r of runs) {
      if (opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs) break
      const key = `${r.connector}:${language.code}\u0000${q}`
      if (done.has(key)) continue
      done.add(key)
      const row = coverage.push({ database: r.database, connector: r.connector, query: q, status: 'ok', hits: 0, passedFilters: 0, kept: 0 }) - 1
      try {
        const res = await r.run(q)
        coverage[row].hits = res.candidates.length
        for (const candidate of res.candidates) entries.push({ candidate, row })
      } catch (error) {
        coverage[row].status = 'error'
        coverage[row].error = error instanceof SourceError ? error.code : 'unknown'
      }
    }
  }

  // Temeljni radovi o glavnom pojmu (OpenAlex): samo kad plan ima OpenAlex i nije iskljuceno.
  const classicByKey = new Map<string, { evidence: ClassicEvidence; rank: number }>()
  // Korak zove OpenAlex izravno (sort, filtri, referenced_works); kad je konektor OpenAlexa zamijenjen (testovi, usmjerivac), iskljucen je osim ako ga se izricito trazi.
  if ((opts.classics ?? (planHasOpenAlex && !opts.connectors?.openalex)) && concepts.head && !(opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs)) {
    const res = await findClassics({ http, env, concepts, now, discipline: spec.discipline, timeoutMs: classicsTimeoutMs(Date.now() - started, opts.deadlineMs) })
    // Zajednicko citiranje je jaci dokaz (paket: snowball unatrag do temeljnih tekstova): prva tri mjesta su njegova,
    // zatim naizmjence s najcitiranijima, da oba dokaza dobiju mjesto.
    const co = res.hits.filter((h) => h.evidence.kind === 'cocited')
    const mc = res.hits.filter((h) => h.evidence.kind === 'mostCited')
    const mixed: typeof res.hits = [...co.slice(0, 3)]
    for (let i = 0; i < Math.max(co.length - 3, mc.length); i += 1) { if (co[3 + i]) mixed.push(co[3 + i]); if (mc[i]) mixed.push(mc[i]) }
    for (const r of res.rows) {
      const row = coverage.push({ database: 'OpenAlex (temeljni radovi)', connector: 'openalex', query: r.query, status: r.status, hits: r.hits, passedFilters: 0, kept: 0, ...(r.error ? { error: r.error } : {}) }) - 1
      if (r === res.rows[res.rows.length - 1]) for (const [rank, h] of mixed.entries()) {
        entries.push({ candidate: h.candidate, row })
        classicByKey.set(h.candidate.doi ? `doi:${h.candidate.doi}` : `t:${titleKey(h.candidate.title)}`, { evidence: h.evidence, rank })
      }
    }
    if (res.rows.some((r) => r.status === 'error')) warnings.push('Korak temeljnih radova (OpenAlex) nije potpuno uspio; temeljne radove dodaj ručno.')
  }

  // Primarni izvori EU (katalog ugovora po CELEX broju, bez mreze) i rucni prijedlozi sluzbenih dokumenata.
  const primaryReason = new Map<string, string>()
  const treaties = treatyCandidates(concepts, now)
  if (treaties.length) {
    const row = coverage.push({ database: 'EUR-Lex (ugovori EU)', connector: 'eurlex', query: concepts.euAreas.join(', ') || 'EU', status: 'ok', hits: treaties.length, passedFilters: 0, kept: 0,
      note: 'Katalog ugovora po CELEX broju, bez mrežnog dohvata (EUR-Lex automatskom klijentu vraća WAF izazov koji Katedra ne rješava).' }) - 1
    for (const t of treaties) { entries.push({ candidate: t.candidate, row }); primaryReason.set(t.candidate.id, t.reason) }
  }
  // Pravo: propisi iz kataloga (bez mreze) kao primarni izvori, i rucni prijedlozi sudske prakse (legal-catalog.ts).
  const legalText = `${topic} ${opts.researchQuestion ?? ''}`
  const legalActs = legalActCandidates(legalText, spec.discipline, now)
  if (legalActs.length) {
    const row = coverage.push({ database: 'Propisi RH i EU (katalog akata)', connector: null, query: null, status: 'ok', hits: legalActs.length, passedFilters: 0, kept: 0,
      note: LEGAL_CATALOG_NOTE }) - 1
    for (const t of legalActs) { entries.push({ candidate: t.candidate, row }); primaryReason.set(t.candidate.id, t.reason) }
  }
  const caseHints = legalCaseSuggestions(legalText, spec.discipline)
  if (caseHints.length) warnings.push('Sudska praksa nije dio automatskog popisa izvora i ne ulazi u probir: pronađi presude po poveznicama u zapisu pretrage i dodaj ih ručno.')
  for (const m of caseHints) coverage.push({ database: m.database, connector: null, query: null, status: 'manual', hits: 0, passedFilters: 0, kept: 0, manualLink: m.manualLink, note: m.note })
  for (const m of officialSuggestions(concepts)) coverage.push({ database: m.database, connector: null, query: null, status: 'manual', hits: 0, passedFilters: 0, kept: 0, manualLink: m.manualLink, note: m.note })

  // Web pogoci idu na kraj popisa unosa: kod spajanja istog rada metapodaci registra imaju prednost pred modelovim
  // prijedlogom (mergeCandidates prvom unosu), a web pogodak zadrzava oznaku porijekla i prednost u poretku.
  const resolved = await webResolved
  if (resolved.length) {
    const confirmedCount = resolved.filter((r) => r.via && r.via !== 'landing').length
    const landingCount = resolved.filter((r) => r.via === 'landing').length
    const row = coverage.push({ database: 'Web pretraga modelom (Anthropic web_search)', connector: WEB_PROVIDER, query: null, status: 'ok', hits: resolved.length, passedFilters: 0, kept: 0,
      note: `Poveznice iz stvarnih rezultata pretrage; ${confirmedCount} od ${resolved.length} potvrđeno u registru (Hrčak, Crossref, OpenAlex)${landingCount ? `, a ${landingCount} meta oznakama stranice rada (repozitorij, Hrčak)` : ''}.` }) - 1
    for (const r of resolved) entries.push({ candidate: r.candidate, row })
  }
  // Razlog modela za web pogodak (podatak za studenta, ne presuda) po id-u, DOI-ju i naslovu: spojeni rad moze dobiti id registra.
  const webWhy = new Map<string, string>()
  for (const r of resolved) {
    if (!r.hit.why) continue
    for (const key of [r.candidate.id, r.candidate.doi ? `doi:${r.candidate.doi}` : '', `t:${titleKey(r.candidate.title)}`]) if (key && !webWhy.has(key)) webWhy.set(key, r.hit.why)
  }

  // Registar ciji su SVI upiti vratili 0 pogodaka (uz status "ok") nije dokaz da izvora nema: student to mora vidjeti.
  const perDatabase = new Map<string, CoverageRow[]>()
  for (const r of coverage) if (r.connector && r.query !== null && r.status !== 'skipped') perDatabase.set(r.database, [...(perDatabase.get(r.database) ?? []), r])
  for (const [database, list] of perDatabase) {
    if (list.length >= 2 && list.every((r) => r.status === 'ok' && r.hits === 0)) warnings.push(`${database}: svih ${list.length} upita vratilo je 0 pogodaka; popis možda nije potpun, provjeri upite ili pretraži registar ručno.`)
  }

  const leak = applyExclusion(entries.map((e) => e.candidate), opts.exclude)
  leak.excluded = leak.excluded.filter((e, i, all) => all.findIndex((o) => o.id === e.id) === i)
  if (leak.excluded.length) warnings.push(`Izuzeto ${leak.excluded.length} izvora po popisu izuzeća (zaštita od curenja).`)
  const dropped = new Set(leak.excluded.map((e) => e.id))
  const groups = dedupe(dropped.size ? entries.filter((e) => !dropped.has(e.candidate.id)) : entries)
  // Hrvatski pojmovi teme i engleski pojmovi iz plana: engleski upiti inace vracaju radove koji padnu na relevantnosti.
  // Svaki upit korisnika i modela (npr. "populism ideational approach") je zaseban skup pojmova: temeljni rad ima te pojmove u naslovu.
  const tokens = [keywordTokens(topic, spec.researchPlan.keywords), queryTokens([...spec.researchPlan.queries.en, ...built.en]), ...extras.map((q) => queryTokens([q])).filter((t) => t.length >= 2), ...studyQueryList.flatMap((l) => l.queries).map((q) => queryTokens([q])).filter((t) => t.length >= 2)]
  const recencyYears = filters.yearFrom !== null ? Math.max(1, now.getUTCFullYear() - filters.yearFrom) : 20
  const ranked: RankedSource[] = []
  const rows: Record<string, number[]> = {}
  for (const grp of groups) {
    // Rad koji je i registar vratio (ili potvrdio) nije vise "nepotvrden": napomena web pogotka otpada.
    const registryBacked = grp.candidate.provider.some((p) => p !== WEB_PROVIDER)
    const c = registryBacked && grp.candidate.registryNote?.startsWith(WEB_UNVERIFIED_NOTE) ? withoutNote(grp.candidate) : grp.candidate
    const fromWeb = c.provider.includes(WEB_PROVIDER)
    const classicHit = (c.doi ? classicByKey.get(`doi:${c.doi}`) : undefined) ?? classicByKey.get(`t:${titleKey(c.title)}`)
    // Pravo: citiranost ne cini nepravni empirijski rad temeljnim djelom; temelj struke su propisi i presude (katalog akata), pravni radovi ostaju.
    const classic = classicHit && (spec.discipline !== 'pravo' || isLegalWork(c)) ? classicHit : undefined
    const legal = primaryReason.get(c.id)
    if (!passesFilters(c, filters, { foundational: Boolean(classic || legal) })) continue
    const parts = scoreCandidate(c, tokens, { keywords: spec.researchPlan.keywords, now, recencyYears })
    // Presuda: primarni izvor iz kataloga i temeljni rad s dokazom citiranja su relevantni po dokazu;
    // ostali moraju pogoditi jezgru teme (concepts.ts) i proci najmanju relevantnost.
    let verdict: RelevanceVerdict | null
    if (legal) verdict = { level: 'relevant', basis: 'primarni', reason: legal }
    else if (classic) verdict = { level: 'relevant', basis: 'temeljni', reason: classicReason(classic.evidence) }
    else if (spec.discipline === 'pravo' && isOfficialPrimary(c) && conceptCoverage(c, concepts).head) verdict = { level: 'relevant', basis: 'primarni', reason: officialPrimaryReason(c) }
    else verdict = parts.relevance >= filters.minRelevance ? conceptVerdict(c, concepts) : null
    // Web pogodak je stvarni rezultat pretrage s razlogom modela, a registri mu cesto ne daju sazetak (repozitorij, Hrcak, sluzbena stranica):
    // kad razlog modela pogada pojam teme, a naslov ne, ide na "mozda" (probir odlucuje), umjesto da tiho otpadne.
    if (!verdict && fromWeb) {
      const whyText = webWhy.get(c.id) ?? (c.doi ? webWhy.get(`doi:${c.doi}`) : undefined) ?? webWhy.get(`t:${titleKey(c.title)}`)
      if (whyText && conceptVerdict({ title: `${c.title} ${whyText}`, abstract: null, type: c.type }, concepts)) verdict = { level: 'maybe', basis: 'pojmovi', reason: 'Pronađeno web pretragom; naslov ne pogađa pojmove teme, samo razlog modela, pa ga procijeni sam.' }
    }
    if (!verdict) continue
    for (const r of grp.rows) coverage[r].passedFilters += 1
    rows[c.id] = [...grp.rows]
    // Poredak: rad koji pogada vise pojmova teme (i glavni pojam) ide ispred rada s jednim pojmom.
    const cov = conceptCoverage(c, concepts)
    const score = Math.round((parts.score + 0.05 * Math.min(4, cov.groups) + (cov.head ? 0.1 : 0) + (fromWeb ? WEB_PRIORITY_BONUS : 0)) * 10_000) / 10_000
    const why = fromWeb ? webWhy.get(c.id) ?? (c.doi ? webWhy.get(`doi:${c.doi}`) : undefined) ?? webWhy.get(`t:${titleKey(c.title)}`) : undefined
    const reason = why ? `${verdict.reason} Web pretraga: ${why}` : verdict.reason
    ranked.push({ ...c, score, relevance: parts.relevance, bucket: bucketOf(c), relevanceLevel: verdict.level, relevanceReason: reason, relevanceBasis: verdict.basis, headHit: cov.head, ...(classic ? { classicRank: classic.rank, foundational: true } : {}) })
  }
  ranked.sort(rankOrder)
  // Isti rad pod dva zapisa (clanak i poglavlje istog naslova, razliciti DOI-ji): ostaje bolje rangiran.
  const seenTitles = new Set<string>()
  const unique = ranked.filter((r) => { const k = titleKey(r.title); if (seenTitles.has(k)) return false; seenTitles.add(k); return true })
  return { ranked: unique, coverage, queries, filters, warnings, retrievedAt: now.toISOString(), excluded: leak.excluded.map((e) => ({ id: e.id, title: e.title, reason: e.match.reason })), concepts: [...new Set(concepts.groups.filter((g) => !g.geo).map((g) => g.hr).filter((hr, i, all) => all.findIndex((o) => fold(o) === fold(hr)) === i))], rows, ...(concepts.proposal ? { conceptProposal: concepts.proposal } : {}) }
}

/** Ocjena modelom za skup: relevantni (do 3 x limit) i najboljih `limit` "mozda", redom bodova. */
export function screenItems(pool: DiscoverPool, limit: number, minBooks = 0): RankedSource[] {
  const relevant = pool.ranked.filter((r) => r.relevanceLevel === 'relevant').slice(0, limit * 3)
  const maybe = pool.ranked.filter((r) => r.relevanceLevel === 'maybe').slice(0, limit)
  const items = [...relevant, ...maybe]
  // Profil koji trazi knjige: knjige slabijeg ranga (clanci ih bodovima nadmasuju) ipak idu u probir, najmanje dvostruko vise od minimuma.
  if (minBooks > 0) {
    const have = new Set(items.map((r) => r.id))
    const books = pool.ranked.filter((r) => r.bucket === 'books' && !have.has(r.id))
    const inItems = items.filter((r) => r.bucket === 'books').length
    items.push(...books.slice(0, Math.max(0, minBooks * 2 - inItems)))
  }
  return items
}

/** Oznaka izvora dopunjenog do najmanjeg broja (vidi student u panelu izvora). */
export const TOP_UP_LABEL = 'dopuna do minimuma: potvrdi'

/**
 * Dopuna do spec.minSources.total kad odabir ne dosize minimum: prvo kandidati koje je model ocijenio "da" (a po pojmovima
 * su samo "mozda"), zatim "mozda" modela; svi imaju barem jedan pojam teme (prosli su concepts.ts), rangirano po bodovima.
 * Kandidat s ocjenom "ne" je vec izbacen iz `judged` i nikad ne ulazi.
 */
function topUpToMinimum(picked: RankedSource[], judged: RankedSource[], minimum: number, limit: number = minimum, reasons: ReadonlyMap<string, string> = new Map(), discipline?: string): RankedSource[] {
  if (picked.length >= Math.max(minimum, 1) && picked.length >= limit) return []
  const taken = new Set(picked.map((p) => p.id))
  // Dopuna ne unosi izvore koje je model sam oznacio kao drugu regiju, populaciju ili jezik (isOffTopicReason): radije kraci popis s porukom.
  const pool = judged.filter((r) => !taken.has(r.id) && r.screening !== 'no' && (r.screening === 'yes' || r.screening === 'maybe') && !isOffTopicReason(reasons.get(r.id), { discipline, candidate: r }))
  const tier = (r: RankedSource) => (r.screening === 'yes' ? 0 : 1)
  pool.sort((a, b) => tier(a) - tier(b) || b.score - a.score)
  const out: RankedSource[] = []
  for (const r of pool) {
    const count = picked.length + out.length
    if (count >= limit) break
    // "Da" modela s razlogom uz pogodjen glavni pojam teme (dva neovisna dokaza) je prihvacen izvor, ne dopuna: ulazi do limita, bez oznake.
    if (r.screening === 'yes' && modelReason(r) && r.headHit === true) { out.push({ ...r, relevanceLevel: 'relevant' as const, relevanceBasis: 'model' as const }); continue }
    // Ostalo ulazi samo do minimuma, s oznakom dopune (cilj je mjesavina do limita, ali ne sumnjivima).
    if (count < minimum) out.push({ ...r, relevanceLevel: 'relevant' as const, relevanceReason: `${TOP_UP_LABEL}. ${r.relevanceReason ?? ''}`.trim() })
  }
  return out
}

/** Razlog modela uz izvor (relevanceReason nosi "Ocjena: ..." samo kad je model dao razlog). */
const modelReason = (r: RankedSource) => /\bOcjena: \S/.test(r.relevanceReason ?? '')

/**
 * Redoslijed za dohvat punog teksta i prikaz: prvo izvori koje je model prihvatio ("da" s razlogom) i oni koji pogadaju glavni pojam
 * teme, tek zatim ostali; unutar iste razine po bodovima. Dopuna do minimuma ide na kraj. Dohvat punog teksta ide redom popisa
 * (ogranicen brojem), pa nerelevantni izvori ne smiju dobiti tekst prije kljucnih.
 */
export function relevanceTier(r: RankedSource): number {
  if (r.relevanceReason?.startsWith(TOP_UP_LABEL)) return 3
  if (r.screening === 'yes' && modelReason(r)) return 0
  if (r.relevanceBasis === 'primarni' || r.relevanceBasis === 'temeljni' || r.headHit) return 1
  return 2
}

const byTier = (a: RankedSource, b: RankedSource) => relevanceTier(a) - relevanceTier(b) || rankOrder(a, b)

/**
 * Profil koji trazi knjige (spec.minSources.books): popis bez dovoljno knjiga dopunjuje se knjigama koje je model ocijenio "da" ili "mozda"
 * (nikad "ne" ni drugu regiju, populaciju ili jezik), po bodovima. Knjiga ulazi umjesto najslabijeg clanka dopune, a ako dopune nema, umjesto
 * najslabijeg nezasticenog izvora; zasticeni su temeljni radovi, primarni izvori i izvori koje je model prihvatio ("da" s razlogom).
 * Bez ocjene modela knjige ulaze samo ako su po pojmovima relevantne. Vraca novi popis i broj dodanih knjiga.
 */
export function ensureBooks(picked: RankedSource[], judged: RankedSource[], minBooks: number, reasons: ReadonlyMap<string, string> | null, discipline?: string): { picked: RankedSource[]; added: number } {
  const isBook = (r: RankedSource) => r.bucket === 'books'
  const have = picked.filter(isBook).length
  if (minBooks <= 0 || have >= minBooks) return { picked, added: 0 }
  const taken = new Set(picked.map((p) => p.id))
  const tier = (r: RankedSource) => (r.screening === 'yes' ? 0 : 1)
  const eligible = judged
    .filter((r) => isBook(r) && !taken.has(r.id) && (reasons ? (r.screening === 'yes' || r.screening === 'maybe') && !isOffTopicReason(reasons.get(r.id), { discipline, candidate: r }) : r.relevanceLevel === 'relevant'))
    .sort((a, b) => tier(a) - tier(b) || b.score - a.score || (a.id < b.id ? -1 : 1))
  let out = [...picked]
  let added = 0
  const protectedPick = (p: RankedSource) => isBook(p) || p.classicRank !== undefined || p.foundational === true || p.bucket === 'primary' || p.relevanceBasis === 'primarni' || p.relevanceBasis === 'temeljni' || (p.screening === 'yes' && modelReason(p))
  for (const book of eligible) {
    if (have + added >= minBooks) break
    const entry: RankedSource = book.screening === 'yes' && modelReason(book) ? { ...book, relevanceLevel: 'relevant', relevanceBasis: 'model' } : { ...book, relevanceLevel: 'relevant', relevanceReason: `${TOP_UP_LABEL}. ${book.relevanceReason ?? ''}`.trim() }
    const victims = out.filter((p) => !protectedPick(p)).sort((a, b) => Number(Boolean(b.relevanceReason?.startsWith(TOP_UP_LABEL))) - Number(Boolean(a.relevanceReason?.startsWith(TOP_UP_LABEL))) || a.score - b.score || (a.id < b.id ? 1 : -1))
    const victim = victims[0]
    if (!victim) { out.push(entry); added += 1; continue }
    out = out.filter((p) => p.id !== victim.id)
    out.push(entry)
    added += 1
  }
  return { picked: out, added }
}

export interface ModelScreening { verdicts: Map<string, ScreenVerdict>; reasons: Map<string, string> }

/**
 * Odabir iz skupa (bez mreze). U rad ide samo 'relevant'; s ocjenom modela relevantan je samo izvor koji je
 * relevantan i po pojmovima (ili dokazu) I koji model prihvati s razlogom. Bez dovoljno relevantnih popis je kraci
 * (nikad se ne dopunjuje sumnjivima) i meetsMinSources je false.
 */
export function selectFromPool(pool: DiscoverPool, input: { spec: PaperSpec; limit?: number; screening?: ModelScreening | null }): DiscoverResult {
  const { spec } = input
  const limit = Math.max(1, Math.min(100, Math.max(input.limit ?? 30, spec.minSources.total)))
  const warnings = [...pool.warnings]
  const coverage = pool.coverage.map((r) => ({ ...r, kept: 0 }))
  // Bez ocjene modelom (produkcijska ruta) presuda je jos stroza: po pojmovima relevantan rad bez glavnog pojma teme
  // (npr. "politicari na drustvenim mrezama" bez populizma) ide na "mozda". Temeljni rad i primarni izvor imaju vlastiti dokaz.
  let judged = input.screening ? pool.ranked : pool.ranked.map((r) => (r.relevanceLevel === 'relevant' && r.relevanceBasis === 'pojmovi' && r.headHit === false
    ? { ...r, relevanceLevel: 'maybe' as const, relevanceReason: `${r.relevanceReason ?? ''} Bez glavnog pojma teme (${pool.concepts[0] ?? ''}); potvrdi ručno.`.trim() }
    : r))
  if (input.screening) {
    const { verdicts, reasons } = input.screening
    judged = []
    for (const r of pool.ranked) {
      const v = verdicts.get(r.id)
      if (v === 'no') continue
      const why = reasons.get(r.id)
      // Primarni izvor (katalog akata, ugovori EU) ima vlastiti dokaz: model ga ne spusta na "mozda"; samo presuda "ne" ga izbacuje.
      if (r.relevanceBasis === 'primarni' && r.relevanceLevel === 'relevant') judged.push({ ...r, ...(v ? { screening: v } : {}), ...(why ? { relevanceReason: `${r.relevanceReason ?? ''} Ocjena: ${why}`.trim() } : {}) })
      else if (v === 'yes' && why && r.relevanceLevel === 'relevant') judged.push({ ...r, screening: v, relevanceBasis: 'model', relevanceReason: `${r.relevanceReason ?? ''} Ocjena: ${why}`.trim() })
      else judged.push({ ...r, ...(v ? { screening: v } : {}), relevanceLevel: 'maybe', relevanceReason: `${r.relevanceReason ?? ''}${why ? ` Ocjena: ${why}` : v ? '' : ' Nije ocijenjeno.'}`.trim() })
    }
  }
  const relevant = judged.filter((r) => r.relevanceLevel === 'relevant')
  const balanced = balance(relevant, spec.sourceMix, limit)
  const concept = coreConcept(pool.concepts[0] ?? '')
  const conceptTokens = [...new Set(tokenize([concept.hr, concept.en].filter(Boolean).join(' ')))]
  const basePicked = preferOpenCopies(ensureClassics(ensureTheoryShare(ensureLanguageShare(balanced.picked, relevant, pool.filters, limit), relevant, conceptTokens, limit, []), relevant, limit), relevant, conceptTokens)
  const topUp = input.screening ? topUpToMinimum(basePicked, judged, spec.minSources.total, limit, input.screening.reasons, spec.discipline) : []
  const isLabelled = (r: RankedSource) => Boolean(r.relevanceReason?.startsWith(TOP_UP_LABEL))
  // Profil koji trazi knjige: manjak se dopunjuje knjigama koje je model ocijenio "da" ili "mozda" (ne drugu regiju), umjesto najslabije dopune.
  const withBooks = ensureBooks([...basePicked, ...topUp], judged, spec.minSources.books ?? 0, input.screening?.reasons ?? null, spec.discipline)
  const merged = withBooks.picked
  const picked = [...merged.filter((r) => !isLabelled(r)).sort(byTier), ...merged.filter(isLabelled)]
  const mergedIds = new Set(merged.map((r) => r.id))
  const labelled = topUp.filter((r) => isLabelled(r) && mergedIds.has(r.id)).length
  const accepted = topUp.filter((r) => !isLabelled(r) && mergedIds.has(r.id)).length
  if (labelled > 0) warnings.push(`${labelled} izvora dopunjeno do najmanjeg broja (${spec.minSources.total}): model ih je ocijenio "da" ili "možda", ali ne pogađaju jezgru teme dovoljno čvrsto. Svaki nosi oznaku "${TOP_UP_LABEL}"; potvrdi ih ili ukloni.`)
  if (accepted > 0) warnings.push(`${accepted} izvora uvršteno jer ih je model prihvatio ("da" s razlogom), a pogađaju glavni pojam teme, iako ostali pojmovi pogađaju samo djelomično.`)
  if (withBooks.added > 0) warnings.push(`${withBooks.added} ${withBooks.added === 1 ? 'knjiga uvrštena' : 'knjige uvrštene'} da se dosegne najmanji broj knjiga profila (${spec.minSources.books}): model ih je ocijenio "da" ili "možda" (ne druga regija, populacija ili jezik). Provjeri ih prije korištenja; knjige često imaju otvoren samo sažetak.`)
  const target = balanced.report.target
  const actual = Object.fromEntries(BUCKETS.map((b) => [b, picked.filter((p) => p.bucket === b).length])) as Record<MixBucket, number>
  const report: MixReport = { target, actual, shortfall: Object.fromEntries(BUCKETS.map((b) => [b, Math.max(0, target[b] - actual[b])])) as Record<MixBucket, number> }
  for (const c of picked) for (const r of pool.rows[c.id] ?? []) if (coverage[r]) coverage[r].kept += 1
  const pickedIds = new Set(picked.map((p) => p.id))
  const maybe = judged.filter((r) => r.relevanceLevel === 'maybe' && !pickedIds.has(r.id)).slice(0, limit)
  // Pricuva za probir modelom: po pojmovima (ili dokazu) relevantni iz skupa koji nisu odabrani, i oni koje je stroza
  // presuda bez modela spustila na "mozda" (bez glavnog pojma). Model je jedini koji ih moze pustiti u rad.
  const reserve = input.screening ? [] : pool.ranked.filter((r) => r.relevanceLevel === 'relevant' && !pickedIds.has(r.id)).slice(0, limit)

  const meetsMinSources = picked.length >= spec.minSources.total
  if (!meetsMinSources) warnings.push(`Pronađeno ${picked.length} relevantnih od najmanje ${spec.minSources.total} izvora: proširi upite, prihvati izvore s popisa "možda relevantno" ili dodaj izvore ručno.`)
  // Dopuna je preskocila izvore koje je model oznacio kao drugu regiju, populaciju ili jezik: student mora znati zasto popis staje ispod minimuma.
  const offTopic = input.screening && !meetsMinSources ? judged.filter((r) => !pickedIds.has(r.id) && r.screening !== 'no' && (r.screening === 'yes' || r.screening === 'maybe') && isOffTopicReason(input.screening!.reasons.get(r.id), { discipline: spec.discipline, candidate: r })).length : 0
  if (offTopic) warnings.push(`Popis staje ispod najmanjeg broja namjerno: ${offTopic} izvora koje je model označio kao drugu regiju, populaciju ili jezik ne pogađa pitanje rada, pa ih dopuna ne uvrštava. Prijedlog: proširi upite hrvatskim i regionalnim pojmovima, dodaj izvore ručno ili prihvati izvore s popisa "možda relevantno" koje sam procijeniš relevantnima.`)
  for (const b of BUCKETS) if (report.shortfall[b] > 0 && report.target[b] > 0) warnings.push(`Mješavina: nedostaje ${report.shortfall[b]} izvora vrste "${b}" (registri ih ne pokrivaju ili ih nema u rezultatima).`)
  const needBooks = spec.minSources.books ?? 0
  if (needBooks > 0 && actual.books < needBooks) warnings.push(`Profil traži najmanje ${needBooks} ${needBooks === 1 ? 'knjigu' : 'knjige'}, a u popisu ih je ${actual.books}: dodaj ${needBooks - actual.books === 1 ? 'knjigu' : 'knjige'} ručno ili prihvati knjige s popisa "možda relevantno".`)
  const failed = coverage.filter((r) => r.status === 'error').length
  if (failed) warnings.push(`${failed} poziva registrima nije uspjelo; popis je možda nepotpun.`)
  return { candidates: picked, coverage, mix: report, queries: pool.queries, filters: pool.filters, meetsMinSources, warnings, retrievedAt: pool.retrievedAt, excluded: pool.excluded, maybe, concepts: pool.concepts, reserve, openCopies: countOpenCopies(picked), ...(pool.conceptProposal ? { conceptProposal: pool.conceptProposal } : {}) }
}

export async function discoverSources(opts: DiscoverOptions): Promise<DiscoverResult> {
  const pool = await gatherPool(opts)
  let screening: ModelScreening | null = null
  if (opts.screen) {
    const items = screenItems(pool, Math.max(opts.limit ?? 30, opts.spec.minSources.total), opts.spec.minSources.books ?? 0)
    try {
      screening = await screenCandidates(items, opts.screen, { topic: opts.topic, researchQuestion: opts.researchQuestion, aspects: pool.concepts, inclusion: inclusionWithStudyLanguages(opts.spec.researchPlan.inclusion, studyLanguages(opts.studyText)), exclusion: opts.spec.researchPlan.exclusion, discipline: opts.spec.discipline })
    } catch (error) {
      if (error instanceof ScreenPending) throw error
      pool.warnings.push('Ocjena relevantnosti modelom nije uspjela; vrijedi stroga presuda po pojmovima teme.')
    }
  }
  return selectFromPool(pool, { spec: opts.spec, limit: opts.limit, screening })
}
