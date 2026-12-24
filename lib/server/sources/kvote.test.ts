// Kvote profila kao mjerljiv uvjet i jedan zapis po djelu (nalazi testa 5: FPZG 0 knjiga od 3, UNIZD 2 od 9, ista knjiga dvaput,
// pravo: minimum 25 dosegnut sa 17 izvora "mozda").
import { describe, expect, it } from 'vitest'
import { bookDoiRoot, dedupeWorks, filtersFromSpec, isSameWork, measureQuotas, quotaNeeds, screenItems, selectFromPool, TOP_UP_LABEL, type DiscoverPool, type RankedSource } from './discover'
import type { ScreenVerdict } from './screen'
import { resolvePaperSpec, type PaperSpec } from '../writing-engine/paper-spec'

const NOW = new Date('2026-12-21T10:00:00Z')
const base = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Populizam na društvenim mrežama' })
const withQuota = (total: number, books: number | null, mix: Partial<PaperSpec['minSources']['mixCounts']> = {}): PaperSpec => ({ ...base, minSources: { total, books, mixCounts: { primary: 0, peerReviewed: 0, books: 0, other: 0, ...mix } }, researchPlan: { ...base.researchPlan, inclusion: [] } })
let n = 0
const mk = (type: RankedSource['type'], over: Partial<RankedSource> = {}): RankedSource => {
  n += 1
  const peerReviewed = type === 'article'
  return {
    id: `doi:10.1/k${n}`, doi: `10.1/k${n}`, title: `Populizam ${n}`, authors: [{ family: `Autor${n}`, given: 'A' }], year: 2022, venue: null, type, url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'],
    peerReviewed, retrievedAt: NOW.toISOString(), score: 0.5, relevance: 0.5, bucket: peerReviewed ? 'peerReviewed' : type === 'book' || type === 'chapter' ? 'books' : type === 'legal' || type === 'report' ? 'primary' : 'other',
    relevanceLevel: 'relevant', relevanceBasis: 'pojmovi', relevanceReason: 'Pogada temu.', headHit: true, ...over,
  }
}
const pool = (ranked: RankedSource[]): DiscoverPool => ({ ranked, coverage: [], queries: [], filters: filtersFromSpec(base, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['populizam'], rows: {} })
const run = (spec: PaperSpec, rows: Array<[RankedSource, ScreenVerdict, string?]>) => selectFromPool(pool(rows.map(([r]) => r)), { spec, screening: { verdicts: new Map(rows.map(([r, v]) => [r.id, v])), reasons: new Map(rows.map(([r, , why]) => [r.id, why ?? 'populizam: ključni pojam'])) } })
const FOREIGN = 'populizam: mladi i stranke; druga regija (Indija)'
const articles = (count: number, v: ScreenVerdict = 'yes') => Array.from({ length: count }, (): [RankedSource, ScreenVerdict] => [mk('article'), v])

describe('kvota knjiga', () => {
  it('izricit zahtjev profila uzima knjigu po temi prije knjige druge regije; obje nose oznaku, a upozorenje ima brojku', () => {
    const local = mk('book', { score: 0.1 }); const foreign = mk('book', { score: 0.9 }); const spare = mk('book', { score: 0.8 })
    const res = run(withQuota(5, 2), [...articles(5), [foreign, 'maybe', FOREIGN], [spare, 'maybe', FOREIGN], [local, 'maybe']])
    const books = res.candidates.filter((c) => c.type === 'book')
    expect(books.map((b) => b.id).sort()).toEqual([local.id, foreign.id].sort())
    expect(books.every((b) => b.relevanceReason?.startsWith(TOP_UP_LABEL))).toBe(true)
    expect(books.find((b) => b.id === foreign.id)?.relevanceReason).toContain('samo kao teorijska podloga')
    expect(res.quotas).toMatchObject({ profileBooks: { need: 2, have: 2 }, met: true, blocking: false })
    expect(res.warnings.join(' ')).toContain('drugu regiju, populaciju ili jezik označio: 1')
  })
  it('negativna kontrola: knjiga s ocjenom "ne" i neocijenjena knjiga nikad ne ulaze; manjak je zaustavljajuc, s brojkama', () => {
    const rejected = mk('book', { score: 0.9 }); const unscreened = mk('book', { score: 0.9 })
    const rows = [...articles(5), [rejected, 'no'] as [RankedSource, ScreenVerdict]]
    const res = selectFromPool(pool([...rows.map(([r]) => r), unscreened]), { spec: withQuota(5, 3), screening: { verdicts: new Map(rows.map(([r, v]) => [r.id, v])), reasons: new Map(rows.map(([r]) => [r.id, 'populizam: ključni pojam'])) } })
    expect(res.candidates.some((c) => c.type === 'book')).toBe(false)
    expect(res.quotas).toMatchObject({ met: false, blocking: true, shortfalls: ['knjige 0 od 3 (zahtjev profila)'] })
    expect(res.warnings.join(' ')).toContain('Kvote izvora nisu ispunjene: knjige 0 od 3 (zahtjev profila)')
  })
  it('omjer struke ne uvodi drugu regiju i samo upozorava', () => {
    const res = run(withQuota(5, null, { books: 2 }), [...articles(5), [mk('book'), 'maybe'], [mk('book'), 'maybe', FOREIGN]])
    expect(res.quotas).toMatchObject({ profileBooks: null, books: { need: 2, have: 1 }, met: false, blocking: false })
    expect(res.quotas?.shortfalls).toEqual(['knjige 1 od 2 (omjer vrsta izvora za struku)'])
  })
  it('omjer struke: cijela knjiga ulazi i kad je poglavlja već dovoljno; bez knjige u bazenu ostaje manjak s brojkama', () => {
    const chapters: Array<[RankedSource, ScreenVerdict]> = [[mk('chapter'), 'yes'], [mk('chapter'), 'yes']]
    const spec = withQuota(6, null, { books: 2 })
    expect(run(spec, [...articles(3), ...articles(2, 'maybe'), ...chapters, [mk('book'), 'maybe'], [mk('book'), 'maybe']]).quotas).toMatchObject({ books: { need: 2, have: 2 }, met: true })
    expect(run(spec, [...articles(3), ...articles(2, 'maybe'), ...chapters]).quotas?.shortfalls).toEqual(['knjige 0 od 2, uz poglavlja u knjigama: 2 (omjer vrsta izvora za struku)'])
  })
  it('recenzirana knjiga je knjiga', () => {
    expect(measureQuotas([mk('book', { peerReviewed: true, bucket: 'peerReviewed' })], withQuota(1, 1)).blocking).toBe(false)
  })
})

describe('primarna gradja i recenzirano barem pola', () => {
  it('manjak primarnih dopunjuje se ocijenjenim primarnim izvorom umjesto dopune; bez njega ostaje manjak s brojkama', () => {
    const report = mk('report', { relevanceLevel: 'maybe' })
    const rows = [...articles(3), ...articles(4, 'maybe')]
    const spec = withQuota(5, null, { primary: 1 })
    const res = run(spec, [...rows, [report, 'maybe']])
    expect(res.candidates.map((c) => c.id)).toContain(report.id)
    expect(res.candidates).toHaveLength(5)
    expect(res.quotas?.met).toBe(true)
    expect(run(spec, rows).quotas?.shortfalls).toEqual(['primarni i službeni izvori 0 od 1 (omjer vrsta izvora za struku)'])
  })
  it('kriterij iz stvarne specifikacije diplomskog rada je prepoznat i mjeri se; zavrsni ga nema', () => {
    const list = [mk('article'), mk('other'), mk('other'), mk('thesis')]
    expect(measureQuotas(list, base).reviewed).toEqual({ need: 2, have: 1 })
    expect(measureQuotas(list, resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })).reviewed).toBeNull()
  })
  it('nerecenzirana dopuna ustupa mjesto recenziranom izvoru iz bazena', () => {
    const spec = { ...withQuota(4, null), researchPlan: base.researchPlan }
    const weak = Array.from({ length: 4 }, (): [RankedSource, ScreenVerdict] => [mk('other', { score: 0.9 }), 'maybe'])
    const res = run(spec, [...weak, ...articles(3, 'maybe').map(([r]): [RankedSource, ScreenVerdict] => [{ ...r, score: 0.1 }, 'maybe'])])
    expect(res.candidates).toHaveLength(4)
    expect(res.quotas?.reviewed).toEqual({ need: 2, have: 2 })
  })
})

