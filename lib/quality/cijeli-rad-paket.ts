// Radovi za provjeru cijelog rada, iz paketa pravila: svaki profil puta svaka vrsta rada koju pokriva, i ustanova bez
// profila za tu vrstu (opća pravila).
import { readFileSync } from 'node:fs'

import type { LegacyWorkType } from '../manuscript/types'

export const PACK_TEXT = readFileSync('public/katedra-pack.json', 'utf8')
const PACK = JSON.parse(PACK_TEXT) as { units: Array<{ id: string }>; profiles: Array<{ id: string; unitId: string; citation?: string; workTypes?: string[] }> }
const TYPES: Readonly<Record<string, LegacyWorkType>> = { seminar: 's', final: 'z', graduate: 'd', specialist: 'p', doctoral: 'r' }

export interface PackWork { workType: LegacyWorkType; unitId: string; profileId?: string; citation?: string }

export function packWorks(): PackWork[] {
  const works: PackWork[] = PACK.profiles.flatMap((profile) => (profile.workTypes ?? []).filter((type) => TYPES[type])
    .map((type) => ({ workType: TYPES[type], unitId: profile.unitId, profileId: profile.id, citation: profile.citation })))
  const covered = new Set(works.map((work) => `${work.unitId}/${work.workType}`))
  for (const unit of PACK.units) for (const workType of Object.values(TYPES)) if (!covered.has(`${unit.id}/${workType}`)) works.push({ workType, unitId: unit.id })
  return works
}

/** Po jedan rad za svaku vrstu rada i svaki citatni stil iz paketa. */
export function representativeWorks(): PackWork[] {
  const seen = new Set<string>()
  return packWorks().filter((work) => {
    const key = `${work.workType}/${work.citation ?? (work.profileId ? 'bez stila' : 'bez profila')}`
    return seen.has(key) ? false : Boolean(seen.add(key))
  })
}
