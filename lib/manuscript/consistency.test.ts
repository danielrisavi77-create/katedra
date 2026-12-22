import { describe, expect, it } from 'vitest'

import { abbreviationReport, brokenCrossReferences, consistencyNotes, headingNumbers, workDecisions } from './consistency'
import type { ManuscriptV1, TiptapNode } from './types'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (text: string, level = 2): TiptapNode => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const section = (title: string, order: number, content: TiptapNode[], kind: 'frontmatter' | 'chapter' | 'conclusion' | 'references' = 'chapter') =>
  ({ id: title, title, kind, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc', content } })
const work = (...sections: ReturnType<typeof section>[]): Pick<ManuscriptV1, 'sections'> => ({ sections })

describe('kratice u radu', () => {
  it('prepoznaje uvođenje, kasniju uporabu i gradi popis abecedno', () => {
    const report = abbreviationReport(work(
      section('Uvod', 0, [para('Hrvatska narodna banka (HNB) vodi monetarnu politiku. Bruto domaći proizvod (u nastavku: BDP) raste.')], 'frontmatter'),
      section('Analiza', 1, [para('Prema HNB-u, BDP je porastao, a EU to prati.')]),
    ))
    expect(report.defined).toEqual([{ abbreviation: 'BDP', expansion: 'Bruto domaći proizvod' }, { abbreviation: 'HNB', expansion: 'Hrvatska narodna banka' }])
    expect(report).toMatchObject({ usedBeforeDefinition: [], undefined: [], definedTwice: [] })
  })

  it('uporaba prije uvođenja, kratica bez punog naziva i dvostruko uvođenje', () => {
    const report = abbreviationReport(work(
      section('Uvod', 0, [para('Uloga HNB-a je velika. Prema podacima DZS-a rast je spor.')], 'frontmatter'),
      section('Analiza', 1, [para('Hrvatska narodna banka (HNB) i opet Hrvatska narodna banka (HNB).')]),
    ))
    expect(report.usedBeforeDefinition).toEqual(['HNB'])
    expect(report.undefined).toEqual(['DZS'])
    expect(report.definedTwice).toEqual(['HNB'])
  })

  it('negativne kontrole: naslov velikim slovima, opće poznate kratice, rimski brojevi i literatura nisu kratice', () => {
    const report = abbreviationReport(work(
      section('UVOD', 0, [para('Uvod je kratak. EU i NATO, poglavlje IV.'), para('TEORIJSKI OKVIR RADA')], 'frontmatter'),
      section('Literatura', 1, [para('OECD (2020) Izvještaj.')], 'references'),
    ))
    expect(report.undefined).toEqual([])
  })

  it('Katedrine oznake u tekstu nisu kratice, a prava kratica do njih jest', () => {
    const report = abbreviationReport(work(
      section('Analiza', 0, [para('Rast je spor (Ivić, 2020) [PROVJERI STR.]. Prema DZS-u [TREBA IZVOR] i anketi [PODATAK: N ispitanika].')]),
    ))
    expect(report.undefined).toEqual(['DZS'])
  })
})

describe('unakrsne reference', () => {
  const manuscript = work(
    section('Sažetak', 0, [para('Rad istražuje.')], 'frontmatter'),
    section('Uvod', 1, [para('U poglavlju 2 opisujemo teoriju, a u potpoglavlju 2.1 pojmove. Rezultati su u poglavlju 5.')], 'frontmatter'),
    section('Teorija', 2, [heading('Pojmovi'), heading('Detalj', 3)]),
    section('Literatura', 3, [para('x')], 'references'),
  )

  it('brojevi poglavlja kakve daje Word: sažetak i literatura bez broja', () => {
    expect([...headingNumbers(manuscript)]).toEqual([['1', 'Uvod'], ['2', 'Teorija'], ['2.1', 'Pojmovi'], ['2.1.1', 'Detalj']])
  })

  it('poziv na nepostojeće poglavlje; postojeći pozivi prolaze', () => {
    expect(brokenCrossReferences(manuscript)).toEqual(['5'])
    expect(consistencyNotes(manuscript).join(' ')).toContain('Poziv na poglavlje kojega u radu nema: 5')
  })
})

describe('memorija rada za model', () => {
  const manuscript = work(
    section('Uvod', 0, [para('Hrvatska narodna banka (HNB) i e-učenje. Opet e-učenje, a jednom e učenje.')], 'frontmatter'),
    section('Teorija', 1, [para('')]),
    section('Analiza', 2, [para('Bruto domaći proizvod (BDP) kasnije.')]),
  )

  it('kratice i oblik pojma iz ranijih poglavlja; kasnija poglavlja ne ulaze', () => {
    const lines = workDecisions(manuscript, 'Teorija')
    expect(lines[0]).toBe('Kratice već uvedene u ranijim poglavljima (dalje piši samo kraticu, bez ponovnog punog naziva): HNB (Hrvatska narodna banka).')
    expect(lines[1]).toBe('Oblik pojma koji rad već koristi, drži ga se: "e-učenje" (ne "e učenje").')
    expect(workDecisions(manuscript, 'Uvod')).toEqual([])
  })

  it('novi nacrt ranijeg poglavlja (proposed) ima prednost pred spremljenim sadržajem', () => {
    expect(workDecisions(manuscript, 'Analiza', { Teorija: 'Državni zavod za statistiku (DZS) objavljuje podatke.' })[0]).toContain('DZS (Državni zavod za statistiku)')
  })
})
