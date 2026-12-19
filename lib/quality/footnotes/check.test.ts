import { describe, expect, it } from 'vitest'

import { checkFootnotes, footnoteSurname, foldSurname, sourceSurname } from './check'

const SMERDEL_FULL = 'Smerdel, Branko, Ustavno uređenje europeizirane Hrvatske, Zagreb, Narodne novine, 2013, str. 45.'
const SMERDEL_SHORT = 'Smerdel, nav. dj., str. 50.'

describe('disciplina fusnota (provjeri_fusnote)', () => {
  it('uredan slijed: puni pa skraćeni oblik, ibid. uz prethodnu, izvor u popisu: bez nalaza', () => {
    const report = checkFootnotes([SMERDEL_FULL, 'Ibid., str. 46.', SMERDEL_SHORT], { prior: [], sourceSurnames: ['Smerdel'] })
    expect(report).toEqual({ footnotes: 3, findings: [], notRun: [] })
  })

  it('ibid. u prvoj fusnoti rada i lanac ibid.', () => {
    const first = checkFootnotes(['Ibid., str. 3.'], { prior: [] }).findings.map((item) => item.id)
    expect(first).toContain('fusnota-ibid-prva')
    const chain = checkFootnotes([SMERDEL_FULL, 'Ibid.', 'Ibid., str. 47.'], { prior: [] }).findings.map((item) => item.id)
    expect(chain).toEqual(['fusnota-ibid-lanac'])
  })

  it('skraćeni oblik prije punog i ponovljeni puni oblik', () => {
    expect(checkFootnotes([SMERDEL_SHORT], { prior: [] }).findings.map((item) => item.id)).toEqual(['fusnota-skraceno-prvo'])
    expect(checkFootnotes([SMERDEL_FULL, SMERDEL_FULL], { prior: [] }).findings.map((item) => item.id)).toEqual(['fusnota-puni-ponovljen'])
  })

  it('puni oblik u ranijem poglavlju vrijedi: skraćeni oblik u ovom poglavlju nije kršenje', () => {
    expect(checkFootnotes([SMERDEL_SHORT], { prior: [SMERDEL_FULL] }).findings).toEqual([])
    // Ibid. u ovom poglavlju smije upućivati na zadnju bilješku prethodnog.
    expect(checkFootnotes(['Ibid., str. 9.'], { prior: [SMERDEL_FULL] }).findings).toEqual([])
  })

  it('negativna kontrola: bez ranijih bilješki "prvo puni" se ne izvodi i to se kaže', () => {
    const report = checkFootnotes([SMERDEL_SHORT])
    expect(report.findings.map((item) => item.id)).not.toContain('fusnota-skraceno-prvo')
    expect(report.notRun.join(' ')).toMatch(/ranijih poglavlja/)
  })

  it('fusnota s autorom kojega nema u izvorima rada; propisi su izuzeti', () => {
    const report = checkFootnotes(['Horvat, Ana, Naslov, Zagreb, 2020.', 'Zakon o radu, NN 93/14, čl. 7.'], { prior: [], sourceSurnames: ['Smerdel'] })
    expect(report.findings.map((item) => item.id)).toEqual(['fusnota-siroce'])
    expect(report.findings[0].excerpt).toMatch(/^Horvat/)
  })

  it('prezimena: Chicago oblik, numerirani popis i usporedba bez dijakritika', () => {
    expect(footnoteSurname('Michael C. Jensen i William H. Meckling, "Theory of the Firm", 1976.')).toBe('Jensen')
    expect(footnoteSurname('Šimonović, Ivan, Naslov, 2001.')).toBe('Šimonović')
    expect(foldSurname('Šimonović')).toBe(foldSurname('Simonovic'))
    expect(sourceSurname('Đurđević, Zlata; Horvat, Ana')).toBe('Đurđević')
    expect(sourceSurname('Ana Horvat')).toBe('Horvat')
  })

  it('rad bez fusnota: nema što provjeriti', () => {
    expect(checkFootnotes([])).toEqual({ footnotes: 0, findings: [], notRun: [] })
  })
})
