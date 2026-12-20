import type { LegacyWorkType } from './types'

const BASE: ReadonlyArray<readonly [LegacyWorkType, string]> = [['s', 'Seminarski'], ['z', 'Završni'], ['d', 'Diplomski']]
const POSTGRAD: ReadonlyArray<readonly [LegacyWorkType, string]> = [['p', 'Specijalistički'], ['r', 'Doktorski']]

/**
 * Vrste rada koje se nude pri izboru. Specijalistički i doktorski rad pojavljuju se tek kad vlasnik
 * uključi NEXT_PUBLIC_KATEDRA_POSTGRAD_WORK_TYPES=true, nakon što su Lekta migracije 0216 i 0217
 * primijenjene (bez 0217 baza odbija spremanje projekta vrste p ili r).
 */
export function selectableWorkTypes(flag: string | undefined = process.env.NEXT_PUBLIC_KATEDRA_POSTGRAD_WORK_TYPES): ReadonlyArray<readonly [LegacyWorkType, string]> {
  return flag === 'true' ? [...BASE, ...POSTGRAD] : BASE
}
