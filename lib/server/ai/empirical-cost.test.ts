// Procjena troška empirijskog modula mora dati tablicu iz docs/product/EMPIRIJSKI_MODUL.md (odjeljak 8) za oba datuma cijene,
// sa zadanim koderima iz routera (koder B drugog providera, odnosno drugi model istog providera).
import { describe, expect, it } from 'vitest'

import { estimateEmpirical, type EmpiricalPaperSize } from './empirical-cost'

const r3 = (x: number) => Math.round(x * 1000) / 1000
const r2 = (x: number) => Math.round(x * 100) / 100

// [vrsta, datum, kodna knjiga, izdvajanje, koder A, koder B flash, koder B sonnet, arbitraža, izvješće, ukupno flash, ukupno sonnet]
const TABLE: ReadonlyArray<[EmpiricalPaperSize, string, number, number, number, number, number, number, number, number, number]> = [
  ['seminar', '2026-12-12', 0.276, 0.031, 0.031, 0.268, 0.609, 0.215, 0.172, 0.99, 1.33],
  ['seminar', '2027-01-15', 0.276, 0.031, 0.031, 0.537, 0.609, 0.215, 0.172, 1.26, 1.33],
  ['zavrsni', '2026-12-12', 0.276, 0.078, 0.076, 0.671, 1.512, 0.544, 0.172, 1.82, 2.66],
  ['zavrsni', '2027-01-15', 0.276, 0.078, 0.076, 1.343, 1.512, 0.544, 0.172, 2.49, 2.66],
  ['diplomski', '2026-12-12', 0.276, 0.156, 0.152, 1.343, 3.017, 1.074, 0.172, 3.17, 4.85],
  ['diplomski', '2027-01-15', 0.276, 0.156, 0.152, 2.685, 3.017, 1.074, 0.172, 4.52, 4.85],
]

describe('trošak empirijskog modula (odjeljak 8)', () => {
  it('uses the router defaults: Opus codebook, Haiku coder A, Gemini Flash or Sonnet as coder B', () => {
    expect(estimateEmpirical('seminar', new Date('2026-12-12T12:00:00Z')).models).toEqual({
      codebook: 'claude-opus-5-5',
      extract: 'claude-haiku-5-5',
      coderA: 'claude-haiku-5-5',
      coderBCross: 'gemini-3.8-flash',
      coderBSame: 'claude-sonnet-5-5',
      arbiter: 'gemini-4-carbon',
      report: 'claude-opus-5-5',
    })
  })

  it.each(TABLE)('%s %s matches the document table', (size, day, codebook, extract, coderA, coderBCross, coderBSame, arbitration, report, totalCross, totalSame) => {
    const e = estimateEmpirical(size, new Date(`${day}T12:00:00Z`))
    expect([e.usd.codebook, e.usd.extract, e.usd.coderA, e.usd.coderBCross, e.usd.coderBSame, e.usd.arbitration, e.usd.report].map(r3))
      .toEqual([codebook, extract, coderA, coderBCross, coderBSame, arbitration, report])
    expect([r2(e.totalCrossProvider), r2(e.totalSameProvider)]).toEqual([totalCross, totalSame])
  })
})
