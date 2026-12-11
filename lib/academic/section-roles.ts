/**
 * Uloga dijela rada iz naslova: koristi je brief pisanja da odabere protokol dijela.
 * Čista funkcija, bez I/O. Naslov ima prednost pred vrstom sekcije; vrsta je samo rezerva.
 */

import type { DisciplineId } from './disciplines'
import type { ManuscriptSectionKind } from '../manuscript/types'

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

export function sectionRole(
  title: string,
  kind?: ManuscriptSectionKind,
  discipline?: DisciplineId,
): SectionRole {
  const t = normalizeSectionTitle(title || '')

  if (/\b(summary|abstract)\b|sazetak.*(engl|eng\.)|(engl|eng\.).*sazetak/.test(t)) return 'summary'
  if (/^sazetak\b|^kratki sazetak/.test(t)) return 'sazetak'
  if (/^(popis )?(koristene |citirane )?(literatur|bibliografij)|^izvori( i literatura)?$|^references?\b|^bibliography\b|^literatura\b/.test(t)) return 'literatura'
  if (/^(prilog|prilozi|dodatak|dodaci|appendix|appendices)\b/.test(t)) return 'prilozi'
  if (/^(zakljucak|zakljucna|zakljucci|conclusions?\b)/.test(t)) return 'zakljucak'
  if (/^(uvod|uvodno|uvodna|introduction)\b/.test(t)) return 'uvod'
  if (/^(cilj|ciljevi|ciljevi i hipoteze|cilj i hipotez|hipotez|svrha|aim|objectives?)\b/.test(t)) return 'cilj'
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

  if (kind === 'conclusion') return 'zakljucak'
  if (kind === 'references') return 'literatura'
  if (kind === 'frontmatter') return 'uvod'
  return 'razrada'
}