describe('minimum dosegnut dopunom', () => {
  it('upozorenje navodi koliko je potvrdeno; kad su svi potvrdeni upozorenja nema', () => {
    const res = run(withQuota(5, null), [...articles(2), ...articles(4, 'maybe')])
    expect(res.meetsMinSources).toBe(true)
    expect(res.quotas?.confirmed).toEqual({ need: 5, have: 2 })
    expect(res.warnings.join(' ')).toContain('potvrđeno je 2 od 5')
    expect(run(withQuota(5, null), articles(5)).warnings.join(' ')).not.toContain('dosegnut je tek dopunom')
  })
})

describe('probir dobiva dovoljno izvora trazenih vrsta', () => {
  it('knjige i primarni izvori slabijeg ranga idu u probir do dvostrukog broja; bez kvote ne', () => {
    const maybe = { relevanceLevel: 'maybe' as const }
    const p = pool([...Array.from({ length: 4 }, () => mk('article', maybe)), ...Array.from({ length: 6 }, () => mk('book', maybe)), ...Array.from({ length: 3 }, () => mk('report', maybe))])
    const items = screenItems(p, 2, 2, 1)
    expect(items.filter((r) => r.type === 'book')).toHaveLength(4)
    expect(items.filter((r) => r.type === 'report')).toHaveLength(2)
    expect(screenItems(p, 2)).toHaveLength(2)
    expect(quotaNeeds(withQuota(9, 3, { books: 2, primary: 1 }))).toEqual({ profileBooks: 3, books: 3, primary: 1 })
  })
})

