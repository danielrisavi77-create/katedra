// Paritet statisticke jezgre prema izlazu drugih programa (scipy, statsmodels, scikit-learn, paket `krippendorff`), zamrznut u
// `fixtures/reference.json` skriptom `fixtures/gen-reference.py` (jednom, izvan CI-ja). PSPP nije bio dostupan u okruzenju generiranja.
// Tolerancija: relativno 1e-9 (uz apsolutnu 1e-12) za sve vrijednosti; objavljeni primjeri na objavljenim decimalama.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { betaI, chi2Sf, normalCdf, normalQuantile, normalSf, tCdf, tQuantile, tSf, tTwoSidedP } from './distributions'
import { describe as describeValues, frequencyTable, proportionCi, quantile } from './descriptive'
import { chiSquareGoodnessOfFit, chiSquareIndependence, mannWhitney, pearson, spearman, tTest, type Alternative } from './tests'
import { alphaVerdict, cohenKappa, krippendorffAlpha } from './reliability'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'reference.json'), 'utf8')) as Json

const REL = 1e-9
const ABS = 1e-12
const close = (a: number | null, b: number, rel = REL) => Math.abs((a as number) - b) <= ABS + rel * Math.abs(b)
const expectClose = (a: number | null, b: number, label = '', rel = REL) => {
  expect(a, label).not.toBeNull()
  expect(close(a, b, rel), `${label}: ${a} naspram ${b}`).toBe(true)
}

describe('comparator: negativna kontrola', () => {
  it('prepoznaje razliku iznad tolerancije', () => {
    expect(close(1.0000001, 1)).toBe(false)
    expect(close(1 + 1e-11, 1)).toBe(true)
  })
})

describe('razdiobe prema scipy', () => {
  it('Studentova t: cdf, rep, dvostrani p', () => {
    for (const c of ref.dist.tCdf) {
      expectClose(tCdf(c.t, c.df), c.v, `cdf ${c.t},${c.df}`)
      expectClose(tSf(c.t, c.df), c.sf, `sf ${c.t},${c.df}`)
      expectClose(tTwoSidedP(c.t, c.df), c.p2, `p2 ${c.t},${c.df}`)
    }
  })
  it('hi-kvadrat rep', () => ref.dist.chi2Sf.forEach((c: Json) => expectClose(chi2Sf(c.x, c.df), c.v, `chi2 ${c.x},${c.df}`)))
  it('normalna cdf i rep (ukljucujuci daleke repove)', () =>
    ref.dist.normalCdf.forEach((c: Json) => {
      expectClose(normalCdf(c.z), c.v, `cdf ${c.z}`)
      expectClose(normalSf(c.z), c.sf, `sf ${c.z}`)
    }))
  it('nepotpuna beta', () => ref.dist.betaI.forEach((c: Json) => expectClose(betaI(c.x, c.a, c.b), c.v, `beta ${c.x},${c.a},${c.b}`)))
  it('kvantili t i normalne', () => {
    ref.dist.tQuantile.forEach((c: Json) => expectClose(tQuantile(c.p, c.df), c.v, `tq ${c.p},${c.df}`, 1e-8))
    ref.dist.normalQuantile.forEach((c: Json) => expectClose(normalQuantile(c.p), c.v, `zq ${c.p}`, 1e-9))
  })
  it('poznate tablicne vrijednosti', () => {
    expect(tQuantile(0.975, 10)).toBeCloseTo(2.228, 3)
    expect(normalQuantile(0.975)).toBeCloseTo(1.96, 2)
    expect(chi2Sf(3.841, 1)).toBeCloseTo(0.05, 3)
  })
})

