import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, DEFAULTS } from './common'

/** Prirodne znanosti, odjeljak 4.6. */
export const PRIRODNE: EmpiricalAdapter = {
  discipline: 'prirodne',
  designs: ['D2', 'D5'],
  sources: ['eurostat', 'who', 'pubmed'],
  methods: ['descriptives', 'rate_index', 'cagr', 'pearson', 'spearman', 'welch_t', 'mann_whitney', 'ols_hc1', 'effect_size', 'dersimonian_laird', 'heterogeneity_i2'],
  defaults: DEFAULTS,
  studentOnly: [
    'Laboratorijska mjerenja, eksperimenti i terenska uzorkovanja: Katedra pomaže s planom i analizom donesenih mjerenja (mjerna nesigurnost, regresija), ne proizvodi mjerenja.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Simulirani podaci nikad se ne predstavljaju kao mjereni; brojka iz simulacije nosi oznaku "simulacija" i parametre.',
  ],
}
