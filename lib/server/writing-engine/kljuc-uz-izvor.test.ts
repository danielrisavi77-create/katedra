// @vitest-environment node
// Brojčani stil: uputa traži "prepiši ključ iz retka izvora", pa ga mora imati SVAKI prikazani izvor, s građom ili bez nje.
// Ključ je pri spajanju grana nestao iz punog retka (test engina 10), a svi testovi su i dalje prolazili.
import { describe, expect, it } from 'vitest'
import { citationKeyTag } from '../../manuscript/citation-keys'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { buildCitedSourceBlock, buildSourceParts } from './source-context'

const source = (id: string, abstract?: string): ManuscriptSourceV1 => ({ id, title: `Naslov rada ${id}`, authors: `Ana ${id}ić`, year: '2021', origin: 'registry', verified: false, ...(abstract ? { abstract } : {}) } as ManuscriptSourceV1)
const SOURCES = [source('Odlomk', 'Sažetak rada o prevenciji.'), source('Sažetk', 'Sažetak rada o skrbi bolesnika i njegovim ishodima.'), source('Gol')]
const passages = [{ sourceId: 'Odlomk', pageLabel: '14', pageKind: 'printed' as const, passage: 1, text: 'Odlomak punog teksta.' }]

describe('ključ za citat uz svaki izvor', () => {
  it.each([false, true])('popis izvora dijela, sažeti način %s', (compact) => {
    const parts = buildSourceParts({ sources: SOURCES, passages, budget: 20_000, compact, numeric: true } as never)
    for (const item of SOURCES) expect(`${parts.evidence}\n${parts.metadataOnly}`, item.id).toContain(`ključ za citat: ${citationKeyTag(item)}`)
    // Negativna kontrola: autorski stil ključ ne prikazuje.
    const author = buildSourceParts({ sources: SOURCES, passages, budget: 20_000, compact } as never)
    expect(`${author.evidence}${author.metadataOnly}`).not.toContain('[@')
  })
  it('blok citiranih izvora za provjeru', () => {
    const block = buildCitedSourceBlock({ sources: SOURCES, cited: [0, 1, 2], passages, budget: 20_000, numeric: true } as never)
    for (const item of SOURCES) expect(block, item.id).toContain(citationKeyTag(item))
  })
})
