import type { EmpiricalAdapter } from '../types'
import { COMMON_HONESTY, DEFAULTS } from './common'

/** Medicina i zdravstvo (sestrinstvo, fizioterapija, farmacija), odjeljak 4.4. */
export const MEDICINA: EmpiricalAdapter = {
  discipline: 'medicina',
  designs: ['D5', 'D2'],
  // HZJZ nije provjeren; Europe PMC nema provjerenu adresu uvjeta u odjeljku 15.
  sources: ['pubmed', 'who', 'eurostat'],
  methods: ['descriptives', 'frequencies', 'rate_index', 'effect_size', 'dersimonian_laird', 'heterogeneity_i2', 'welch_t', 'mann_whitney'],
  defaults: DEFAULTS,
  studentOnly: [
    'Podaci pacijenata, klinički i laboratorijski podaci, bolnička dokumentacija: Katedra ih ne prima ni kao upload (posebna kategorija, odluka 14.8).',
    'Sve što traži etičko povjerenstvo.',
    'Procjena rizika pristranosti uključenih studija (uz obrazac).',
  ],
  honesty: [
    ...COMMON_HONESTY,
    'Metaanaliza samo kad su ishodi usporedivi; heterogenost se izvještava.',
    'Bez registriranog protokola rad je "pregled s metaanalizom", ne "sustavni pregled po PROSPERO-u".',
  ],
}
