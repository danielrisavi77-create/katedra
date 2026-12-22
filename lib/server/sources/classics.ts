// Temeljni radovi o glavnom pojmu teme (OpenAlex), bez ijednog upisanog naslova.
//
// Paket (katedra-lite references/istrazivanje.md par. 4): "snowball unatrag vodi prema temeljnim tekstovima".
// Ovdje je to mjerljivo: (1) najcitiraniji radovi kojima je glavni pojam u naslovu ili sazetku (OpenAlex
// `title_and_abstract.search.exact`, sortirano po `cited_by_count`, bez godisnjeg filtra jer su temeljni radovi stari),
// (2) zajednicko citiranje: radovi koje medu tim radovima citira najvise njih (referenced_works). Knjige i poglavlja
// su ukljuceni. Svaki rad nosi dokaz (koliko ga radova citira ili koliko je citiran) koji ide u obrazlozenje.
import { isMislabelledBook, normalizeOpenAlexWork, openalexHeaders } from './connectors/openalex'
import { foldText, type ConceptGroup, type TopicConcepts, CONCEPT_VOCABULARY } from './concepts'
import type { HttpClient } from './http'
import type { SourceCandidate } from './types'

export interface ClassicEvidence {
  kind: 'cocited' | 'mostCited'
  /** cocited: broj radova o pojmu koji ga citiraju; mostCited: broj citata. */
  count: number
  /** cocited: koliko radova o pojmu ima popis literature. */
  seeds: number
  concept: string
}

export interface ClassicHit { candidate: SourceCandidate; evidence: ClassicEvidence }

export interface ClassicsRow { query: string; status: 'ok' | 'error'; hits: number; error?: string; note?: string }

export interface ClassicsResult { hits: ClassicHit[]; rows: ClassicsRow[] }

interface Work { id?: string; referenced_works?: string[] | null; type?: string | null; title?: string | null; display_name?: string | null; cited_by_count?: number | null; publication_year?: number | null; authorships?: Array<{ author?: { display_name?: string | null } | null }> }

const FIELDS = 'id,doi,title,display_name,publication_year,type,language,cited_by_count,authorships,primary_location,best_oa_location,open_access,abstract_inverted_index,biblio'
/** Najvise radova po vrsti dokaza (mjesta u popisu odreduje discover). */
const MAX_PER_KIND = 6
/** Zajednicko citiranje je jaci dokaz od same citiranosti, pa ima vise mjesta. */
const MAX_COCITED = 8
const NOT_A_WORK = new Set(['book-review', 'erratum', 'editorial', 'letter', 'paratext', 'retraction', 'peer-review'])
/** Prikaz, erratum i slicno nisu djelo; knjiga koju OpenAlex vodi kao prikaz (isMislabelledBook) jest. */
const isWork = (w: Work) => !NOT_A_WORK.has(w.type ?? '') || isMislabelledBook(w)
/** Najvise referenci koje se dohvacaju za zajednicko citiranje (prije spajanja izdanja). */
const REF_FETCH = 50

