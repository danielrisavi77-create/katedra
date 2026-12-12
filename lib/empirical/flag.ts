/**
 * Zastavica empirijskog modula (docs/product/EMPIRIJSKI_MODUL.md). Zadano isključeno: modul se uključuje
 * samo izričitom vrijednošću "true" i zasebnom odlukom o puštanju. Bilo koja druga vrijednost ("1", "TRUE",
 * prazno) znači isključeno, isti obrazac kao KATEDRA_MANUSCRIPT_SYNC_ENABLED.
 */

export type EmpiricalEnv = Record<string, string | undefined>

export function empiricalModuleEnabled(env: EmpiricalEnv = process.env): boolean {
  return env.KATEDRA_EMPIRICAL_MODULE === 'true'
}
