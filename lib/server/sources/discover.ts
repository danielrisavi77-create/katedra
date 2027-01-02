import { enqueueRegistry, fullTextCandidates, localCandidates, localCroatian } from './shared-library'
// Orkestrator: baze iz plana istrazivanja redom, dedupe, filtri, bodovanje, uravnotezenje po sourceMix,
// izvjestaj o pokrivenosti (zapis pretrage za metodologiju).
import type { PaperSpec, SourceMix } from '../writing-engine/paper-spec'
import { CONNECTORS, connectorsForDatabase } from './connectors'
import { applyExclusion, type SourceExclusion } from './exclusion'
import { createHttpClient, DEFAULT_TIMEOUT_MS, withHardDeadline, type HttpClient } from './http'
import { incompleteWarning, runLanes, type PlannedQuery } from './lanes'
import { CHAPTER_AUTHOR_NOTE, openalexSearch } from './connectors/openalex'
import { CROSSREF_BATCH, crossrefByDois, crossrefLookupDoi, crossrefSearchBooks, EDITORS_NOTE } from './connectors/crossref'
import { applyCrossrefRecord, settleSwappedNames } from './crossref-record'
import { findCoreLiterature } from './core-literature'
import { plainQuery, reconcileAuthors } from './normalize'
import { buildQueries, coreConcept, isStopTerm } from './queries'
import { inclusionWithStudyLanguages, studyLanguageQueries, studyLanguages } from './study-language'
import { foldDiacritics, tokenize } from '../../evidence/text'
import { keywordTokens, queryTokens, scoreCandidate } from './score'
import { createFullTextHttpClient } from './fulltext'
import { exclusionRules, expandQueries, isLegalWork, ruleExclusionReason, isOffTopicReason, screenCandidates, ScreenPending, type ExpandFn, type ScreenFn, type ScreenVerdict } from './screen'
import { bookQueries as conceptBookQueries, conceptCoverage, legalQueries, conceptQueries, proposedEnglish, conceptVerdict, croatianQueries, foldText, topicConcepts, withStudyForms, type ProposedConcept, type RelevanceLevel, type RelevanceVerdict, type TopicConcepts } from './concepts'
import { classicReason, findClassics, type ClassicEvidence } from './classics'
import { countOpenCopies, hasOpenCopy } from './open-access'
import { legalActCandidates, legalCaseSuggestions } from './legal-catalog'
import { officialSuggestions, treatyCandidates } from './primary'
import { type ConnectorResult, type ProviderId, type SourceCandidate, type SourceConnector } from './types'
import { isInstitutionUrl, isPdfUrl, resolveWebHit, resolveWebHits, WEB_PROVIDER, WEB_UNVERIFIED_NOTE, type ResolvedWebHit, type WebResolveContext } from './web-resolve'
import { MISSING_AUTHOR_LOOKUPS, withFoundAuthors, withStandardBody } from './missing-authors'
import { isHrcakFile, registerRefusal } from './web-pdf-policy'
import type { WebHit } from '../../manuscript/source-web'
import { WRITING_TASK_LIMITS } from '../../manuscript/ai-task-contract'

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
  /** Najcitiranija knjiga ili pregledni rad s pojmom teme u naslovu (core-literature.ts): uvijek ide u probir. */
  core?: boolean
  /** Pričuva koja u probir ide prije repa odabira (web pogoci, knjige i primarna građa do kvote, pregledni radovi). */
  screenFirst?: boolean
  /** Glavni pojam teme je u naslovu ili sazetku (bez ocjene modelom uvjet za relevantnost). */
  headHit?: boolean
  /**
   * Temeljno djelo (korak temeljnih radova: najcitiraniji s pojmom ili zajednicko citiranje). Prozor godina iz
   * kriterija ukljucivanja za njega ne vrijedi (paket: klasici su dopusteni kad su opravdani), ni u filtru ni u probiru.
   */
  foundational?: boolean
}

/** Pogodak web pretrage koji nije usao na popis, s razlogom: model ga je namjerno nasao, pa nista ne smije nestati bez traga. */
export interface DroppedWebHit { title: string; url: string; reason: string }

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
  /** Kvote profila izmjerene nad popisom (knjige, primarna gradja, recenzirano barem pola); bez polja za rucno slozene rezultate. */
  quotas?: SourceQuotas
  /** Pogoci web pretrage koji nisu usli ni na jedan popis, s razlogom (jezik, izuzece, pravilo iskljucivanja, ocjena "ne"). */
  webDropped?: DroppedWebHit[]
}

/** Jedna kvota: potrebno i stvarno u popisu. */
export interface QuotaLine { need: number; have: number }

/**
 * Kvote profila kao mjerljiv uvjet (nalaz testa 5). `profileBooks` je izricit zahtjev profila ("najmanje tri knjige"); `books` i
 * `primary` su udjeli iz omjera vrsta izvora za struku; `reviewed` je kriterij ukljucivanja "najmanje polovica jedinica recenzirani
 * izvori ili primarna gradja". `shortfalls` su recenice s brojkama za studenta. `blocking`: manjak izricitog zahtjeva profila
 * zaustavlja tijek kao i premalen ukupan broj izvora; ostali manjci samo upozoravaju jer omjer struke nije pravilo fakulteta.
 */
export interface SourceQuotas {
  /** Knjige (monografije, udzbenici, zbornici kao cjelina); poglavlje nije knjiga. */
  profileBooks: QuotaLine | null
  /** Isto prema omjeru struke; rjecnik je u jezicnim temama primarni izvor, pa ga ovdje nema. */
  books: QuotaLine
  /** Poglavlja u knjigama na popisu: navode se uz knjige, ali ih ne zamjenjuju. */
  chapters: number
  primary: QuotaLine
  reviewed: QuotaLine | null
  /** Izvori koji nisu dopuna do minimuma (need je najmanji broj izvora): minimum dosegnut dopunom nije potvrda. */
  confirmed: QuotaLine
  met: boolean
  blocking: boolean
  shortfalls: string[]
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
  webDropped?: DroppedWebHit[]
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
 * Odakle sluzbeni tekst clanaka (provjereno 2026-12-22): propisi RH iz snimke Narodnih novina i akti EU iz snimke Cellara
 * (lib/server/legal-texts), nikad dohvatom pri radu. zakon.hr uvjetima zabranjuje robote i skrejpere i sam kaze da nije sluzbeni
 * izvor; EUR-Lex automatskom klijentu vraca WAF izazov (HTTP 202). Narodne novine ne objavljuju vazeci procisceni tekst.
 */
export const LEGAL_CATALOG_NOTE = 'Katalog najčešćih akata po pojmovima teme. Službeni tekst članaka Katedra ima iz vlastite snimke: za akte EU (Opća uredba o zaštiti podataka, Povelja, dijelovi UEU-a i UFEU-a) i za propise RH iz Narodnih novina. Narodne novine objavljuju izvorni tekst i novele zasebno, pa članak koji je novela djelomično mijenjala nosi oznaku "mijenjan" i treba ga provjeriti u pročišćenom tekstu. Europska konvencija nema snimku. Pri radu se ništa ne preuzima: zakon.hr uvjetima zabranjuje automatsko preuzimanje (i nije službeni izvor), a EUR-Lex automatskom klijentu vraća WAF izazov. Otvori poveznicu, citiraj akt u verziji važećoj na datum rada, a članak navedi kao lokator.'

/** Prednost web pogotka u poretku (bodovi registra su od 0 do oko 1,3): web pretraga je prvi put do izvora. */
export const WEB_PRIORITY_BONUS = 1
/** Prednost temeljne knjige i preglednog rada: stariji su, pa bi ih svježina inače istisnula iz probira. */
export const CORE_PRIORITY_BONUS = 0.3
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
  if (isOfficialDocument(c)) return 'primary'
  if (c.type === 'book' || c.type === 'chapter') return 'books'
  if (isPrimary(c)) return 'primary'
  return 'other'
}

export function mergeCandidates(a: SourceCandidate, b: SourceCandidate): SourceCandidate {
  const doi = a.doi ?? b.doi
  const preprint = a.type === 'preprint' || b.type === 'preprint'
  const type = a.type !== 'other' ? a.type : b.type
  const abstract = (b.abstract?.length ?? 0) > (a.abstract?.length ?? 0) ? b.abstract : a.abstract
  const provider = [...a.provider, ...b.provider.filter((p) => !a.provider.includes(p))]
  // Napomena o autoru poglavlja otpada kad drugi zapis daje autore knjige.
  const noteOf = (c: SourceCandidate, other: SourceCandidate) => (chapterAuthor(c) && !chapterAuthor(other) && other.authors.length ? undefined : c.registryNote)
  const note = noteOf(a, b) || noteOf(b, a)
  const { volume: _v, issue: _i, pages: _p, firstPage: _f, ...base } = a
  return {
    ...base,
    id: doi ? `doi:${doi}` : a.id,
    doi,
    type: preprint ? 'preprint' : type,
    authors: mergedAuthors(a, b),
    year: a.year ?? b.year,
    ...mergedPlace(a, b),
    ...(a.place || b.place ? { place: a.place ?? b.place } : {}),
    ...(a.publisher || b.publisher ? { publisher: a.publisher ?? b.publisher } : {}),
    ...(a.bookEditors || b.bookEditors ? { bookEditors: a.bookEditors ?? b.bookEditors } : {}),
    ...(a.editorsOnly || b.editorsOnly ? { editorsOnly: true } : {}),
    url: a.url ?? b.url,
    oaPdfUrl: a.oaPdfUrl ?? b.oaPdfUrl,
    ...(a.webPageUrl || b.webPageUrl ? { webPageUrl: a.webPageUrl ?? b.webPageUrl } : {}),
    ...(a.openAccess || b.openAccess ? { openAccess: true } : {}),
    abstract,
    language: a.language ?? b.language,
    citedBy: a.citedBy === null ? b.citedBy : b.citedBy === null ? a.citedBy : Math.max(a.citedBy, b.citedBy),
    provider,
    peerReviewed: !preprint && (a.peerReviewed || b.peerReviewed),
    ...(note ? { registryNote: note } : {}),
  }
}