const wid = (url: string | undefined) => (url ?? '').replace(/^https?:\/\/openalex\.org\//, '')

/** Pojmovi koji vezu temeljni rad uz temu: pojmovi teme, a za temu o EU i obitelj teorija europske integracije. */
function anchorGroups(concepts: TopicConcepts): ConceptGroup[] {
  const extra = concepts.eu ? CONCEPT_VOCABULARY.filter((c) => ['integration', 'intergov', 'supranational', 'neofunctional'].includes(c.key)) : []
  return [...new Set([...concepts.groups.filter((c) => c.strong || c.key === 'integration'), ...extra])]
}

/** Temeljni rad iz zajednickog citiranja mora imati pojam teme ili teorije integracije u NASLOVU (sazetak nije dovoljan). */
export function anchored(candidate: Pick<SourceCandidate, 'title'>, concepts: TopicConcepts): boolean {
  const text = foldText(candidate.title)
  return anchorGroups(concepts).some((c) => c.re.test(text) || Boolean(c.searchEn?.re.test(text)))
}

/**
 * Prag zajednickog citiranja (udio radova o pojmu koji ga citiraju). Rad s pojmom teme u naslovu: 6 %. Za temu o EU
 * rad kojem je u naslovu samo Europa (klasici integracije cesto nemaju pojam u naslovu: Hoffmann "Obstinate or
 * Obsolete? ... Western Europe"): 8 %. Bez ikakvog sidra u naslovu rad nije temeljni, koliko god bio citiran.
 */
export const COCITED_SHARE = { concept: 0.06, region: 0.08 } as const

export function anchorLevel(candidate: Pick<SourceCandidate, 'title'>, concepts: TopicConcepts): 'concept' | 'region' | null {
  if (anchored(candidate, concepts)) return 'concept'
  const title = foldText(candidate.title)
  if (concepts.eu && / europ\w*/.test(title)) return 'region'
  // Širi pojam teme (imenica na kraju engleskog oblika: "procrastination" uz "academic procrastination"): Steelova metaanaliza
  // "The nature of procrastination" nema užu odrednicu, a citira je većina radova o temi. Vrijedi viši prag.
  const noun = foldText(concepts.head?.searchEn?.en ?? concepts.head?.en ?? '').trim().split(' ')
  return noun.length > 1 && noun[noun.length - 1].length >= 6 && title.includes(` ${noun[noun.length - 1].slice(0, -1)}`) ? 'region' : null
}

/**
 * OpenAlex domene po struci rada (primary_topic.domain.id): najcitiraniji radovi s pojmom moraju biti iz domene struke,
 * inace "inflation" za ekonomsku temu daje kozmologiju ("Inflationary universe", snimljeno 2026-12-12).
 * 1 Life Sciences, 2 Social Sciences (ukljucuje ekonomiju, pravo i humanistiku), 3 Physical Sciences (ukljucuje
 * racunarstvo i tehniku), 4 Health Sciences. Nepoznata struka: bez filtra.
 */
export const DISCIPLINE_DOMAINS: Readonly<Record<string, readonly number[]>> = {
  drustvene: [2], ekonomija: [2], pravo: [2], humanistika: [2], umjetnost: [2], medicina: [4], tehnika: [3], prirodne: [3, 1],
}

/**
 * `timeoutMs`: granica po zahtjevu (dva zahtjeva u nizu). discover je racuna iz preostalog vremena pretrage, da korak
 * zapocet tik pred rok ne prijede trajanje rute (classicsTimeoutMs u discover.ts).
 */
export async function findClassics(input: { http: HttpClient; env: Record<string, string | undefined>; concepts: TopicConcepts; now: Date; seeds?: number; discipline?: string; timeoutMs?: number }): Promise<ClassicsResult> {
  // Pojam izvan rječnika ima engleski oblik samo iz prijedloga modela; hrvatska fraza u OpenAlexu ne nalazi temeljne radove.
  const given = input.concepts.head
  const head = given?.searchEn ? { ...given, en: given.searchEn.en, re: new RegExp(`${given.re.source}|${given.searchEn.re.source}`) } : given
  const rows: ClassicsRow[] = []
  if (!head || head.key.startsWith('t:') && head.en.length < 5) return { hits: [], rows }
  const headers = openalexHeaders(input.env)
  const email = input.env.KATEDRA_CONTACT_EMAIL?.trim()
  const base = (params: URLSearchParams) => { if (email) params.set('mailto', email); return `https://api.openalex.org/works?${params}` }
  const hits: ClassicHit[] = []

  // (1) Najcitiraniji radovi s glavnim pojmom (engleski oblik, tocna fraza) u naslovu ili sazetku.
  const domains = input.discipline ? DISCIPLINE_DOMAINS[input.discipline] ?? [] : []
  const query = `title_and_abstract.search.exact:${head.en.replace(/[,|:]/g, ' ')}${domains.length ? `,primary_topic.domain.id:${domains.join('|')}` : ''}`
  const seedRow: ClassicsRow = { query: `${head.en} (najcitiraniji, OpenAlex)`, status: 'ok', hits: 0 }
  rows.push(seedRow)
  let seeds: Work[] = []
  try {
    const json = await input.http.getJson<{ results?: Work[] }>(base(new URLSearchParams({ filter: query, sort: 'cited_by_count:desc', 'per-page': String(input.seeds ?? 100), select: `${FIELDS},referenced_works` })), { limiter: 'openalex', headers, ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}) })
    seeds = (json.results ?? []).filter(isWork)
    seedRow.hits = seeds.length
  } catch (error) {
    seedRow.status = 'error'
    seedRow.error = (error as { code?: string }).code ?? 'unknown'
    return { hits, rows }
  }
  const headInTitle = (c: SourceCandidate) => head.re.test(foldText(c.title))
  const hitIds: string[] = []
  for (const w of seeds) {
    const c = normalizeOpenAlexWork(w, input.now)
    if (!c || !headInTitle(c) || /^(book )?review\b/i.test(c.title)) continue
    hitIds.push(wid(w.id))
    hits.push({ candidate: c, evidence: { kind: 'mostCited', count: c.citedBy ?? 0, seeds: 0, concept: head.hr } })
    if (hits.length >= MAX_PER_KIND) break
  }

  // (2) Zajednicko citiranje: reference koje citira najvise radova o pojmu. Isti rad u vise izdanja (izvornik i pretisci,
  // npr. Hoffmann "Obstinate or Obsolete?" 1998, 2006, 2019) ima zasebne zapise koje seeds citiraju razdvojeno, pa se
  // radovi koji citiraju spajaju po djelu (prvi autor i glavni naslov) prije praga; zapis djela je najranije izdanje.
  // Broji se UNIJA radova koji citiraju: rad koji citira dva izdanja istog djela broji se jednom (inace bi cetiri rada
  // s po dva izdanja prosla prag od sest i dobila izuzece od vremenskog prozora kao temeljno djelo).
  const withRefs = seeds.filter((w) => w.referenced_works?.length)
  const citers = new Map<string, Set<string>>()
  for (const [index, w] of withRefs.entries()) {
    const seed = wid(w.id) || `#${index}`
    for (const r of new Set(w.referenced_works ?? [])) {
      const set = citers.get(wid(r)) ?? new Set<string>()
      set.add(seed)
      citers.set(wid(r), set)
    }
  }
  const counts = new Map([...citers].map(([id, set]) => [id, set.size]))
  const threshold = Math.max(3, Math.ceil(withRefs.length * COCITED_SHARE.concept))
  const regionThreshold = Math.max(3, Math.ceil(withRefs.length * COCITED_SHARE.region))
  const seen = new Set(hitIds)
  const top = [...counts].filter(([id, n]) => n >= 2 && !seen.has(id)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, REF_FETCH)
  const refRow: ClassicsRow = { query: `${head.en} (zajedničko citiranje, prag ${threshold} od ${withRefs.length}, bez pojma u naslovu ${regionThreshold})`, status: 'ok', hits: 0 }
  rows.push(refRow)
  if (!top.length) return { hits, rows }
  try {
    const json = await input.http.getJson<{ results?: Work[] }>(base(new URLSearchParams({ filter: `openalex:${top.map(([id]) => id).join('|')}`, 'per-page': '50', select: FIELDS })), { limiter: 'openalex', headers, ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}) })
    const byId = new Map((json.results ?? []).filter(isWork).map((w) => [wid(w.id), w]))
    refRow.hits = byId.size
    const works = new Map<string, { count: number; seeds: Set<string>; editions: SourceCandidate[] }>()
    for (const [id] of top) {
      const w = byId.get(id)
      const c = w ? normalizeOpenAlexWork(w, input.now) : null
      if (!c || /^(book )?review\b/i.test(c.title)) continue
      const key = workKey(c)
      const entry = works.get(key) ?? { count: 0, seeds: new Set<string>(), editions: [] }
      for (const seed of citers.get(id) ?? []) entry.seeds.add(seed)
      entry.count = entry.seeds.size
      entry.editions.push(c)
      works.set(key, entry)
    }
    const ranked = [...works.values()].filter((e) => e.count >= threshold).sort((a, b) => b.count - a.count || (a.editions[0].id < b.editions[0].id ? -1 : 1))
    let n = 0
    for (const entry of ranked) {
      const c = earliestEdition(entry.editions)
      const level = anchorLevel(c, input.concepts)
      if (!level || (level === 'region' && entry.count < regionThreshold)) continue
      if (hits.some((h) => h.candidate.id === c.id || workKey(h.candidate) === workKey(c))) continue
      hits.push({ candidate: c, evidence: { kind: 'cocited', count: entry.count, seeds: withRefs.length, concept: head.hr } })
      if (++n >= MAX_COCITED) break
    }
  } catch (error) {
    refRow.status = 'error'
    refRow.error = (error as { code?: string }).code ?? 'unknown'
  }
  return { hits, rows }
}

