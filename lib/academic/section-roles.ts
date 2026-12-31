/**
 * Uloga dijela rada iz naslova: koristi je brief pisanja da odabere protokol dijela.
 * Čista funkcija, bez I/O. Naslov ima prednost pred vrstom sekcije; vrsta je samo rezerva.
 */

import type { DisciplineId } from './disciplines'
import type { ManuscriptSectionKind } from '../manuscript/types'
import { foldDiacritics } from '../evidence/text'
import { studyLanguages, type StudyLanguage } from '../server/sources/study-language'

export type SectionRole =
  | 'uvod'
  | 'cilj'
  | 'teorija'
  | 'pregled_literature'
  | 'metodologija'
  | 'rezultati'
  | 'analiza'
  | 'rasprava'
  | 'zakljucak'
  | 'sazetak'
  | 'summary'
  | 'sazetak_strani'
  | 'literatura'
  | 'prilozi'
  | 'razrada'

/** Mala slova, bez dijakritika, bez numeracije ("2.1.", "II.", "3)") i viška razmaka. */
export function normalizeSectionTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[ivxl]+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Sažetak na stranom jeziku studija (UNIZD: francuski, njemački ...): zasebna uloga i zaseban korak pisanja. Živi ovdje (a ne u
// writing-engine) jer ulogu čita i preglednik; foreign-abstract.ts je ponovno izvozi za server. Prepoznaje se po naslovu.
/** Riječ za sažetak na samom jeziku (naslov "Résumé"), svedena na ASCII; jezik se tada zna i bez pridjeva. */
const NATIVE_WORD: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bresume\b/, 'fr'],
  [/\bzusammenfassung\b/, 'de'],
  [/\briassunto\b/, 'it'],
  [/\bresumen\b/, 'es'],
  [/\bresumo\b/, 'pt'],
  [/резюме/, 'ru'],
]

const ENGLISH = /\b(summary|abstract)\b|engl/

/**
 * Jezik sažetka ako je naslov sažetak na stranom (ne hrvatskom ni engleskom) jeziku; inače null. Jezik se prepoznaje po
 * pridjevu u naslovu ("na francuskom", "(francuski)") ili po riječi na samom jeziku ("Résumé").
 */
