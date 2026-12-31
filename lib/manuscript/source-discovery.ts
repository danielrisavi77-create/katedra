/**
 * Izvori iz registara u radu (autopilot i panel "Pronađeni izvori"): zahtjevi prema
 * /api/sources/discover i /api/sources/fetch, odabir kandidata, prag najmanjeg broja izvora i
 * zajedničko stanje pronađenih izvora po projektu. Bez uputa modelu; kandidati dolaze samo iz
 * registara, a sažetak i odlomci punog teksta su podaci (ograđuje ih server u uputi).
 */

import { trimDoi } from '../academic/doi'
import { detectDiscipline } from '../academic/disciplines'
import { recordForSource } from '../evidence/snapshot'
import type { EvidenceSourceRecord } from '../evidence/types'
import { countOpenCopies, hasOpenCopy, onlyBlockedCopy } from '../server/sources/open-access'
import { candidateToManuscriptSource, type SourceCandidate } from '../server/sources/types'
import { WRITING_TASK_LIMITS, type ScreenCandidateSnapshot, type SourceScreenSnapshot } from './ai-task-contract'
import { compactAuthors, compactVenue, isScreenSourceType } from './screen-meta'
import type { ProposedConceptRow } from './source-screening'
import type { WebHit } from './source-web'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export { candidateToManuscriptSource, countOpenCopies }
export type { SourceCandidate }

/**
 * Najviše izvora za dohvat punog teksta u jednom prolazu autopilota. Ruta prima 3 izvora po pozivu i čita ih usporedno (rok 40 s,
 * maxDuration 60 s), a dopušta 8 poziva u minuti (SOURCE_LIMITS.fetch), pa je 15 izvora 5 poziva u jednom prozoru; odbijen poziv se čeka
 * (FULLTEXT_RETRY_WAIT_MS). Više od 3 po pozivu ne stane sigurno u granicu odgovora funkcije (do 1 MB teksta po izvoru).
 * Test engina 2026-12-20: s 6 je puni tekst dobilo 1 do 6 izvora od 12 pokusanih, jer vecina otvorenih kopija pada na robots.txt,
 * zatvorenom pristupu ili izdavacu koji ne dopusta dohvat; vise pokusaja je jedini zakoniti put do vise pročitanih izvora.
 */
export const FULLTEXT_MAX_DOIS = 15
export const FULLTEXT_BATCH = 3
/** Cekanje prije ponovnog pokusaja odbijenog poziva (429): prozor ogranicenja rute je 60 s, pa 4 x 15 s pokriva cijeli prozor. */
export const FULLTEXT_RETRY_WAIT_MS = 15_000
export const FULLTEXT_RETRIES = 4
/** Koliko kandidata autopilot traži od registara. */
export const DISCOVER_LIMIT = 25

/** Kandidat iz rute: polja presude registra (neobavezna, ruta ih salje uz SourceCandidate). */
export type RankedCandidate = SourceCandidate & { relevanceReason?: string; foundational?: boolean; screenFirst?: boolean }

export interface DiscoverResponse {
  candidates: RankedCandidate[]
  /** Ostali izvori koji pogadaju jezgru teme: u rad samo uz "da" modela s razlogom (probir). */
  reserve: RankedCandidate[]
  /** Pojmovi teme po kojima je registar presudio (hrvatski oblici), za probir. */
  concepts: string[]
  /** "Mozda relevantno": djelomicno pogadaju temu; ne ulaze u rad sami, student ih moze dodati. */
  maybe: SourceCandidate[]
  queries: string[]
  warnings: string[]
  /** Najmanji broj izvora za ovu vrstu rada (paper spec na serveru). */
  minSources: number | null
  /** Potrebni brojevi po vrsti izvora (discover.ts); null kad ih odgovor ne nosi. */
  quotaNeeds?: QuotaNeeds | null
}

/** Potrebno po vrsti: `profileBooks` je izričito pravilo profila (0 kad ga nema), ostalo omjer vrsta izvora za struku. */
export interface QuotaNeeds { profileBooks: number; books: number; primary: number; /** Barem polovica popisa recenzirana ili primarna. */ halfReviewed: boolean }

export interface QuotaShortfall { id: 'books' | 'primary' | 'reviewed'; label: string; have: number; need: number; /** Izričito pravilo profila. */ rule: boolean }