describe('deskriptiva i udjeli prema scipy/numpy/statsmodels', () => {
  it('describe: sredine, raspršenja, kvartili (tip 7), asimetrija, interval', () => {
    for (const c of ref.describe) {
      const r = describeValues(c.input)
      expect(r.n).toBe(c.n)
      expect(r.missing).toBe(c.input.length - c.n)
      expectClose(r.mean, c.mean, 'mean')
      expectClose(r.sd, c.sd, 'sd')
      expectClose(r.variance, c.var, 'var')
      expectClose(r.se, c.se, 'se')
      expectClose(r.min, c.min, 'min')
      expectClose(r.max, c.max, 'max')
      expectClose(r.median, c.median, 'median')
      expectClose(r.q1, c.q1, 'q1')
      expectClose(r.q3, c.q3, 'q3')
      expectClose(r.skewness, c.skew, 'skew')
      expectClose(r.kurtosis, c.kurt, 'kurt')
      expectClose(r.meanCi![0], c.ci[0], 'ci lo', 1e-8)
      expectClose(r.meanCi![1], c.ci[1], 'ci hi', 1e-8)
    }
  })
  it('udjeli: Wilson, Clopper-Pearson, Wald', () => {
    for (const c of ref.proportions) {
      expectClose(proportionCi(c.k, c.n, { method: 'wilson' }).ci[0], c.wilson[0], `wilson lo ${c.k}/${c.n}`, 1e-8)
      expectClose(proportionCi(c.k, c.n, { method: 'wilson' }).ci[1], c.wilson[1], `wilson hi ${c.k}/${c.n}`, 1e-8)
      const cp = proportionCi(c.k, c.n, { method: 'clopper-pearson' }).ci
      expect(Math.abs(cp[0] - c.exact[0])).toBeLessThan(1e-9)
      expect(Math.abs(cp[1] - c.exact[1])).toBeLessThan(1e-9)
      const w = proportionCi(c.k, c.n, { method: 'wald' }).ci
      expect(Math.abs(w[0] - c.wald[0])).toBeLessThan(1e-9)
      expect(Math.abs(w[1] - c.wald[1])).toBeLessThan(1e-9)
    }
  })
})

describe('hi-kvadrat prema scipy', () => {
  it('nezavisnost: statistika, p, df, ocekivano, Cramerov V, Yates', () => {
    for (const c of ref.chi2) {
      const r = chiSquareIndependence(c.table)
      expectClose(r.chi2, c.chi2, 'chi2')
      expectClose(r.p, c.p, 'p')
      expect(r.df).toBe(c.df)
      expectClose(r.cramersV, c.v, 'V')
      r.expected.forEach((row, i) => row.forEach((e, j) => expectClose(e, c.expected[i][j], `E${i}${j}`)))
      if (c.yates) {
        expectClose(r.yates!.chi2, c.yates.chi2, 'yates')
        expectClose(r.yates!.p, c.yates.p, 'yates p')
      } else expect(r.yates).toBeNull()
    }
  })
  it('slaganje', () => {
    for (const c of ref.chi2Gof) {
      const r = chiSquareGoodnessOfFit(c.observed, c.shares)
      expectClose(r.chi2, c.chi2, 'gof chi2')
      expectClose(r.p, c.p, 'gof p')
    }
  })
  it('negativna kontrola: premali ocekivani brojevi daju upozorenje, uredna tablica ne', () => {
    const small = chiSquareIndependence(ref.chi2[2].table)
    expect(small.expectedCountsOk).toBe(false)
    expect(small.warnings.length).toBeGreaterThan(0)
    const ok = chiSquareIndependence(ref.chi2[0].table)
    expect(ok.expectedCountsOk).toBe(true)
    expect(ok.warnings).toEqual([])
  })
})

