import { DISCIPLINE_IDS, type DisciplineId } from '../../academic/disciplines'
import { EMPIRICAL_DESIGNS, STAT_METHODS, type EmpiricalAdapter } from '../types'
import { rowIsVerified, SOURCE_REGISTER, type SourceRegister } from '../source-policy'
import { DRUSTVENE } from './drustvene'
import { EKONOMIJA } from './ekonomija'
import { HUMANISTIKA } from './humanistika'
import { MEDICINA } from './medicina'
import { PRAVO } from './pravo'
import { PRIRODNE } from './prirodne'
import { TEHNIKA } from './tehnika'
import { UMJETNOST } from './umjetnost'

/**
 * Adapteri struka (WP-A1). Adapter je podatak: jedan cjevovod za sve struke, struka bira dizajne,
 * izvore iz registra i metode. Ništa od ovoga još nije spojeno na autopilot.
 */
export const EMPIRICAL_ADAPTERS: Readonly<Record<DisciplineId, EmpiricalAdapter>> = {
  drustvene: DRUSTVENE,
  ekonomija: EKONOMIJA,
  pravo: PRAVO,
  medicina: MEDICINA,
  tehnika: TEHNIKA,
  humanistika: HUMANISTIKA,
  prirodne: PRIRODNE,
  umjetnost: UMJETNOST,
}

export function adapterFor(discipline: DisciplineId): EmpiricalAdapter {
  return EMPIRICAL_ADAPTERS[discipline]
}

/**
 * Invarijante adaptera prema registru: struka se poklapa s ključem, svaki izvor ima redak dopuštenja
 * u registru, svaki dizajn je u opsegu, svaka metoda postoji u jezgri, bez duplikata. Prazan popis
 * znači valjano.
 */
export function validateAdapter(adapter: EmpiricalAdapter, register: SourceRegister = SOURCE_REGISTER): string[] {
  const errors: string[] = []
  const d = adapter.discipline
  if (!(DISCIPLINE_IDS as string[]).includes(d)) errors.push(`${d}: nepoznata struka`)
  if (!adapter.designs.length) errors.push(`${d}: adapter bez dizajna`)
  // Samo redak dopuštenja s provjerenim uvjetima; zabrane i nepotpuni redci se ne računaju.
  const registered = new Set<string>(register.rows.filter(rowIsVerified).map((row) => row.id))
  for (const source of adapter.sources) {
    if (!registered.has(source)) errors.push(`${d}: izvor "${source}" nije u registru politika izvora`)
  }
  for (const design of adapter.designs) {
    const spec = (EMPIRICAL_DESIGNS as Record<string, { inScope: boolean } | undefined>)[design]
    if (!spec) errors.push(`${d}: nepoznat dizajn "${design}"`)
    else if (!spec.inScope) errors.push(`${d}: dizajn "${design}" nije u opsegu modula`)
  }
  for (const method of adapter.methods) {
    if (!Object.prototype.hasOwnProperty.call(STAT_METHODS, method)) errors.push(`${d}: nepoznata metoda "${method}"`)
  }
  for (const [name, list] of [['dizajn', adapter.designs], ['izvor', adapter.sources], ['metoda', adapter.methods]] as const) {
    if (new Set<string>(list).size !== list.length) errors.push(`${d}: dvostruki ${name}`)
  }
  if (!(adapter.defaults.alpha > 0 && adapter.defaults.alpha < 1)) errors.push(`${d}: alfa izvan (0, 1)`)
  if (!adapter.studentOnly.length) errors.push(`${d}: nedostaje popis "samo student"`)
  if (!adapter.honesty.length) errors.push(`${d}: nedostaju pravila iskrenosti`)
  return errors
}
