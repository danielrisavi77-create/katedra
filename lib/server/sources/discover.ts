// Orkestrator: baze iz plana istrazivanja redom, dedupe, filtri, bodovanje, uravnotezenje po sourceMix,
// izvjestaj o pokrivenosti (zapis pretrage za metodologiju).
import type { PaperSpec, SourceMix } from '../writing-engine/paper-spec'
import { CONNECTORS, connectorsForDatabase } from './connectors'
import { applyExclusion, type SourceExclusion } from './exclusion'
import { createHttpClient, type HttpClient } from './http'
import { plainQuery } from './normalize'
import { buildQueries, coreConcept } from './queries'
import { tokenize } from '../../evidence/text'
import { keywordTokens, queryTokens, scoreCandidate } from './score'
import { expandQueries, screenCandidates, type ExpandFn, type ScreenFn, type ScreenVerdict } from './screen'
import { SourceError, type ProviderId, type SourceCandidate, type SourceConnector } from './types'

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
}

export interface DiscoverOptions {
  spec: PaperSpec
  topic: string
  /** Istrazivacko pitanje: dopunjuje pojmove upita iz teme. */
  researchQuestion?: string
  extraQueries?: string[]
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
}

const BUCKETS: MixBucket[] = ['primary', 'peerReviewed', 'books', 'other']

export function filtersFromSpec(spec: PaperSpec, now: Date): DiscoverFilters {
  const text = spec.researchPlan.inclusion.join(' | ').toLowerCase()
  const years = /zadnjih\s+(\d{1,2})\s+godin/.exec(text)?.[1]
  return {
    yearFrom: years ? now.getUTCFullYear() - Number(years) : null,
    languages: /hrvatski ili engleski/.test(text) ? ['hr', 'en'] : null,
    requireAuthor: /tekstovi bez autora/.test(spec.researchPlan.exclusion.join(' | ').toLowerCase()),
    minRelevance: 0.1,
  }
}

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
export function titleKey(title: string): string { return fold(title).replace(/[^a-z0-9]+/g, ' ').trim() }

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
    abstract,
    language: a.language ?? b.language,
    citedBy: a.citedBy === null ? b.citedBy : b.citedBy === null ? a.citedBy : Math.max(a.citedBy, b.citedBy),
    provider,
    peerReviewed: !preprint && (a.peerReviewed || b.peerReviewed),
    ...(a.firstPage || b.firstPage ? { firstPage: a.firstPage || b.firstPage } : {}),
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

