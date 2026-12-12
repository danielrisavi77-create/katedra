// Paritet regression.ts prema statsmodels (zamrznuto u `fixtures/regression-reference.json`, generator `gen-regression-reference.py`).
// Tolerancija: relativno 1e-8 (uz apsolutnu 1e-10); logistika 1e-6 jer je iterativna.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { tQuantile, tSf, tTwoSidedP } from './distributions'
import { logistic, ols, panelFixedEffects, type CovType } from './regression'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'regression-reference.json'), 'utf8')) as Json

const close = (a: number, b: number, rel = 1e-8) => Math.abs(a - b) <= 1e-10 + rel * Math.abs(b)
const expectClose = (a: number | null | undefined, b: number, label: string, rel = 1e-8) => {
  expect(typeof a, label).toBe('number')
  expect(close(a as number, b, rel), `${label}: ${a} naspram ${b}`).toBe(true)
}
const preds = (x: Json) => Object.entries(x).map(([name, values]) => ({ name, values: values as (number | null)[] }))

describe('regression parity: negativna kontrola', () => {
  it('comparator uočava razliku', () => {
    expect(close(1.001, 1)).toBe(false)
    const c = ref.ols[0]
    const r = ols({ y: c.y.map((v: number, i: number) => (i === 0 ? v + 1 : v)), predictors: preds(c.x), cov: 'HC1' })
    expect(close(r.coefficients[1].estimate, c.fits.HC1.params[1])).toBe(false)
  })
})

describe('OLS i WLS prema statsmodels', () => {
  for (const c of ref.ols as Json[]) {
    for (const cov of ['nonrobust', 'HC0', 'HC1', 'HC2', 'HC3'] as CovType[]) {
      it(`${c.name}: ${cov}`, () => {
        const r = ols({ y: c.y, predictors: preds(c.x), weights: c.weights, cov })
        const f = c.fits[cov]
        r.coefficients.forEach((co, j) => {
          expectClose(co.estimate, f.params[j], `b${j}`)
          expectClose(co.se, f.bse[j], `se${j}`)
          expectClose(co.statistic, f.t[j], `t${j}`)
          if (cov === 'nonrobust') {
            expectClose(co.p, f.p[j], `p${j}`)
            expectClose(co.ci[0], f.ci[j][0], `ci lo${j}`)
            expectClose(co.ci[1], f.ci[j][1], `ci hi${j}`)
          } else {
            // statsmodels uz robusne SE računa p i interval iz normalne razdiobe; ovdje je t-razdioba (odluka u decisions)
            expectClose(co.p, tTwoSidedP(f.t[j], r.dfResid), `p${j}`)
            expectClose(co.ci[0], f.params[j] - tQuantile(0.975, r.dfResid) * f.bse[j], `ci lo${j}`)
          }
        })
        expectClose(r.fTest.value, f.fvalue, 'F')
        expectClose(r.fTest.p, f.f_pvalue, 'F p', 1e-7)
        expect(r.decisions.length).toBeGreaterThan(0)
      })
    }
    it(`${c.name}: R2, VIF, dijagnostika reziduala`, () => {
      const r = ols({ y: c.y, predictors: preds(c.x), weights: c.weights })
      const m = c.common
      expect(r.n).toBe(m.nobs)
      expect(r.dfResid).toBe(m.df_resid)
      expectClose(r.r2, m.rsq, 'R2')
      expectClose(r.r2Adj, m.rsq_adj, 'R2adj')
      expectClose(r.logLik, m.llf, 'llf')
      expectClose(r.aic, m.aic, 'aic')
      expectClose(r.bic, m.bic, 'bic')
      expectClose(r.ssr, m.ssr, 'ssr')
      r.vif.forEach((v, j) => expectClose(v.vif, m.vif[j], `vif${j}`))
      expectClose(r.residuals.durbinWatson, m.dw, 'DW')
      expectClose(r.residuals.jarqueBera.stat, m.jb, 'JB')
      expectClose(r.residuals.jarqueBera.p, m.jb_p, 'JB p')
      expectClose(r.residuals.skewness, m.skew, 'skew')
      expectClose(r.residuals.kurtosis, m.kurt, 'kurt')
      if (c.weights) {
        expect(r.residuals.breuschPagan).toBeNull()
        expect(r.residuals.maxCooksD).toBeNull()
      } else {
        expectClose(r.residuals.breuschPagan?.lm ?? NaN, m.bp_lm, 'BP')
        expectClose(r.residuals.breuschPagan?.p ?? NaN, m.bp_p, 'BP p')
        expectClose(r.residuals.maxLeverage, m.max_leverage, 'leverage')
        expectClose(r.residuals.maxCooksD, m.max_cooks, 'cooks')
      }
    })
  }
  it('nedostajuće vrijednosti: listwise brisanje je javna odluka', () => {
    const c = ref.ols[1]
    const r = ols({ y: c.y, predictors: preds(c.x) })
    expect(r.n).toBe(37)
    expect(r.decisions.some((d) => d.includes('listwise') && d.includes('3'))).toBe(true)
  })
  it('deterministički i idempotentan', () => {
    const c = ref.ols[0]
    expect(JSON.stringify(ols({ y: c.y, predictors: preds(c.x) }))).toBe(JSON.stringify(ols({ y: c.y, predictors: preds(c.x) })))
  })
  it('savršena kolinearnost je greška, ne procjena', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    expect(() => ols({ y: x.map((v) => v * v), predictors: [{ name: 'a', values: x }, { name: 'b', values: x.map((v) => 2 * v) }] })).toThrow(/kolinearnost/)
  })
  it('veliki razmjer stupca (godine) ne kvari procjenu', () => {
    const yr = Array.from({ length: 20 }, (_, i) => 2000 + i)
    const y = yr.map((v, i) => 3 + 0.5 * (v - 2000) + (i % 3) * 0.1)
    const a = ols({ y, predictors: [{ name: 'g', values: yr }], cov: 'nonrobust' })
    const b = ols({ y, predictors: [{ name: 'g', values: yr.map((v) => v - 2000) }], cov: 'nonrobust' })
    expectClose(a.coefficients[1].estimate, b.coefficients[1].estimate, 'nagib', 1e-9)
  })
})

