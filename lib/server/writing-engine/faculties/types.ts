// Sloj fakulteta: kućna pravila pisanja koja dolaze povrh profila (Lekta) i struke.
// Samo sadržaj i proces pisanja. Formu dokumenta (margine, font, stilovi, polja) provjerava
// isključivo Lekta, pa sloj takva pravila ne nosi. Server-only: vidi bundle-guard.test.ts.
import type { SectionRole } from '../../../academic/section-roles'
import type { LegacyWorkType } from '../../../manuscript/types'

export interface FacultyOverlay {
  /** Stabilan ključ sloja, npr. "fpzg". */
  id: string
  /** Lektin unitId (katedra-pack.json `units`/`profiles[].unitId`). */
  unitId: string
  /** Ako je zadano, sloj vrijedi samo za ove Lektine profile; inače za cijelu jedinicu. */
  profileIds?: readonly string[]
  label: string
  /** Odakle su pravila (dokument, obranjeni rad) i koliko su potvrđena. Ide u prompt. */
  source: string
  /** Ključ iz CITATION_DIALECTS; vrijedi tek kad profil i rukopis šute. */
  citation?: string
  /** Kućni stil teksta: rečenica, interpunkcija, pozivi na prikaze, citiranje u tekstu. */
  houseStyle?: readonly string[]
  /**
   * Pravila proze specifična za ustanovu (registar, šablone koje se ne pišu, pravni izvori,
   * neprihvatljivi izvori). Idu samo u brief pisanja, uz opću doktrinu (writing-doctrine.ts).
   */
  writingRules?: readonly string[]
  /** Redoslijed dijelova rada po vrsti rada (za plan). */
  structure?: Partial<Record<LegacyWorkType, readonly string[]>>
  /** Opseg tijela rada u riječima po vrsti rada, kad ga ustanova navodi; vrijedi tek kad profil opseg ne navodi. */
  wordRange?: Partial<Record<LegacyWorkType, { min: number; max: number }>>
  /** Najmanji broj izvora po vrsti rada, kad ga ustanova navodi; vrijedi tek kad ga profil ne navodi. */
  minSources?: Partial<Record<LegacyWorkType, number>>
  /** Napomene uz strukturu i opseg (za plan i završni pregled). */
  structureNotes?: readonly string[]
  /** Napomene koje ovise o tome ima li rad priloženih podataka (središnji prekidač: no-data.ts). */
  dataNotes?: { withData: readonly string[]; withoutData: readonly string[] }
  /** Zamjena protokola dijela rada; ima prednost pred protokolom struke. */
  sectionProtocol?: Partial<Record<SectionRole, string>>
  /** Što mentori na ovoj jedinici redovito traže (za recenziju i završni pregled). */
  mentorExpectations?: readonly string[]
}
