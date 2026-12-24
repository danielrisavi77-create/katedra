// Test 24. 12. (sestrinstvo): brojke iz sredine sažetka stajale su u izvoru, a provjera i popravak javljali su da ih nema jer su dobili kraći izvadak.
import { expect, it } from 'vitest'

import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { candidatesFor } from '../../manuscript/source-repair/evidence'
import { buildCitedSourceBlock } from './source-context'
import { buildSourceRepairPrompt } from './source-repair'

const filler = 'We searched several databases and two authors screened the records independently. '
const abstract = `Background: pressure ulcers are common. ${filler.repeat(5)}The update added six trials, bringing the total of included trials to 59. ${filler.repeat(3)}Conclusions: the relative merits of alternating surfaces are unclear.`
const only: ManuscriptSourceV1 = { id: 'a', title: 'Support surfaces', authors: 'Autor, Ana', year: '2015', verified: true, type: 'article', abstract }
const read: ManuscriptSourceV1 = { id: 'b', title: 'Repositioning', authors: 'Boras, Iva', year: '2020', verified: true, type: 'article', abstract }
const passages = Array.from({ length: 20 }, (_, index) => ({ sourceId: 'b', pageLabel: String(index + 1), pageKind: 'printed' as const, passage: index + 1, text: `Odlomak ${index + 1}. ${'Opći opis okretanja bolesnika u krevetu. '.repeat(14)}` }))

it('provjera citata: izvor koji ima samo sažetak pokazuje ga cijelog prije općih odlomaka drugih izvora', () => {
  const block = buildCitedSourceBlock({ sources: [only, read], cited: [0, 1], passages, budget: 6_000 })
  expect(block).toContain('total of included trials to 59')
  expect(block.length).toBeLessThanOrEqual(6_000)
})

it('popravak izvora: klijent i server vide isti sažetak, s brojkom iz sredine', () => {
  const [candidate] = candidatesFor('Pregled obuhvaća 59 istraživanja.', ['a'], { sources: [only], records: [] })
  expect(candidate.text).toContain('included trials to 59')
  const prompt = buildSourceRepairPrompt({ title: 'Rad', sectionTitle: 'Pregled', sources: [only], evidence: [], items: [{ sentence: 'Pregled obuhvaća 59 istraživanja ⟦1⟧.', marks: ['(Autor, 2015)'], problem: 'izvor_ne_podupire', note: '', passages: [candidate.ref] }] })
  expect(prompt).toContain(candidate.text)
})
