import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, COMMON_STUDENT_ONLY, DEFAULTS } from './common'

/** Humanistika (lingvistika, povijest, filologije), odjeljak 4.5. */
export const HUMANISTIKA: EmpiricalAdapter = {
  discipline: 'humanistika',
  designs: ['D6', 'D3'],
  sources: ['hrwac', 'sabor', 'vlada', 'eurlex'],
  methods: ['frequencies', 'frequency_per_million', 'dispersion', 'concordance', 'collocation', 'keyness_ll', 'krippendorff_alpha', 'cohen_kappa'],
  defaults: DEFAULTS,
  studentOnly: [
    ...COMMON_STUDENT_ONLY,
    'Arhivska građa koja nije digitalizirana ili nije slobodna.',
    'Terenski zapisi.',
    'Korpusi s ograničenom licencom: samo uz studentov pristup i nakon upisa licence u registar.',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Web-korpus nije reprezentativan za "hrvatski jezik".',
    'Navode se verzija korpusa i postupak (lematizacija, filtri); izvedeni skup nosi licencu korpusa.',
  ],
}