/** Stranica samog časopisa (Hrčak, meta oznake) navodi svezak i stranice iz prve ruke; opći registar ih zna krivo prepisati ("4(1)" za 24(1)). */
const firstHand = (c: SourceCandidate): boolean => c.provider.includes('web-landing') || c.provider.includes('hrcak')
const placeFields = (c: SourceCandidate): number => [c.volume, c.issue, c.pages].filter(Boolean).length

/** Mjesto objave spojenog zapisa: svezak, broj i stranice uzimaju se zajedno iz boljeg zapisa, a prazna polja dopunjuje drugi kad se ne protive. */
function mergedPlace(a: SourceCandidate, b: SourceCandidate): Pick<SourceCandidate, 'venue' | 'volume' | 'issue' | 'pages' | 'firstPage'> {
  const [x, y] = firstHand(b) && !firstHand(a) && placeFields(b) > 0 ? [b, a] : placeFields(a) === 0 && placeFields(b) > 0 ? [b, a] : [a, b]
  const same = !x.volume || !y.volume || x.volume === y.volume
  const pick = (key: 'volume' | 'issue' | 'pages' | 'firstPage') => { const value = x[key] || (same || key === 'pages' || key === 'firstPage' ? y[key] : undefined); return value ? { [key]: value } : {} }
  return { venue: x.venue ?? y.venue, ...pick('volume'), ...pick('issue'), ...pick('pages'), ...pick('firstPage') }
}

const chapterAuthor = (c: SourceCandidate): boolean => c.registryNote === CHAPTER_AUTHOR_NOTE

