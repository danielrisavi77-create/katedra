// Specifikacija rada za slučaj usporedbe s obranjenim radom, iz istih ulaza kao u produkciji (specFor u
// lib/server/writing-engine): profil iz Lektina paketa ulazi u specifikaciju, pa opseg, struktura i
// citiranje profila vrijede ispred zadanih vrijednosti struke. Bez profila u paketu ostaje struka.
import type { DisciplineId } from '../../academic/disciplines'
import { DEFAULT_LEVEL } from '../../agents/doctrine'
import { packProfileHintOf, type PackProfile } from '../../agents/pack-profile.server'
import { resolveFacultyOverlay } from '../../server/writing-engine/faculties'
import { resolvePaperSpec, type PaperSpec } from '../../server/writing-engine/paper-spec'
import type { ObranjeniCase } from './case'

export function caseSpec(c: Pick<ObranjeniCase, 'discipline' | 'workType' | 'topic' | 'citationStyle'> & Partial<Pick<ObranjeniCase, 'title' | 'researchQuestion'>>, profile?: PackProfile | null): PaperSpec {
  const overlay = resolveFacultyOverlay({ unitId: profile?.unitId ?? '' })
  return resolvePaperSpec({
    profile: profile ? packProfileHintOf(profile) : null,
    discipline: c.discipline as DisciplineId,
    workType: c.workType,
    topic: c.topic,
    // Naslov i pitanje slučaja su signali vrste istraživanja (teorijski ili empirijski), kao tema.
    title: c.title ?? null,
    researchQuestion: c.researchQuestion ?? null,
    level: DEFAULT_LEVEL[c.workType],
    metaCitation: c.citationStyle || overlay?.citation,
    overlayStructure: overlay?.structure?.[c.workType],
    overlayWords: overlay?.wordRange?.[c.workType] ?? null,
    overlayMinSources: overlay?.minSources?.[c.workType] ?? null,
  })
}
