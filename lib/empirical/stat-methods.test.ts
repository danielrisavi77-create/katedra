// Uskladenost id-ova metoda (lib/empirical/types.ts) sa statistickom jezgrom (lib/empirical/stats, PR 125).
// Metoda vala 1 koju adapter smije ponuditi mora imati implementaciju u jezgri; tip mape trazi svaki id vala 1,
// pa nova metoda vala 1 bez implementacije rusi tsc, a krivo mapirana metoda rusi ovaj test.
import { describe, expect, it } from 'vitest'

import { baseIndex, cagr, describe as describeValues, frequencyTable, percentChange, ratePer } from './stats/descriptive'
import { cronbachAlpha, kruskalWallis, levene, oneWayAnova, pairedT } from './stats/groups'
import { cohenKappa, krippendorffAlpha } from './stats/reliability'
import { chiSquareIndependence, mannWhitney, pearson, spearman, tTest } from './stats/tests'
import { STAT_METHOD_IDS, STAT_METHODS, type StatMethodId } from './types'

type WaveOne = { [K in StatMethodId]: (typeof STAT_METHODS)[K]['wave'] extends 1 ? K : never }[StatMethodId]

const table = [[10, 20], [30, 40]]
const x = [1, 2, 3, 4, 5, 6]
const y = [2, 1, 4, 3, 6, 8]
const coders = [['a', 'a', 'b', 'b', 'a'], ['a', 'b', 'b', 'b', 'a']]

/** Svaka metoda vala 1 izracunata u jezgri; vrijednost je broj koji metoda daje. */
const WAVE_ONE: Record<WaveOne, () => number> = {
  frequencies: () => frequencyTable(['a', 'b', 'a']).rows.length,
  descriptives: () => describeValues(x).mean ?? Number.NaN,
  contingency_table: () => chiSquareIndependence(table).expected.flat().length,
  chi2_independence: () => chiSquareIndependence(table).p,
  cramers_v: () => chiSquareIndependence(table).cramersV,
  welch_t: () => tTest(x, y, { variant: 'welch' }).p,
  student_t: () => tTest(x, y, { variant: 'student' }).p,
  mann_whitney: () => mannWhitney(x, y).p,
  pearson: () => pearson(x, y).r,
  spearman: () => spearman(x, y).r,
  one_way_anova: () => oneWayAnova([x, y, [4, 5, 9]]).p,
  levene: () => levene([x, y, [4, 5, 9]]).p,
  kruskal_wallis: () => kruskalWallis([x, y, [4, 5, 9]]).p,
  paired_t: () => pairedT(x, y).p,
  cronbach_alpha: () => cronbachAlpha(x.map((value, i) => [value, y[i]])).alpha,
  rate_index: () => percentChange(100, 110).value + baseIndex([100, 110]).values[1] + ratePer(5, 1000, 100000).value,
  cagr: () => cagr(100, 121, 2).value,
  krippendorff_alpha: () => krippendorffAlpha(coders).alpha ?? Number.NaN,
  cohen_kappa: () => cohenKappa(coders[0], coders[1]).kappa ?? Number.NaN,
  percent_agreement: () => cohenKappa(coders[0], coders[1]).percentAgreement,
}

describe('id-ovi metoda i statisticka jezgra', () => {
  it('svaka metoda vala 1 ima implementaciju koja daje konacan broj', () => {
    const waveOne = STAT_METHOD_IDS.filter((id) => STAT_METHODS[id].wave === 1)
    expect(Object.keys(WAVE_ONE).sort()).toEqual([...waveOne].sort())
    for (const id of waveOne) {
      const value = WAVE_ONE[id as WaveOne]()
      expect(Number.isFinite(value), id).toBe(true)
    }
  })

  it('kontrola: metoda kasnijeg vala nije u mapi vala 1', () => {
    expect(STAT_METHODS.ols_hc1.wave).toBe(2)
    expect(Object.keys(WAVE_ONE)).not.toContain('ols_hc1')
  })
})
