import { describe, expect, it } from 'vitest'
import { pmidFromUrl, withFoundAuthors, withStandardBody } from './missing-authors'
import { baseCandidate } from './normalize'
import type { SearchContext } from './types'

const now = new Date('2026-12-22T00:00:00Z')
const web = (title: string, url: string, extra = {}) => baseCandidate('web', 'x:1', now, { title, url, type: 'article', authors: [], year: 2018, ...extra })
const ctx = (json: unknown): SearchContext => ({ http: { getJson: async () => { if (json instanceof Error) throw json; return json }, getText: async () => '' } as unknown as SearchContext['http'], env: {}, limit: 5, now })
const EPMC = { resultList: { result: [{ id: '30589987', source: 'MED', pmid: '30589987', doi: '10.1111/jocn.14767', title: 'Preventive interventions for pressure ulcers in long-term older people care facilities: A systematic review.', authorList: { author: [{ lastName: 'Mäki-Turja-Rostedt', firstName: 'Sirpa' }] }, pubYear: '2019' }] } }

describe('kandidat bez autora', () => {
  it('sustavni pregled s PubMeda dobiva autore iz Europe PMC-a po broju iz poveznice', async () => {
    const c = await withFoundAuthors(web('Effectiveness of pressure ulcer prevention interventions', 'https://www.pubmed.gov/30589987/'), ctx(EPMC))
    expect(c.authors[0].family).toBe('Mäki-Turja-Rostedt')
    expect(c.doi).toBe('10.1111/jocn.14767')
    expect(c.provider).toEqual(expect.arrayContaining(['web', 'europepmc']))
  })
  it('norma dobiva tijelo koje je izdaje i vrstu izvještaja', () => {
    const iso = withStandardBody(web('ISO 20816-1:2016 Mechanical vibration', 'https://www.iso.org/standard/63180.html', { type: 'other' }))
    expect(iso).toMatchObject({ type: 'report', authors: [{ family: 'International Organization for Standardization' }] })
    expect(withStandardBody(web('HRN EN ISO 9001:2015 Sustavi upravljanja', 'https://x.hr')).authors[0].family).toBe('Hrvatski zavod za norme')
  })
  it('negativna kontrola: bez zapisa, uz drugi zapis ili kvar registra autor se ne izmišlja', async () => {
    const c = web('Effectiveness of pressure ulcer prevention interventions', 'https://www.pubmed.gov/11111111/')
    expect((await withFoundAuthors(c, ctx(EPMC))).authors).toEqual([])
    expect((await withFoundAuthors(c, ctx(new Error('mreža')))).authors).toEqual([])
    expect(withStandardBody(web('ISO certification in small firms', 'https://x.hr')).authors).toEqual([])
    expect(pmidFromUrl('https://example.org/30589987/')).toBeNull()
  })
})