const need = (line: unknown): number => {
  const value = line && typeof line === 'object' ? (line as Record<string, unknown>).need : null
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0
}

function parseQuotaNeeds(raw: unknown): QuotaNeeds | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  return { profileBooks: need(row.profileBooks), books: need(row.books), primary: need(row.primary), halfReviewed: Boolean(row.reviewed) }
}

/**
 * Manjak po kvotama nad izvorima koje rad stvarno ima (nakon probira i studentova uklanjanja), ne nad popisom kandidata.
 * Vrsta se čita s izvora; izvor bez vrste (ručni unos) ne broji se ni u jednu. Recenziranost rukopis ne pamti, pa se ta
 * kvota mjeri samo kad je poznata za svaki izvor (`reviewedIds`: recenzirani ili primarni).
 */
export function quotaShortfalls(needs: QuotaNeeds, sources: ReadonlyArray<Pick<ManuscriptSourceV1, 'id' | 'type'>>, reviewed?: ReadonlyMap<string, boolean>): QuotaShortfall[] {
  const books = sources.filter((source) => source.type === 'book' || source.type === 'chapter').length
  const primary = sources.filter((source) => source.type === 'legal' || source.type === 'report').length
  const out: QuotaShortfall[] = []
  if (books < needs.profileBooks) out.push({ id: 'books', label: 'knjige', have: books, need: needs.profileBooks, rule: true })
  if (books < needs.books && needs.books > needs.profileBooks && !out.length) out.push({ id: 'books', label: 'knjige', have: books, need: needs.books, rule: false })
  if (primary < needs.primary) out.push({ id: 'primary', label: 'službeni i primarni izvori', have: primary, need: needs.primary, rule: false })
  if (needs.halfReviewed && reviewed && sources.length && sources.every((source) => reviewed.has(source.id))) {
    const have = sources.filter((source) => reviewed.get(source.id)).length
    const wanted = Math.ceil(sources.length / 2)
    if (have < wanted) out.push({ id: 'reviewed', label: 'recenzirani ili primarni izvori', have, need: wanted, rule: false })
  }
  return out
}

export const quotaLine = (item: QuotaShortfall) => `${item.label} ${item.have} od ${item.need}${item.rule ? ' (pravilo profila)' : ''}`

export const QUOTA_STUDENT_ADVICE = 'Što možeš učiniti: u Literaturi pod "Pronađi izvore" dodaj izvore tih vrsta s popisa "Možda relevantno", potraži ih u knjižnici fakulteta ili na službenim stranicama, ili nastavi i manjak dogovori s mentorom. Ručno upisani izvori nemaju zapisanu vrstu pa ih ovaj brojač ne vidi.'

/** Upozorenja pretrage za studenta; kvote se računaju zasebno nad radom, pa se poslužiteljeve brojke nad kandidatima ne ponavljaju. */
export function searchWarnings(warnings: readonly string[]): string[] {
  return warnings.filter((text) => !/^(Kvote izvora nisu ispunjene|Profil traži najmanje)/.test(text))
}

/** Recenziranost po id-u izvora iz odgovora pretrage. */
export function reviewedMap(candidates: readonly SourceCandidate[]): Map<string, boolean> {
  return new Map(candidates.map((c) => [c.id, c.peerReviewed === true || c.type === 'legal' || c.type === 'report']))
}

export interface FullTextResponseItem {
  /** DOI, OpenAlex ID ili adresa iz zahtjeva. */
  key: string
  ok: boolean
  record?: EvidenceSourceRecord
  code?: string
}

export class SourceRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'SourceRequestError'
  }
}

const clip = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max)

/** Tema za pretragu: naslov rada, inače teza ili pitanje iz plana (ruta traži 3 do 300 znakova). */
export function discoverTopic(manuscript: Pick<ManuscriptV1, 'title'>, plan?: { thesis?: string; question?: string } | null): string {
  for (const candidate of [manuscript.title, plan?.question, plan?.thesis]) {
    const topic = clip(candidate ?? '', 300)
    if (topic.length >= 3) return topic
  }
  return ''
}

