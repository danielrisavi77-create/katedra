import type { EmpiricalAdapter } from '../types'

/** Zadane postavke za sve struke: Welch umjesto Studentova t-testa, dvostrani test, alfa 0,05 (nacela.md §6). */
export const DEFAULTS: EmpiricalAdapter['defaults'] = { alpha: 0.05, twoSided: true, tTest: 'welch_t' }

/** Pravila iskrenosti koja vrijede za svaku struku (odjeljak 1). */
export const COMMON_HONESTY: readonly string[] = [
  'Ništa se ne izmišlja: što se ne može dobiti piše se kao "nije dostupno", nikad kao procjena.',
  'Svaka brojka u tekstu ima redak u knjizi izračuna; statistiku računa kod, nikad model.',
  'Korelacija nije uzrok; korelacijski dizajn ne tvrdi uzročnost.',
  'Prigodni uzorak se ne predstavlja kao slučajan.',
]

/** Što nikad ne radi Katedra ni u jednoj struci (odjeljak 12). */
export const COMMON_STUDENT_ONLY: readonly string[] = [
  'Vlastite ankete, intervjui i fokus grupe: Katedra dizajnira instrument i analizira odgovore koje student donese, nikad ne generira odgovore ni ispitanike.',
]
