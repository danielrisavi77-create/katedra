import { describe, expect, it } from 'vitest'

import { citationDialectText } from '../agents/doctrine'
import { DISCIPLINES, DISCIPLINE_IDS, detectDiscipline } from './disciplines'
import { sectionRole } from './section-roles'

describe('disciplines', () => {
  it('has the eight struka packs with consistent data', () => {
    expect(DISCIPLINE_IDS.sort()).toEqual(['drustvene', 'ekonomija', 'humanistika', 'medicina', 'prirodne', 'pravo', 'tehnika', 'umjetnost'].sort())
    for (const pack of Object.values(DISCIPLINES)) {
      expect(citationDialectText(pack.defaultCitation), pack.id).toBeTruthy()
      expect(pack.research.length).toBeGreaterThan(0)
      expect(pack.rules.length).toBeGreaterThan(0)
      for (const type of ['s', 'z', 'd'] as const) {
        const structure = pack.structure[type]
        expect(structure.some((x) => x.role === 'uvod')).toBe(true)
        expect(structure.at(-1)?.role).toBe('literatura')
        // Uloga u paketu mora odgovarati onome što sectionRole izvede iz naslova.
        for (const section of structure) expect(sectionRole(section.title, undefined, pack.id), `${pack.id} ${section.title}`).toBe(section.role)
      }
      expect(pack.structure.s.length).toBeLessThanOrEqual(pack.structure.d.length + 1)
    }
  })

  it('medicine uses IMRaD with Vancouver; law uses footnotes', () => {
    expect(DISCIPLINES.medicina.structure.z.map((s) => s.role)).toEqual(['sazetak', 'uvod', 'cilj', 'metodologija', 'rezultati', 'rasprava', 'zakljucak', 'literatura'])
    expect(DISCIPLINES.medicina.defaultCitation).toBe('vancouver')
    expect(DISCIPLINES.pravo.defaultCitation).toBe('legal-footnote')
    expect(DISCIPLINES.tehnika.defaultCitation).toBe('ieee')
  })
})

describe('detectDiscipline', () => {
  it.each([
    [{ profileLabel: 'Medicinski fakultet, integrirani studij' }, 'medicina'],
    [{ unitId: 'mef' }, 'medicina'],
    [{ institution: 'Zdravstveno veleučilište' }, 'medicina'],
    [{ program: 'Farmacija' }, 'medicina'],
    [{ institution: 'Stomatološki fakultet' }, 'medicina'],
    [{ institution: 'Pravni fakultet u Splitu' }, 'pravo'],
    [{ unitId: 'pravri' }, 'pravo'],
    [{ institution: 'Ekonomski fakultet Zagreb' }, 'ekonomija'],
    [{ unitId: 'efzg' }, 'ekonomija'],
    [{ program: 'Poslovna ekonomija' }, 'ekonomija'],
    [{ unitId: 'fer' }, 'tehnika'],
    [{ institution: 'Fakultet elektrotehnike i računarstva' }, 'tehnika'],
    [{ program: 'Strojarstvo' }, 'tehnika'],
    [{ institution: 'Građevinski fakultet' }, 'tehnika'],
    [{ institution: 'Filozofski fakultet' }, 'humanistika'],
    [{ unitId: 'ffzg' }, 'humanistika'],
    [{ program: 'Povijest i kroatistika' }, 'humanistika'],
    [{ institution: 'Prirodoslovno-matematički fakultet' }, 'prirodne'],
    [{ program: 'Kemija' }, 'prirodne'],
    [{ program: 'Biologija' }, 'prirodne'],
    [{ unitId: 'alu' }, 'umjetnost'],
    [{ institution: 'Akademija likovnih umjetnosti' }, 'umjetnost'],
    [{ program: 'Dizajn vizualnih komunikacija' }, 'umjetnost'],
    [{ institution: 'Arhitektonski fakultet' }, 'umjetnost'],
    [{ unitId: 'fpzg' }, 'drustvene'],
    [{ institution: 'Fakultet političkih znanosti' }, 'drustvene'],
    [{}, 'drustvene'],
  ] as const)('%j -> %s', (input, expected) => {
    expect(detectDiscipline(input)).toBe(expected)
  })
})