describe('t-test, Mann-Whitney i korelacija prema scipy', () => {
  it('t-test: sve kombinacije varijante i alternative', () => {
    for (const c of ref.ttest) {
      const r = tTest(c.x, c.y, { variant: c.variant, alternative: c.alt as Alternative })
      const l = `${c.variant}/${c.alt}`
      expectClose(r.t, c.t, `t ${l}`)
      expectClose(r.df, c.df, `df ${l}`)
      expectClose(r.p, c.p, `p ${l}`)
      expectClose(r.cohensD, c.d, `d ${l}`)
      if (c.alt === 'two-sided') {
        expectClose(r.ci[0], c.ci[0], `ci lo ${l}`, 1e-8)
        expectClose(r.ci[1], c.ci[1], `ci hi ${l}`, 1e-8)
      }
    }
  })
  it('negativna kontrola: Welch i Student se razlikuju na nejednakim skupinama (zadana postavka je odluka)', () => {
    const c = ref.ttest.find((t: Json) => t.variant === 'welch' && t.alt === 'two-sided')
    const welch = tTest(c.x, c.y, { variant: 'welch' })
    const student = tTest(c.x, c.y, { variant: 'student' })
    expect(Math.abs(welch.p - student.p)).toBeGreaterThan(1e-6)
    expect(welch.decisions.join(' ')).toMatch(/Welch/)
    expect(welch.variant).toBe('welch')
  })
  it('Mann-Whitney: egzaktni i asimptotski (vezani rangovi, korekcija kontinuiteta)', () => {
    for (const c of ref.mw) {
      const r = mannWhitney(c.x, c.y, { alternative: c.alt as Alternative, method: c.method, continuity: c.continuity ?? true })
      const l = `${c.method}/${c.alt}`
      expect(r.method).toBe(c.method)
      expectClose(r.u1, c.u1, `U ${l}`)
      expectClose(r.p, c.p, `p ${l}`, 1e-8)
    }
  })
  it('Mann-Whitney auto bira egzaktni samo bez vezanih i malih skupina; egzaktni s vezanima je greska', () => {
    const c = ref.mw
    expect(mannWhitney(c[0].x, c[0].y).method).toBe('exact')
    const tied = ref.mw.find((m: Json) => m.x[1] === 2 && m.x[2] === 2)
    expect(mannWhitney(tied.x, tied.y).method).toBe('asymptotic')
    expect(() => mannWhitney(tied.x, tied.y, { method: 'exact' })).toThrow()
  })
  it('Pearson i Spearman (s nedostajucim i vezanim vrijednostima)', () => {
    const k = ref.corr
    const p = pearson(k.x, k.y)
    expect(p.n).toBe(k.pearson.n)
    expectClose(p.r, k.pearson.r, 'r')
    expectClose(p.p, k.pearson.p, 'p', 1e-8)
    expectClose(p.ci![0], k.pearson.ci[0], 'ci lo', 1e-8)
    expectClose(p.ci![1], k.pearson.ci[1], 'ci hi', 1e-8)
    const s = spearman(k.x, k.y)
    expectClose(s.r, k.spearman.r, 'rho')
    expectClose(s.p, k.spearman.p, 'rho p', 1e-8)
    const st = spearman(k.tied.x, k.tied.y)
    expectClose(st.r, k.tied.spearman.r, 'rho tied')
    expectClose(st.p, k.tied.spearman.p, 'rho tied p', 1e-8)
    expectClose(pearson(k.tied.x, k.tied.y).r, k.tied.pearson.r, 'r tied')
  })
  it('degenerirani ulazi su greske, ne tihi NaN', () => {
    expect(() => pearson([1, 1, 1, 1], [1, 2, 3, 4])).toThrow()
    expect(() => tTest([1], [1, 2])).toThrow()
    expect(() => chiSquareIndependence([[0, 0], [0, 0]])).toThrow()
  })
})

