// Specifikacija rada za slučaj usporedbe s obranjenim radom, iz istih ulaza kao u produkciji (specFor u
// lib/server/writing-engine): profil iz Lektina paketa ulazi u specifikaciju, pa opseg, struktura i
// citiranje profila vrijede ispred zadanih vrijednosti struke. Bez profila u paketu ostaje struka.
import type { DisciplineId } from '../../academic/disciplines'
import { DEFAULT_LEVEL } from '../../agents/doctrine'
import { packProfileHintOf, type PackProfile } from '../../agents/pack-profile.server'
import { resolveFacultyOverlay } from '../../server/writing-engine/faculties'
import { resolvePaperSpec, type PaperSpec } from '../../server/writing-engine/paper-spec'
import type { ObranjeniCase } from './case'

/** Ulazi koje produkcija (specForManuscript) ima iz rukopisa, a slučaj ih nema u metapodacima: prosljeđuje ih pozivatelj. */
export interface CaseSpecExtras {
  /** Student je priložio podatke; bez njih (zadano, kao rad bez priloga) vrijedi nacrt bez nalaza. */
  hasData?: boolean
  /** Outline koji student već ima (naslovi s brojem riječi); signal vrste istraživanja i zaseban teorijski dio. */
  outline?: ReadonlyArray<{ title: string; words?: number }> | null
  /** Pojmovi teme iz koraka pojmova. */
  concepts?: readonly string[] | null
}

/** Tekst studija kao u otkrivanju izvora (profil i program): jezik studija ulazi u specifikaciju kao u produkciji. */
export const caseStudyText = (c: Partial<Pick<ObranjeniCase, 'profileId' | 'programme'>>): string => `${c.profileId ?? ''} ${c.programme ?? ''}`.trim()

export function caseSpec(c: Pick<ObranjeniCase, 'discipline' | 'workType' | 'topic' | 'citationStyle'> & Partial<Pick<ObranjeniCase, 'title' | 'researchQuestion' | 'profileId' | 'programme' | 'wordCount'>>, profile?: PackProfile | null, extras: CaseSpecExtras = {}): PaperSpec {
  const overlay = resolveFacultyOverlay({ unitId: profile?.unitId ?? '' })
  return resolvePaperSpec({
    profile: profile ? packProfileHintOf(profile) : null,
    discipline: c.discipline as DisciplineId,
    workType: c.workType,
    topic: c.topic,
    // Naslov i pitanje slučaja su signali vrste istraživanja (teorijski ili empirijski), kao tema.
    title: c.title ?? null,
    researchQuestion: c.researchQuestion ?? null,
    hasData: extras.hasData ?? false,
    studyText: caseStudyText(c) || null,
    outline: extras.outline ?? null,
    concepts: extras.concepts ?? null,
    level: DEFAULT_LEVEL[c.workType],
    metaCitation: c.citationStyle || overlay?.citation,
    overlayStructure: overlay?.structure?.[c.workType],
    requestedWords: c.wordCount ?? null,
    overlayWords: overlay?.wordRange?.[c.workType] ?? null,
    overlayMinSources: overlay?.minSources?.[c.workType] ?? null,
  })
}
