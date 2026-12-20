// Odabir do limita i redoslijed za puni tekst (nalaz testa engina 2026-12-20: odabir stajao na minimumu, puni tekst su dobili
// nerelevantni izvori, a kljucni francuski nisu).
import { describe, expect, it } from 'vitest'
import { filtersFromSpec, relevanceTier, selectFromPool, TOP_UP_LABEL, type DiscoverPool, type RankedSource } from './discover'
import { resolvePaperSpec } from '../writing-engine/paper-spec'

const NOW = new Date('2026-12-20T10:00:00Z')
const spec = { ...resolvePaperSpec({ discipline: 'humanistika', workType: 'd', topic: 'Anglicizmi u francuskom tisku' }) }
const small = { ...spec, minSources: { ...spec.minSources, total: 3 } }
const mk = (n: number, over: Partial<RankedSource>): RankedSource => ({
  id: `doi:10.1/s${n}`, doi: `10.1/s${n}`, title: `Anglicismes ${n}`, authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', url: null, oaPdfUrl: null, abstract: null, language: 'fr', citedBy: 0,
  provider: ['openalex'], peerReviewed: true, retrievedAt: NOW.toISOString(), score: 0.5, relevance: 0.5, bucket: 'peerReviewed', relevanceLevel: 'maybe', relevanceBasis: 'pojmovi', relevanceReason: 'Djelomicno.', headHit: true, ...over,
})
const pool = (ranked: RankedSource[]): DiscoverPool => ({ ranked, coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['anglicizmi'], rows: {} })
const screen = (ranked: RankedSource[], v: Record<number, 'yes' | 'maybe' | 'no'>, reasons: number[]) => ({
  verdicts: new Map(ranked.map((r, i) => [r.id, v[i] ?? 'maybe'] as const)),
  reasons: new Map(reasons.map((i) => [ranked[i].id, 'ključni izvor o anglicizmima'] as const)),
})

describe('odabir do limita', () => {
  const ranked = Array.from({ length: 8 }, (_, i) => mk(i, { score: 0.9 - i * 0.05 }))
  it('"da" modela s razlogom i glavnim pojmom teme ulazi iznad minimuma (do limita), ne staje na minimumu', () => {
    const res = selectFromPool(pool(ranked), { spec: small, screening: screen(ranked, Object.fromEntries(ranked.map((_, i) => [i, 'yes' as const])), ranked.map((_, i) => i)) })
    expect(res.candidates).toHaveLength(8)
    expect(res.candidates.every((c) => !c.relevanceReason?.startsWith(TOP_UP_LABEL))).toBe(true)
    expect(res.meetsMinSources).toBe(true)
  })
  it('negativne kontrole: bez razloga, bez glavnog pojma teme, "mozda" i "ne" ne prelaze minimum', () => {
    const noReason = selectFromPool(pool(ranked), { spec: small, screening: screen(ranked, Object.fromEntries(ranked.map((_, i) => [i, 'yes' as const])), []) })
    expect(noReason.candidates).toHaveLength(3)
    const noHead = ranked.map((r) => ({ ...r, headHit: false }))
    expect(selectFromPool(pool(noHead), { spec: small, screening: screen(noHead, Object.fromEntries(noHead.map((_, i) => [i, 'yes' as const])), noHead.map((_, i) => i)) }).candidates).toHaveLength(3)
    const maybeOnly = selectFromPool(pool(ranked), { spec: small, screening: screen(ranked, {}, ranked.map((_, i) => i)) })
    expect(maybeOnly.candidates).toHaveLength(3)
    const no = selectFromPool(pool(ranked), { spec: small, screening: screen(ranked, Object.fromEntries(ranked.map((_, i) => [i, 'no' as const])), []) })
    expect(no.candidates).toHaveLength(0)
  })
  it('limit je gornja granica', () => {
    const res = selectFromPool(pool(ranked), { spec: small, limit: 5, screening: screen(ranked, Object.fromEntries(ranked.map((_, i) => [i, 'yes' as const])), ranked.map((_, i) => i)) })
    expect(res.candidates.length).toBeLessThanOrEqual(Math.max(5, small.minSources.total))
  })
})

describe('redoslijed za puni tekst', () => {
  it('prihvaceni "da" i izvori s glavnim pojmom idu prije ostalih, dopuna do minimuma na kraju, bez obzira na bodove', () => {
    const accepted = mk(1, { score: 0.2, screening: 'yes', relevanceLevel: 'relevant', relevanceReason: 'Pogada. Ocjena: kljucni' })
    const head = mk(2, { score: 0.4, relevanceLevel: 'relevant' })
    const plain = mk(3, { score: 0.95, relevanceLevel: 'relevant', headHit: false })
    const topUp = mk(4, { score: 0.99, relevanceReason: `${TOP_UP_LABEL}. x` })
    expect([accepted, head, plain, topUp].map(relevanceTier)).toEqual([0, 1, 2, 3])
    const ranked = [plain, head, accepted]
    const res = selectFromPool(pool(ranked), { spec: small, screening: { verdicts: new Map([[accepted.id, 'yes' as const], [head.id, 'maybe' as const], [plain.id, 'maybe' as const]]), reasons: new Map([[accepted.id, 'kljucni']]) } })
    expect(res.candidates[0].id).toBe(accepted.id)
    // negativna kontrola: bez ocjene modela "plain" s najvisim bodom ne preskace ostale po razini, a bodovi odlucuju unutar razine
    expect(relevanceTier(plain)).toBeGreaterThan(relevanceTier(head))
  })
})