export function discoverRequestBody(manuscript: ManuscriptV1, plan?: { thesis?: string; question?: string } | null, limit = DISCOVER_LIMIT, concepts: readonly ProposedConceptRow[] = [], web: readonly WebHit[] = []) {
  const discipline = detectDiscipline({ unitId: manuscript.meta?.unitId, institution: manuscript.meta?.institution, program: manuscript.meta?.program })
  const question = clip(plan?.question ?? '', 500)
  return {
    projectId: manuscript.projectId,
    topic: discoverTopic(manuscript, plan),
    discipline,
    workType: manuscript.workType,
    limit,
    ...(question ? { researchQuestion: question } : {}),
    // Profil fakulteta iz rukopisa: ruta iz njega gradi isti paper spec kao engine za pisanje (minimum izvora, kriteriji, jezik).
    ...(manuscript.meta?.profileId ? { profileId: manuscript.meta.profileId.slice(0, 300) } : {}),
    ...(manuscript.meta?.unitId ? { unitId: manuscript.meta.unitId.slice(0, 300) } : {}),
    ...(manuscript.meta?.profileId && manuscript.meta?.program ? { program: manuscript.meta.program.slice(0, 300) } : {}),
    ...(concepts.length ? { concepts: concepts.map((c) => ({ hr: c.hr, en: c.en, strong: c.strong })) } : {}),
    // Pogoci web pretrage modelom (prvi put do izvora); ruta ih potvrduje u registrima i filtrira kao ostale.
    ...(web.length ? { web: web.map((hit) => ({ ...hit })) } : {}),
  }
}

/**
 * Podaci za probir (source_screen): odabir registra pa pricuva, najvise WRITING_TASK_LIMITS.screenCandidates, sazetak
 * skracen na granicu. Temeljno djelo nosi oznaku (vremenski prozor kriterija za njega ne vrijedi).
 */
/** Sazeti bibliografski podaci kandidata (screen-meta.ts); polje bez vrijednosti se ne salje. */
export function screenMeta(input: { authors: string; venue?: string | null; type?: string | null; doi: boolean; language?: string | null }): Partial<ScreenCandidateSnapshot> {
  const venue = compactVenue(input.venue, WRITING_TASK_LIMITS.screenVenueChars)
  return {
    ...(input.authors ? { authors: input.authors } : {}), ...(venue ? { venue } : {}),
    ...(isScreenSourceType(input.type) ? { type: input.type } : {}), ...(input.doi ? { doi: true as const } : {}),
    ...(input.language && /^[a-z]{2}$/.test(input.language) ? { language: input.language } : {}),
  }
}

export function screenSnapshot(input: { topic: string; researchQuestion?: string; concepts: readonly string[]; candidates: readonly RankedCandidate[]; reserve?: readonly RankedCandidate[] }): SourceScreenSnapshot {
  const seen = new Set<string>()
  const candidates: ScreenCandidateSnapshot[] = []
  // Pričuva s prednošću (web pogoci, knjige do kvote) zauzima mjesta prije repa odabira; ostala pričuva samo popunjava prazna mjesta.
  const lead = (input.reserve ?? []).filter((c) => c.screenFirst)
  // Propis iz kataloga ima malo bodova, a rad bez njega ne može: ne ispada iz probira.
  const cut = new Set(input.candidates.filter((c) => c.type !== 'legal').slice(Math.max(0, WRITING_TASK_LIMITS.screenCandidates - lead.length - input.candidates.filter((c) => c.type === 'legal').length)).map((c) => c.id))
  const head = input.candidates.filter((c) => !cut.has(c.id))
  for (const c of [...head, ...lead, ...input.candidates, ...(input.reserve ?? [])]) {
    if (seen.has(c.id) || candidates.length >= WRITING_TASK_LIMITS.screenCandidates) continue
    seen.add(c.id)
    const abstract = c.abstract?.replace(/\s+/g, ' ').trim().slice(0, WRITING_TASK_LIMITS.screenAbstractChars)
    candidates.push({
      id: c.id, title: c.title.replace(/\s+/g, ' ').trim().slice(0, WRITING_TASK_LIMITS.screenTitleChars),
      ...(c.year !== null && c.year >= 1000 && c.year <= 2100 ? { year: c.year } : {}),
      ...(abstract ? { abstract } : {}),
      ...screenMeta({ authors: compactAuthors(c.authors, c.language, WRITING_TASK_LIMITS.screenAuthorsChars), venue: c.venue, type: c.type, doi: Boolean(c.doi), language: c.language }),
      ...(c.foundational === true ? { foundational: true } : {}),
      ...(typeof c.citedBy === 'number' && c.citedBy > 0 ? { citedBy: Math.round(c.citedBy) } : {}),
    })
  }
  const question = clip(input.researchQuestion ?? '', WRITING_TASK_LIMITS.screenQuestionChars)
  const concepts = input.concepts.map((item) => item.trim().slice(0, WRITING_TASK_LIMITS.screenConceptChars)).filter(Boolean).slice(0, WRITING_TASK_LIMITS.screenConcepts)
  return { topic: clip(input.topic, WRITING_TASK_LIMITS.screenTopicChars), ...(question ? { researchQuestion: question } : {}), ...(concepts.length ? { concepts } : {}), candidates }
}