describe('jedan zapis po djelu', () => {
  const saugera = [{ family: 'Saugera', given: 'Valérie' }]
  const ch = (part: string, over: Partial<RankedSource> = {}) => mk('chapter', { doi: `10.1093/acprof:oso/9780190625542.003.${part}`, authors: saugera, year: 2017, ...over })
  it('dva poglavlja iste knjige istog autora su jedno djelo; ostaje prihvaceno poglavlje', () => {
    const a = ch('0001'); const b = ch('0004')
    expect(isSameWork(a, b)).toBe(true)
    expect(dedupeWorks([a, b]).map((x) => x.id)).toEqual([a.id])
    expect(dedupeWorks([a, b], new Map([[a.id, 'no'], [b.id, 'yes']])).map((x) => x.id)).toEqual([b.id])
    expect(run(withQuota(1, null), [[a, 'maybe'], [b, 'yes']]).candidates.map((c) => c.id)).toEqual([b.id])
  })
  it('clanak s DOI-jem i web zapis s adresom umjesto naslova (Chesley 2010) su isto djelo', () => {
    const venue = 'Journal of French Language Studies'
    const web = mk('article', { doi: null, title: 'resolve.cambridge.org', authors: [{ family: 'Chesley', given: 'P.' }], year: 2010, venue })
    const real = mk('article', { title: 'Lexical borrowings in French', authors: [{ family: 'CHESLEY', given: 'PAULA' }], year: 2010, venue })
    expect(dedupeWorks([web, real]).map((x) => x.id)).toEqual([real.id])
  })
  it('negativne kontrole: razliciti autori u zborniku, druga knjiga istog autora i dva clanka istog autora ostaju', () => {
    expect(isSameWork(ch('0001'), ch('0002', { authors: [{ family: 'Drugi', given: 'A' }] }))).toBe(false)
    expect(isSameWork(ch('0001'), mk('book', { doi: '10.4324/9781315175737', authors: saugera, year: 2017 }))).toBe(false)
    const art = (title: string) => mk('article', { title, authors: saugera, year: 2017, venue: 'Travaux' })
    expect(isSameWork(art('Prvi rad'), art('Drugi rad'))).toBe(false)
  })
  it('knjiga i njezino poglavlje imaju istu oznaku', () => {
    expect(bookDoiRoot('10.1007/978-981-97-0607-5_7')).toBe(bookDoiRoot('10.1007/978-981-97-0607-5'))
    expect(bookDoiRoot('10.4324/9781003009498-1')).toBe('9781003009498')
    expect(bookDoiRoot('10.1016/j.bushor.2014.07.002')).toBeNull()
  })
})
