import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, COMMON_STUDENT_ONLY, DEFAULTS } from './common'

/** Pravo, odjeljak 4.3. */
export const PRAVO: EmpiricalAdapter = {
  discipline: 'pravo',
  designs: ['D3', 'D1'],
  // Portal domaće sudske prakse i Ustavni sud nisu provjereni: nisu u adapteru.
  sources: ['eurlex', 'curia', 'sabor'],
  methods: ['frequencies', 'contingency_table', 'chi2_independence', 'event_series', 'krippendorff_alpha', 'cohen_kappa', 'percent_agreement'],
  defaults: DEFAULTS,
  studentOnly: [
    ...COMMON_STUDENT_ONLY,
    'Spisi predmeta koji nisu objavljeni.',
    'Intervjui sa sucima ili odvjetnicima.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Objavljene odluke su izbor, ne popis svih odluka; udio ishoda vrijedi za objavljene odluke.',
    'Navodi se važeća verzija propisa i datum; vjerodostojne su tiskane Narodne novine.',
  ],
}