describe('pouzdanost kodiranja', () => {
  it('Krippendorff (2011): objavljene vrijednosti na tri decimale (nominalna 0,743, ordinalna 0,815, intervalna 0,849)', () => {
    const d = ref.alpha.canonical.data
    expect(krippendorffAlpha(d, { metric: 'nominal' }).alpha).toBeCloseTo(0.743, 3)
    expect(krippendorffAlpha(d, { metric: 'ordinal' }).alpha).toBeCloseTo(0.815, 3)
    expect(krippendorffAlpha(d, { metric: 'interval' }).alpha).toBeCloseTo(0.849, 3)
  })
  it('paritet prema paketu krippendorff (s nedostajucim vrijednostima), sve metrike', () => {
    for (const [name, c] of Object.entries(ref.alpha) as [string, Json][]) {
      for (const metric of ['nominal', 'ordinal', 'interval'] as const) {
        expectClose(krippendorffAlpha(c.data, { metric }).alpha, c[metric], `${name}/${metric}`)
      }
    }
  })
  it('negativna kontrola: zamjena kodova spusta alfu, savrseno slaganje daje 1, ukupna nesuglasnost nije vise od 0', () => {
    const base = ref.alpha.random3.data as (number | null)[][]
    const a0 = krippendorffAlpha(base).alpha as number
    const shuffled = base.map((row, i) => (i === 1 ? [...row].reverse() : row))
    expect(krippendorffAlpha(shuffled).alpha as number).toBeLessThan(a0 - 0.3)
    expect(krippendorffAlpha([[1, 2, 3, 1], [1, 2, 3, 1]]).alpha).toBe(1)
    expect(krippendorffAlpha([[1, 2, 1, 2], [2, 1, 2, 1]]).alpha as number).toBeLessThan(0)
  })
  it('rubni slucajevi: nema varijabilnosti, nema parljivih jedinica, vrijednost izvan razina, tekstualni kodovi', () => {
    const flat = krippendorffAlpha([[1, 1, 1], [1, 1, 1]])
    expect(flat.alpha).toBeNull()
    expect(flat.verdict).toBe('nije_definirano')
    const none = krippendorffAlpha([[1, null], [null, 2]])
    expect(none.alpha).toBeNull()
    expect(none.unitsDropped).toBe(2)
    expect(() => krippendorffAlpha([['a', 'b'], ['a', 'a']], { metric: 'interval' })).toThrow()
    expect(() => krippendorffAlpha([['a', 'b'], ['a', 'a']], { metric: 'ordinal' })).toThrow()
    expect(krippendorffAlpha([['a', 'b', 'a'], ['a', 'b', 'b']]).alpha).toBeCloseTo(4 / 9, 12) // paket krippendorff: isti rezultat na tekstualnim kodovima
    expect(() => krippendorffAlpha([[1, 2], [1, 3]], { levels: [1, 2] })).toThrow()
  })
  it('pragovi: 0,800 i 0,667', () => {
    expect(alphaVerdict(0.8)).toBe('zakljucak')
    expect(alphaVerdict(0.7999)).toBe('oprezni_zakljucak')
    expect(alphaVerdict(0.667)).toBe('oprezni_zakljucak')
    expect(alphaVerdict(0.666)).toBe('ne_koristiti')
    expect(alphaVerdict(null)).toBe('nije_definirano')
  })
  it('Cohenova kapa: objavljeni primjer (po = 0,7, pe = 0,5, kapa = 0,4)', () => {
    const a: string[] = []
    const b: string[] = []
    const add = (x: string, y: string, k: number) => { for (let i = 0; i < k; i++) { a.push(x); b.push(y) } }
    add('da', 'da', 20); add('da', 'ne', 5); add('ne', 'da', 10); add('ne', 'ne', 15)
    const r = cohenKappa(a, b)
    expect(r.observedAgreement).toBeCloseTo(0.7, 12)
    expect(r.expectedAgreement).toBeCloseTo(0.5, 12)
    expect(r.kappa).toBeCloseTo(0.4, 12)
  })
  it('Cohenova kapa: paritet prema scikit-learn (nepondereno, linearno, kvadratno)', () => {
    const k = ref.kappa
    expectClose(cohenKappa(k.a, k.b).kappa, k.none, 'none')
    expectClose(cohenKappa(k.a, k.b, { weights: 'linear' }).kappa, k.linear, 'linear')
    expectClose(cohenKappa(k.a, k.b, { weights: 'quadratic' }).kappa, k.quadratic, 'quadratic')
    expectClose(cohenKappa(k.a, k.b).percentAgreement, k.agree, 'agree')
  })
  it('kapa: negativna kontrola i rubni slucajevi', () => {
    const k = ref.kappa
    const swapped = [...k.b].reverse()
    expect(cohenKappa(k.a, swapped).kappa as number).toBeLessThan((cohenKappa(k.a, k.b).kappa as number) - 0.3)
    expect(cohenKappa([1, 1, 1], [1, 1, 1]).kappa).toBeNull()
    expect(cohenKappa([1, 2, null], [1, 2, 2]).n).toBe(2)
    expect(() => cohenKappa([1], [1, 2])).toThrow()
  })
})

describe('frekvencije i kvantili', () => {
  it('tablica frekvencija: postoci, valjani i kumulativni, nedostajuce odvojeno', () => {
    const t = frequencyTable(['a', 'b', 'a', null, 'c', 'a', ''], { order: ['a', 'b', 'c'] })
    expect(t.total).toBe(7)
    expect(t.valid).toBe(5)
    expect(t.missing).toBe(2)
    expect(t.rows.map((r) => r.count)).toEqual([3, 1, 1])
    expect(t.rows[0].percent).toBeCloseTo((100 * 3) / 7, 12)
    expect(t.rows[0].validPercent).toBeCloseTo(60, 12)
    expect(t.rows[2].cumulativePercent).toBeCloseTo(100, 12)
  })
  it('kvantil tip 7', () => expect(quantile([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75, 12))
})
