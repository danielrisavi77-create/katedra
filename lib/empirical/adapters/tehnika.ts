import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, DEFAULTS } from './common'

/** Tehnika i računarstvo, odjeljak 4.6. D7 (izračun i simulacija) je kasniji val. */
export const TEHNIKA: EmpiricalAdapter = {
  discipline: 'tehnika',
  designs: ['D5', 'D2'],
  sources: ['eurostat', 'who'],
  methods: ['descriptives', 'rate_index', 'cagr', 'pearson', 'spearman', 'welch_t', 'ols_hc1', 'effect_size', 'dersimonian_laird', 'heterogeneity_i2'],
  defaults: DEFAULTS,
  studentOnly: [
    'Laboratorijska mjerenja, eksperimenti, prototipovi i terenska uzorkovanja: Katedra pomaže s planom i analizom donesenih mjerenja, ne proizvodi mjerenja.',
    'Vlastiti kod rješenja.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Simulirani podaci nikad se ne predstavljaju kao mjereni; brojka iz simulacije nosi oznaku "simulacija" i parametre.',
  ],
}