export function foreignAbstractLanguage(title: string): StudyLanguage | null {
  const norm = normalizeSectionTitle(title || '')
  const folded = foldDiacritics(title || '').toLowerCase()
  if (!/^sazetak\b|^sazetci\b/.test(norm) && !NATIVE_WORD.some(([pattern]) => pattern.test(folded))) return null
  if (ENGLISH.test(norm)) return null
  // Pridjev mora stajati kao oznaka jezika sažetka ("na francuskom", "(francuski)"), ne kao tema ("Sažetak ruskog romana").
  const byAdjective = /\bna\b|\(|jezik/.test(norm) ? studyLanguages(title)[0] : undefined
  if (byAdjective) return byAdjective
  const native = NATIVE_WORD.find(([pattern]) => pattern.test(folded))
  return native ? studyLanguages(LANGUAGE_HINT[native[1]] ?? '')[0] ?? null : null
}

/** Tekst koji studyLanguages prepoznaje za kod jezika (pridjev stoji u jednom izvoru: study-language.ts). */
const LANGUAGE_HINT: Record<string, string> = { fr: 'francuski', de: 'njemački', it: 'talijanski', es: 'španjolski', pt: 'portugalski', ru: 'ruski' }

/** Naslov koji uvoz .docx-a daje tekstu ispred prvog naslova: naslovnica, podaci o mentoru, zahvala, sadržaj. */
export const PREAMBLE_TITLE = 'Početak dokumenta'
const APPARATUS = /^(?:pocetak dokumenta|zahval[ae]|posveta|sadrzaj(?: rada)?|izjav[ae](?: (?:o|autor|student|mentor).*)?|zivotopis(?: autor.*)?|popis\b.*(?:slik|tablic|grafikon|dijagram|ilustracij|prilog|oznak|simbol|kratic|pokrat|skracenic).*|(?:popis )?(?:kratic|pokrat|skracenic|oznak|simbol)[ae]?(?: i \w+)?|(?:ne)?objavljeni izvori|(?:internetski|mrezni|elektronicki|arhivski) izvori)\s*:?$/

/** Dio dokumenta koji nije tekst rada (naslovnica, zahvala, sadržaj, popisi): u njemu se ne traže ni argument ni citati. */
export function isApparatusTitle(title: string): boolean {
  return APPARATUS.test(normalizeSectionTitle(title || ''))
}

export function sectionRole(
  title: string,
  kind?: ManuscriptSectionKind,
  discipline?: DisciplineId,
): SectionRole {
  const t = normalizeSectionTitle(title || '')

  // Sažetak na jeziku studija ("Sažetak na francuskom jeziku", "Résumé", "Zusammenfassung"): zasebna uloga, ne hrvatski sažetak.
  // Engleski (Summary, Abstract) ostaje 'summary'; prepoznavanje je jedan izvor s korakom pisanja (foreign-abstract.ts).
  if (foreignAbstractLanguage(title || '')) return 'sazetak_strani'
  if (/\b(summary|abstract)\b|sazetak.*(engl|eng\.)|(engl|eng\.).*sazetak/.test(t)) return 'summary'
  if (/^sazetak\b|^kratki sazetak/.test(t)) return 'sazetak'
  // Pregled literature je poglavlje, ne popis; popis s bilo kojim pridjevom ("popis upotrijebljene literature") je literatura.
  if (/^literaturni pregled|^pregled\b.*(literatur|(dosadasnj|prethodn|relevantn)\w* istrazivanj)|^historiografij|^(review of (the )?literature|literature review|review of previous research)/.test(t)) return 'pregled_literature'
  if (/^popis\b.*(literatur|bibliografij)|^literaturverzeichnis\b|^izvori( i literatura)?$|^references?\b|^bibliography\b|^(koristena |citirana )?(literatur|bibliografij)/.test(t)) return 'literatura'
  if (/^(prilog|prilozi|dodatak|dodaci|appendix|appendices|anhang)\b/.test(t)) return 'prilozi'
  if (/^(zakljucak|zakljucna|zakljucci|zakljucni dio|conclusions?\b|schlusswort|schlussfolgerung)/.test(t)) return 'zakljucak'
  if (/^(uvod|uvodno|uvodna|uvodni dio|introduction|einfuhrung|einleitung)\b/.test(t)) return 'uvod'
  if (/^(cilj|ciljevi|ciljevi i hipoteze|cilj i hipotez|hipotez|svrha|aim|objectives?)\b|^(hipotez[ae]|polazista i hipoteze|problemi?)( istrazivanja)?$/.test(t)) return 'cilj'
  // Razrada koja u nazivu spominje raspravu ("Razrada teme i rasprava") je tijelo rada, ne IMRaD rasprava.
  if (/^(raz|ob)rada\b.*(rasprav|diskusij)/.test(t)) return 'razrada'
  if (/^teorijsk\w* okvir i metodolog/.test(t)) return 'teorija'
  if (/metod|ispitanici|materijal|metodolog|postupak istrazivanja|istrazivacki dizajn|methods?\b|methodology/.test(t)) return 'metodologija'
  if (/pregled (literature|istrazivanja|podrucja|stanja|dosadasnjih)|literature review|prethodna istrazivanja|dosadasnja istrazivanja|related work|state of the art/.test(t)) return 'pregled_literature'
  if (/^pregled$/.test(t)) return 'pregled_literature'
  if (/teorij|teorets|konceptualn|pojmovn|pojmovi|okvir|theor|framework|background/.test(t)) return 'teorija'
  if (/^(rezultat|results?\b|nalaz)/.test(t)) return 'rezultati'
  if (/analiz|evaluacij|empirij|vlastit\w* (izracun|istrazivanj)|analysis|evaluation/.test(t)) return 'analiza'
  if (/rasprav|diskusij|discussion/.test(t)) return 'rasprava'
  if (/rezultat|results?\b|nalaz/.test(t)) return 'rezultati'
  // Umjetnost: "Kontekst" je teorijski okvir rada.
  if (discipline === 'umjetnost' && /^kontekst\b/.test(t)) return 'teorija'

  // Prirodne i tehničke struke: "Opći dio" je pregled područja, "Eksperimentalni dio" materijali i postupci.
  if (/^opci dio\b/.test(t)) return 'pregled_literature'
  if (/^eksperimentalni dio\b/.test(t)) return 'metodologija'

  if (kind === 'conclusion') return 'zakljucak'
  if (kind === 'references') return 'literatura'
  if (kind === 'frontmatter') return 'uvod'
  return 'razrada'
}

/** Dijelovi rada bez naslovnice, zahvale i popisa. Uvezeni rad bez naslova sav je u početku dokumenta, pa tada ostaje cijel. */
export function withoutApparatus<T extends { title: string }>(parts: readonly T[], size: (part: T) => number, least = 0): readonly T[] {
  const total = (list: readonly T[]) => list.reduce((sum, part) => sum + size(part), 0)
  const rest = parts.filter((part) => !isApparatusTitle(part.title))
  return total(rest) > Math.max(least, total(parts.filter((part) => part.title.trim() === PREAMBLE_TITLE))) ? rest : parts
}