export function passesFilters(c: SourceCandidate, f: DiscoverFilters): boolean {
  const manualKind = c.type === 'legal' || c.type === 'dataset' || c.type === 'report'
  if (c.year === null && !manualKind) return false
  if (f.yearFrom !== null && c.year !== null && c.year < f.yearFrom) return false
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
  const want = Math.max(3, Math.ceil(limit * 0.2))
  const have = picked.filter((p) => p.language === 'hr').length
  if (have >= want) return picked
  const used = new Set(picked.map((p) => p.id))
  const extra = pool.filter((r) => r.language === 'hr' && !used.has(r.id)).slice(0, want - have)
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

export async function discoverSources(opts: DiscoverOptions): Promise<DiscoverResult> {
  const { spec, topic } = opts
  const now = opts.now ?? new Date()
  const env = opts.env ?? process.env
  const http = opts.http ?? createHttpClient({ env })
  const filters: DiscoverFilters = { ...filtersFromSpec(spec, now), ...opts.filters }
  const limit = Math.max(1, Math.min(100, Math.max(opts.limit ?? 30, spec.minSources.total)))
  const perQuery = opts.perQueryLimit ?? 25
  const maxQ = opts.maxQueriesPerDatabase ?? 8
  const registry = { ...CONNECTORS, ...opts.connectors } as Record<ProviderId, SourceConnector>
  const started = Date.now()
  const warnings: string[] = []

  // Kratki kljucni upiti iz teme uvijek postoje (deterministicki); cijela recenica teme nikad nije jedini upit.
  const built = buildQueries({ topic, researchQuestion: opts.researchQuestion })
  const seeds = interleave(spec.researchPlan.queries.hr, spec.researchPlan.queries.en)
  let extras = (opts.extraQueries ?? []).map((q) => q.trim()).filter(Boolean)
  if (opts.expand) {
    try { extras = [...extras, ...(await expandQueries(opts.expand, { topic, seeds: [...seeds, ...interleave(built.hr, built.en)], max: 6 }))] } catch { warnings.push('Prosirenje upita modelom nije uspjelo; koristim upite iz teme i plana.') }
  }
  // Redoslijed (nitko ne istiskuje druge zbog ogranicenja po bazi): prvi upiti plana, najbolji iz teme (hr + en),
  // upiti korisnika i modela, zatim ostatak plana i teme.
  const fromTopic = interleave(built.hr, built.en)
  const queries = [...new Set([...seeds.slice(0, 3), ...fromTopic.slice(0, 2), ...extras, ...seeds.slice(3), ...fromTopic.slice(2)])]
  if (!queries.length && topic.trim()) queries.push(...contentFallback(topic))
  const coverage: CoverageRow[] = []
  const entries: Array<{ candidate: SourceCandidate; row: number }> = []
  const done = new Set<string>()
  const ctxFor = { http, env, limit: perQuery, yearFrom: filters.yearFrom ?? undefined, now }

  for (const db of [...spec.researchPlan.databases].sort((a, b) => a.order - b.order)) {
    const ids = connectorsForDatabase(db.name)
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

  const leak = applyExclusion(entries.map((e) => e.candidate), opts.exclude)
  leak.excluded = leak.excluded.filter((e, i, all) => all.findIndex((o) => o.id === e.id) === i)
  if (leak.excluded.length) warnings.push(`Izuzeto ${leak.excluded.length} izvora po popisu izuzeća (zaštita od curenja).`)
  const dropped = new Set(leak.excluded.map((e) => e.id))
  const groups = dedupe(dropped.size ? entries.filter((e) => !dropped.has(e.candidate.id)) : entries)
  // Hrvatski pojmovi teme i engleski pojmovi iz plana: engleski upiti inace vracaju radove koji padnu na relevantnosti.
  // Svaki upit korisnika i modela (npr. "populism ideational approach") je zaseban skup pojmova: temeljni rad ima te pojmove u naslovu.
  const tokens = [keywordTokens(topic, spec.researchPlan.keywords), queryTokens([...spec.researchPlan.queries.en, ...built.en]), ...extras.map((q) => queryTokens([q])).filter((t) => t.length >= 2)]
  const recencyYears = filters.yearFrom !== null ? Math.max(1, now.getUTCFullYear() - filters.yearFrom) : 20
  const ranked: RankedSource[] = []
  const rowsOf = new Map<string, Set<number>>()
  for (const g of groups) {
    const c = g.candidate
    if (!passesFilters(c, filters)) continue
    const parts = scoreCandidate(c, tokens, { keywords: spec.researchPlan.keywords, now, recencyYears })
    if (parts.relevance < filters.minRelevance) continue
    for (const r of g.rows) coverage[r].passedFilters += 1
    rowsOf.set(c.id, g.rows)
    ranked.push({ ...c, score: parts.score, relevance: parts.relevance, bucket: bucketOf(c) })
  }
  ranked.sort(rankOrder)

  let pool = ranked
  if (opts.screen) {
    try {
      const top = ranked.slice(0, Math.min(ranked.length, limit * 2))
      const { verdicts } = await screenCandidates(top, opts.screen, { topic, inclusion: spec.researchPlan.inclusion, exclusion: spec.researchPlan.exclusion })
      pool = ranked.filter((r) => verdicts.get(r.id) !== 'no').map((r) => (verdicts.has(r.id) ? { ...r, screening: verdicts.get(r.id) } : r))
    } catch { warnings.push('Ocjena sazetaka nije uspjela; kandidati nisu filtrirani modelom.') }
  }

  const balanced = balance(pool, spec.sourceMix, limit)
  const concept = coreConcept(topic)
  const conceptTokens = [...new Set(tokenize([concept.hr, concept.en].filter(Boolean).join(' ')))]
  const context = [...new Set(tokenize([...built.hr, ...built.en].join(' ')))].filter((t) => !conceptTokens.includes(t))
  const picked = ensureTheoryShare(ensureLanguageShare(balanced.picked, pool, filters, limit), pool, conceptTokens, limit, context)
  const report: MixReport = picked === balanced.picked ? balanced.report : (() => {
    const target = balanced.report.target
    const actual = Object.fromEntries(BUCKETS.map((b) => [b, picked.filter((p) => p.bucket === b).length])) as Record<MixBucket, number>
    return { target, actual, shortfall: Object.fromEntries(BUCKETS.map((b) => [b, Math.max(0, target[b] - actual[b])])) as Record<MixBucket, number> }
  })()
  for (const c of picked) for (const r of rowsOf.get(c.id) ?? []) coverage[r].kept += 1

  const meetsMinSources = picked.length >= spec.minSources.total
  if (!meetsMinSources) warnings.push(`Pronađeno ${picked.length} od najmanje ${spec.minSources.total} izvora: proširi upite ili dodaj izvore ručno.`)
  for (const b of BUCKETS) if (report.shortfall[b] > 0 && report.target[b] > 0) warnings.push(`Mješavina: nedostaje ${report.shortfall[b]} izvora vrste "${b}" (registri ih ne pokrivaju ili ih nema u rezultatima).`)
  const failed = coverage.filter((r) => r.status === 'error').length
  if (failed) warnings.push(`${failed} poziva registrima nije uspjelo; popis je možda nepotpun.`)

  return { candidates: picked, coverage, mix: report, queries, filters, meetsMinSources, warnings, retrievedAt: now.toISOString(), excluded: leak.excluded.map((e) => ({ id: e.id, title: e.title, reason: e.match.reason })) }
}