/**
 * Pojmovi teme koje je predlozio model, po projektu, temi i pitanju (u memoriji kartice): ponovni pokusaj koraka izvora
 * ne placa isti prijedlog drugi put. Server ih uvijek iznova provjerava (concepts.ts), pa predmemorija ne nosi povjerenje.
 */
const conceptCache = new Map<string, ProposedConceptRow[]>()
const conceptKey = (projectId: string, topic: string, question: string) => `${projectId}\u0000${topic}\u0000${question}`
export const proposedConceptCache = {
  get(projectId: string, topic: string, question = ''): ProposedConceptRow[] | undefined { return conceptCache.get(conceptKey(projectId, topic, question)) },
  set(projectId: string, topic: string, question: string, concepts: ProposedConceptRow[]) { conceptCache.set(conceptKey(projectId, topic, question), concepts) },
  resetForTests() { conceptCache.clear() },
}

function doiOf(value: string | undefined | null): string | null {
  const match = /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(value ?? '')
  return match ? trimDoi(match[1]).toLowerCase() : null
}

const titleKey = (title: string) => title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** Kandidati koji još nisu na popisu rada (isti id, DOI ili naslov), redom registra, bez isključenih. */
export function newCandidates(candidates: readonly SourceCandidate[], existing: readonly ManuscriptSourceV1[], excluded: ReadonlySet<string> = new Set()): SourceCandidate[] {
  const ids = new Set(existing.map((source) => source.id))
  const dois = new Set(existing.map((source) => doiOf(source.urlOrDoi)).filter(Boolean) as string[])
  const titles = new Set(existing.map((source) => titleKey(source.title)).filter(Boolean))
  const out: SourceCandidate[] = []
  for (const candidate of candidates) {
    if (excluded.has(candidate.id) || ids.has(candidate.id) || (candidate.doi && dois.has(candidate.doi.toLowerCase())) || titles.has(titleKey(candidate.title))) continue
    ids.add(candidate.id)
    if (candidate.doi) dois.add(candidate.doi.toLowerCase())
    titles.add(titleKey(candidate.title))
    out.push(candidate)
  }
  return out
}

/** Popis izvora rada uz dodane kandidate (porijeklo registar, sažetak, časopis, vrsta). */
export function withCandidates(sources: readonly ManuscriptSourceV1[], candidates: readonly SourceCandidate[]): ManuscriptSourceV1[] {
  return [...sources, ...newCandidates(candidates, sources).map(candidateToManuscriptSource)]
}

/** OpenAlex ID djela bez DOI-ja (npr. rad iz repozitorija ustanove), ili null. Posluzitelj po njemu sam trazi otvorenu kopiju u registru. */
export function openalexIdOf(candidate: SourceCandidate): string | null {
  return !candidate.doi && !candidate.webPdfUrl && !candidate.readLink ? /^openalex:(W[1-9]\d{0,14})$/.exec(candidate.id)?.[1] ?? null : null
}

/** Ključ izvora u zahtjevu i odgovoru dohvata: potpisana poveznica iz pretrage, inače DOI, PDF adresa ili OpenAlex ID; null kad ga se nema čime dohvatiti. */
export const fullTextKey = (candidate: SourceCandidate): string | null => candidate.readLink?.url ?? candidate.doi?.toLowerCase() ?? candidate.webPdfUrl ?? openalexIdOf(candidate)