describe('logistička regresija prema statsmodels', () => {
  const L = ref.logit
  for (const cov of ['nonrobust', 'HC0'] as const) {
    it(`koeficijenti i pogreške: ${cov}`, () => {
      const r = logistic({ y: L.y, predictors: preds(L.x), cov })
      const f = L.fits[cov]
      r.coefficients.forEach((co, j) => {
        expectClose(co.estimate, f.params[j], `b${j}`, 1e-6)
        expectClose(co.se, f.bse[j], `se${j}`, 1e-6)
        expectClose(co.statistic, f.z[j], `z${j}`, 1e-6)
        expectClose(co.p, f.p[j], `p${j}`, 1e-6)
        expectClose(co.ci[0], f.ci[j][0], `ci${j}`, 1e-6)
        expectClose(co.oddsRatio, Math.exp(f.params[j]), `OR${j}`, 1e-6)
      })
    })
  }
  it('HC1 je HC0 s korekcijom n/(n-k)', () => {
    const a = logistic({ y: L.y, predictors: preds(L.x), cov: 'HC0' })
    const b = logistic({ y: L.y, predictors: preds(L.x), cov: 'HC1' })
    expectClose(b.coefficients[1].se, a.coefficients[1].se * Math.sqrt(a.n / (a.n - a.k)), 'HC1', 1e-9)
  })
  it('log-vjerojatnost, pseudo-R2, LR, AIC, BIC', () => {
    const r = logistic({ y: L.y, predictors: preds(L.x) })
    const m = L.common
    expect(r.n).toBe(m.nobs)
    expectClose(r.logLik, m.llf, 'llf', 1e-8)
    expectClose(r.logLikNull ?? NaN, m.llnull, 'llnull', 1e-8)
    expectClose(r.mcFaddenR2 ?? NaN, m.prsquared, 'R2', 1e-7)
    expectClose(r.lrTest?.chi2 ?? NaN, m.llr, 'LR', 1e-7)
    expectClose(r.lrTest?.p ?? NaN, m.llr_p, 'LR p', 1e-6)
    expectClose(r.aic, m.aic, 'aic', 1e-8)
    expect(r.decisions.length).toBeGreaterThan(0)
  })
  it('frekvencijske težine prema GLM freq_weights', () => {
    const W = ref.logit_weighted
    const r = logistic({ y: W.y, predictors: preds(W.x), weights: W.weights })
    r.coefficients.forEach((co, j) => {
      expectClose(co.estimate, W.params[j], `b${j}`, 1e-6)
      expectClose(co.se, W.bse[j], `se${j}`, 1e-6)
    })
    expectClose(r.logLik, W.llf, 'llf', 1e-8)
    expectClose(r.nWeighted, W.nobs_w, 'n')
  })
  it('savršena separacija je greška', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8]
    expect(() => logistic({ y: [0, 0, 0, 0, 1, 1, 1, 1], predictors: [{ name: 'x', values: x }] })).toThrow(/separacij|konverg/)
  })
  it('ishod izvan 0/1 odbijen', () => {
    expect(() => logistic({ y: [0, 1, 2, 1, 0, 1], predictors: [{ name: 'x', values: [1, 2, 3, 4, 5, 6] }] })).toThrow(/0 ili 1/)
  })
})

describe('panel s fiksnim efektima prema statsmodels LSDV', () => {
  const P = ref.panel
  it('nonrobust: koeficijenti, SE, df, R2 within', () => {
    const r = panelFixedEffects({ entity: P.entity, y: P.y, predictors: preds(P.x), cov: 'nonrobust' })
    expect(r.dfResid).toBe(P.df_resid)
    r.coefficients.forEach((co, j) => {
      expectClose(co.estimate, P.params[j], `b${j}`)
      expectClose(co.se, P.bse[j], `se${j}`)
      expectClose(co.p, P.p[j], `p${j}`, 1e-7)
    })
    expectClose(r.r2Within, P.r2_within, 'R2w')
    expectClose(r.ssr, P.ssr, 'ssr')
  })
  it('cluster po entitetu', () => {
    const r = panelFixedEffects({ entity: P.entity, y: P.y, predictors: preds(P.x), cov: 'cluster' })
    r.coefficients.forEach((co, j) => {
      expectClose(co.se, P.cluster_bse[j], `se${j}`)
      expectClose(co.p, 2 * tSf(Math.abs(P.params[j] / P.cluster_bse[j]), r.entities - 1), `p${j}`, 1e-7)
    })
    expect(r.decisions.some((d) => d.includes('klasterirane'))).toBe(true)
  })
  it('singleton entitet je izbačen uz odluku', () => {
    const r = panelFixedEffects({ entity: [...P.entity, 99], y: [...P.y, 1], predictors: preds(Object.fromEntries(Object.entries(P.x).map(([k, v]) => [k, [...(v as number[]), 1]]))), cov: 'nonrobust' })
    expect(r.entities).toBe(7)
    expect(r.decisions.some((d) => d.includes('jednim opažanjem'))).toBe(true)
  })
})
