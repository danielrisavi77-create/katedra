// @vitest-environment node
// Prijevod pojma koji rječnik ne poznaje (test engina 10: "dekubitus", "samoregulacija", "vibracijska dijagnostika"):
// engleska pretraga ga mora dobiti, ali o relevantnosti ne odlučuje.
import { describe, expect, it } from 'vitest'
import { bookQueries, conceptQueries, conceptVerdict, topicConcepts, type ProposedConcept } from './concepts'

const TOPIC = 'Sestrinska skrb i prevencija dekubitusa kod nepokretnih bolesnika na odjelima i u domovima za starije.'
const QUESTION = 'Koje sestrinske intervencije sprječavaju nastanak dekubitusa kod nepokretnih bolesnika?'
const PROPOSED: ProposedConcept[] = [
  { hr: 'prevencija dekubitusa', en: 'pressure ulcer prevention', strong: true },
  { hr: 'sestrinske intervencije', en: 'nursing interventions', strong: true },
  { hr: 'nepokretni bolesnici', en: 'immobile patients', strong: false },
]

describe('prijevod modela izvan rječnika', () => {
  const concepts = topicConcepts(TOPIC, QUESTION, PROPOSED)
  it('daje engleske upite, bez hrvatske riječi i bez jedne opće riječi na prvom mjestu', () => {
    for (const queries of [conceptQueries(concepts).en, bookQueries(concepts).en]) {
      expect(queries).toContain('pressure ulcer prevention')
      expect(queries.join(' ')).not.toMatch(/sestrinsk|dekubitus/)
    }
    // Negativna kontrola: bez prijedloga modela tog upita nema.
    expect(conceptQueries(topicConcepts(TOPIC, QUESTION)).en).not.toContain('pressure ulcer prevention')
  })
  it('rad s tim oblikom u naslovu ide na probir, nikad odmah kao relevantan', () => {
    expect(conceptVerdict({ title: 'Repositioning for pressure ulcer prevention in adults', abstract: null }, concepts)?.level).toBe('maybe')
    expect(conceptVerdict({ title: 'Hand eczema in hairdressers', abstract: null }, concepts)).toBeNull()
  })
  it('slab pojam, pojam izvan teme i jednorječni prijevod ne postaju upit', () => {
    const bad = topicConcepts(TOPIC, QUESTION, [{ hr: 'nepokretni bolesnici', en: 'immobile patients', strong: false }, { hr: 'kazneni postupak', en: 'criminal procedure', strong: true }, { hr: 'prevencija dekubitusa', en: 'decubitus', strong: true }])
    expect(bad.groups.filter((g) => g.searchEn)).toEqual([])
  })
})