/** OpenAlex je vratio rad bez oznake otvorenog pristupa, a nijedan drugi izvor ne javlja otvorenu kopiju: dohvat bi samo potrosio pokusaj. */
const knownClosed = (candidate: SourceCandidate): boolean => candidate.provider.includes('openalex') && !candidate.webPdfUrl && !candidate.readLink && !hasOpenCopy(candidate)

/**
 * Izvori za dohvat punog teksta: s popisa, s DOI-jem, OpenAlex ID-om, potpisanom poveznicom iz pretrage (readLink) ili PDF-om web pogotka (webPdfUrl), prvo oni za koje je kopija
 * poznata, a službeni dokumenti i smjernice ispred svih. Izvor za koji registar zna da je zatvoren ne ulazi; izvor nepoznate dostupnosti (npr. samo Crossref) ulazi.
 */
export function fullTextTargets(candidates: readonly SourceCandidate[], sourceIds: ReadonlySet<string>, max = FULLTEXT_MAX_DOIS): SourceCandidate[] {
  const limit = Math.max(0, max)
  const reachable = candidates.filter((candidate) => fullTextKey(candidate) && sourceIds.has(candidate.id) && !knownClosed(candidate) && !onlyBlockedCopy(candidate))
  // Popis dolazi poredan po relevantnosti; otvorena kopija smije preteći zatvorenu samo unutar prozora od nekoliko
  // mjesta (pola granice, najmanje 3), da nerelevantan izvor s otvorenom kopijom ne istisne ključni (test engina 2026-12-20: puni tekst dobili
  // su nerelevantni izvori, a ključni francuski nisu).
  const reach = Math.max(3, limit / 2) + 0.5
  const key = (candidate: SourceCandidate, index: number) => index
    - (hasOpenCopy(candidate) || candidate.webPdfUrl || (candidate.readLink && !candidate.doi) ? reach : 0)
    // Službeni dokument i smjernica s poznatom adresom nose norme na koje se rad poziva, a malo ih je: ne čekaju iza članaka.
    - (candidate.type === 'report' && (candidate.webPdfUrl || candidate.readLink) ? reachable.length : 0)
  return reachable.map((candidate, index) => ({ candidate, k: key(candidate, index), index }))
    .sort((a, b) => a.k - b.k || a.index - b.index)
    .slice(0, limit)
    .map((item) => item.candidate)
}

export type SourceVerdict = { ok: true; total: number } | { ok: false; total: number; message: string }

/** Prag prije pisanja: nikad 0 izvora, a uz poznat minimum struke ne manje od njega. */
export function sourceVerdict(total: number, minSources: number | null): SourceVerdict {
  if (total === 0) return { ok: false, total, message: 'Nema nijednog izvora: registri nisu vratili ništa upotrebljivo, a bez izvora ne pišem. Dodaj izvore u Literaturi (ili pokušaj ponovno) pa nastavi.' }
  if (minSources !== null && total < minSources) return { ok: false, total, message: `Imam ${total} od najmanje ${minSources} izvora koje traži ova vrsta rada. Dodaj izvore u Literaturi (ili pokušaj ponovno) pa nastavi; ne pišem s premalo izvora.` }
  return { ok: true, total }
}

async function postJson(fetchImpl: typeof fetch, url: string, body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  let data: unknown = null
  try { data = await response.json() } catch { data = null }
  const record = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  if (!response.ok) throw new SourceRequestError(response.status, typeof record.error === 'string' ? record.error : 'Pretraga izvora trenutno nije dostupna.')
  return record
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])

function isCandidate(value: unknown): value is SourceCandidate {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' && typeof row.title === 'string' && Array.isArray(row.authors) && Array.isArray(row.provider)
}

