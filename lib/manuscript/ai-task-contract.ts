/**
 * Ugovor zadatka za /api/chat (klijent i server). Klijent šalje VRSTU zadatka i podatke rada,
 * nikad prompt: doktrina, protokoli i slojevi fakulteta žive samo u lib/server/writing-engine.
 * Ovdje su samo tipovi, popis vrsta i granice veličine; nema teksta uputa modelu.
 */

import type { DocumentPart } from '../evidence/document-parts'
import type { RequestedLength } from '../academic/requested-length'
import type { StudentDataV1 } from '../empirical/data/student-data'
import type { DiagramKind } from './diagrams'
import type { AuthorStyle } from '../quality/style/author-style'
import type { AutopilotPlan } from './autopilot'
import type { SourceRepairItem } from './source-repair/contract'
import type { LegacyWorkType, ManuscriptSectionKind, ManuscriptSourceOrigin } from './types'

export const WRITING_TASK_KINDS = [
  'plan',
  'plan_revision',
  'chapter_draft',
  'expand',
  'shorten',
  'improve',
  'review_section',
  'question',
  'mentor',
  'coach',
  'next',
  'citation_check',
  'summary',
  'summary_en',
  'ai_statement',
  'final_review',
  // Podaci za dijagram iz teksta jedne sekcije (lib/manuscript/diagram-suggestion.ts).
  'diagram',
  // Izvori iz registara (korak izvora u autopilotu): prijedlog pojmova teme i probir kandidata modelom (uloga checks).
  'source_concepts',
  'source_screen',
  // Web pretraga modelom (alat web_search providera): prvi put do izvora, registri potvrduju metapodatke.
  'source_web_search',
  // Rukom pisane primjedbe mentora s jedne fotografije (uloga checks, lib/server/writing-engine/mentor-photo.ts).
  'mentor_photo',
  // Popravak rečenica s nalazom provjere citata (lib/manuscript/source-repair): izbor odlomka ili uža tvrdnja.
  'source_repair',
] as const

export type WritingTaskKind = typeof WRITING_TASK_KINDS[number]

/** Vrste zadatka koje rade nad jednom sekcijom i bez nje nemaju smisla. */
export const SECTION_TASK_KINDS: ReadonlySet<WritingTaskKind> = new Set<WritingTaskKind>([
  'chapter_draft', 'expand', 'shorten', 'improve', 'review_section', 'question', 'mentor', 'coach', 'next', 'citation_check', 'summary', 'summary_en', 'diagram', 'source_repair',
])

export interface WritingTask {
  kind: WritingTaskKind
  sectionId?: string
  /** Studentove vlastite riječi (pitanje, želja, promjena plana). Nikad sastavljena uputa. */
  instruction?: string
  /** Označeni tekst iz urednika. */
  selection?: string
  /**
   * Samo chapter_draft: potpoglavlje iz plana poglavlja (1..n) koje se piše u ovom pozivu (pisanje.md §1.2, RP7).
   * Bez polja se piše cijelo poglavlje.
   */
  part?: number
  /** Samo diagram: vrsta koju je student odabrao; bez polja bira model. */
  diagramKind?: DiagramKind
}

export interface SectionSnapshot {
  id: string
  title: string
  kind: ManuscriptSectionKind
  targetWords?: number
  /** Čisti tekst sekcije (documentText). */
  text: string
}

export interface SourceSnapshot {
  /** Potpis javnih metapodataka i sažetka iz pretrage. */
  sourceProof?: string
  id: string
  title: string
  authors?: string
  year?: string
  urlOrDoi?: string
  venue?: string
  type?: string
  /** Sažetak iz registra, skraćen na sourceAbstractChars. */
  abstract?: string
  /** Prva stranica članka iz registra (neobavezno; server prihvaća samo valjan oblik, firstPageOf). */
  firstPage?: string
  origin?: ManuscriptSourceOrigin
  verified: boolean
  /**
   * Potpisana presuda probira (token servera) i, samo za studentov izvor bez "da", studentovo pisano obrazloženje.
   * Server izvor bez valjanog tokena odbija (lib/server/sources/verdict-token.ts); prikazna polja presude se ne šalju.
   */
  screening?: { token: string; override?: string }
}

export interface MetaSnapshot {
  institution?: string
  program?: string
  mentor?: string
  citationStyle?: string
  unitId?: string
  profileId?: string
  researchKind?: 'empirijski' | 'teorijski'
  requestedLength?: RequestedLength
  /** Zbirni rezultati iz studentovih podataka; server ih ponovno provjerava (parseStudentData). Sirovih redaka nema. */
  studentData?: StudentDataV1
  authorStyle?: AuthorStyle
}

