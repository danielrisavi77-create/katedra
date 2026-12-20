// Uloge dijelova koje bez planiranih izvora ne traže izvor: zaključak (sažima vlastiti rad), metodologija (opisuje vlastiti
// postupak) i rezultati vlastitog istraživanja (nalazi su autorovi, ne tuđi). Pokrivenost građom (evidence-coverage) takvom dijelu
// ne daje presudu "treba_autora" samo zato što plan ne navodi izvore. Ako plan izvore ipak navodi, pokrivenost vrijedi kao i drugdje.
import { sectionRole, type SectionRole } from '../academic/section-roles'

export const OWN_WORK_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['zakljucak', 'metodologija', 'rezultati'])

/** True kad dio po ulozi ne traži izvor i plan mu ga ne navodi. */
export function needsNoSources(title: string, role: string | null | undefined, plannedSourceCount: number): boolean {
  if (plannedSourceCount > 0) return false
  const resolved = (role?.trim() || sectionRole(title)) as SectionRole
  return OWN_WORK_ROLES.has(resolved)
}
