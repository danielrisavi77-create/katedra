// Što se od rada očekuje po vrsti rada, za prikaz studentu i pregled cijelog rada. Bez ovisnosti o doktrini, pa ga smije uvesti i
// preglednik (bundle-guard.test.ts); podudarnost s registrom razina (level-registry.ts, katedra-pkg razina.json) čuva test.
//
// Razlika prema registru: razina.json ima jednu razinu "poslijediplomski" za specijalistički i doktorski rad, s izvornim doprinosom.
// Zakon ih razlikuje (Zakon o visokom obrazovanju i znanstvenoj djelatnosti, NN 119/22): specijalistički studij osposobljava za poslove koji
// traže visoka specijalistička znanja (čl. 61. st. 2.), doktorski za samostalan znanstveni ili umjetnički rad (čl. 62. st. 2.). Zato
// specijalistički ima vlastiti doprinos. Pravilo fakulteta i mentora uvijek ima prednost.
import type { LegacyWorkType } from '../manuscript/types'

export const SPECIALIST_CONTRIBUTION = 'primjena visokih specijalističkih znanja na stvaran problem struke: vlastita analiza slučaja, prakse ili podataka i obrazložena preporuka za postupanje; izvoran znanstveni doprinos nije uvjet'

export interface WorkTypeExpectation {
  /** "seminarski rad" u nominativu. */
  label: string
  /** Očekivani doprinos rada. */
  contribution: string
  /** Udio teorije prema registru razina (teorija naspram analize). */
  theoryShare: number
}

export const WORK_TYPE_EXPECTATIONS: Readonly<Record<LegacyWorkType, WorkTypeExpectation>> = {
  s: { label: 'seminarski rad', contribution: 'točna sinteza literature + vlastiti primjer ili usporedba; vlastiti izračun nije očekivan', theoryShare: 0.65 },
  z: { label: 'završni rad', contribution: 'vlastita analiza slučaja ili podataka; barem jedan vlastiti prikaz s izvorom „autorov izračun prema…”', theoryShare: 0.5 },
  d: { label: 'diplomski rad', contribution: 'obranjiva teza + vlastita analiza + rasprava koja nalaz sudara s literaturom', theoryShare: 0.35 },
  p: { label: 'specijalistički rad', contribution: SPECIALIST_CONTRIBUTION, theoryShare: 0.3 },
  r: { label: 'doktorski rad', contribution: 'izvoran doprinos: novi podatak, novi odnos ili nova interpretacija koja se dade osporiti', theoryShare: 0.3 },
}
