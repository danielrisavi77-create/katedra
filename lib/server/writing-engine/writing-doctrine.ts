// Doktrina pisanja proze: ono što model mora znati prije prve rečenice nacrta, proširenja ili
// poboljšanja. Ide u brief (korisnička poruka), ne u system prompt: system je dio identiteta
// naplaćenog koraka (autopilot-run.ts). Server-only; vidi bundle-guard.test.ts.
//
// Izvor je katedra-pkg (f01e234), prenesen bez novih pravila:
// - pisanje.md §3 (ton, prazne fraze i šavovi, bez popisa u tekstu) i §3.0a (tablica konstrukcija);
// - stil_pipeline.md korak 1 (katalog tikova iz check_ai_style.py FRAZE);
// - check_ai_style.py ograde_na_1000_max 4.0 i savjet uz nju, zamke.md kvar 169;
// - stil_autora.md (apozicija među crticama, ograde koje autori brišu);
// - intake.md §0.7b (četiri oznake, bez ad hoc napomena u prozi);
// - razina.md (provjera: pojam definiran suprotno razini).
// Crtice prema glas_fpzg.md §7 (odluka vlasnika) su u lib/language/prompt-line.ts; navodnici
// ostaju ravni (odluka vlasnika, suprotno paketu). Pravila specifična za ustanovu dolaze iz
// sloja fakulteta (FacultyOverlay.writingRules, npr. glas_fpzg.md §1, §3, §5 i §6 za FPZG).
import { MARKERS } from '../../academic/markers'
import type { FacultyOverlay } from './faculties/types'

export const WRITING_DOCTRINE_HEADER = 'DOKTRINA PISANJA:'

const MARKER_LIST = [MARKERS.needsSource, MARKERS.checkPage, MARKERS.checkArticle, MARKERS.checkGazette].join(', ')

export const WRITING_DOCTRINE_LINES: readonly string[] = [
  'Analitički ton, treće lice, precizni pojmovi; povezani odlomci, bez popisa s grafičkim oznakama.',
  'Bez praznih fraza ("kroz povijest", "u današnje vrijeme", "neupitno je da"), šavova "Nadalje", "Osim toga", "Također" i tikova "Riječ je o", "Time se", "Iz toga proizlazi"; vezu nosi pravi veznik.',
  'Bez ograda "doduše", "svakako", "zapravo", "dakako". Odricanje (", a ne", "ne dokazuje", "nije dokaz") jednom gdje nosi (metodologija, prikaz, zaključak), najviše oko 4 na 1.000 riječi, nikad na kraju svakog odlomka; ograde koje traži mentor ostaju.',
  'Bez apozicije između dviju crtica: zatvori nabrajanje i počni novu rečenicu.',
  `U prozi nema napomena studentu ("Napomena za studenta"); samo četiri oznake (${MARKER_LIST}), doslovno.`,
  'Ne definiraj suprotno razini: poznat pojam ne objašnjavaj, uži ne pretpostavljaj.',
]

/** Blok doktrine za brief pisanja; sloj fakulteta dodaje svoja pravila proze. */
export function buildWritingDoctrine(overlay?: Pick<FacultyOverlay, 'writingRules'> | null): string {
  const lines = [WRITING_DOCTRINE_HEADER, ...WRITING_DOCTRINE_LINES.map((line) => `- ${line}`)]
  if (overlay?.writingRules?.length) {
    lines.push('PISANJE NA USTANOVI:', ...overlay.writingRules.map((line) => `- ${line}`))
  }
  return lines.join('\n')
}