/** Autori spojenog zapisa: zapis knjige s podacima poglavlja ustupa mjesto drugome; inace dulji popis, uz izricito navedena visestruka prezimena. */
function mergedAuthors(a: SourceCandidate, b: SourceCandidate): SourceCandidate['authors'] {
  if (chapterAuthor(a) && !chapterAuthor(b) && b.authors.length) return b.authors
  if (chapterAuthor(b) && !chapterAuthor(a) && a.authors.length) return a.authors
  return a.authors.length >= b.authors.length ? reconcileAuthors(a.authors, b.authors) : reconcileAuthors(b.authors, a.authors)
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

/** Baze koje vode samo engleske naslove i sažetke. */
const ENGLISH_ONLY: ReadonlySet<ProviderId> = new Set(['pubmed', 'europepmc'])

/** Upit bez općih akademskih riječi ("Odnos AND akademske AND prokrastinacije" bez "Odnos"). Upit samo od njih postaje prazan. */
function withoutStopTerms(query: string): string {
  const booleans = /\s+AND\s+/
  return booleans.test(query)
    ? query.split(booleans).filter((term) => !isStopTerm(term.replace(/["*()]/g, ''))).join(' AND ')
    : query.split(/\s+/).filter((term) => !isStopTerm(term)).join(' ')
}

/** Jedna riječ koja je naziv zemlje ili nije glavni pojam, uz temu koja glavni pojam ima: sama vraća cijelo tuđe područje. */
function isBareGeneric(query: string, concepts: TopicConcepts): boolean {
  if (/\s/.test(query.trim()) || !concepts.head) return false
  const folded = foldText(query)
  return !concepts.groups.some((c) => c.strong && !c.geo && c.re.test(folded))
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

/** Udio roka u kojem se novi upiti još šalju, i u kojem započeti moraju završiti; ostatak je za potvrdu autora i podatke za popis. */
const COLLECT_SHARE = 0.55
const COLLECT_END_SHARE = 0.7

/** Mreza: upiti, registri, temeljni radovi, primarni izvori, izuzece, filtri i presuda o relevantnosti. Bez odabira. */
export async function gatherPool(opts: DiscoverOptions): Promise<DiscoverPool> {
  const { spec, topic } = opts
  const now = opts.now ?? new Date()
  const env = opts.env ?? process.env
  const filters: DiscoverFilters = { ...filtersFromSpec(spec, now, opts.studyText), ...opts.filters }
  const study = studyLanguages(opts.studyText).filter((l) => !filters.languages || filters.languages.includes(l.code))
  const studyQueryList = study.map((l) => ({ language: l, queries: studyLanguageQueries(l, `${topic} ${opts.researchQuestion ?? ''}`) }))
  const perQuery = opts.perQueryLimit ?? 25
  const maxQ = opts.maxQueriesPerDatabase ?? 8
  const registry = { ...CONNECTORS, ...opts.connectors } as Record<ProviderId, SourceConnector>
  const started = Date.now()
  // Rok aplikacije dijeli se na skupljanje i na potvrdu i dopunu onoga što je skupljeno; bez roka (probni rad) nema granica.
  const collectUntil = opts.deadlineMs === undefined ? undefined : started + opts.deadlineMs * COLLECT_SHARE
  let endsAt = opts.deadlineMs === undefined ? Infinity : started + opts.deadlineMs * COLLECT_END_SHARE
  const client = opts.http ?? createHttpClient({ env })
  const http = opts.deadlineMs === undefined ? client : withHardDeadline(client, () => endsAt)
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
  // Uz pojmove modela sirovi upiti iz rečenice teme ("Odnos akademske", "Croatia", "prevention") samo bi vraćali tuđa područja.
  const modelled = (concepts.proposal?.accepted.length ?? 0) >= 2 && conceptual.length >= 3
  const usable = (list: string[]) => list.map(withoutStopTerms).filter((q) => q && (!modelled || q.split(/\s+/).length > 1) && !isBareGeneric(q, concepts))
  const queries = uniqueQueries([...head, ...usable(modelled ? [] : seeds.slice(0, 3)), ...usable(fromTopic.slice(0, modelled ? 1 : 2)), ...usable(modelled ? [] : seeds.slice(3)), ...usable(modelled ? [] : fromTopic.slice(2))])
  // Hrvatski upit u bazi koja vodi samo engleske zapise uvijek daje nulu.
  const croatianOnly = new Set([...fromConcepts.hr, ...(legal?.hr ?? []), ...built.hr, ...spec.researchPlan.queries.hr].filter((q) => ![...fromConcepts.en, ...built.en].includes(q)))
  if (!queries.length && topic.trim()) queries.push(...contentFallback(topic))
  const coverage: CoverageRow[] = []
  const entries: Array<{ candidate: SourceCandidate; row: number }> = []
  const done = new Set<string>()
  const ctxFor = { http, env, limit: perQuery, yearFrom: filters.yearFrom ?? undefined, now }
  let planHasOpenAlex = false
  let planHasHrcak = false
  // Potvrda web pogodaka u registrima tece usporedo s pretragom registara (vlastiti rok), rezultati se spajaju prije dedupea.
  const webContext: WebResolveContext = { http, env, now, ...(opts.http ? {} : { landingHttp: createFullTextHttpClient(env) }), ...opts.webResolve }
  const webResolved: Promise<ResolvedWebHit[]> = opts.web?.length
    ? resolveWebHits(opts.web, { ...webContext, deadlineAt: started + (opts.webResolveMs ?? 25_000) })
    : Promise.resolve([])

  // Plan bez ijednog opceg registra (pravo: HeinOnline, sudska praksa; tehnika: IEEE, ACM, arXiv; medicina samo PubMed)
  // ne bi dao nijedan automatski izvor. OpenAlex i Crossref pokrivaju sve struke, pa idu na kraj kao nadopuna plana
  // (vidljivo u zapisu pretrage), nikad ispred baza koje plan struke navodi.
  const databases = searchDatabases(spec)
  // Temeljne knjige i pregledni radovi idu usporedno od početka: na kraju pretrage rok bi ih u aplikaciji preskočio.
  const coreSearch = databases.some((db) => connectorsForDatabase(db.name).includes('openalex')) && !opts.connectors?.openalex && concepts.head
    ? findCoreLiterature({ ctx: { ...ctxFor, yearFrom: undefined }, concepts, discipline: spec.discipline, topic: `${topic} ${opts.researchQuestion ?? ''}`, books: spec.sourceMix.books > 0 || (spec.minSources.books ?? 0) > 0 })
    : Promise.resolve([])
  const planned: PlannedQuery[] = []
  const newRow = (database: string, connector: ProviderId | null, query: string | null, over: Partial<CoverageRow> = {}): CoverageRow => ({ database, connector, query, status: 'ok', hits: 0, passedFilters: 0, kept: 0, ...over })
  /** Redak bez mreže (ručna baza, lokalni indeks): zadržava mjesto u zapisu pretrage među upitima. */
  const order: Array<{ row: CoverageRow; candidates: SourceCandidate[]; query?: PlannedQuery; fullText?: boolean }> = []
  /** Isti upit istom registru šalje se jednom (`scope` razlikuje filtre). */
  const ask = (database: string, connector: ProviderId, query: string, priority: number, run: () => Promise<ConnectorResult>, scope = ''): PlannedQuery | null => {
    const key = `${connector}${scope}\u0000${query}`
    if (done.has(key)) return null
    done.add(key)
    const item: PlannedQuery = { row: newRow(database, connector, query), priority, run, candidates: [] }
    planned.push(item)
    order.push({ row: item.row, candidates: [], query: item })
    return item
  }
  for (const db of databases) {
    const ids = connectorsForDatabase(db.name)
    if (ids.includes('openalex')) planHasOpenAlex = true
    if (ids.includes('hrcak')) planHasHrcak = true
    if (!ids.length) {
      order.push({ row: newRow(db.name, null, null, { status: 'skipped', note: db.access === 'institucijski' ? 'Institucijska baza: pretrazi ručno preko ustanove.' : 'Nema automatskog konektora: pretrazi ručno.' }), candidates: [] })
      continue
    }
    for (const id of ids) {
      const connector = registry[id]
      if (connector.manual) {
        const res = await connector.search(queries[0] ?? topic, ctxFor)
        order.push({ row: newRow(db.name, id, null, { status: 'manual', manualLink: res.manualLink, note: res.note }), candidates: [] })
        continue
      }
      if (connector.requiresEnv && !env[connector.requiresEnv]?.trim()) {
        order.push({ row: newRow(db.name, id, null, { status: 'skipped', note: `Preskočeno: nedostaje ${connector.requiresEnv}.` }), candidates: [] })
        continue
      }
      for (const [at, q] of queries.filter((q) => !(ENGLISH_ONLY.has(id) && croatianOnly.has(q))).slice(0, maxQ).entries()) ask(db.name, id, q, at, () => connector.search(connector.booleanQuery ? q : plainQuery(q), ctxFor))
    }
  }

  const localBody = fullTextCandidates(topic, now, env, collectUntil)
  const local = localCandidates(topic, now, env)
  if (local.length) order.push({ row: newRow('Zajednička knjižnica (PMC)', 'europepmc', topic, { hits: local.length }), candidates: local })

  // Hrčak: lokalni indeks metapodataka (OAI-PMH, connectors/hrcak.ts) za sve discipline, i kad ga plan ne navodi.
  // Kandidati idu kroz isti filter relevantnosti kao ostali registri.
  if (!planHasHrcak) {
    for (const q of uniqueQueries([topic, ...croatianQueries(concepts), ...fromConcepts.en]).slice(0, 5)) {
      const res = await registry.hrcak.search(q, ctxFor)
      if (res.manualLink) { order.push({ row: newRow('Hrčak (hrvatski časopisi, lokalni indeks)', 'hrcak', null, { status: 'manual', manualLink: res.manualLink, ...(res.note ? { note: res.note } : {}) }), candidates: [] }); break }
      order.push({ row: newRow('Hrčak (hrvatski časopisi, lokalni indeks)', 'hrcak', q, { hits: res.candidates.length, ...(res.note ? { note: res.note } : {}) }), candidates: res.candidates })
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
    // OpenAlex s filtrom jezika je drugi zahtjev od istog upita bez filtra; Crossref je isti zahtjev kao u petlji baza.
    for (const [at, q] of croatianQueries(concepts).entries()) for (const r of hrRuns) ask(r.database, r.connector, q, at + 2, () => r.run(q), r.connector === 'openalex' ? ':hr' : '')
  }

  // Pravo: isti pravni upiti u OpenAlexu s filtrom podrucja "drustvene znanosti" (uklj. pravo, polje 33): bez njega upiti o nadzoru
  // zaposlenika vracaju radove iz racunarstva (Android, IoT). Zasebna baza u zapisu pretrage, vidljiva studentu.
  if (legal && planHasOpenAlex && !opts.connectors?.openalex) {
    for (const [at, q] of uniqueQueries([...legal.en, ...legal.hr]).slice(0, 5).entries()) ask('OpenAlex (pravo i društvene znanosti)', 'openalex', q, at, () => openalexSearch(q, ctxFor, { fields: [LAW_FIELD_ID] }), ':law')
  }

  const bookAsks: PlannedQuery[] = []
  // Knjige i poglavlja: opci upiti vracaju uglavnom clanke, pa profil koji trazi knjige (spec.minSources.books) i kosara "knjige" ostaju
  // prazni. Isti pojmovni upiti (hr i en) idu u OpenAlex (type book, book-chapter) i Crossref (type book, monograph, edited-book, book-chapter).
  if (spec.sourceMix.books > 0 || (spec.minSources.books ?? 0) > 0) {
    // Upiti za knjige: glavni pojam uz svaki jak pojam teme (concepts.ts bookQueries), tek zatim opci upiti iz teme.
    const forBooks = conceptBookQueries(concepts, 3)
    const bookQueries = uniqueQueries([...interleave(forBooks.en, forBooks.hr).slice(0, 4), ...fromConcepts.en.slice(0, 1), ...croatianQueries(concepts).slice(0, 1), ...usable([...built.en.slice(0, 1), ...built.hr.slice(0, 1)])]).slice(0, 5)
    const runs: Array<{ database: string; connector: ProviderId; run: (q: string) => Promise<{ candidates: SourceCandidate[] }> }> = []
    if ((planHasOpenAlex || !databases.some((db) => connectorsForDatabase(db.name).includes('crossref'))) && !opts.connectors?.openalex) runs.push({ database: 'OpenAlex (knjige i poglavlja)', connector: 'openalex', run: (q) => openalexSearch(q, ctxFor, { types: ['book', 'book-chapter'] }) })
    if (!opts.connectors?.crossref) runs.push({ database: 'Crossref (knjige i poglavlja)', connector: 'crossref', run: (q) => crossrefSearchBooks(plainQuery(q), ctxFor) })
    // Uz svaki drugi opći upit jedan za knjige: Crossref ih zna, a opći upit ih potiskuje člancima.
    for (const [at, q] of bookQueries.entries()) for (const r of runs) { const item = ask(r.database, r.connector, q, at + 0.5, () => r.run(q), ':books'); if (item) bookAsks.push(item) }
  }

  // Jezik studija (strani jezik, filologija): upiti na tom jeziku iz rjecnika strucnih pojmova, OpenAlex s filtrom jezika.
  for (const { language, queries: studyQs } of studyQueryList) {
    if (!studyQs.length) { warnings.push(`Nema rječnika pojmova za pretragu na jeziku studija (${language.adjective}) iz teme; dodaj upite na tom jeziku ručno.`); continue }
    const runs: Array<{ database: string; connector: ProviderId; run: (q: string) => Promise<{ candidates: SourceCandidate[] }> }> = []
    if (planHasOpenAlex && !opts.connectors?.openalex) runs.push({ database: `OpenAlex (${language.adjective} radovi)`, connector: 'openalex', run: (q) => openalexSearch(q, ctxFor, { language: [language.code] }) })
    if (databases.some((db) => connectorsForDatabase(db.name).includes('crossref'))) runs.push({ database: `Crossref (${language.adjective} radovi)`, connector: 'crossref', run: (q) => registry.crossref.search(plainQuery(q), ctxFor) })
    for (const [at, q] of studyQs.entries()) for (const r of runs) ask(r.database, r.connector, q, at + 1, () => r.run(q), `:${language.code}`)
  }

  // Temeljni radovi teku usporedno s trakama registara (isti razmak prema OpenAlexu).
  const classicsRun = (opts.classics ?? (planHasOpenAlex && !opts.connectors?.openalex)) && concepts.head
    ? findClassics({ http, env, concepts, now, discipline: spec.discipline, timeoutMs: classicsTimeoutMs(0, opts.deadlineMs) })
    : null
  const { dropped: withoutIndex } = await runLanes(planned, { env, closesAt: collectUntil })
  const body = await localBody
  const croatian = localCroatian(topic, now, env)
  for (const id of ['hrcak', 'dabar'] as const) {
    const candidates = croatian.filter(c => c.provider.includes(id))
    if (candidates.length) order.push({
      row: newRow(id === 'hrcak' ? 'Hrčak (zajednička knjižnica)' : 'Dabar (zajednička knjižnica)', id, topic, { hits: candidates.length }),
      candidates, fullText: true,
    })
  }
  if (body.candidates.length) order.push({
    row: newRow(`Zajednička knjižnica (puni tekst, ${body.engine})`, body.engine === 'Neon' ? 'library' : 'europepmc', topic, { hits: body.candidates.length }),
    candidates: body.candidates, fullText: true,
  })
  // Spajanjem s registrom rad može dobiti drugi ID ili DOI, ali zadržava izvorne retke pretrage.
  const fullTextRows: number[] = []
  // Spajanje redom plana, bez obzira na to koji je registar prije odgovorio: isti ulaz daje isti popis.
  for (const item of order) {
    if (item.query && withoutIndex.has(item.query)) continue
    const row = coverage.push(item.row) - 1
    if (item.fullText) fullTextRows.push(row)
    for (const candidate of item.query?.candidates ?? item.candidates) entries.push({ candidate, row })
  }
  if (bookAsks.length && bookAsks.every((item) => item.row.status === 'ok' && item.row.hits === 0)) warnings.push('Pretraga knjiga (OpenAlex, Crossref) nije vratila nijednu knjigu ni poglavlje: dodaj knjige ručno (knjižnica fakulteta, Google Scholar).')

  // Temeljni radovi o glavnom pojmu (OpenAlex): samo kad plan ima OpenAlex i nije iskljuceno.
  const classicByKey = new Map<string, { evidence: ClassicEvidence; rank: number }>()
  // Korak zove OpenAlex izravno (sort, filtri, referenced_works); kad je konektor OpenAlexa zamijenjen (testovi, usmjerivac), iskljucen je osim ako ga se izricito trazi.
  if (classicsRun) {
    const res = await classicsRun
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

  // Temeljne knjige i pregledni radovi: pretraga po naslovu, poredana po citiranosti, bez granice godine.
  const coreByKey = new Map<string, string>()
  for (const r of await coreSearch) {
    const row = coverage.push({ database: r.database, connector: 'openalex', query: r.query, status: r.error ? 'error' : 'ok', hits: r.hits.length, passedFilters: 0, kept: 0, ...(r.error ? { error: r.error } : {}) }) - 1
    for (const h of r.hits) {
      entries.push({ candidate: h.candidate, row })
      const key = h.candidate.doi ? `doi:${h.candidate.doi}` : `t:${titleKey(h.candidate.title)}`
      if (!coreByKey.has(key)) coreByKey.set(key, h.reason)
    }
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
  // Skupljanje je gotovo: ostatak roka je za potvrdu i dopunu onoga što je nađeno.
  if (opts.deadlineMs !== undefined) endsAt = started + opts.deadlineMs + COMPLETE_GRACE_MS
  // Pogodak bez autora: prije pravila "bez autora" autore traži drugi registar, a norma dobiva tijelo koje je izdaje.
  const authorless = resolved.filter((r) => !r.candidate.authors.length)
  const inTime = !(opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs)
  await Promise.all(authorless.map(async (r, i) => {
    // Potvrda je istekla ili je registar bio zauzet dok je tekla pretraga: sada je red prazan, pa se pokušava još jednom.
    if (!r.via && inTime && i < MISSING_AUTHOR_LOOKUPS) {
      const again = await resolveWebHit(r.hit, { ...webContext, ...(opts.deadlineMs !== undefined ? { deadlineAt: started + opts.deadlineMs } : {}) })
      if (again.candidate.authors.length) { r.candidate = again.candidate; r.via = again.via }
    }
    r.candidate = inTime && i < MISSING_AUTHOR_LOOKUPS ? await withFoundAuthors(r.candidate, ctxFor) : withStandardBody(r.candidate)
  }))
  if (resolved.length) {
    const confirmedCount = resolved.filter((r) => r.via && r.via !== 'landing').length
    const landingCount = resolved.filter((r) => r.via === 'landing').length
    const row = coverage.push({ database: 'Web pretraga modelom (Anthropic web_search)', connector: WEB_PROVIDER, query: null, status: 'ok', hits: resolved.length, passedFilters: 0, kept: 0,
      note: `Poveznice iz stvarnih rezultata pretrage; ${confirmedCount} od ${resolved.length} potvrđeno u registru (Hrčak, Crossref, OpenAlex)${landingCount ? `, a ${landingCount} meta oznakama stranice rada (repozitorij, Hrčak)` : ''}.` }) - 1
    for (const r of resolved) entries.push({ candidate: r.candidate, row })
  }
  enqueueRegistry(entries.map(e => e.candidate), env)
  // Razlog modela za web pogodak (podatak za studenta, ne presuda) po id-u, DOI-ju i naslovu: spojeni rad moze dobiti id registra.
  const webWhy = new Map<string, string>()
  for (const r of resolved) {
    if (!r.hit.why) continue
    for (const key of [r.candidate.id, r.candidate.doi ? `doi:${r.candidate.doi}` : '', `t:${titleKey(r.candidate.title)}`]) if (key && !webWhy.has(key)) webWhy.set(key, r.hit.why)
  }

  const incomplete = incompleteWarning(coverage)
  if (incomplete) warnings.push(incomplete)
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
  const tokens = [keywordTokens(topic, spec.researchPlan.keywords), queryTokens([...spec.researchPlan.queries.en, ...built.en]), ...[...extras, ...proposedEnglish(concepts)].map((q) => queryTokens([q])).filter((t) => t.length >= 2), ...studyQueryList.flatMap((l) => l.queries).map((q) => queryTokens([q])).filter((t) => t.length >= 2)]
  const recencyYears = filters.yearFrom !== null ? Math.max(1, now.getUTCFullYear() - filters.yearFrom) : 20
  const ranked: RankedSource[] = []
  const rows: Record<string, number[]> = {}
  const webDropped: DroppedWebHit[] = resolved.filter((r) => dropped.has(r.candidate.id)).map((r) => ({ title: r.candidate.title, url: r.hit.url, reason: 'popis izuzeća (zaštita od curenja)' }))
  const rules = exclusionRules(spec.researchPlan.exclusion)
  for (const grp of groups) {
    // Rad koji je i registar vratio (ili potvrdio) nije vise "nepotvrden": napomena web pogotka otpada.
    const registryBacked = grp.candidate.provider.some((p) => p !== WEB_PROVIDER)
    const c = registryBacked && grp.candidate.registryNote?.startsWith(WEB_UNVERIFIED_NOTE) ? withoutNote(grp.candidate) : grp.candidate
    const fromWeb = c.provider.includes(WEB_PROVIDER)
    const classicHit = (c.doi ? classicByKey.get(`doi:${c.doi}`) : undefined) ?? classicByKey.get(`t:${titleKey(c.title)}`)
    // Pravo: citiranost ne cini nepravni empirijski rad temeljnim djelom; temelj struke su propisi i presude (katalog akata), pravni radovi ostaju.
    const classic = classicHit && (spec.discipline !== 'pravo' || isLegalWork(c)) ? classicHit : undefined
    const legal = primaryReason.get(c.id)
    const core = (c.doi ? coreByKey.get(`doi:${c.doi}`) : undefined) ?? coreByKey.get(`t:${titleKey(c.title)}`)
    const fullTextHit = fullTextRows.some(row => grp.rows.has(row))
    let filterNote = ''
    if (!passesFilters(c, filters, { foundational: Boolean(classic || legal || core) })) {
      // Zapis iz knjižnice može biti bez godine. Takav pogodak smije samo na probir, uz iste uvjete jezika i autorstva.
      const undatedLibraryHit = fullTextHit && c.year === null
      if (!fromWeb && (!undatedLibraryHit || (filters.requireAuthor && !c.authors.length))) continue
      // Web pogodak je model namjerno nasao: o godini i nepotpunim podacima odlucuje probir, a ne filtar. Zabranjen jezik i pravila
      // koja bi probir ionako proveo bez modela (enciklopedija, bez autora) izbacuju ga ovdje, s razlogom u zapisu.
      const badLanguage = filters.languages !== null && c.language !== null && !filters.languages.includes(c.language)
      const rule = badLanguage ? null : ruleExclusionReason(c, rules)
      if (badLanguage || rule) {
        if (fromWeb) webDropped.push({ title: c.title, url: c.url ?? '', reason: badLanguage ? `jezik izvora (${c.language}) nije među dopuštenima` : `pravilo isključivanja: ${rule}` })
        continue
      }
      if (c.year === null) filterNote = ' Godina nije poznata: provjeri je na poveznici.'
      else if (filters.yearFrom !== null && c.year < filters.yearFrom) filterNote = ` Stariji od vremenskog prozora (od ${filters.yearFrom}.): uvrsti ga samo kao temeljni rad ili povijesni podatak.`
    }
    const parts = scoreCandidate(c, tokens, { keywords: spec.researchPlan.keywords, now, recencyYears })
    // Presuda: primarni izvor iz kataloga i temeljni rad s dokazom citiranja su relevantni po dokazu;
    // ostali moraju pogoditi jezgru teme (concepts.ts) i proci najmanju relevantnost.
    let verdict: RelevanceVerdict | null
    if (legal) verdict = { level: 'relevant', basis: 'primarni', reason: legal }
    else if (classic) verdict = { level: 'relevant', basis: 'temeljni', reason: classicReason(classic.evidence) }
    else if (spec.discipline === 'pravo' && isOfficialPrimary(c) && conceptCoverage(c, concepts).head) verdict = { level: 'relevant', basis: 'primarni', reason: officialPrimaryReason(c) }
    else verdict = parts.relevance >= filters.minRelevance ? conceptVerdict(c, concepts) : null
    // Temeljna knjiga ili pregled: riječi pojma su u naslovu, ali presudu daje probir.
    if (core) verdict = verdict ? { ...verdict, reason: `${verdict.reason} ${core}` } : { level: 'maybe', basis: 'pojmovi', reason: core }
    // Web pogodak je stvarni rezultat pretrage s razlogom modela, a registri mu cesto ne daju sazetak (repozitorij, Hrcak, sluzbena stranica):
    // kad naslov ne pogada pojam teme, ide na "mozda" (probir odlucuje), umjesto da tiho otpadne (test 9: Ilišin, DZS, Europski parlament).
    if (!verdict && fromWeb) {
      const rule = ruleExclusionReason(c, rules)
      if (rule) { webDropped.push({ title: c.title, url: c.url ?? '', reason: `pravilo isključivanja: ${rule}` }); continue }
      const whyText = webWhy.get(c.id) ?? (c.doi ? webWhy.get(`doi:${c.doi}`) : undefined) ?? webWhy.get(`t:${titleKey(c.title)}`)
      if (whyText && conceptVerdict({ title: `${c.title} ${whyText}`, abstract: null, type: c.type }, concepts)) verdict = { level: 'maybe', basis: 'pojmovi', reason: 'Pronađeno web pretragom; naslov ne pogađa pojmove teme, samo razlog modela, pa ga procijeni sam.' }
      else verdict = { level: 'maybe', basis: 'pojmovi', reason: 'Pronađeno web pretragom; ni naslov ni sažetak ne pogađaju pojmove teme, pa o njemu odlučuje probir.' }
    }
    // Spominjanje pojmova u punom tekstu nije potvrda relevantnosti za rad.
    if (!verdict && fullTextHit && !ruleExclusionReason(c, rules)) {
      verdict = { level: 'maybe', basis: 'pojmovi', reason: 'Pojmovi su pronađeni u punom tekstu. Provjeri kontekst prije odabira izvora.' }
    }
    // Iznimka filtra dopušta samo probir, čak i kad naslov pogađa pojmove teme.
    if (verdict && filterNote) verdict = { ...verdict, level: 'maybe', reason: `${verdict.reason}${filterNote}` }
    if (!verdict) continue
    for (const r of grp.rows) coverage[r].passedFilters += 1
    rows[c.id] = [...grp.rows]
    // Poredak: rad koji pogada vise pojmova teme (i glavni pojam) ide ispred rada s jednim pojmom.
    const cov = conceptCoverage(c, concepts)
    const score = Math.round((parts.score + 0.05 * Math.min(4, cov.groups) + (cov.head ? 0.1 : 0) + (fromWeb ? WEB_PRIORITY_BONUS : 0) + (core ? CORE_PRIORITY_BONUS : 0)) * 10_000) / 10_000
    const why = fromWeb ? webWhy.get(c.id) ?? (c.doi ? webWhy.get(`doi:${c.doi}`) : undefined) ?? webWhy.get(`t:${titleKey(c.title)}`) : undefined
    const reason = why ? `${verdict.reason} Web pretraga: ${why}` : verdict.reason
    ranked.push({ ...c, score, relevance: parts.relevance, bucket: bucketOf(c), relevanceLevel: verdict.level, relevanceReason: reason, relevanceBasis: verdict.basis, headHit: cov.head, ...(classic ? { classicRank: classic.rank, foundational: true } : core ? { core: true, foundational: true } : {}) })
  }
  ranked.sort(rankOrder)
  const isLate = () => opts.deadlineMs !== undefined && Date.now() - started > opts.deadlineMs
  if (!opts.connectors?.crossref) {
    const left = await completeFromCrossref(ranked, http, env, now, isLate)
    if (left) warnings.push(`Podaci za popis literature nisu provjereni u Crossrefu za ${left} izvora (isteklo je vrijeme ili registar nije odgovorio): svezak, stranice ili naslov knjige možda nedostaju.`)
  }
  await confirmBookAuthors(ranked, http, env, now, isLate)
  for (const c of ranked) {
    if (c.editorsOnly) applyCrossrefRecord(c, c)
    // Podloga provjere, ne podatak za studenta.
    delete c.editorsOnly
    delete c.onlineYear
  }
  settleSwappedNames(ranked)
  // Isti rad pod dva zapisa (clanak i poglavlje istog naslova, razliciti DOI-ji): ostaje bolje rangiran.
  const seenTitles = new Set<string>()
  const unique = dedupeWorks(ranked.filter((r) => { const k = titleKey(r.title); if (seenTitles.has(k)) return false; seenTitles.add(k); return true }))
  return { ranked: unique, coverage, queries, filters, warnings, retrievedAt: now.toISOString(), excluded: leak.excluded.map((e) => ({ id: e.id, title: e.title, reason: e.match.reason })), concepts: [...new Set(concepts.groups.filter((g) => !g.geo && !g.part).map((g) => g.hr).filter((hr, i, all) => all.findIndex((o) => fold(o) === fold(hr)) === i))], rows, ...(concepts.proposal ? { conceptProposal: concepts.proposal } : {}), ...(webDropped.length ? { webDropped } : {}) }
}

/** Koliko najbolje rangiranih kandidata smije dobiti dopunu (dva zahtjeva od po nekoliko sekundi). */
const COMPLETE_MAX = CROSSREF_BATCH * 2
/** Uz njih i potpuni zapisi, dokle ima mjesta: autori i godina provjeravaju se kod izdavača (besplatan zahtjev po skupini). */
const CHECK_MAX = CROSSREF_BATCH * 3
/** Dopuna je zadnji korak: smije završiti malo iza roka pretrage, ali ne i početi, da ruta stane u svoje trajanje. */
const COMPLETE_GRACE_MS = 3_000

/**
 * Dopuna podataka za popis literature iz Crossrefa po DOI-ju, u skupinama: svezak, broj i stranice članka, naslov knjige uz poglavlje i
 * izdavač uz knjigu popunjavaju samo prazna polja, a autori i godina usklađuju se s izdavačem (crossref-record.ts). Bez zapisa sve ostaje
 * kako jest. Vraća koliko kandidata kojima podaci nedostaju nije provjereno.
 */
async function completeFromCrossref(ranked: RankedSource[], http: HttpClient, env: Record<string, string | undefined>, now: Date, late: () => boolean): Promise<number> {
  let left = 0
  const missing = (c: RankedSource) => (c.type === 'article' ? !c.volume || !c.pages || !c.venue : c.type === 'chapter' || c.type === 'conference' ? !c.venue || !c.pages : c.type === 'book' || c.type === 'report' ? !c.venue : false)
  // Dvije riječi ispred prezimena ("Gloria González Fuster"): prikazano ime ne odaje gdje prezime počinje, Crossref ga navodi zasebno.
  const unsplit = (c: RankedSource) => c.authors.some((a) => /^\p{L}{3,}\s\p{L}{3,}/u.test(a.given))
  const needs = (c: RankedSource) => !c.provider.includes('crossref') && (missing(c) || unsplit(c))
  // Zapis samo iz Crossrefa već jest zapis izdavača; spojeni zapis mogao je zadržati autore i godinu drugog registra.
  const known = ranked.filter((c) => c.doi && c.provider.some((provider) => provider !== 'crossref'))
  const first = known.filter(needs).slice(0, COMPLETE_MAX)
  const list = [...first, ...known.filter((c) => !needs(c)).slice(0, CHECK_MAX - first.length)]
  const waiting = new Set(first)
  for (let i = 0; i < list.length; i += CROSSREF_BATCH) {
    const part = list.slice(i, i + CROSSREF_BATCH)
    const open = part.filter((c) => waiting.has(c)).length
    if (late()) { left += open; continue }
    try {
      const found = new Map((await crossrefByDois(http, part.map((c) => c.doi as string), env, now)).map((c) => [c.doi, c]))
      for (const c of part) {
        const record = found.get(c.doi)
        if (!record) continue
        if (!c.provider.includes('crossref')) c.provider = [...c.provider, 'crossref']
        Object.assign(c, mergedPlace(c, record))
        if (!c.place && record.place) c.place = record.place
        if (!c.publisher && record.publisher) c.publisher = record.publisher
        if (!c.bookEditors && record.bookEditors) c.bookEditors = record.bookEditors
        if (!chapterAuthor(c) || record.registryNote === EDITORS_NOTE) applyCrossrefRecord(c, record)
        delete c.editorsOnly
      }
    } catch { left += open /* Crossref nedostupan: polja ostaju prazna */ }
  }
  return left
}

/** Najvise provjera autora knjige u Crossrefu po pretrazi. */
const BOOK_AUTHOR_CHECKS = 5

/** Knjiga kojoj je registar pripisao autora poglavlja: autore ili urednike knjige daje Crossref po DOI-ju; bez potvrde ostaje napomena za provjeru. */
async function confirmBookAuthors(ranked: RankedSource[], http: HttpClient, env: Record<string, string | undefined>, now: Date, late: () => boolean): Promise<void> {
  for (const c of ranked.filter((r) => chapterAuthor(r) && r.doi).slice(0, BOOK_AUTHOR_CHECKS)) {
    if (late()) return
    try {
      const book = await crossrefLookupDoi(http, c.doi as string, env, now)
      if (!book || book.type !== 'book' || !book.authors.length) continue
      c.authors = book.authors
      if (book.registryNote) c.registryNote = book.registryNote
      else delete c.registryNote
    } catch { /* Crossref nedostupan: ostaje napomena za provjeru */ }
  }
}

const hostLikeTitle = (title: string): boolean => { const t = title.trim(); return t.length > 0 && !/\s/.test(t) && /\.[a-z]{2,}$/i.test(t) }
const firstFamily = (c: Pick<SourceCandidate, 'authors'>): string => foldDiacritics(c.authors[0]?.family ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/** Oznaka knjige iz DOI-ja poglavlja ili knjige: ISBN-13 u DOI-ju, inace DOI bez oznake poglavlja; null kad se knjiga ne prepoznaje. */
export function bookDoiRoot(doi: string | null | undefined): string | null {
  if (!doi) return null
  const isbn = /97[89](?:-?\d){10}/.exec(doi)
  if (isbn) return isbn[0].replace(/-/g, '')
  const m = /^(.+?)(?:\.\d{3}\.\d{4}|\.ch-?\d+)$/.exec(doi.toLowerCase())
  return m ? m[1] : null
}

const authorKey = (c: Pick<SourceCandidate, 'authors'>): string => c.authors.map((a) => foldDiacritics(a.family).toLowerCase().replace(/[^a-z0-9]+/g, '')).sort().join('|')

/**
 * Isto djelo pod dva zapisa (nalaz testa 5): (a) dva poglavlja iste knjige istih autora (isti ISBN u DOI-ju) ili (b) isti prvi
 * autor, godina i izdanje kad jedan zapis umjesto naslova ima adresu stranice (web pogodak bez naslova). Dva clanka istog autora
 * u istom izdanju i godini s pravim naslovima i prilozi razlicitih autora u istom zborniku ostaju zasebni radovi.
 */
export function isSameWork(a: SourceCandidate, b: SourceCandidate): boolean {
  if (a.type === 'legal' && b.type === 'legal') return isSameAct(a, b)
  const first = firstFamily(a)
  if (!first || first !== firstFamily(b)) return false
  const root = bookDoiRoot(a.doi)
  if (isBook(a) && isBook(b) && root && root === bookDoiRoot(b.doi) && authorKey(a) === authorKey(b)) return true
  const venue = (c: SourceCandidate) => foldDiacritics(c.venue ?? '').toLowerCase().trim()
  return a.year !== null && a.year === b.year && Boolean(venue(a)) && venue(a) === venue(b) && (hostLikeTitle(a.title) || hostLikeTitle(b.title))
}

/** Brojevi Narodnih novina akta ("NN 42/2018", "Narodne novine 93/14, 127/17", ELI /sluzbeni/2018/42/) kao "42/18". */
function gazetteNumbers(c: SourceCandidate): Set<string> {
  const text = `${c.title} ${c.venue ?? ''}`
  const at = /\b(?:NN|Narodne novine)\b/i.exec(text)
  const out = new Set(at ? [...text.slice(at.index).matchAll(/\b(\d{1,3})\/(?:19|20)?(\d{2})\b/g)].map((m) => `${m[1]}/${m[2]}`) : [])
  const eli = /\/sluzbeni\/(?:19|20)(\d{2})\/(\d{1,3})(?:\/|$)/.exec(c.url ?? '')
  if (eli) out.add(`${eli[2]}/${eli[1]}`)
  return out
}

/**
 * Isti propis pod dva zapisa (katalog akata i web pogodak "Zakon ... (NN 42/2018)"): isti broj akta EU, ili isti naziv bez zagrade uz
 * zajednicki broj Narodnih novina ili istu godinu. Novi zakon istog naziva i zakon o izmjenama ostaju zasebni akti.
 */
function isSameAct(a: SourceCandidate, b: SourceCandidate): boolean {
  const eu = (c: SourceCandidate) => /^(?:uredba|direktiva|odluka|regulation|directive|decision)\b[^\d]*(\d{2,4}\/\d+)/i.exec(c.title.trim())?.[1]
  if (eu(a) && eu(a) === eu(b)) return true
  const name = (c: SourceCandidate) => titleKey(c.title.replace(/\([^)]*\)/g, ' ').replace(/,?\s*\b(?:NN|Narodne novine)\b.*$/i, ' '))
  if (!name(a) || name(a) !== name(b)) return false
  const [x, y] = [gazetteNumbers(a), gazetteNumbers(b)]
  if (x.size && y.size) return [...x].some((n) => y.has(n))
  return a.year !== null && a.year === b.year
}

const VERDICT_RANK: Record<ScreenVerdict, number> = { yes: 3, maybe: 2, no: 0 }

/**
 * Popis bez duplikata istog djela: ostaje zapis s pravim naslovom, zatim povoljnije ocijenjen (kad ocjena postoji, da prihvaceno
 * poglavlje ne ispadne zbog neocijenjenog ili odbijenog poglavlja iste knjige), zatim s DOI-jem, pa raniji u popisu.
 */
export function dedupeWorks<T extends SourceCandidate>(list: readonly T[], verdicts?: ReadonlyMap<string, ScreenVerdict>): T[] {
  const verdictRank = (x: T) => { const v = verdicts?.get(x.id); return v ? VERDICT_RANK[v] : 1 }
  // Propis iz kataloga ima provjeren naziv i glasilo, pa ima prednost pred web pogotkom istog akta (osim kad ga je probir odbio).
  const catalogued = (x: T) => Number(x.type === 'legal' && !x.provider.includes(WEB_PROVIDER) && verdicts?.get(x.id) !== 'no')
  const quality = (x: T) => catalogued(x) * 1000 + Number(!hostLikeTitle(x.title)) * 100 + verdictRank(x) * 10 + Number(Boolean(x.doi))
  const out: T[] = []
  for (const c of list) {
    const at = out.findIndex((o) => isSameWork(o, c))
    if (at < 0) out.push(c)
    else if (quality(c) > quality(out[at])) out[at] = c
  }
  return out
}


/** PDF web pogotka za puni tekst: PDF članka u Hrčku, sluzbeni dokument ili izvor koji je probir ocijenio "da" (SourceCandidate.webPdfUrl). */
function withWebPdf(r: RankedSource): RankedSource {
  // Hrčak: adresa pogotka je stranica članka, a PDF s nje (/file/<id>) je otvoren. Bez DOI-ja ga registri ne nalaze, pa se inače ni ne pokuša.
  if (r.provider.includes(WEB_PROVIDER) && !r.doi && isHrcakFile(r.oaPdfUrl) && registerRefusal(new URL(r.oaPdfUrl as string)) === null) return { ...r, webPdfUrl: r.oaPdfUrl as string }
  if (!r.provider.includes(WEB_PROVIDER) || !r.url || !isPdfUrl(r.url) || registerRefusal(new URL(r.url)) !== null) return r
  return isInstitutionUrl(r.url) || (r.screening === 'yes' && modelReason(r)) ? { ...r, webPdfUrl: r.url } : r
}

/** Knjiga po vrsti zapisa: i recenzirana knjiga je knjiga, iako je u mjesavini u skupini "recenzirano". */
const isBook = (c: SourceCandidate): boolean => c.type === 'book' || c.type === 'chapter'
/** Monografija, udzbenik ili zbornik kao cjelina; poglavlje nije knjiga. */
const isMonograph = (c: SourceCandidate): boolean => c.type === 'book'

/** Vrste koje su literatura i kad stoje na sluzbenoj domeni (clanak, poglavlje, ocjenski rad). */
const LITERATURE_TYPES: ReadonlySet<SourceCandidate['type']> = new Set(['article', 'chapter', 'conference', 'preprint', 'thesis'])

/** Dokument sa sluzbene domene (DZS, ministarstvo, tijelo EU) bez obzira na vrstu koju mu je model dao: sluzbeni izvor. */
export function isOfficialDocument(c: Pick<SourceCandidate, 'type' | 'url' | 'oaPdfUrl' | 'peerReviewed'>): boolean {
  return !c.peerReviewed && !LITERATURE_TYPES.has(c.type) && isInstitutionUrl(c.url)
}
function isPrimary(c: SourceCandidate): boolean { return c.type === 'legal' || c.type === 'report' || isOfficialDocument(c) }

/** Rjecnik, leksikon, pravopis ili jezicni savjetnik (naslov); rad o rjecnicima nije rjecnik. */
export function isReferenceWork(c: Pick<SourceCandidate, 'type' | 'title'>): boolean {
  const title = fold(c.title)
  return c.type === 'book' && /\b(?:rjecnik|dictionary|dictionnaire|leksikon|lexicon|lexique|glossary|glosar|worterbuch|dizionario|diccionario|pravopis|jezicni savjetnik)\b/.test(title)
    && !/\b(?:making|studies|research|history of|bibliography|lexicography|leksikografij\w*|o rjecnik\w*)\b/.test(title)
}

/** Primarna gradja za ovaj rad: u jezicnim temama (sourceMixNote) i rjecnici i normativni prirucnici, kako kaze specifikacija. */
const primaryFor = (spec: PaperSpec) => (c: SourceCandidate): boolean => isPrimary(c) || (Boolean(spec.sourceMixNote) && isReferenceWork(c))

/** Kriterij ukljucivanja iz paper-spec/resolve.ts (diplomski i poslijediplomski). */
const REVIEWED_RULE = /najmanje polovica jedinica recenzirani/
const halfReviewed = (spec: PaperSpec): boolean => spec.researchPlan.inclusion.some((i) => REVIEWED_RULE.test(i))

/** Potrebni brojevi po vrsti izvora: `profileBooks` izricit zahtjev profila, ostalo iz omjera struke (samo kad ga struka uopce trazi). */
export function quotaNeeds(spec: PaperSpec): { profileBooks: number; books: number; primary: number } {
  const profileBooks = spec.minSources.books ?? 0
  // Udio struke nikad ne trazi vise izvora jedne vrste nego sto je najmanji ukupan broj.
  const share = (kind: 'books' | 'primary') => (spec.sourceMix[kind] > 0 ? Math.min(spec.minSources.mixCounts[kind], spec.minSources.total) : 0)
  return { profileBooks, books: Math.max(profileBooks, share('books')), primary: share('primary') }
}

/** Ocjena modelom za skup: relevantni (do 3 x limit) i najboljih `limit` "mozda", redom bodova. */
export function screenItems(pool: DiscoverPool, limit: number, minBooks = 0, minPrimary = 0): RankedSource[] {
  const relevant = pool.ranked.filter((r) => r.relevanceLevel === 'relevant').slice(0, limit * 3)
  const maybe = pool.ranked.filter((r) => r.relevanceLevel === 'maybe').slice(0, limit)
  // Pogoci web pretrage (najvise 12) uvijek idu u probir.
  const listed = new Set([...relevant, ...maybe].map((r) => r.id))
  const items = [...relevant, ...maybe, ...pool.ranked.filter((r) => (r.provider.includes(WEB_PROVIDER) || r.core) && !listed.has(r.id))]
  // Kvote: knjige i primarna gradja slabijeg ranga (clanci ih bodovima nadmasuju) ipak idu u probir, najmanje dvostruko vise od potrebnog.
  const addKind = (need: number, member: (r: RankedSource) => boolean) => {
    if (need <= 0) return
    const have = new Set(items.map((r) => r.id))
    items.push(...pool.ranked.filter((r) => member(r) && !have.has(r.id)).slice(0, Math.max(0, need * 2 - items.filter(member).length)))
  }
  // Poglavlja ne zamjenjuju knjige: dovoljno monografija mora stici u probir i kad je poglavlja vec dosta.
  const monographs = new Set(items.map((r) => r.id))
  items.push(...pool.ranked.filter((r) => isMonograph(r) && !monographs.has(r.id)).slice(0, Math.max(0, minBooks - items.filter(isMonograph).length)))
  addKind(minBooks, isBook)
  addKind(minPrimary, isPrimary)
  return items
}

/** Mjesta u probiru za pričuvu s prednošću; ostatak pripada odabiru registra. */
const RESERVE_FIRST_MAX = 24
const RESERVE_REVIEWS = 6

/**
 * Pričuva za probir u aplikaciji, koji prima najviše WRITING_TASK_LIMITS.screenCandidates izvora. Probni rad u probir šalje i knjige do
 * dvostruke kvote (screenItems); aplikacija je slala redom bodova, pa knjige i pregledni radovi nisu stizali do modela (mjereno
 * 2026-12-22). Najprije web pogoci, knjige i primarna građa koje kvota traži te pregledni radovi, zatim ostalo redom bodova.
 */
export function screenReserve(rest: readonly RankedSource[], picked: readonly RankedSource[], needs: { books: number; primary: number }): RankedSource[] {
  const first: RankedSource[] = []
  const take = (count: number, member: (r: RankedSource) => boolean) => { first.push(...rest.filter((r) => member(r) && !first.includes(r)).slice(0, Math.max(0, count))) }
  take(rest.length, (r) => r.provider.includes(WEB_PROVIDER))
  const spare = (need: number, member: (r: RankedSource) => boolean) => Math.ceil(need * 1.5) - [...picked, ...first].filter(member).length
  take(spare(needs.primary, isPrimary), isPrimary)
  take(spare(needs.books, isMonograph), isMonograph)
  take(RESERVE_REVIEWS, (r) => r.core === true && !isBook(r))
  const lead = first.slice(0, RESERVE_FIRST_MAX)
  const others = rest.filter((r) => !lead.includes(r))
  const relevant = (r: RankedSource) => r.relevanceLevel === 'relevant' || r.core === true
  return [...lead.map((r) => ({ ...r, screenFirst: true })), ...others.filter(relevant), ...others.filter((r) => !relevant(r))].slice(0, WRITING_TASK_LIMITS.screenCandidates)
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
    // Isto vrijedi za pogodak web pretrage: model ga je nasao za ovu temu, a probir potvrdio.
    if (r.screening === 'yes' && modelReason(r) && (r.headHit === true || r.provider.includes(WEB_PROVIDER))) { out.push({ ...r, relevanceLevel: 'relevant' as const, relevanceBasis: 'model' as const }); continue }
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

interface QuotaFill { picked: RankedSource[]; added: number; offTopic?: number }

/**
 * Knjige do potrebnog broja (spec.minSources.books ili udio struke): vidi ensureQuota. Izricit zahtjev profila (`allowOffTopic`) smije,
 * kad knjiga po temi nema dovoljno, uzeti i "mozda" knjigu druge regije, populacije ili jezika kao teorijsku podlogu, s oznakom.
 */
export function ensureBooks(picked: RankedSource[], judged: RankedSource[], minBooks: number, reasons: ReadonlyMap<string, string> | null, discipline?: string, opts: { allowOffTopic?: boolean; limit?: number; /** Omjer struke: skupina "knjige" popunjava se i poglavljima, knjige imaju prednost. */ chapters?: boolean } = {}): QuotaFill {
  return ensureQuota(picked, judged, { need: () => minBooks, member: opts.chapters ? isBook : isMonograph, reasons, discipline, ...opts })
}

/** Izvor koji dopuna kvote nikad ne istiskuje: temeljni radovi, primarni izvori, knjige i izvori koje je model prihvatio ("da" s razlogom). */
const quotaProtected = (p: RankedSource): boolean => isBook(p) || isPrimary(p) || p.classicRank !== undefined || p.foundational === true || p.relevanceBasis === 'primarni' || p.relevanceBasis === 'temeljni' || (p.screening === 'yes' && modelReason(p))

interface QuotaRequest {
  /** Potrebno za popis duljine n (kriterij "barem polovica" ovisi o duljini). */
  need: (n: number) => number
  member: (r: RankedSource) => boolean
  reasons: ReadonlyMap<string, string> | null
  discipline?: string
  allowOffTopic?: boolean
  /** Najveca duljina popisa kad nema sto istisnuti; bez nje popis smije rasti (izricit zahtjev profila). */
  limit?: number
}

/**
 * Dopuna kvote iz bazena: kandidati koje je model ocijenio "da" ili "mozda" (nikad "ne"; bez ocjene modela samo po pojmovima
 * relevantni), prvo oni po temi, tek zatim (uz `allowOffTopic`) druga regija, populacija ili jezik. Novi izvor istiskuje najslabiju
 * dopunu, a ako je nema, najslabiji nezasticeni izvor koji sam ne pripada kvoti.
 */
function ensureQuota(picked: RankedSource[], judged: RankedSource[], o: QuotaRequest): QuotaFill {
  let have = picked.filter(o.member).length
  if (have >= o.need(picked.length)) return { picked, added: 0 }
  const taken = new Set(picked.map((p) => p.id))
  const labelled = (r: RankedSource) => Number(Boolean(r.relevanceReason?.startsWith(TOP_UP_LABEL)))
  const isOff = (r: RankedSource) => Boolean(o.reasons) && isOffTopicReason(o.reasons?.get(r.id), { discipline: o.discipline, candidate: r })
  const eligible = judged
    .filter((r) => o.member(r) && !taken.has(r.id) && (o.reasons ? r.screening === 'yes' || r.screening === 'maybe' : r.relevanceLevel === 'relevant'))
    .map((r) => ({ r, off: isOff(r) }))
    .filter((c) => o.allowOffTopic || !c.off)
    .sort((a, b) => Number(a.off) - Number(b.off) || Number(b.r.screening === 'yes') - Number(a.r.screening === 'yes') || Number(isMonograph(b.r)) - Number(isMonograph(a.r)) || b.r.score - a.r.score || (a.r.id < b.r.id ? -1 : 1))
  let out = [...picked]
  let added = 0
  let offTopic = 0
  for (const { r, off } of eligible) {
    if (have >= o.need(out.length)) break
    const victim = out.filter((p) => !quotaProtected(p) && !o.member(p)).sort((a, b) => labelled(b) - labelled(a) || a.score - b.score || (a.id < b.id ? 1 : -1))[0]
    if (!victim && o.limit !== undefined && out.length >= o.limit) break
    if (victim) out = out.filter((p) => p.id !== victim.id)
    out.push(!off && r.screening === 'yes' && modelReason(r)
      ? { ...r, relevanceLevel: 'relevant', relevanceBasis: 'model' }
      : { ...r, relevanceLevel: 'relevant', relevanceReason: `${TOP_UP_LABEL}. ${off ? 'Druga regija, populacija ili jezik, samo kao teorijska podloga. ' : ''}${r.relevanceReason ?? ''}`.trim() })
    have += 1
    added += 1
    if (off) offTopic += 1
  }
  return { picked: out, added, ...(offTopic ? { offTopic } : {}) }
}

/** Kvote profila nad popisom (vidi SourceQuotas); radi i nad dostavljenim izvorima bez bodova. */
export function measureQuotas(list: ReadonlyArray<SourceCandidate & { relevanceReason?: string }>, spec: PaperSpec): SourceQuotas {
  const needs = quotaNeeds(spec)
  const primaryHere = primaryFor(spec)
  const monographs = list.filter(isMonograph)
  const have = monographs.length
  const chapters = list.filter((c) => c.type === 'chapter').length
  const profileBooks: QuotaLine | null = needs.profileBooks > 0 ? { need: needs.profileBooks, have } : null
  // Izricit zahtjev profila broji svaku knjigu; u omjeru struke rjecnik i sluzbeni dokument su vec u primarnima.
  const books: QuotaLine = { need: needs.books, have: monographs.filter((c) => !primaryHere(c)).length }
  const primary: QuotaLine = { need: needs.primary, have: list.filter(primaryHere).length }
  const reviewed: QuotaLine | null = halfReviewed(spec) ? { need: Math.ceil(list.length / 2), have: list.filter((c) => c.peerReviewed || primaryHere(c)).length } : null
  const confirmed: QuotaLine = { need: spec.minSources.total, have: list.filter((c) => !c.relevanceReason?.startsWith(TOP_UP_LABEL)).length }
  const short = (line: QuotaLine | null): line is QuotaLine => line !== null && line.have < line.need
  const shortfalls: string[] = []
  const withChapters = chapters ? `, uz poglavlja u knjigama: ${chapters}` : ''
  if (short(profileBooks)) shortfalls.push(`knjige ${have} od ${profileBooks.need}${withChapters} (zahtjev profila)`)
  else if (short(books)) shortfalls.push(`knjige ${books.have} od ${books.need}${withChapters} (omjer vrsta izvora za struku)`)
  if (short(primary)) shortfalls.push(`primarni i službeni izvori ${primary.have} od ${primary.need} (omjer vrsta izvora za struku)`)
  if (short(reviewed)) shortfalls.push(`recenzirani ili primarni izvori ${reviewed.have} od ${reviewed.need} (barem polovica popisa)`)
  return { profileBooks, books, chapters, primary, reviewed, confirmed, met: shortfalls.length === 0, blocking: short(profileBooks), shortfalls }
}

/** Sto student moze napraviti kad bazen ne moze ispuniti kvotu. */
export const QUOTA_ADVICE = 'dodaj ih ručno (knjižnica fakulteta, službene stranice nadležnih tijela), prihvati izvore tih vrsta s popisa "možda relevantno" ili proširi upite'

export interface ModelScreening { verdicts: Map<string, ScreenVerdict>; reasons: Map<string, string> }

/**
 * Odabir iz skupa (bez mreze). U rad ide samo 'relevant'; s ocjenom modela relevantan je samo izvor koji je
 * relevantan i po pojmovima (ili dokazu) I koji model prihvati s razlogom. Bez dovoljno relevantnih popis je kraci
 * (nikad se ne dopunjuje sumnjivima) i meetsMinSources je false.
 */
export function selectFromPool(poolIn: DiscoverPool, input: { spec: PaperSpec; limit?: number; screening?: ModelScreening | null }): DiscoverResult {
  const { spec } = input
  // Isti rad pod dva zapisa (poglavlja iste knjige, clanak s DOI-jem i web pogodak): jedan zapis po djelu, i za spremljene skupove.
  const primaryHere = primaryFor(spec)
  const pool: DiscoverPool = { ...poolIn, ranked: dedupeWorks(poolIn.ranked, input.screening?.verdicts).map((r) => (!r.peerReviewed && r.bucket !== 'primary' && primaryHere(r) ? { ...r, bucket: 'primary' as const } : r)) }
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
  // Kvote profila: manjak se dopunjuje ocijenjenim izvorima trazene vrste iz bazena, umjesto najslabije dopune (ensureQuota).
  const reasonsOf = input.screening?.reasons ?? null
  const needs = quotaNeeds(spec)
  const shared = { reasons: reasonsOf, discipline: spec.discipline, limit }
  const withBooks = ensureBooks([...basePicked, ...topUp], judged, needs.profileBooks, reasonsOf, spec.discipline, { allowOffTopic: true })
  // Najprije knjige kao cjelina (samo njih broji kvota), zatim poglavlja za ono što knjiga u bazenu nema.
  const withWholeBooks = ensureBooks(withBooks.picked, judged, needs.books, reasonsOf, spec.discipline, { limit })
  const withChapters = ensureBooks(withWholeBooks.picked, judged, needs.books, reasonsOf, spec.discipline, { limit, chapters: true })
  const withMixBooks = { picked: withChapters.picked, added: withWholeBooks.added + withChapters.added }
  const withPrimary = ensureQuota(withMixBooks.picked, judged, { ...shared, need: () => needs.primary, member: primaryHere })
  const withReviewed = ensureQuota(withPrimary.picked, judged, { ...shared, need: (n) => (halfReviewed(spec) ? Math.ceil(n / 2) : 0), member: (r) => r.peerReviewed || primaryHere(r) })
  const merged = withReviewed.picked
  const picked = [...merged.filter((r) => !isLabelled(r)).sort(byTier), ...merged.filter(isLabelled)].map(withWebPdf)
  const mergedIds = new Set(merged.map((r) => r.id))
  const labelled = topUp.filter((r) => isLabelled(r) && mergedIds.has(r.id)).length
  const accepted = topUp.filter((r) => !isLabelled(r) && mergedIds.has(r.id)).length
  if (labelled > 0) warnings.push(`${labelled} izvora dopunjeno do najmanjeg broja (${spec.minSources.total}): model ih je ocijenio "da" ili "možda", ali ne pogađaju jezgru teme dovoljno čvrsto. Svaki nosi oznaku "${TOP_UP_LABEL}"; potvrdi ih ili ukloni.`)
  if (accepted > 0) warnings.push(`${accepted} izvora uvršteno jer ih je model prihvatio ("da" s razlogom), a pogađaju glavni pojam teme, iako ostali pojmovi pogađaju samo djelomično.`)
  const addedBooks = withBooks.added + withMixBooks.added
  if (addedBooks > 0) warnings.push(`Uvrštene knjige radi kvote (${needs.profileBooks > 0 ? `profil traži najmanje ${needs.profileBooks}` : `omjer struke traži ${needs.books}`}): ${addedBooks}. Model ih je ocijenio "da" ili "možda", nikad "ne". Provjeri ih prije korištenja; knjige često imaju otvoren samo sažetak.`)
  if (withBooks.offTopic) warnings.push(`Od tih knjiga model je kao drugu regiju, populaciju ili jezik označio: ${withBooks.offTopic}. Uvrštene su samo zato što profil traži knjige, a knjiga po temi u bazenu nema dovoljno. Svaka nosi oznaku "${TOP_UP_LABEL}": zadrži je kao teorijsku podlogu ili zamijeni.`)
  if (withPrimary.added > 0) warnings.push(`Uvršteni primarni ili službeni izvori radi omjera struke (${needs.primary}): ${withPrimary.added}. Provjeri ih.`)
  if (withReviewed.added > 0) warnings.push(`Uvršteni recenzirani izvori umjesto slabijih nerecenziranih: ${withReviewed.added}. Najmanje polovica popisa mora biti recenzirana ili primarna građa.`)
  const target = balanced.report.target
  const actual = Object.fromEntries(BUCKETS.map((b) => [b, picked.filter((p) => p.bucket === b).length])) as Record<MixBucket, number>
  const report: MixReport = { target, actual, shortfall: Object.fromEntries(BUCKETS.map((b) => [b, Math.max(0, target[b] - actual[b])])) as Record<MixBucket, number> }
  for (const c of picked) for (const r of pool.rows[c.id] ?? []) if (coverage[r]) coverage[r].kept += 1
  const pickedIds = new Set(picked.map((p) => p.id))
  const maybe = judged.filter((r) => r.relevanceLevel === 'maybe' && !pickedIds.has(r.id)).slice(0, limit).map(withWebPdf)
  // Pricuva za probir modelom: po pojmovima (ili dokazu) relevantni iz skupa koji nisu odabrani, i oni koje je stroza
  // presuda bez modela spustila na "mozda" (bez glavnog pojma). Model je jedini koji ih moze pustiti u rad.
  // Web pogoci na "mozda" idu u pricuvu, inace ih probir u aplikaciji nikad ne bi vidio.
  const reserve = input.screening ? [] : screenReserve(pool.ranked.filter((r) => !pickedIds.has(r.id)), picked, needs).map(withWebPdf)

  // Trag svakog web pogotka koji nije na popisu: ono sto je otpalo pri skupljanju i ono sto je probir odbio.
  const rejectedWeb = input.screening ? poolIn.ranked.filter((r) => r.provider.includes(WEB_PROVIDER) && input.screening?.verdicts.get(r.id) === 'no').map((r) => ({ title: r.title, url: r.url ?? '', reason: `ocjena "ne": ${input.screening?.reasons.get(r.id) ?? 'bez razloga'}` })) : []
  const webDropped = [...(pool.webDropped ?? []), ...rejectedWeb]
  if (webDropped.length) warnings.push(`Pogoci web pretrage koji nisu ušli na popis (${webDropped.length}): ${webDropped.map((d) => `"${d.title.slice(0, 90)}" (${d.reason})`).join('; ')}.`)

  const meetsMinSources = picked.length >= spec.minSources.total
  if (!meetsMinSources) warnings.push(`Pronađeno ${picked.length} relevantnih od najmanje ${spec.minSources.total} izvora: proširi upite, prihvati izvore s popisa "možda relevantno" ili dodaj izvore ručno.`)
  // Dopuna je preskocila izvore koje je model oznacio kao drugu regiju, populaciju ili jezik: student mora znati zasto popis staje ispod minimuma.
  const offTopic = input.screening && !meetsMinSources ? judged.filter((r) => !pickedIds.has(r.id) && r.screening !== 'no' && (r.screening === 'yes' || r.screening === 'maybe') && isOffTopicReason(input.screening!.reasons.get(r.id), { discipline: spec.discipline, candidate: r })).length : 0
  if (offTopic) warnings.push(`Popis staje ispod najmanjeg broja namjerno: ${offTopic} izvora koje je model označio kao drugu regiju, populaciju ili jezik ne pogađa pitanje rada, pa ih dopuna ne uvrštava. Prijedlog: proširi upite hrvatskim i regionalnim pojmovima, dodaj izvore ručno ili prihvati izvore s popisa "možda relevantno" koje sam procijeniš relevantnima.`)
  for (const b of BUCKETS) if (report.shortfall[b] > 0 && report.target[b] > 0) warnings.push(`Mješavina: nedostaje ${report.shortfall[b]} izvora vrste "${b}" (registri ih ne pokrivaju ili ih nema u rezultatima).`)
  const quotas = measureQuotas(picked, spec)
  const needBooks = needs.profileBooks
  if (quotas.blocking) warnings.push(`Profil traži najmanje ${needBooks} ${needBooks === 1 ? 'knjigu' : 'knjige'}, a u popisu ih je ${quotas.books.have}: dodaj ${needBooks - quotas.books.have === 1 ? 'knjigu' : 'knjige'} ručno ili prihvati knjige s popisa "možda relevantno".`)
  if (!quotas.met) warnings.push(`Kvote izvora nisu ispunjene: ${quotas.shortfalls.join('; ')}. U bazenu nema dovoljno prihvatljivih izvora tih vrsta. Prijedlog: ${QUOTA_ADVICE}.`)
  // Minimum dosegnut dopunom nije potvrda: student mora znati koliki je dio popisa samo "mozda".
  if (input.screening && meetsMinSources && quotas.confirmed.have < quotas.confirmed.need) warnings.push(`Najmanji broj izvora (${quotas.confirmed.need}) dosegnut je tek dopunom: potvrđeno je ${quotas.confirmed.have} od ${picked.length}, a ${picked.length - quotas.confirmed.have} je samo "možda". Prije pisanja potvrdi ili zamijeni dopunjene izvore.`)
  const failed = coverage.filter((r) => r.status === 'error').length
  if (failed) warnings.push(`${failed} poziva registrima nije uspjelo; popis je možda nepotpun.`)
  return { candidates: picked, coverage, mix: report, queries: pool.queries, filters: pool.filters, meetsMinSources, warnings, retrievedAt: pool.retrievedAt, excluded: pool.excluded, maybe, concepts: pool.concepts, reserve, openCopies: countOpenCopies(picked), quotas, ...(webDropped.length ? { webDropped } : {}), ...(pool.conceptProposal ? { conceptProposal: pool.conceptProposal } : {}) }
}

export async function discoverSources(opts: DiscoverOptions): Promise<DiscoverResult> {
  const pool = await gatherPool(opts)
  let screening: ModelScreening | null = null
  if (opts.screen) {
    const items = screenItems(pool, Math.max(opts.limit ?? 30, opts.spec.minSources.total), quotaNeeds(opts.spec).books, quotaNeeds(opts.spec).primary)
    try {
      screening = await screenCandidates(items, opts.screen, { topic: opts.topic, researchQuestion: opts.researchQuestion, aspects: pool.concepts, inclusion: inclusionWithStudyLanguages(opts.spec.researchPlan.inclusion, studyLanguages(opts.studyText)), exclusion: opts.spec.researchPlan.exclusion, discipline: opts.spec.discipline })
    } catch (error) {
      if (error instanceof ScreenPending) throw error
      pool.warnings.push('Ocjena relevantnosti modelom nije uspjela; vrijedi stroga presuda po pojmovima teme.')
    }
  }
  return selectFromPool(pool, { spec: opts.spec, limit: opts.limit, screening })
}
