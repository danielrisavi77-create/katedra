import { describe, expect, it } from 'vitest'
import { preferOpenCopies, selectFromPool, type DiscoverPool, type RankedSource } from './discover'
import { countOpenCopies, hasOpenCopy, registryOpen } from './open-access'
import { normalizeOpenAlexWork } from './connectors/openalex'
import { scoreCandidate } from './score'
import { fullTextTargets } from '../../manuscript/source-discovery'
import { resolvePaperSpec } from '../writing-engine/paper-spec'

const NOW = new Date('2026-12-11T10:00:00Z')
const rs = (id: string, over: Partial<RankedSource> = {}): RankedSource => ({
  id, title: `Rad ${id}`, authors: [{ family: 'A', given: 'B' }], year: 2020, venue: null, type: 'article', doi: `10.1/${id}`, url: null, oaPdfUrl: null,
  abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: NOW.toISOString(),
  score: 0.5, relevance: 0.5, bucket: 'peerReviewed', relevanceLevel: 'relevant', headHit: true, ...over,
})
const open = (id: string, over: Partial<RankedSource> = {}) => rs(id, { openAccess: true, ...over })

describe('signal otvorenog pristupa iz metapodataka', () => {
  it('hasOpenCopy: PDF, is_oa, Hrcak i sluzbeni pravni tekst; zatvoreni OpenAlex zapis nije otvoren', () => {
    expect(registryOpen(rs('a', { oaPdfUrl: 'https://x.org/a.pdf' }))).toBe(true)
    expect(registryOpen(open('b'))).toBe(true)
    expect(hasOpenCopy(rs('c', { provider: ['hrcak'] }))).toBe(true)
    expect(hasOpenCopy(rs('d', { provider: ['eurlex'] }))).toBe(true)
    expect(hasOpenCopy(rs('e'))).toBe(false)
    expect(countOpenCopies([open('b'), rs('e'), rs('c', { provider: ['hrcak'] })])).toBe(2)
  })
  it('OpenAlex upisuje openAccess samo kad je is_oa true; false i nepoznato ne ostavljaju oznaku', () => {
    const work = (is_oa: boolean | undefined) => normalizeOpenAlexWork({ id: 'https://openalex.org/W1', title: 'Naslov', doi: 'https://doi.org/10.1/x', open_access: is_oa === undefined ? undefined : { is_oa } }, NOW)
    expect(work(true)?.openAccess).toBe(true)
    expect('openAccess' in (work(false) ?? {})).toBe(false)
    expect('openAccess' in (work(undefined) ?? {})).toBe(false)
  })
  it('bodovanje: oznaka is_oa nosi isti bonus kao izravni PDF, a bez signala nema bonusa', () => {
    const ctx = { keywords: [], now: NOW, recencyYears: 10 }
    const base = scoreCandidate(rs('z'), ['rad'], ctx).score
    expect(scoreCandidate(open('z'), ['rad'], ctx).score).toBeGreaterThan(base)
    expect(scoreCandidate(rs('z', { oaPdfUrl: 'https://x.org/z.pdf' }), ['rad'], ctx).score).toBe(scoreCandidate(open('z'), ['rad'], ctx).score)
  })
  it('puni tekst: otvoreni (is_oa) idu prvi u red za dohvat', () => {
    const unknown = { provider: ['crossref' as const] }
    const list = [rs('a', unknown), rs('b', unknown), open('c')]
    expect(fullTextTargets(list, new Set(['a', 'b', 'c']), 2).map((c) => c.id)).toEqual(['c', 'a'])
  })
})

