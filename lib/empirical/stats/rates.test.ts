// Stope i indeksi s deklariranom osnovicom (port ideje provjeri_izracune.py): rucno provjerljive vrijednosti i zaštita od šest pogrešaka izbora formule.

import { describe, expect, it } from 'vitest'
import { baseIndex, cagr, chainIndex, displayedSharesSum, meanOfRates, percentChange, percentagePointDifference, ratePer, realValue, shares } from './descriptive'
import { describe as describeValues } from './descriptive'
import { chiSquareIndependence, mannWhitney, tTest } from './tests'
import { krippendorffAlpha } from './reliability'

describe('stope i indeksi', () => {
  it('postotak naspram postotnog boda: 20 % -> 24 % je +4 postotna boda i +20 % relativno', () => {
    expect(percentagePointDifference(20, 24)).toEqual({ value: 4, unit: 'postotni bod' })
    const rel = percentChange(20, 24)
    expect(rel.value).toBeCloseTo(20, 12)
    expect(rel.base).toBe(20)
  })
  it('osnovica rasta: +50 % pa -50 % nije povratak na pocetak; osnovica 0 je greska', () => {
    expect(percentChange(100, 150).value).toBeCloseTo(50, 12)
    expect(percentChange(150, 75).value).toBeCloseTo(-50, 12)
    expect(percentChange(100, 75).value).toBeCloseTo(-25, 12)
    expect(() => percentChange(0, 5)).toThrow()
  })
  it('CAGR naspram prosjeka stopa: 100 -> 150 -> 75 -> 100 ima razlicite brojeve', () => {
    expect(cagr(100, 121, 2).value).toBeCloseTo(10, 10)
    const series = [100, 150, 75, 100]
    const rates = series.slice(1).map((v, i) => percentChange(series[i], v).value)
    expect(meanOfRates(rates).value).not.toBeCloseTo(cagr(100, 100, 3).value, 3)
    expect(cagr(100, 100, 3).value).toBeCloseTo(0, 12)
    expect(() => cagr(0, 5, 2)).toThrow()
  })
  it('udjeli: zbroj tocnih je 100, zbroj zaokruzenih moze biti 99,9 (prijavljuje se)', () => {
    const s = shares([1, 1, 1])
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 12)
    expect(displayedSharesSum(s, 1)).toEqual({ displayedSum: expect.closeTo(99.9, 9), ok: false })
    expect(displayedSharesSum(shares([1, 1]), 1).ok).toBe(true)
  })
  it('bazni i lancani indeks daju razlicite nizove; realno dijeli deflatorom', () => {
    expect(baseIndex([50, 60, 75]).values).toEqual([100, 120, 150])
    expect(chainIndex([50, 60, 75]).values).toEqual([null, 120, 125])
    expect(realValue(110, 110).value).toBeCloseTo(100, 12)
    expect(ratePer(30, 600000, 100000)).toEqual({ value: 5, per: 100000, denominator: 600000 })
  })
})

describe('idempotencija i determinizam', () => {
  it('drugi prolaz daje identican rezultat', () => {
    const x = [3, 1, 4, 1, 5, 9, 2, 6]
    const y = [2, 7, 1, 8, 2, 8, 1, 8, 4]
    const run = () => ({ d: describeValues(x), t: tTest(x, y), m: mannWhitney(x, y), c: chiSquareIndependence([[5, 9], [11, 4]]), a: krippendorffAlpha([x, [...x].reverse()]) })
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()))
  })
  it('ulazni nizovi se ne mijenjaju', () => {
    const x = [3, 1, 2]
    describeValues(x)
    mannWhitney(x, [5, 6])
    expect(x).toEqual([3, 1, 2])
  })
})
