// Temeljni radovi o glavnom pojmu teme (OpenAlex), bez ijednog upisanog naslova.
//
// Paket (katedra-lite references/istrazivanje.md par. 4): "snowball unatrag vodi prema temeljnim tekstovima".
// Ovdje je to mjerljivo: (1) najcitiraniji radovi kojima je glavni pojam u naslovu ili sazetku (OpenAlex
// `title_and_abstract.search.exact`, sortirano po `cited_by_count`, bez godisnjeg filtra jer su temeljni radovi stari),
// (2) zajednicko citiranje: radovi koje medu tim radovima citira najvise njih (referenced_works). Knjige i poglavlja
// su ukljuceni. Svaki rad nosi dokaz (koliko ga radova citira ili koliko je citiran) koji ide u obrazlozenje.
import { normalizeOpenAlexWork, openalexHeaders } from './connectors/openalex'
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

interface Work { id?: string; referenced_works?: string[] | null; type?: string | null; title?: string | null; display_name?: string | null }

const FIELDS = 'id,doi,title,display_name,publication_year,type,language,cited_by_count,authorships,primary_location,best_oa_location,open_access,abstract_inverted_index,biblio'
/** Najvise radova po vrsti dokaza (mjesta u popisu odreduje discover). */
const MAX_PER_KIND = 6
const NOT_A_WORK = new Set(['book-review', 'erratum', 'editorial', 'letter', 'paratext', 'retraction', 'peer-review'])

const wid = (url: string | undefined) => (url ?? '').replace(/^https?:\/\/openalex\.org\//, '')

/** Pojmovi koji vezu temeljni rad uz temu: pojmovi teme, a za temu o EU i obitelj teorija europske integracije. */
function anchorGroups(concepts: TopicConcepts): ConceptGroup[] {
  const extra = concepts.eu ? CONCEPT_VOCABULARY.filter((c) => ['integration', 'intergov', 'supranational', 'neofunctional'].includes(c.key)) : []
  return [...new Set([...concepts.groups.filter((c) => c.strong || c.key === 'integration'), ...extra])]
}

/** Temeljni rad iz zajednickog citiranja mora imati pojam teme ili teorije integracije u NASLOVU (sazetak nije dovoljan). */
export function anchored(candidate: Pick<SourceCandidate, 'title'>, concepts: TopicConcepts): boolean {
  const text = foldText(candidate.title)
  return anchorGroups(concepts).some((c) => c.re.test(text))
}

export async function findClassics(input: { http: HttpClient; env: Record<string, string | undefined>; concepts: TopicConcepts; now: Date; seeds?: number }): Promise<ClassicsResult> {
  const head = input.concepts.head
  const rows: ClassicsRow[] = []
  if (!head || head.key.startsWith('t:') && head.en.length < 5) return { hits: [], rows }
  const headers = openalexHeaders(input.env)
  const email = input.env.KATEDRA_CONTACT_EMAIL?.trim()
  const base = (params: URLSearchParams) => { if (email) params.set('mailto', email); return `https://api.openalex.org/works?${params}` }
  const hits: ClassicHit[] = []

  // (1) Najcitiraniji radovi s glavnim pojmom (engleski oblik, tocna fraza) u naslovu ili sazetku.
  const query = `title_and_abstract.search.exact:${head.en.replace(/[,|:]/g, ' ')}`
  const seedRow: ClassicsRow = { query: `${head.en} (najcitiraniji, OpenAlex)`, status: 'ok', hits: 0 }
  rows.push(seedRow)
  let seeds: Work[] = []
  try {
    const json = await input.http.getJson<{ results?: Work[] }>(base(new URLSearchParams({ filter: query, sort: 'cited_by_count:desc', 'per-page': String(input.seeds ?? 100), select: `${FIELDS},referenced_works` })), { limiter: 'openalex', headers })
    seeds = (json.results ?? []).filter((w) => !NOT_A_WORK.has(w.type ?? ''))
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

  // (2) Zajednicko citiranje: reference koje citira najvise radova o pojmu.
  const withRefs = seeds.filter((w) => w.referenced_works?.length)
  const counts = new Map<string, number>()
  for (const w of withRefs) for (const r of new Set(w.referenced_works ?? [])) counts.set(wid(r), (counts.get(wid(r)) ?? 0) + 1)
  const threshold = Math.max(3, Math.ceil(withRefs.length * 0.1))
  const seen = new Set(hitIds)
  const top = [...counts].filter(([id, n]) => n >= threshold && !seen.has(id)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 15)
  const refRow: ClassicsRow = { query: `${head.en} (zajedničko citiranje, prag ${threshold} od ${withRefs.length})`, status: 'ok', hits: 0 }
  rows.push(refRow)
  if (!top.length) return { hits, rows }
  try {
    const json = await input.http.getJson<{ results?: Work[] }>(base(new URLSearchParams({ filter: `openalex:${top.map(([id]) => id).join('|')}`, 'per-page': '50', select: FIELDS })), { limiter: 'openalex', headers })
    const byId = new Map((json.results ?? []).filter((w) => !NOT_A_WORK.has(w.type ?? '')).map((w) => [wid(w.id), w]))
    refRow.hits = byId.size
    let n = 0
    for (const [id, count] of top) {
      const w = byId.get(id)
      const c = w ? normalizeOpenAlexWork(w, input.now) : null
      if (!c || !anchored(c, input.concepts) || /^(book )?review\b/i.test(c.title)) continue
      hits.push({ candidate: c, evidence: { kind: 'cocited', count, seeds: withRefs.length, concept: head.hr } })
      if (++n >= MAX_PER_KIND) break
    }
  } catch (error) {
    refRow.status = 'error'
    refRow.error = (error as { code?: string }).code ?? 'unknown'
  }
  return { hits, rows }
}

/** Obrazlozenje temeljnog rada za studenta. */
export function classicReason(e: ClassicEvidence): string {
  return e.kind === 'cocited'
    ? `Temeljni rad: citira ga ${e.count} od ${e.seeds} najcitiranijih radova o pojmu "${e.concept}" (OpenAlex, zajedničko citiranje).`
    : `Temeljni rad o pojmu "${e.concept}": pojam je u naslovu, ${e.count} citata (OpenAlex).`
}