export async function requestDiscover(body: ReturnType<typeof discoverRequestBody>, options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<DiscoverResponse> {
  const data = await postJson(options.fetchImpl ?? fetch, '/api/sources/discover', body, options.signal)
  const min = typeof data.minSources === 'number' && Number.isInteger(data.minSources) && data.minSources > 0 ? data.minSources : null
  const list = (value: unknown) => (Array.isArray(value) ? value : []).filter(isCandidate) as RankedCandidate[]
  return { candidates: list(data.candidates), reserve: list(data.reserve), concepts: strings(data.concepts), maybe: list(data.maybe), queries: strings(data.queries), warnings: strings(data.warnings), minSources: min, quotaNeeds: parseQuotaNeeds(data.quotas) }
}

function isRecord(value: unknown): value is EvidenceSourceRecord {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.sourceId === 'string' && Array.isArray(row.passages)
}

export async function requestFullText(projectId: string, targets: readonly SourceCandidate[], options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<FullTextResponseItem[]> {
  const links = targets.flatMap((target) => (target.readLink ? [{ ...target.readLink, title: target.title, type: target.type, ...(target.doi ? { doi: target.doi } : {}) }] : []))
  const dois = targets.flatMap((target) => (target.doi && !target.readLink ? [target.doi.toLowerCase()] : []))
  const pdfs = targets.flatMap((target) => (!target.doi && !target.readLink && target.webPdfUrl ? [{ url: target.webPdfUrl, title: target.title, type: target.type }] : []))
  const works = targets.flatMap((target) => openalexIdOf(target) ?? [])
  const data = await postJson(options.fetchImpl ?? fetch, '/api/sources/fetch', { projectId, dois, ...(works.length ? { works } : {}), ...(pdfs.length ? { pdfs } : {}), ...(links.length ? { links } : {}) }, options.signal)
  return (Array.isArray(data.results) ? data.results : []).flatMap((item): FullTextResponseItem[] => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const key = typeof row.doi === 'string' ? row.doi.toLowerCase() : typeof row.openalex === 'string' ? row.openalex : typeof row.url === 'string' ? row.url : null
    if (key === null) return []
    return [{ key, ok: row.ok === true && isRecord(row.record), ...(row.ok === true && isRecord(row.record) ? { record: row.record } : {}), ...(typeof row.code === 'string' ? { code: row.code } : {}) }]
  })
}

/**
 * Dohvat otvorenog punog teksta za kandidate (po FULLTEXT_BATCH DOI-ja u pozivu, redom). Zapisi se
 * vraćaju pod id-om izvora iz rada. Odbijen poziv (ograničenje, poslužitelj) zaustavlja dohvat, a
 * ono što je već stiglo ostaje.
 */
export interface FullTextFailureItem { id: string; code: string }

export async function fetchFullTexts(projectId: string, targets: readonly SourceCandidate[], options: { fetchImpl?: typeof fetch; signal?: AbortSignal; onResult?: (candidateId: string, ok: boolean) => void; sleep?: (ms: number) => Promise<void> } = {}): Promise<{ records: EvidenceSourceRecord[]; failed: number; stoppedEarly: boolean; failures: FullTextFailureItem[] }> {
  const records: EvidenceSourceRecord[] = []
  const failures: FullTextFailureItem[] = []
  let failed = 0
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const byKey = new Map(targets.flatMap((target): Array<[string, SourceCandidate]> => { const key = fullTextKey(target); return key ? [[key, target]] : [] }))
  const keys = [...byKey.keys()]
  for (let at = 0; at < keys.length; at += FULLTEXT_BATCH) {
    if (options.signal?.aborted) return { records, failed, stoppedEarly: true, failures }
    const batch = keys.slice(at, at + FULLTEXT_BATCH)
    let results: FullTextResponseItem[] | null = null
    // Ograniceni poziv (429) se ceka i ponavlja; svaka druga greska (poslužitelj, mreža) zaustavlja dohvat, a stiglo ostaje.
    for (let attempt = 0; results === null; attempt += 1) {
      try { results = await requestFullText(projectId, batch.map((key) => byKey.get(key) as SourceCandidate), options) } catch (error) {
        const limited = error instanceof SourceRequestError && error.status === 429
        if (!limited || attempt >= FULLTEXT_RETRIES) return { records, failed: failed + (keys.length - at), stoppedEarly: true, failures }
        await sleep(FULLTEXT_RETRY_WAIT_MS)
        if (options.signal?.aborted) return { records, failed: failed + (keys.length - at), stoppedEarly: true, failures }
      }
    }
    for (const key of batch) {
      const target = byKey.get(key) as SourceCandidate
      const hit = results.find((item) => item.key === key)
      if (hit?.ok && hit.record && hit.record.passages.length > 0) {
        records.push(recordForSource(hit.record, target.id))
        options.onResult?.(target.id, true)
      } else {
        failed += 1
        failures.push({ id: target.id, code: hit ? (hit.ok ? 'empty' : hit.code ?? 'unknown') : 'no_answer' })
        options.onResult?.(target.id, false)
      }
    }
  }
  return { records, failed, stoppedEarly: false, failures }
}

/** Hrvatski nazivi razloga neuspjeha dohvata punog teksta (kodovi rute /api/sources/fetch). */
export const FULLTEXT_FAILURE_LABEL: Record<string, string> = {
  not_open_access: 'nema otvorene kopije',
  needs_student: 'stranica traži prijavu ili provjeru posjetitelja, pa izvor dodaješ sam',
  unproven_link: 'poveznica nije iz provjerene pretrage (ponovi pretragu)',
  robots_disallowed: 'stranica ne dopušta automatski dohvat (robots.txt)',
  fetch_failed: 'izdavač ne daje datoteku',
  wrong_content_type: 'adresa ne vodi na tekst koji Katedra može pročitati',
  ingest_failed: 'predug ili nečitljiv PDF',
  too_large: 'predug ili nečitljiv PDF',
  incomplete: 'datoteka je samo naslovnica ili sažetak',
  unreadable: 'PDF se ne može pročitati',
  wrong_work: 'preuzeta datoteka pripada drugom radu',
  deadline: 'istekao rok dohvata',
  forbidden_url: 'adresa nije dopuštena',
  empty: 'bez odlomaka',
  no_answer: 'bez odgovora poslužitelja',
}

/** Razlozi neuspjeha po vrsti ("nema otvorene kopije: 4, stranica ne dopušta automatski dohvat (robots.txt): 2"), najčešći prvi; prazno bez neuspjeha. */
export function fullTextFailureSummary(failures: readonly FullTextFailureItem[]): string {
  const counts = new Map<string, number>()
  for (const { code } of failures) { const label = FULLTEXT_FAILURE_LABEL[code] ?? code; counts.set(label, (counts.get(label) ?? 0) + 1) }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([label, n]) => `${label}: ${n}`).join(', ')
}

