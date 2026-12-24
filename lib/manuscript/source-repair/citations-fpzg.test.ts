import { describe, expect, it } from 'vitest'

import { scanChapterCitations } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { citationGroups, composeCitation } from './citations'

const BABIC: ManuscriptSourceV1 = { id: 'b', title: 'Politički sustav', authors: 'Babić, Ana; Horvat, Ivan; Kos, Marija', year: '2008', verified: true }
const OTHER: ManuscriptSourceV1 = { id: 'k', title: 'Mladi i politika', authors: 'Kovač, Ivan', year: '2021', verified: true }

describe('popravak izvora i ključ FPZG-a za tri i više autora', () => {
  it('upisani citat ima oblik pravila fakulteta, a provjera ga veže na isti izvor', () => {
    const text = composeCitation(BABIC, '12', { key: 'fpzg', pages: 'svaki', footnotes: false, numeric: false }, [OTHER, BABIC])
    expect(text).toBe('(Babić i dr, 2008: 12)')
    const sentence = `Tvrdnja stoji ovdje ${text}.`
    expect(citationGroups(sentence, [OTHER, BABIC]).flatMap((group) => group.pieces.map((piece) => piece.sourceId))).toEqual(['b'])
    expect(scanChapterCitations(sentence, [OTHER, BABIC]).findings).toEqual([])
  })

  it('negativna kontrola: drugi stilovi zadržavaju sva tri prezimena', () => {
    expect(composeCitation(BABIC, null, { key: 'harvard', pages: 'navod', footnotes: false, numeric: false }, [OTHER, BABIC])).toBe('(Babić, Horvat i Kos, 2008)')
  })
})
