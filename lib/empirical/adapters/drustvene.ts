import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, COMMON_STUDENT_ONLY, DEFAULTS } from './common'

/** Društvene i političke (sociologija, psihologija, edukacija, komunikacije, kineziologija), odjeljak 4.2. */
export const DRUSTVENE: EmpiricalAdapter = {
  discipline: 'drustvene',
  designs: ['D1', 'D2', 'D3', 'D4', 'D5'],
  // Ured predsjednika i stranačke stranice nisu provjereni; portali i Meta su zabranjeni.
  sources: ['sabor', 'vlada', 'dip', 'ess', 'gesis', 'oecd', 'eurostat'],
  methods: [
    'frequencies', 'descriptives', 'contingency_table', 'chi2_independence', 'cramers_v', 'welch_t', 'mann_whitney',
    'pearson', 'spearman', 'krippendorff_alpha', 'cohen_kappa', 'percent_agreement', 'ols_hc1', 'logistic',
    'survey_weights', 'event_series',
  ],
  defaults: DEFAULTS,
  studentOnly: [
    ...COMMON_STUDENT_ONLY,
    'Eksperimenti i promatranje.',
    'Objave na društvenim mrežama: samo studentov ručni unos ili izvoz uz zakonit pristup, bez komentara privatnih osoba.',
    'Članci novinskih portala: samo studentovo ručno kodiranje; Katedra računa statistiku nad njegovim kodovima.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Težine ankete (ESS, Eurobarometar) se primjenjuju i to se piše.',
    'Nalaz ESS-a je o populaciji iz uzorka ESS-a, ne o skupini koju uzorak tako ne definira.',
    'Službena priopćenja nisu sve izjave aktera; okvir uzorka nosi pronađeno, dohvaćeno i upotrebljivo.',
  ],
}