describe('preferOpenCopies: prednost otvorenog pristupa medu jednako relevantnima', () => {
  const picked = [rs('p1', { score: 0.9 }), rs('p2', { score: 0.6 }), rs('p3', { score: 0.55 })]

  it('otvoreni izvor iste kosare i slicnog ranga zamjenjuje najslabiji zatvoreni; broj izvora ostaje', () => {
    const out = preferOpenCopies(picked, [...picked, open('o1', { score: 0.5 })])
    expect(out.map((p) => p.id).sort()).toEqual(['o1', 'p1', 'p2'])
    expect(out).toHaveLength(3)
  })
  it('negativna kontrola: bez otvorenog kandidata popis se ne mijenja', () => {
    expect(preferOpenCopies(picked, picked).map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
  })
  it.each([['classicRank', { classicRank: 1 }], ['foundational', { foundational: true }], ['dokaz temeljnog rada', { relevanceBasis: 'temeljni' as const }]])('klasik (%s) ostaje i kad je zatvoren, makar je jedini kandidat za zamjenu', (_name, flag) => {
    const classic = rs('k', { score: 0.3, ...flag })
    expect(preferOpenCopies([classic], [classic, open('o1', { score: 0.3 })]).map((p) => p.id)).toEqual(['k'])
  })
  it('izvor iz web pretrage (plan) i primarni izvor ostaju', () => {
    const web = rs('w', { score: 0.3, provider: ['web', 'crossref'] })
    const prim = rs('t', { score: 0.3, bucket: 'primary', relevanceBasis: 'primarni' })
    expect(preferOpenCopies([web], [web, open('o1', { score: 0.3 })]).map((p) => p.id)).toEqual(['w'])
    expect(preferOpenCopies([prim], [prim, open('o2', { score: 0.3, bucket: 'primary' })]).map((p) => p.id)).toEqual(['t'])
  })
  it('znatno slabiji ili manje relevantan otvoreni izvor ne zamjenjuje zatvoreni (relevantnost ispred pristupa)', () => {
    expect(preferOpenCopies(picked, [...picked, open('lowScore', { score: 0.1 })]).map((p) => p.id)).not.toContain('lowScore')
    expect(preferOpenCopies(picked, [...picked, open('lowRel', { score: 0.55, relevance: 0.1 })]).map((p) => p.id)).not.toContain('lowRel')
    expect(preferOpenCopies(picked, [...picked, open('noHead', { score: 0.55, headHit: false })]).map((p) => p.id)).not.toContain('noHead')
  })
  it('druga kosara i drugi jezik ne mijenjaju sourceMix ni udio hrvatskih', () => {
    expect(preferOpenCopies(picked, [...picked, open('book', { score: 0.55, bucket: 'books' })]).map((p) => p.id)).not.toContain('book')
    const hr = [rs('h1', { score: 0.3, language: 'hr' })]
    expect(preferOpenCopies(hr, [...hr, open('en1', { score: 0.3 })]).map((p) => p.id)).toEqual(['h1'])
  })
  it('vec otvoreni izvor se ne istiskuje otvorenim', () => {
    const list = [open('a', { score: 0.5 })]
    expect(preferOpenCopies(list, [...list, open('b', { score: 0.5 })]).map((p) => p.id)).toEqual(['a'])
  })
})

describe('selectFromPool: nepovezan otvoreni izvor nikad ne ulazi umjesto relevantnog zatvorenog', () => {
  const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Intergovernmentalizam u ZVSP-u' })
  const filters = { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }
  const poolOf = (ranked: RankedSource[]): DiscoverPool => ({ ranked, coverage: [], queries: [], filters, warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['intergovernmentalizam'], rows: {} })
  const limit = 3

  it('otvoreni kandidat s presudom "maybe" (nije relevantan) ostaje izvan odabira i kad je jedini otvoreni', () => {
    const relevant = [rs('r1', { score: 0.9 }), rs('r2', { score: 0.8 }), rs('r3', { score: 0.7 })]
    const irrelevantOpen = open('irr', { score: 0.69, relevanceLevel: 'maybe' })
    const res = selectFromPool(poolOf([...relevant, irrelevantOpen]), { spec, limit })
    expect(res.candidates.map((c) => c.id)).not.toContain('irr')
    expect(res.candidates.map((c) => c.id)).toEqual(expect.arrayContaining(['r1', 'r2', 'r3']))
  })
  it('openCopies u rezultatu broji odabrane s otvorenom kopijom', () => {
    const res = selectFromPool(poolOf([open('o1', { score: 0.9 }), rs('c1', { score: 0.8 }), open('o2', { score: 0.7 })]), { spec, limit })
    expect(res.openCopies).toBe(2)
  })
})
