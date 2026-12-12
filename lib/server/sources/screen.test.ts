// Deterministički filtar iz pravila ISKLJUČI (katedra-pkg glas_fpzg.md §5, source_semantics.py) i klasa A do X
// samo kad je dokazana. Odluka vlasnika 2026-12-12: ocjenski rad (vrsta thesis) je dopušten izvor i ne ispada.
import { describe, expect, it } from 'vitest'
import { applyRuleExclusion, exclusionRules, isWikipediaSource, screenCandidates, sourceQualityClass } from './screen'
import type { SourceCandidate } from './types'

function cand(over: Partial<SourceCandidate> & { id: string; title: string }): SourceCandidate {
  return {
    authors: [{ family: 'Horvat', given: 'Ivan' }], year: 2022, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null,
    abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-12T00:00:00Z', ...over,
  }
}

// Isti tekst koji paper-spec/resolve.ts šalje kao ISKLJUČI.
const SPEC_EXCLUSION = [
  'tekstovi bez autora ili izvora i enciklopedijski sažeci kao izvor tvrdnje',
  'izvor koji se ne može otvoriti i provjeriti (ne citiraj po sjećanju ni po sekundarnom navodu bez oznake)',
]

const THESIS = cand({ id: 'openalex:W1', title: 'Populism as a Political Strategy', type: 'thesis', authors: [{ family: 'Sardelić', given: 'Stipe' }], peerReviewed: false })
const WIKI = cand({ id: 'web:1', title: 'Populizam', authors: [{ family: 'Wikipedia', given: '' }], url: 'https://hr.wikipedia.org/wiki/Populizam' })
const ABOUT_WIKI = cand({ id: 'doi:10.1/w', title: 'Pouzdanost sadržaja na hr.wikipedia.org: analiza', url: 'https://doi.org/10.1/w' })
const NO_AUTHOR = cand({ id: 'web:2', title: 'Blog o izborima', authors: [] })
const LAW = cand({ id: 'nn:1', title: 'Zakon o izborima zastupnika', authors: [], type: 'legal' })
const ARTICLE = cand({ id: 'doi:10.1/a', title: 'Populizam u Hrvatskoj' })

describe('applyRuleExclusion', () => {
  it('drops Wikipedia and an authorless text when the spec excludes them, and keeps a thesis', () => {
    const { kept, excluded } = applyRuleExclusion([ARTICLE, THESIS, WIKI, NO_AUTHOR, LAW, ABOUT_WIKI], SPEC_EXCLUSION)
    expect(excluded).toEqual([
      { id: 'web:1', title: WIKI.title, reason: 'enciklopedija' },
      { id: 'web:2', title: NO_AUTHOR.title, reason: 'bez autora' },
    ])
    // Ocjenski rad, propis bez autora i rad O Wikipediji ostaju.
    expect(kept.map((c) => c.id)).toEqual(['doi:10.1/a', 'openalex:W1', 'nn:1', 'doi:10.1/w'])
  })

  it('a thesis stays even when an older spec still names student work in ISKLJUČI (owner decision 2026-12-12)', () => {
    const old = ['tekstovi bez autora ili izvora, enciklopedijski sažeci i studentski radovi kao izvor tvrdnje']
    expect(applyRuleExclusion([THESIS], old).kept).toEqual([THESIS])
    expect(exclusionRules(old)).toEqual({ encyclopedia: true, authorless: true })
  })

  it('negative control: without the ISKLJUČI rules nothing is dropped', () => {
    expect(exclusionRules([])).toEqual({ encyclopedia: false, authorless: false })
    expect(applyRuleExclusion([THESIS, WIKI, NO_AUTHOR], []).kept).toHaveLength(3)
  })

  it('the screening hook never sends a rule-excluded candidate to the model and marks it "no"', async () => {
    const seen: string[] = []
    const outcome = await screenCandidates([ARTICLE, THESIS, WIKI], async (request) => {
      seen.push(...request.items.map((item) => item.id))
      return [{ id: 'doi:10.1/a', verdict: 'yes' }, { id: 'openalex:W1', verdict: 'yes' }, { id: 'web:1', verdict: 'yes' }]
    }, { topic: 'populizam', inclusion: [], exclusion: SPEC_EXCLUSION })
    expect(seen).toEqual(['doi:10.1/a', 'openalex:W1'])
    expect(outcome.verdicts.get('web:1')).toBe('no')
    expect(outcome.verdicts.get('openalex:W1')).toBe('yes')
    expect(outcome.verdicts.get('doi:10.1/a')).toBe('yes')
    expect(outcome.ignored).toBe(1)
  })
})

describe('sourceQualityClass (only when proven)', () => {
  it('Wikipedia by host or author position is X, Google Scholar is E, verification not needed', () => {
    expect(sourceQualityClass({ title: 'Turizam', authors: 'Wikipedia', urls: [] })).toBe('X')
    expect(sourceQualityClass({ title: 'Turizam', urls: ['hr.wikipedia.org/wiki/Turizam'] })).toBe('X')
    expect(sourceQualityClass({ title: 'Populizam', urls: ['https://scholar.google.com/scholar?q=populizam'] })).toBe('E')
    expect(sourceQualityClass({ title: 'Populizam', authors: 'Google Scholar' })).toBe('E')
  })

  it('a paper about Wikipedia or Scholar is not classified by its title', () => {
    expect(isWikipediaSource({ title: 'Wikipedija u nastavi ekonomije', authors: 'Horvat, Ana' })).toBe(false)
    expect(sourceQualityClass({ title: 'Google Scholar as a discovery tool', authors: 'Halevi, Gali; Moed, Henk', urls: ['https://doi.org/10.1016/j.joi.2017.06.005'] })).toBeNull()
  })

  it('A and C only for a verified legal or official source; an article gets no class (needs_classification)', () => {
    expect(sourceQualityClass({ title: 'Zakon o izborima', type: 'legal', verified: true })).toBe('A')
    expect(sourceQualityClass({ title: 'Zakon o izborima', type: 'legal', verified: false })).toBeNull()
    expect(sourceQualityClass({ title: 'Popis stanovništva 2021', urls: ['https://dzs.hr/popis'], verified: true })).toBe('C')
    expect(sourceQualityClass({ title: 'Populizam u Hrvatskoj', type: 'article', verified: true })).toBeNull()
  })
})

describe('screenCandidates sends bibliographic metadata to the model', () => {
  it('compact authors, venue, type, DOI presence and language; a candidate without authors gets null, not an invented value', async () => {
    const many = cand({ id: 'doi:10.1/m', title: 'Many', authors: ['A', 'B', 'C', 'D'].map((family) => ({ family, given: 'X' })), venue: 'JCMS', type: 'article', doi: '10.1/m', language: 'en' })
    const legal = cand({ id: 'eli:1', title: 'Uredba', authors: [], venue: null, type: 'legal', doi: null, language: null })
    let items: Array<Record<string, unknown>> = []
    await screenCandidates([many, legal], async (request) => { items = request.items as unknown as Array<Record<string, unknown>>; return [] }, { topic: 't', inclusion: [], exclusion: [] })
    expect(items[0]).toMatchObject({ authors: 'A, B, C et al.', venue: 'JCMS', type: 'article', doi: true, language: 'en' })
    expect(items[1]).toMatchObject({ authors: null, venue: null, type: 'legal' })
    expect(items[1]).not.toHaveProperty('doi')
  })
})
