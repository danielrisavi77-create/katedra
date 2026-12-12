import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, COMMON_STUDENT_ONLY, DEFAULTS } from './common'

/** Ekonomija i poslovne (turizam, pomorstvo i agronomija kao podgrupe), odjeljak 4.1. */
export const EKONOMIJA: EmpiricalAdapter = {
  discipline: 'ekonomija',
  designs: ['D2', 'D3', 'D5'],
  // HNB, ZSE i HTZ nisu provjereni, FINA RGFI zabranjuje strojni dohvat: nisu u adapteru.
  sources: ['eurostat', 'dzs', 'worldbank', 'oecd'],
  methods: ['descriptives', 'frequencies', 'rate_index', 'cagr', 'pearson', 'spearman', 'welch_t', 'mann_whitney', 'ols_hc1', 'panel_fe'],
  defaults: DEFAULTS,
  studentOnly: [
    ...COMMON_STUDENT_ONLY,
    'Podaci tvrtke koji nisu javni, interni izvještaji.',
    'Ankete zaposlenika i intervjui s menadžmentom.',
    'Brojke iz FINA RGFI javne objave: student ih unosi iz izvješća koje sam pregleda, uz lokator.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Svaka stopa nosi osnovicu i oznaku nominalno ili realno; realno uz deflator iz istog izvora.',
    'Usporedba udjela izražava se u postotnim bodovima.',
    'Panel bez dijagnostike se ne izvještava.',
  ],
}
