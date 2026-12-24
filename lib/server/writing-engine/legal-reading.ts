// Pravni dogmatski rad: propisi i presude su građa koju student ČITA (kao literaturu), ne podaci koje prikuplja. Uvjet
// "NACRT BEZ PODATAKA" (no-data.ts) zato za njega ne vrijedi: analiza sudske prakse inače postaje nacrt čitanja s
// mjestima [PODATAK: ...] umjesto analize (test engina 2026-12-20, poglavlje "Analiza sudske prakse"). Empirijski pravni
// rad (anketa, intervju, statistika predmeta) i dalje je nacrt dok nema podataka.
// Server-only: vidi bundle-guard.test.ts.
import type { DisciplineId } from '../../academic/disciplines'
import { MARKERS } from '../../academic/markers'
import type { SectionRole } from '../../academic/section-roles'

const fold = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()

/**
 * Vlastito prikupljanje u pravnoj temi. Namjerno bez "podaci" i "ispitanik": u zaštiti osobnih podataka to su pravni
 * pojmovi (ispitanik je osoba čiji se podaci obrađuju), pa opći signali (research-kind.ts) ovdje lažno okidaju.
 */
const OWN_COLLECTION = /\b(?:anket|upitnik|intervju|interview|survey|questionnaire|fokus\w*\s+grup|eksperiment|statistick\w*\s+(?:analiz|obrad)|empirijsk|kvantitativn|analiz\w*\s+sadrzaj)/

export interface LegalReadingInput {
  discipline: DisciplineId
  /** Student je priložio skup podataka (hasStudentData). */
  hasData: boolean
  /** Vrsta istraživanja koju je student potvrdio (meta.researchKind); ima prednost pred temom. */
  research?: 'empirijski' | 'teorijski' | null
  /** Naslov, tema i istraživačko pitanje. */
  texts: ReadonlyArray<string | null | undefined>
}

/** Rad iz prava bez vlastitog prikupljanja podataka: građa su propisi, presude i doktrina. */
export function isLegalReading(input: LegalReadingInput): boolean {
  if (input.discipline !== 'pravo' || input.hasData || input.research === 'empirijski') return false
  if (input.research === 'teorijski') return true
  return !OWN_COLLECTION.test(fold(input.texts.filter(Boolean).join(' \n ')))
}

/**
 * Teorijski rad prema specifikaciji, uz iznimku: specifikacija svaki rad iz prava vodi kao teorijski, a pravna tema s
 * vlastitom anketom ili intervjuima nije ni čitanje građe (`legal` je false) ni teorijski rad, nego nacrt dok nema podataka.
 */
export function isTheoreticalWork(input: { kind: 'empirijski' | 'teorijski' | null | undefined; discipline: DisciplineId; legal: boolean }): boolean {
  return input.kind === 'teorijski' && (input.discipline !== 'pravo' || input.legal)
}

/** Što je građa pravnog rada i što se piše kad presude nema u građi; isto u planu, poglavlju i protokolu dijela. */
export const LEGAL_MATERIAL_RULE = `Propisi, presude i odluke su građa koja se čita i tumači, kao i literatura; nisu podaci koje student prikuplja, pa se za njih ne piše oznaka za podatke ni uvjetan ishod čitanja. Presuda se analizira iz građe: iz vlastita teksta ili onako kako je prikazuje izvor s popisa (tada je navod preko tog izvora, "prema"). Starija odluka iz druge ruke nije dokaz današnje prakse: navedi godinu i ako građa noviju ne donosi, reci da je treba provjeriti. Sud, broj i datum odluke navode se samo kad ih građa sadrži; odluka kojoj sadržaj nije u građi ne opisuje se po sjećanju, a tvrdnja koja je treba nosi ${MARKERS.needsSource}.`

/** Protokoli dijelova koji bi u empirijskom radu nosili nalaze s brojkom. */
export const LEGAL_PROTOCOL: Partial<Record<SectionRole, string>> = {
  analiza: `Pravna analiza po mjerilima, ne po odlukama redom: za svako mjerilo pravno pravilo (propis, članak), kako ga primjenjuje sudska praksa (činjenice, pitanje, stajalište suda, obrazloženje), gdje se odluke razilaze i što to znači za tezu. ${LEGAL_MATERIAL_RULE}`,
  rezultati: `Ishod pravne analize: do kojih mjerila i stajališta dovodi tumačenje propisa i prakse, svako s uporištem u građi. ${LEGAL_MATERIAL_RULE}`,
  rasprava: 'Kritička ocjena: stajalište prakse i doktrine, najjače suprotno tumačenje i odgovor na njega iz propisa ili obrazloženja odluke, posljedica za primjenu prava i prijedlog de lege ferenda kad ga građa nosi. Rasprava ne zaključuje.',
}

/** Redak plana umjesto NACRT BEZ PODATAKA. */
export const LEGAL_PLAN_LINE = `GRAĐA PRAVNOG RADA: ${LEGAL_MATERIAL_RULE} Poglavlje o sudskoj praksi planiraj kao analizu po mjerilima nad odlukama koje izvori s popisa već prikazuju, s tim izvorima kao nosačima, a ne kao nacrt budućeg čitanja; odluke koje još treba pribaviti u cijelosti (VSRH, Ustavni sud, HUDOC, Sud EU) navedi u "additionalSources" s oznakom [D]. Zaključak odgovara na istraživačko pitanje na temelju propisa, prakse i doktrine.`

/** Redak upute poglavlja umjesto NO_DATA_CHAPTER_LINE. */
export const LEGAL_CHAPTER_LINE = `GRAĐA PRAVNOG RADA: ${LEGAL_MATERIAL_RULE} Ako plan za ovaj dio odluke opisuje kao građu koju tek treba pribaviti, analiziraj ih u onoj mjeri u kojoj ih prikazuju izvori s popisa i ne piši najavu budućeg čitanja.`

const LEGAL_CHAPTER_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['analiza', 'rezultati', 'rasprava', 'zakljucak'])

/**
 * Retci poglavlja pravnog rada. Prednost u uputama: podaci studenta, pravni rad (ovdje), teorijski rad (THEORETICAL_* u
 * no-data.ts), nacrt bez podataka. Pravni rad je u specifikaciji i teorijski, ali presude traže određenija pravila.
 */
export function legalChapterLines(role: SectionRole): string[] {
  return LEGAL_CHAPTER_ROLES.has(role) ? [LEGAL_CHAPTER_LINE] : []
}

const ROLE_CONTENT: Partial<Record<SectionRole, string>> = {
  analiza: 'Analiza propisa i sudske prakse po mjerilima važnima za tezu, s uporištem u građi.',
  rezultati: 'Mjerila i stajališta do kojih dovodi tumačenje propisa i prakse.',
  rasprava: 'Kritička ocjena prakse i doktrine, najjače suprotno tumačenje i posljedica za primjenu prava.',
}

export function legalRoleContent(role: SectionRole, content: string): string {
  return ROLE_CONTENT[role] ?? content
}
