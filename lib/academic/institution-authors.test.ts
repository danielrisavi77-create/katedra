// Ustanova kao autor prolazi cijela kroz lanac: registar i web pogodak, zapis izvora, uputa piscu, provjera citata, popis
// literature i rubrika (test engina out10: UNIZD 7 lažnih HARD nalaza, EFOS "autor nepoznat" za OECD).
import { describe, expect, it } from 'vitest'

import { citationUsage } from '../manuscript/citation-check'
import { referenceText } from '../manuscript/reference-format'
import { citedReferenceList } from '../manuscript/reference-list'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { runRubric, type QualityManuscript } from '../quality/rubric'
import { baseCandidate, institutionName, splitName } from '../server/sources/normalize'
import { candidateToManuscriptSource } from '../server/sources/types'
import { hitAuthors } from '../server/sources/web-resolve'
import { buildSourceBlock } from '../server/writing-engine/source-context'
import { authorNames, normalizeAuthorList } from './author-names'
import { familyNames } from './source-names'

const DGLFLF = 'Délégation générale à la langue française et aux langues de France'
const INSTITUTIONS = [
  DGLFLF, 'OECD', 'ING', 'Eurofound', 'Office québécois de la langue française', 'Državni zavod za statistiku',
  'Agencija za zaštitu osobnih podataka', 'Académie française', 'Statistisches Bundesamt', 'Ministarstvo znanosti, obrazovanja i mladih',
  'Ministry of Education, Science and Sports', 'Organisation for Economic Co-operation and Development', 'World Bank', 'European Commission',
]
const PEOPLE: Array<[string, string, string]> = [
  ['de Saussure, Ferdinand', 'de Saussure', 'Ferdinand'],
  ['Ferdinand de Saussure', 'de Saussure', 'Ferdinand'],
  ['van der Berg, Jan', 'van der Berg', 'Jan'],
  ['Jan van der Berg', 'van der Berg', 'Jan'],
  ['Erceg Ćurić, Ivana', 'Erceg Ćurić', 'Ivana'],
  ['Oscar de la Renta', 'de la Renta', 'Oscar'],
  ['Vladan Horvat', 'Horvat', 'Vladan'],
  ['Juan Amílcar Villanueva Calderón', 'Calderón', 'Juan Amílcar Villanueva'],
]
const NOW = new Date('2026-12-22T00:00:00Z')

const sourceOf = (author: { family: string; given: string }, year: number): ManuscriptSourceV1 => ({
  ...candidateToManuscriptSource(baseCandidate('web', `${author.family}${year}`, NOW, { title: 'Izvješće o stanju', authors: [author], year, type: 'report', url: 'https://example.org/izvjesce' })),
})
const rubricOf = (text: string, sources: ManuscriptSourceV1[]) =>
  runRubric({ title: 'Rad', sections: [{ title: 'Analiza', text }], sources } as unknown as QualityManuscript, {}).findings.filter((f) => f.dimension === 'sourceConsistency')

describe('ustanova kao autor', () => {
  it.each(INSTITUTIONS)('%s ostaje cijela od pogotka do rubrike', (name) => {
    expect(splitName(name)).toEqual({ family: name, given: '' })
    expect(hitAuthors({ authors: [name], venue: null })).toEqual([{ family: name, given: '' }])
    const source = sourceOf(splitName(name), 2021)
    expect(source.authors).toBe(name)
    expect(familyNames(source.authors)).toEqual([name])
    expect(authorNames(source.authors)).toEqual([{ family: name, given: '' }])
    const prompt = buildSourceBlock({ sources: [source], budget: 4000 })
    expect(prompt).toContain(`${name} (2021)`)
    expect(prompt).not.toContain('autor nepoznat')
    for (const style of ['fpzg', 'apa', 'harvard', 'ieee']) expect(referenceText(source, { style }).startsWith(name)).toBe(true)
    const text = `Tvrdnja iz izvješća (${name}, 2021, str. [PROVJERI STR.]).`
    expect(citationUsage(text, [source])).toMatchObject({ cited: [0], unmatched: [] })
    expect(citedReferenceList(text, [source]).entries).toHaveLength(1)
    expect(rubricOf(text, [source])).toEqual([])
    expect(rubricOf(text.replace(', 2021', ' 2021'), [source])).toEqual([])
  })

  it.each(PEOPLE)('negativna kontrola: osoba %s se i dalje rastavlja', (name, family, given) => {
    expect(institutionName(name)).toBeNull()
    expect(splitName(name)).toEqual({ family, given })
    const source = sourceOf(splitName(name), 2021)
    expect(source.authors).toBe(`${family}, ${given}`)
    expect(normalizeAuthorList(name)).toBe(`${family}, ${given}`)
    expect(familyNames(source.authors)).toEqual([family])
    const text = `Tvrdnja (${family}, 2021: 14).`
    expect(citationUsage(text, [source]).cited).toEqual([0])
    expect(rubricOf(text, [source])).toEqual([])
  })

  it('već spremljen razdvojen zapis vraća se u naziv', () => {
    expect(familyNames('de France, Délégation générale à la langue française et aux langues')).toEqual([DGLFLF])
    expect(normalizeAuthorList('podataka, Agencija za zaštitu osobnih')).toBe('Agencija za zaštitu osobnih podataka')
  })

  it.each(['Grad Karlovac', 'Općina Medulin', 'Glas Istre', 'Radio Mrežnica', 'Dubrovnik Insider', 'Novi list', 'Večernji list'])('grad i medij kao autor: %s se ne okreće', (name) => {
    expect(normalizeAuthorList(name)).toBe(name)
    expect(familyNames(name)).toEqual([name])
  })

  it('ranije okrenut grad vraća se u naziv, a osoba prezimena Grad ostaje osoba', () => {
    expect(normalizeAuthorList('Karlovac, Grad')).toBe('Grad Karlovac')
    expect(normalizeAuthorList('Franc Grad')).toBe('Grad, Franc')
    expect(normalizeAuthorList('Grad, Franc')).toBe('Grad, Franc')
    expect(normalizeAuthorList('Friedrich List')).toBe('List, Friedrich')
  })

  it('titule se i dalje uklanjaju, a kratica tijela nije titula', () => {
    expect(normalizeAuthorList('Dr. Fouzia Naz')).toBe('Naz, Fouzia')
    expect(normalizeAuthorList('Horvat, Ivan, dr. sc.')).toBe('Horvat, Ivan')
    expect(normalizeAuthorList('prof. dr. sc. Ivan Horvat')).toBe('Horvat, Ivan')
    expect(normalizeAuthorList('OECD; Horvat, Ivan, dr.sc.')).toBe('OECD; Horvat, Ivan')
  })

  it('dvije ustanove iste godine ne miješaju se, a citat ustanove koje nema na popisu ostaje bez izvora', () => {
    const azop = sourceOf(splitName('Agencija za zaštitu osobnih podataka'), 2023)
    const dzs = sourceOf(splitName('Državni zavod za statistiku'), 2023)
    expect(citationUsage('Podatak (Državni zavod za statistiku, 2023).', [azop, dzs]).cited).toEqual([1])
    expect(citationUsage('Podatak (Državni zavod za statistiku, 2023).', [azop]).cited).toEqual([])
    expect(rubricOf(`Tvrdnja (${DGLFLF}, 2026).`, [azop]).some((f) => f.severity === 'fail')).toBe(true)
  })
})
