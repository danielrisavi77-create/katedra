import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, DEFAULTS } from './common'

/**
 * Umjetnost i dizajn, odjeljak 4.7. Rad je uglavnom vlastito djelo i dokumentacija procesa, izvan opsega
 * modula. D3 nad metapodacima javnih zbirki moguć je tek kad je licenca zbirke upisana u registar; do tada
 * adapter ne nudi nijedan izvor.
 */
export const UMJETNOST: EmpiricalAdapter = {
  discipline: 'umjetnost',
  designs: ['D3'],
  sources: [],
  methods: ['frequencies', 'contingency_table'],
  defaults: DEFAULTS,
  studentOnly: [
    'Vlastito djelo i dokumentacija procesa.',
    'Slike i zbirke: samo s licencom stavke provjerenom u registru.',
  ],
  honesty: [...COMMON_HONESTY],
}
