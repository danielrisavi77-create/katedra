// Porijeklo izvora i oznake koje vide i student (sučelje) i model (uputa na serveru): isti tekst
// na oba mjesta, da sučelje ne tvrdi više od upute. Bez uputa modelu (to je samo vokabular oznaka).
import type { ManuscriptSourceV1 } from './types'

export type SourceProvenance = 'registry' | 'web' | 'catalog' | 'student'

export const PROVENANCE_LABEL: Readonly<Record<SourceProvenance, string>> = {
  registry: 'pronađeno u registru (metapodaci provjereni)',
  web: 'pronađeno web pretragom (metapodaci nisu potvrđeni u registru)',
  catalog: 'propis iz Katedrina kataloga (naziv i glasilo provjereni)',
  student: 'student priložio',
}
export const FULL_TEXT_LABEL = 'puni tekst pročitan'
export const METADATA_ONLY = 'samo metapodaci: ne pripisuj tvrdnje'
/**
 * Jedan rječnik stanja građe u planu, pisanju i provjeri citata (test engina 2026-12-20: isti izvor je u planu bio
 * "samo metapodaci", u poglavlju "puni tekst pročitan", a u provjeri citata "bez građe"): tri stanja prema podacima
 * izvora (sourceEvidenceLevel), ne prema tome što je stalo u proračun upute. Izvor koji ima sažetak, a izvadak nije
 * prikazan, nosi ovu oznaku umjesto "samo metapodaci".
 */
export const ABSTRACT_NOT_SHOWN = 'sažetak postoji, ovdje nije prikazan: ne pripisuj tvrdnje'
/** Puni tekst je pročitan, a odlomci izvora nisu uz ovaj zadatak: ni ovdje izvor nije "samo metapodaci" (test engina 2026-12-22, sestrinstvo). */
export const PASSAGES_NOT_SHOWN = 'puni tekst pročitan, odlomci ovdje nisu prikazani: ne pripisuj tvrdnje'
export const NOT_IN_LIST = 'nije na popisu izvora rada'

/**
 * Id-ovi koje daje otkrivanje izvora (SourceCandidate.id). Porijeklo "registry" vrijedi samo uz
 * takav id: klijentov zapis bez njega ostaje studentov, pa oznaka ne može tvrditi više nego što zna.
 */
const REGISTRY_ID = /^(doi|openalex|crossref|semanticscholar|pubmed|europepmc|core|doaj|hrcak|eurlex|narodne-novine|data-link):\S/

/** Web pogodak koji nijedan registar nije potvrdio (lib/server/sources/web-resolve.ts): id `web:<domena>:<sazetak>`. */
const WEB_ID = /^web:\S/

/** Propis iz kataloga akata (lib/server/sources/legal-catalog.ts, `legal:ZR`): nije ga priložio student (test engina 2026-12-22). */
const CATALOG_ID = /^legal:\S/

export function sourceProvenance(source: Pick<ManuscriptSourceV1, 'id' | 'origin'>): SourceProvenance {
  if (source.origin !== 'registry') return 'student'
  if (CATALOG_ID.test(source.id)) return 'catalog'
  return REGISTRY_ID.test(source.id) ? 'registry' : WEB_ID.test(source.id) ? 'web' : 'student'
}
