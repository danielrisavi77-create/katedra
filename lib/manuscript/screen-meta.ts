// Sazeti bibliografski podaci kandidata za probir modelom: autori, izdanje (casopis ili nakladnik), vrsta, DOI i jezik.
// Kriteriji ukljucivanja traze "jasan autor, godina i nakladnik ili casopis", pa model to mora vidjeti. Podaci su kratki
// (granice u WRITING_TASK_LIMITS) i ne ulaze u potpis presude (sourceIdentity: id, naslov, godina, porijeklo).

import { firstAuthorLabel } from '../academic/author-names'

/** Vrste izvora koje probir prima (SourceType iz otkrivanja); nepoznata vrsta se odbija. */
export const SCREEN_SOURCE_TYPES = ['article', 'preprint', 'book', 'chapter', 'conference', 'report', 'thesis', 'legal', 'dataset', 'other'] as const
export type ScreenSourceType = (typeof SCREEN_SOURCE_TYPES)[number]

/** Hrvatski nazivi vrsta u upitu modelu ("other" se ne salje: nema informacije). */
export const SCREEN_TYPE_LABEL: Readonly<Record<ScreenSourceType, string | null>> = {
  article: 'članak', preprint: 'članak', book: 'knjiga', chapter: 'poglavlje', conference: 'konferencijski_rad',
  report: 'izvješće', thesis: 'ocjenski_rad', legal: 'pravni_akt', dataset: 'skup_podataka', other: null,
}

export const SCREEN_AUTHORS_MAX = 3
const squash = (value: string) => value.replace(/\s+/g, ' ').trim()
const etAl = (language: string | null | undefined) => (language === 'hr' || !language ? 'i sur.' : 'et al.')

/** Prva tri prezimena + "i sur." (hrvatski rad) ili "et al." (ostali jezici); prazno kad autora nema. */
export function compactAuthors(authors: ReadonlyArray<{ family: string; given?: string }> | string | undefined | null, language: string | null | undefined, maxChars: number): string {
  let names: string[]
  if (typeof authors === 'string') {
    const text = squash(authors)
    if (!text) return ''
    // "Prezime, Ime; Prezime, Ime": prezime je dio prije zareza. Bez ";" zapis je dvosmislen i ostaje cijel.
    names = text.includes(';') ? text.split(';').map((part) => squash(firstAuthorLabel(part) ?? '')).filter(Boolean) : [text]
  } else {
    names = (authors ?? []).map((a) => squash(a.family || a.given || '')).filter(Boolean)
  }
  if (!names.length) return ''
  const head = names.slice(0, SCREEN_AUTHORS_MAX).join(', ')
  const more = names.length > SCREEN_AUTHORS_MAX ? ` ${etAl(language)}` : ''
  const full = `${head}${more}`
  return full.length <= maxChars ? full : `${full.slice(0, maxChars - 1).trimEnd()}…`
}

export function compactVenue(venue: string | null | undefined, maxChars: number): string {
  const text = squash(venue ?? '')
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`
}

export const isScreenSourceType = (value: unknown): value is ScreenSourceType => typeof value === 'string' && (SCREEN_SOURCE_TYPES as readonly string[]).includes(value)
