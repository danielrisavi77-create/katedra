// Trajni test nad citatima svih snimljenih radova testa engina (out10, out11): svaki citirani izvor je u popisu literature, a
// svaki izvor popisa je citiran. `cited` je izveden zasebnim pravilom (prezime prvog autora uz godinu) i ručno potvrđen.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { runRubric } from '../quality/rubric'
import { citedReferenceList } from './reference-list'
import type { ManuscriptSourceV1 } from './types'

interface Snapshot { name: string; style: string; cited?: string[]; sources: ManuscriptSourceV1[]; text: string }
const RADOVI = JSON.parse(readFileSync(path.join(process.cwd(), 'lib/manuscript/__fixtures__/snimljeni-radovi.json'), 'utf8')) as Snapshot[]
const ids = (sources: readonly ManuscriptSourceV1[]) => sources.map((source) => source.id).sort()

describe('popis literature snimljenih radova', () => {
  for (const rad of RADOVI.filter((item) => item.cited)) {
    it(`${rad.name}: citirano = popis, bez citata bez izvora`, () => {
      const list = citedReferenceList(rad.text, rad.sources)
      expect(list.missing).toEqual([])
      expect(ids(list.entries)).toEqual([...(rad.cited as string[])].sort())
      // Rubrika čita isti parser, pa ne smije javiti ni siroče ni citirani izvor kao necitiran.
      const findings = runRubric({ sections: [{ title: 'Razrada', text: rad.text }], sources: rad.sources }).findings.filter((item) => item.dimension === 'sourceConsistency')
      expect(findings.filter((item) => item.severity === 'fail')).toEqual([])
    })
    it(`${rad.name}: negativna kontrola, uklonjen izvor postaje citat bez izvora`, () => {
      const first = citedReferenceList(rad.text, rad.sources).entries.find((source) => source.authors && !/zavod|agencija|commission|europ/i.test(source.authors)) as ManuscriptSourceV1
      const list = citedReferenceList(rad.text, rad.sources.filter((source) => source.id !== first.id))
      expect(ids(list.entries)).not.toContain(first.id)
    })
  }
  it('stari brojčani radovi: brojevi ostaju, popis redom knjižnice i s napomenom', () => {
    const numeric = RADOVI.filter((item) => item.style === 'brojevi')
    expect(numeric).toHaveLength(2)
    for (const rad of numeric) {
      const list = citedReferenceList(rad.text, rad.sources, 'vancouver')
      expect(list).toMatchObject({ legacyNumbers: true, numbered: true, omitted: [] })
      expect(list.entries.map((source) => source.id)).toEqual(rad.sources.map((source) => source.id))
    }
  })
})