/** Djelo: prezime prvog autora i glavni naslov (do dvotocke ili upitnika), svedeno. Razliciti autori nikad nisu isto djelo. */
export function workKey(c: Pick<SourceCandidate, 'title' | 'authors'>): string {
  const main = foldText(c.title.split(/[:?]/)[0]).trim()
  const author = foldText(c.authors[0]?.family ?? '').trim()
  return `${author}|${main}`
}

/** Najranije izdanje u registru (izvorna godina kad je zapisana); ostala izdanja idu u napomenu, citati se zbrajaju. */
export function earliestEdition(editions: readonly SourceCandidate[]): SourceCandidate {
  const sorted = [...editions].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || (b.citedBy ?? 0) - (a.citedBy ?? 0) || (a.id < b.id ? -1 : 1))
  const first = sorted[0]
  if (sorted.length === 1) return first
  const years = [...new Set(sorted.slice(1).map((e) => e.year).filter((y): y is number => y !== null && y !== first.year))]
  const cited = sorted.reduce((sum, e) => sum + (e.citedBy ?? 0), 0)
  const note = `Isti rad postoji u više izdanja${years.length ? ` (i ${years.join(', ')})` : ''}; ovdje je najranije izdanje u registru. Izvornu godinu objave provjeri u katalogu.`
  return { ...first, citedBy: cited, registryNote: [first.registryNote, note].filter(Boolean).join(' ') }
}

/** Obrazlozenje temeljnog rada za studenta. */
export function classicReason(e: ClassicEvidence): string {
  return e.kind === 'cocited'
    ? `Temeljni rad: citira ga ${e.count} od ${e.seeds} najcitiranijih radova o pojmu "${e.concept}" (OpenAlex, zajedničko citiranje).`
    : `Temeljni rad o pojmu "${e.concept}": pojam je u naslovu, ${e.count} citata (OpenAlex).`
}