export interface ManuscriptSnapshot {
  title: string
  workType: LegacyWorkType
  sections: SectionSnapshot[]
  sources: SourceSnapshot[]
  meta: MetaSnapshot
}

export interface MaterialSnapshot {
  name: string
  text?: string
  warnings?: string[]
}

/** Kandidat iz registra za probir: samo podaci (naslov, godina, sazetak); server ih ogradi kao podatke. */
export interface ScreenCandidateSnapshot {
  id: string
  title: string
  year?: number
  abstract?: string
  /** Temeljno djelo iz koraka temeljnih radova: vremenski prozor kriterija za njega ne vrijedi. */
  foundational?: boolean
  /** Broj citata iz registra (OpenAlex, Crossref): pokazatelj temeljnog rada, nikad dokaz relevantnosti. */
  citedBy?: number
  /** Porijeklo izvora (veže se u potpis presude); bez polja kandidat je iz registra. */
  origin?: ManuscriptSourceOrigin
  /** Sažeti autori (prva tri prezimena + "i sur."/"et al."; lib/manuscript/screen-meta.ts). Ne ulazi u potpis presude. */
  authors?: string
  /** Časopis ili nakladnik. Ne ulazi u potpis presude. */
  venue?: string
  /** Vrsta izvora (SourceType); zatvoren popis. Ne ulazi u potpis presude. */
  type?: string
  /** Kandidat ima DOI (sam DOI se ne šalje). */
  doi?: true
  /** ISO 639-1 jezik rada kad ga registar javlja. */
  language?: string
}

/** Podaci za source_concepts (tema i pitanje) i source_screen (uz to pojmovi teme i kandidati). */
export interface SourceScreenSnapshot {
  topic: string
  researchQuestion?: string
  /** Pojmovi teme po kojima je registar presudio (hrvatski oblici). */
  concepts?: string[]
  candidates?: ScreenCandidateSnapshot[]
  /** Samo source_web_search: jezik rada (ISO 639-1); zadano hrvatski. */
  language?: string
}

export interface EvidenceSnapshot {
  passageProof?: string
  sourceId: string
  pageLabel: string | null
  /** `article`: službeni tekst propisa (server, lib/server/legal-texts); pageLabel je broj članka. Klijent ga ne šalje. */
  pageKind: 'printed' | 'physical' | 'none' | 'article'
  /** Redni broj odlomka u Katedri: samo identitet odlomka, nikad citatni lokator. */
  passage: number
  /** Dio dokumenta iz kojeg je odlomak (lib/evidence/document-parts): zaključak izvora ima prednost, izdvojeno mišljenje nosi oznaku. */
  part?: DocumentPart
  /** Broj točke iz samog teksta ("121" ili "121-122", lib/evidence/points); server ga rabi samo za sudske odluke. */
  points?: string
  /** Samo web stranica: naslov odjeljka kao lokator, ili null kad ga nema; izvor tada nema stranica (lib/evidence/types). */
  webSection?: string | null
  text: string
}

export interface WritingTaskContext {
  manuscript: ManuscriptSnapshot
  /** Plan rada iz autopilota (podaci, ne uputa). */
  plan?: AutopilotPlan | null
  /** Kraj prethodnog poglavlja za nastavak tona (chapter_draft). */
  previousChapter?: { title: string; text: string } | null
  /** Nacrti iz studija koji još nisu u rukopisu, po sectionId (summary, summary_en, final_review). */
  proposed?: Record<string, string>
  /** Tekst poglavlja koji se provjerava (citation_check); uz reviewScope tekst jednog prolaza završnog pregleda. */
  chapterText?: string
  /** Samo citation_check: prijavljene rečenice za drugi pogled (citation-review.ts); chapterText su tada njihovi odlomci. */
  reviewSentences?: string[]
  /** Samo final_review dugog rada: jedan dio teksta ('dio') ili sažete tvrdnje svih poglavlja ('medjusobni'). */
  reviewScope?: 'dio' | 'medjusobni'
  /** Koliko je poglavlja napisano uz asistenta (ai_statement). */
  draftedChapters?: number
  totalChapters?: number
  /** Materijali koje je student izrijekom priložio u urednik. */
  materials?: MaterialSnapshot[]
  /** Odlomci studentovih izvora (lib/evidence). */
  evidence?: EvidenceSnapshot[]
  /** Izvori s pročitanim punim tekstom i kad im odlomci nisu u ovom zahtjevu: oznaka građe je ista u svim koracima. */
  fullTextIds?: string[]
  /**
   * Samo improve: popis determinističkih nalaza za jedan ciljani mehanički popravak (RP7). Podaci, ne uputa:
   * uputu za popravak gradi server; tekst koji se popravlja ide u `selection`.
   */
  fixFindings?: string[]
  /**
   * Samo chapter_draft s potpoglavljem: ciljana revizija (dokazi svugdje, dio B). Prethodni pokušaj ovog potpoglavlja
   * imao je blokirajuće nalaze; model prepisuje samo ovo potpoglavlje. Podaci, ne uputa: uputu gradi server.
   * `previous` je prazan kad potpoglavlje u prethodnom pokušaju nije napisano.
   */
  revision?: { findings: string[]; previous: string }
  /** Samo source_concepts, source_screen i source_web_search: tema, pitanje, pojmovi i kandidati iz registra (podaci, ne uputa). */
  sourceScreen?: SourceScreenSnapshot
  /** Samo source_repair: rečenice s nalazom i oznake ponuđenih odlomaka (podaci, ne uputa). */
  repairItems?: SourceRepairItem[]
  /** Samo mentor_photo: jedna slika, JPEG u base64 (granice u mentor-photo.ts). */
  photo?: { mediaType: 'image/jpeg'; data: string }
}

