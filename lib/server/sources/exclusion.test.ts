import { describe, expect, it } from 'vitest'
import { applyExclusion, matchExclusion, titleSimilarity, type SourceExclusion } from './exclusion'
import type { SourceCandidate } from './types'

function cand(over: Partial<SourceCandidate> & { title: string }): SourceCandidate {
  return {
    id: 'x:1', authors: [{ family: 'Horvat', given: 'Ivan' }], year: 2022, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null,
    abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00Z', ...over,
  }
}

const exclusion: SourceExclusion = {
  titles: ['Povjerenje u institucije Europske unije'],
  authors: ['Kovač, Ana'],
  identifiers: ['10.1000/orig.1', 'urn:nbn:hr:111:123456', 'hdl.handle.net/11142/987'],
  repositoryUrls: ['https://repozitorij.example.hr/islandora/object/fpzg:123'],
}

describe('matchExclusion', () => {
  it('hvata DOI, URN, handle, repozitorij, naslov i autora uz slican naslov', () => {
    expect(matchExclusion(cand({ title: 'Nesto drugo', doi: '10.1000/ORIG.1' }), exclusion)?.reason).toBe('doi')
    expect(matchExclusion(cand({ title: 'Nesto drugo', url: 'https://nsk.example.hr/?urn=urn:nbn:hr:111:123456' }), exclusion)?.reason).toBe('identifikator')
    expect(matchExclusion(cand({ title: 'Nesto drugo', url: 'http://hdl.handle.net/11142/987' }), exclusion)?.reason).toBe('identifikator')
    expect(matchExclusion(cand({ title: 'Nesto drugo', oaPdfUrl: 'https://www.repozitorij.example.hr/islandora/object/fpzg:123/datastream/PDF' }), exclusion)?.reason).toBe('repozitorij')
    expect(matchExclusion(cand({ title: 'Povjerenje u institucije Europske unije.' }), exclusion)?.reason).toBe('naslov')
    expect(matchExclusion(cand({ title: 'Povjerenje u institucije: hrvatski slucaj', authors: [{ family: 'Kovac', given: 'A.' }] }), exclusion)?.reason).toBe('autor+naslov')
  })
  it('negativna kontrola: nepovezan izvor, isti autor bez slicnog naslova i drugi repozitorij prolaze', () => {
    expect(matchExclusion(cand({ title: 'Euroskepticizam i izbori' }), exclusion)).toBeNull()
    expect(matchExclusion(cand({ title: 'Migracije u Hrvatskoj', authors: [{ family: 'Kovač', given: 'Ana' }] }), exclusion)).toBeNull()
    expect(matchExclusion(cand({ title: 'Nesto drugo', url: 'https://repozitorij.example.hr/islandora/object/fpzg:1234' }), exclusion)).toBeNull()
    expect(matchExclusion(cand({ title: 'Povjerenje u institucije Europske unije' }), undefined)).toBeNull()
    expect(matchExclusion(cand({ title: 'Povjerenje u institucije Europske unije' }), {})).toBeNull()
  })
  it('applyExclusion dijeli popis i cuva redoslijed', () => {
    const list = [cand({ id: 'a', title: 'Prvi rad o migracijama' }), cand({ id: 'b', title: 'Povjerenje u institucije Europske unije' }), cand({ id: 'c', title: 'Treci rad o izborima' })]
    const { kept, excluded } = applyExclusion(list, exclusion)
    expect(kept.map((c) => c.id)).toEqual(['a', 'c'])
    expect(excluded.map((e) => e.id)).toEqual(['b'])
  })
  it('titleSimilarity: jednaki 1, nepovezani 0', () => {
    expect(titleSimilarity('Povjerenje u institucije', 'povjerenje u INSTITUCIJE')).toBe(1)
    expect(titleSimilarity('Migracije radne snage', 'Povjerenje u institucije')).toBe(0)
  })
})
