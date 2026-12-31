import type { ResearchDesign } from '../no-data'
import type { StudyBranch } from '../discipline-rules'
import type { ProfileWriting } from '../../../academic/profile-hint'
// Specifikacija rada: deterministički izračun strukture, opsega, citiranja, minimuma izvora i
// plana istraživanja iz profila (Lekta), struke i vrste rada. Model piše unutar specifikacije,
// ne izmišlja je. Informativno: formu dokumenta provjerava samo Lekta.
import type { DisciplineId } from '../../../academic/disciplines'
import type { SectionRole } from '../../../academic/section-roles'
import type { DoctrineLevel } from '../../../agents/doctrine'
import type { LegacyWorkType } from '../../../manuscript/types'

/**
 * Podrijetlo vrijednosti: što je potvrđeno profilom, što je iz struke, što je zadano. `fakultet:profil` je opseg
 * koji profil fakulteta navodi samo tekstom (napomene), ne strukturiranim poljem.
 */
export type Provenance = 'profil:verified' | 'profil:partial' | 'fakultet:profil' | 'fakultet:nacrt' | 'fakultet:sloj' | 'student' | 'struka' | 'zadano'

/** Dijelovi koji nisu poglavlja teksta (nemaju riječi), ali ih profil može tražiti; `sazetak_strani` je sažetak na jeziku studija (ima riječi, izvan ukupnog opsega). */
export type FrontRole = 'izjava' | 'sadrzaj' | 'kljucne_rijeci' | 'pomocni' | 'sazetak_strani'
export type PaperSectionRole = SectionRole | FrontRole

export interface PaperSpecSection {
  title: string
  role: PaperSectionRole
  required: boolean
  /** Odakle dio dolazi: obvezni dio profila, sloj fakulteta (praksa ustanove) ili kanonska struktura struke. */
  source: 'profil' | 'sloj' | 'struka'
  wordTarget: number
  wordMin: number
  wordMax: number
  /** Ključ protokola dijela (writing-brief). */
  protocol: string
  /** Sažetak i Summary ne ulaze u ukupni opseg riječi (profili broje tijelo rada). */
  outsideTotal: boolean
}

export type SourceRole = 'primarni' | 'recenzirani' | 'knjige' | 'podaci'

export interface ResearchSource {
  order: number
  name: string
  role: SourceRole
  access: 'otvoreno' | 'institucijski'
  note: string
  /** Preprint ili radni materijal: nije recenzirano i ne ulazi u kvotu recenziranih izvora. */
  preprint?: boolean
}

export interface SourceMix {
  /** Postoci, zbroj 100. */
  primary: number
  peerReviewed: number
  books: number
  other: number
}

/**
 * Metodološki dio rada (metodologija.md): empirijski rad dobiva poglavlje s osam odjeljaka, teorijski
 * odjeljak o pristupu i građi unutar Uvoda. Planira se u planu (mod 1), ne pri pisanju.
 */
export interface PaperMethod {
  kind: 'empirijski' | 'teorijski'
  title: string
  /** `poglavlje`: zaseban dio specifikacije; `uvod`: odjeljak unutar Uvoda; `profil`: struktura profila odlučuje gdje. */
  placement: 'poglavlje' | 'uvod' | 'profil'
  sections: ReadonlyArray<{ title: string; answers: string }>
  /** Zašto je rad te vrste (research-kind.ts); nedostaje u specifikacijama izrađenim prije te odluke. */
  basis?: string
  /** Građa istraživanja: ispitanici (anketa, intervju) ili korpus (analiza sadržaja, tisak); odjeljci i protokol se razlikuju. */
  design?: ResearchDesign
  /** Ostale vrste rada koje upute dopuštaju, a traže građu koju ima samo student (prikaz slučaja). */
  alternatives?: string
}

export interface PaperSpec {
  version: 1
  discipline: DisciplineId
  /** Podstruka s vlastitim pravilima (psihologija); nedostaje kad je nema. */
  branch?: StudyBranch
  workType: LegacyWorkType
  level: DoctrineLevel
  sections: PaperSpecSection[]
  /** Metodologija ili pristup i građa; nedostaje samo u specifikacijama izrađenim prije RP4. */
  method?: PaperMethod
  totalWords: { min: number; max: number; target: number; basis: string; /** Traženi opseg izlazi iz pravila profila. */ conflict?: string }
  /** Tema kad kaže više od naslova (razdoblje, građa, područje); plan je ne smije suziti ni ispustiti. */
  topicScope?: string
  citation: { key: string; known: boolean; confirmed: boolean }
  minSources: { total: number; books: number | null; mixCounts: { primary: number; peerReviewed: number; books: number; other: number } }
  /** Oblik sažetka iz napomena Lektina profila; nedostaje kad ga profil ne propisuje. */
  abstract?: { singleParagraph: boolean; keywords: boolean }
  /** Napomene Lektina profila (manualChecks) koje se tiču teksta rada, doslovno; oblikovanje dokumenta ostaje Lekti. */
  profileNotes?: string[]
  sourceMix: SourceMix
  /** Napomena uz omjer vrsta izvora kad struka (lingvistika) drukčije shvaća primarnu građu. */
  sourceMixNote?: string
  /** Pravila za pisanje iz Lektinog profila (katedra-pack `writing`); null kad ih profil ne navodi. */
  writing?: ProfileWriting | null
  /** Pravila za pisanje iz nepotpisanih nacrta Lekte (sloj `draft`); null kad ih nema. */
  writingDraft?: ProfileWriting | null
  researchPlan: {
    databases: ResearchSource[]
    keywords: string[]
    queries: { hr: string[]; en: string[]; /** Upiti na jeziku studija (rječnik pojmova), kad studij traži strani jezik. */ study?: Array<{ language: string; queries: string[] }> }
    inclusion: string[]
    exclusion: string[]
  }
  provenance: {
    structure: Provenance
    requiredParts: Provenance
    totalWords: Provenance
    sectionWords: Provenance
    citation: Provenance
    minSources: Provenance
    sourceMix: Provenance
    researchPlan: Provenance
  }
}