// ---------------------------------------------------------------------------------------------
// Pronađeni izvori po projektu: dijele ih autopilot (studio) i panel u Literaturi. Samo u memoriji
// kartice; popis izvora rada je u rukopisu, a odlomci u lokalnom evidence storeu.

export type FullTextState = 'pending' | 'read' | 'none'

export interface FoundSourcesState {
  candidates: SourceCandidate[]
  /** "Mozda relevantno" iz zadnje pretrage: prikaz s obrazlozenjem, u rad samo kad ih student doda. */
  maybe?: SourceCandidate[]
  /** Kandidati koje je student uklonio prije nego što su ušli u rad. */
  excluded: string[]
  fullText: Record<string, FullTextState>
  /** Kod neuspjeha dohvata punog teksta po kandidatu (FULLTEXT_FAILURE_LABEL). */
  fullTextReason?: Record<string, string>
  /** Kandidati čiji je puni tekst student sam dodao kao PDF. */
  ownPdf?: string[]
  queries: string[]
  /** `review`: autopilot čeka kratki prozor u kojem student može ukloniti izvore. */
  phase: 'idle' | 'searching' | 'review' | 'done'
  message?: string
  /** Potrebni brojevi po vrsti iz zadnje pretrage; manjak se računa uživo nad izvorima rada. */
  quotaNeeds?: QuotaNeeds | null
  reviewed?: ReadonlyMap<string, boolean>
  warnings?: string[]
  /** Autopilot čeka studentovu odluku o manjku koji je pravilo profila. */
  awaitingQuota?: boolean
}

const EMPTY: FoundSourcesState = { candidates: [], excluded: [], fullText: {}, queries: [], phase: 'idle' }
const states = new Map<string, FoundSourcesState>()
const listeners = new Set<() => void>()
const skips = new Map<string, () => void>()
const quotaAnswers = new Map<string, (proceed: boolean) => void>()