export interface WritingTaskRequest {
  projectId: string
  task: WritingTask
  context: WritingTaskContext
}

/** Granice ulaza; server odbija veće zahtjeve (413), klijent ih poštuje unaprijed. */
export const WRITING_TASK_LIMITS = {
  instructionChars: 4_000,
  selectionChars: 60_000,
  titleChars: 500,
  sections: 200,
  sectionTitleChars: 300,
  sources: 500,
  sourceFieldChars: 1_000,
  /** Sažetak jednog izvora i zbroj sažetaka svih izvora. */
  sourceAbstractChars: 3_000,
  sourceAbstractsChars: 150_000,
  sourceTypeChars: 40,
  /** Prva stranica članka ("338", "e1234"). */
  sourceFirstPageChars: 20,
  metaFieldChars: 300,
  /** Zbroj teksta svih sekcija rukopisa: i doktorat od oko 100.000 riječi. Modelu ide najviše TASK_INPUT_CAP znakova. */
  manuscriptChars: 750_000,
  /** Zbroj nacrta iz studija. */
  proposedChars: 750_000,
  chapterTextChars: 120_000,
  /** Kraj prethodnog poglavlja; stroj ga koristi do ContextLimits.previousChars (4.200). */
  previousChapterChars: 6_000,
  materials: 10,
  materialsChars: 120_000,
  /**
   * Odlomci punog teksta za jedan zadatak (broj i zbroj znakova). Uz granicu ulaza od 60.000 znakova (odluka vlasnika
   * 2026-12-12) do 700 znakova po odlomku. Zahtjev nosi građu cijelog poglavlja, a svako potpoglavlje iz nje uzima svoju:
   * sa 60 odlomaka na pet potpoglavlja ostajalo ih je dvanaest po dijelu, pa su nalazi planiranih izvora ispadali.
   */
  evidencePassages: 100,
  evidenceChars: 54_000,
  planChars: 40_000,
  studentDataChars: 500_000,
  planChapters: 80,
  /** chapter_draft: najviši redni broj potpoglavlja (isto kao plan.subchapters). */
  parts: 20,
  fixFindings: 20,
  fixFindingChars: 500,
  /** Prethodni tekst potpoglavlja u ciljanoj reviziji. */
  revisionPreviousChars: 40_000,
  /**
   * Probir izvora: kandidati (odabir registra i pricuva), naslov i sazetak po kandidatu, pojmovi teme. Najveci zahtjev
   * (40 x (300 + 500 + 100 + 80) znakova uz id i pojmove; 120 + 120 nije stalo) stane pod TASK_INPUT_CAP u jednom pozivu (budget.test.ts).
   */
  screenCandidates: 40,
  screenTitleChars: 300,
  screenAbstractChars: 500,
  /** Sažeti autori i časopis/nakladnik po kandidatu (probir mora vidjeti autora i izdanje, v. screen-meta.ts). */
  screenAuthorsChars: 100,
  screenVenueChars: 80,
  screenTopicChars: 300,
  screenQuestionChars: 500,
  screenConcepts: 16,
  screenConceptChars: 120,
  /** Potpisana presuda probira uz izvor i studentovo obrazloženje za zadržavanje izvora bez "da". */
  screeningTokenChars: 400,
  overrideChars: 1_000,
} as const