export const foundSources = {
  get(projectId: string): FoundSourcesState { return states.get(projectId) ?? EMPTY },
  set(projectId: string, update: Partial<FoundSourcesState> | ((current: FoundSourcesState) => Partial<FoundSourcesState>)) {
    const current = states.get(projectId) ?? EMPTY
    states.set(projectId, { ...current, ...(typeof update === 'function' ? update(current) : update) })
    listeners.forEach((listener) => listener())
  },
  exclude(projectId: string, candidateId: string, excluded = true) {
    foundSources.set(projectId, (current) => ({ excluded: excluded ? [...new Set([...current.excluded, candidateId])] : current.excluded.filter((id) => id !== candidateId) }))
  },
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
  /** Autopilot čeka prozor za pregled; `skip` ga završava odmah ("Nastavi"). */
  waitReview(projectId: string, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); skips.delete(projectId); resolve() }
      const timer = setTimeout(done, Math.max(0, ms))
      skips.set(projectId, done)
      signal?.addEventListener('abort', done, { once: true })
    })
  },
  skip(projectId: string) { skips.get(projectId)?.() },
  /** Čeka izričitu studentovu odluku (bez roka): true nastavlja unatoč manjku, false zaustavlja; prekid je false. */
  waitQuota(projectId: string, signal?: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (proceed: boolean) => {
        quotaAnswers.delete(projectId)
        signal?.removeEventListener('abort', onAbort)
        foundSources.set(projectId, { awaitingQuota: false })
        resolve(proceed)
      }
      const onAbort = () => done(false)
      if (signal?.aborted) { resolve(false); return }
      quotaAnswers.set(projectId, done)
      signal?.addEventListener('abort', onAbort, { once: true })
      foundSources.set(projectId, { awaitingQuota: true })
    })
  },
  answerQuota(projectId: string, proceed: boolean) { quotaAnswers.get(projectId)?.(proceed) },
  resetForTests() { states.clear(); skips.clear(); quotaAnswers.clear(); listeners.forEach((listener) => listener()) },
}

/** Bilježi ishod dohvata. Neuspjeh ne poništava PDF koji je student u međuvremenu sam dodao. */
export function noteFullText(projectId: string, records: ReadonlyArray<{ sourceId: string }>, failures: readonly FullTextFailureItem[]) {
  foundSources.set(projectId, (current) => ({
    fullText: {
      ...current.fullText,
      ...Object.fromEntries(failures.map(({ id }) => [id, current.ownPdf?.includes(id) ? 'read' as const : 'none' as const])),
      ...Object.fromEntries(records.map(({ sourceId }) => [sourceId, 'read' as const])),
    },
    fullTextReason: { ...current.fullTextReason, ...Object.fromEntries(failures.map(({ id, code }) => [id, code])) },
  }))
}

/** Stranica izvora za "Otvori izvor": samo http/https, redom stranica iz registra, DOI, pa adresa PDF-a. */
export function sourcePageUrl(candidate: Pick<SourceCandidate, 'url' | 'doi' | 'webPdfUrl' | 'oaPdfUrl'>): string | null {
  for (const value of [candidate.url, candidate.doi ? `https://doi.org/${encodeURI(candidate.doi)}` : null, candidate.webPdfUrl, candidate.oaPdfUrl]) {
    if (!value) continue
    try {
      const url = new URL(value)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
    } catch { /* nije adresa */ }
  }
  return null
}

/** Jedna rečenica zašto Katedra izvor nije pročitala sama. */
export function unreadReason(candidate: SourceCandidate, code: string | undefined): string {
  if (code) return `Nisam pročitala sama: ${FULLTEXT_FAILURE_LABEL[code] ?? 'dohvat nije uspio'}.`
  if (candidate.openAccess && onlyBlockedCopy(candidate)) return `Nisam pročitala sama: ${FULLTEXT_FAILURE_LABEL.needs_student}.`
  if (knownClosed(candidate)) return `Nisam pročitala sama: ${FULLTEXT_FAILURE_LABEL.not_open_access}.`
  if (!candidate.doi && !candidate.webPdfUrl && !openalexIdOf(candidate)) return 'Nisam pročitala sama: izvor nema DOI ni poveznicu na otvorenu kopiju.'
  return 'Još nije pročitan: nema dohvaćene otvorene kopije.'
}

/** Dodani izvori na kraj popisa, bez dvostrukih id-ova ni DOI-ja (domaćin sprema u rukopis). */
export { mergeSourceLists as appendSources } from './source-list'

/** Obrazlozenje presude o relevantnosti iz registra (polje servera `relevanceReason`), kad postoji. */
export function relevanceReasonOf(candidate: SourceCandidate): string | null {
  const reason = (candidate as SourceCandidate & { relevanceReason?: unknown }).relevanceReason
  return typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 400) : null
}

