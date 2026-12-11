/**
 * Izgled Word dokumenta koji Katedra izvozi: tipografija, margine, numeracija i raspored
 * dijelova. Vrijednosti dolaze iz Lektinog profila (public/katedra-pack.json) kad ih profil
 * nosi; sve ostalo su zadane vrijednosti specifikacije rada i student ih vidi označene kao
 * "zadano, provjeri s mentorom".
 *
 * Ovo je samo generiranje. Katedra ne tvrdi da je dokument formalno ispravan: margine,
 * fontove, polja i citate provjerava isključivo Lekta. Čista funkcija, bez I/O, smije u
 * preglednik (paper-spec u lib/server ne smije, vidi bundle-guard.test.ts).
 */

import { normalizeSectionTitle } from './section-roles'

/** Što je Katedra dobila iz Lektinog paketa za odabrani profil i jedinicu. */
export interface DocumentFacts {
  profileFound: boolean
  /** Paket profila nije se mogao učitati; izvoz ide na zadane vrijednosti i to prijavljuje. */
  packUnavailable?: boolean
  status?: 'verified' | 'partial'
  profileLabel?: string
  font?: string
  size?: number
  spacing?: number
  citation?: string
  sections?: string[]
  unitName?: string
  institution?: string
}

export type FormatSource = 'profil' | 'student' | 'zadano'
export interface Sourced<T> { value: T; source: FormatSource }

export type CitationLayout = 'autor-godina' | 'biljeske' | 'brojcani' | 'nepoznato'
export type TocPosition = 'nakon-naslovnice' | 'nakon-uvodnih-dijelova'

export interface Margins { top: number; right: number; bottom: number; left: number }

export interface DocumentFormat {
  font: Sourced<string>
  /** Točke (pt). */
  size: Sourced<number>
  /** Višekratnik reda (1, 1,15, 1,5, 2). */
  lineSpacing: Sourced<number>
  marginsCm: Sourced<Margins>
  justified: Sourced<boolean>
  pageNumbers: Sourced<{ position: 'dolje-desno'; titlePageNumbered: false }>
  headingNumbering: Sourced<boolean>
  tocPosition: Sourced<TocPosition>
  citation: Sourced<{ key: string | null; layout: CitationLayout }>
  bibliographyHangingCm: Sourced<number>
  titlePage: Sourced<'opci-predlozak'>
  listsPosition: Sourced<'nakon-literature'>
}

/**
 * Zadane vrijednosti kad profil šuti. Najčešća praksa u katalogu (Times New Roman 12,
 * prored 1,5, margine 2,5 cm); nijedna nije potvrđena za konkretan fakultet.
 */
export const FORMAT_DEFAULTS = {
  font: 'Times New Roman',
  size: 12,
  lineSpacing: 1.5,
  marginsCm: { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 } as Margins,
  bibliographyHangingCm: 1.25,
} as const

const CITATION_LAYOUTS: Record<string, CitationLayout> = {
  harvard: 'autor-godina',
  apa: 'autor-godina',
  apa7: 'autor-godina',
  'chicago-author': 'autor-godina',
  'pravo-social-author': 'autor-godina',
  fpzg: 'autor-godina',
  'chicago-notes': 'biljeske',
  'pravo-fusnote': 'biljeske',
  oscola: 'biljeske',
  vancouver: 'brojcani',
  ieee: 'brojcani',
}

export function citationLayout(key: string | null | undefined): CitationLayout {
  if (!key) return 'nepoznato'
  return CITATION_LAYOUTS[key.trim().toLowerCase()] ?? 'nepoznato'
}

/** Ključ citatnog stila iz slobodnog unosa studenta ("APA 7", "Harvard"); null kad nije prepoznat. */
function citationKeyFromStudent(value: string | undefined): string | null {
  const norm = (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (!norm) return null
  if (norm.startsWith('apa')) return 'apa7'
  if (norm.startsWith('harvard')) return 'harvard'
  if (norm.startsWith('vancouver')) return 'vancouver'
  if (norm.startsWith('ieee')) return 'ieee'
  if (norm.startsWith('chicago')) return /notes|fusnot|biljesk/.test(norm) ? 'chicago-notes' : 'chicago-author'
  if (norm.startsWith('oscola')) return 'oscola'
  return null
}

/** Profil stavlja sadržaj iza sažetka kad u popisu dijelova ispred "sadržaj" stoji barem jedan dio. */
function tocAfterFrontParts(sections: readonly string[] | undefined): boolean | null {
  if (!sections?.length) return null
  const index = sections.findIndex((label) => /^(sadrzaj|kazalo)\b/.test(normalizeSectionTitle(label)))
  if (index < 0) return null
  return index > 0
}

export function resolveDocumentFormat(facts: DocumentFacts, meta: { citationStyle?: string } = {}): DocumentFormat {
  const zadano = <T,>(value: T): Sourced<T> => ({ value, source: 'zadano' })
  const fromProfile = <T,>(value: T | undefined, fallback: T): Sourced<T> =>
    value === undefined ? zadano(fallback) : { value, source: 'profil' }

  const studentKey = citationKeyFromStudent(meta.citationStyle)
  const citation: Sourced<{ key: string | null; layout: CitationLayout }> = facts.citation
    ? { value: { key: facts.citation, layout: citationLayout(facts.citation) }, source: 'profil' }
    : studentKey
      ? { value: { key: studentKey, layout: citationLayout(studentKey) }, source: 'student' }
      : zadano({ key: null, layout: 'nepoznato' })

  const tocAfter = tocAfterFrontParts(facts.sections)
  return {
    font: fromProfile(facts.font, FORMAT_DEFAULTS.font),
    size: fromProfile(facts.size, FORMAT_DEFAULTS.size),
    lineSpacing: fromProfile(facts.spacing, FORMAT_DEFAULTS.lineSpacing),
    // Paket profila ne nosi strukturirane margine, poravnanje ni položaj broja stranice.
    marginsCm: zadano({ ...FORMAT_DEFAULTS.marginsCm }),
    justified: zadano(true),
    pageNumbers: zadano({ position: 'dolje-desno', titlePageNumbered: false }),
    headingNumbering: zadano(true),
    tocPosition: tocAfter === null ? zadano('nakon-naslovnice') : { value: tocAfter ? 'nakon-uvodnih-dijelova' : 'nakon-naslovnice', source: 'profil' },
    citation,
    bibliographyHangingCm: zadano(citation.value.layout === 'brojcani' ? 0 : FORMAT_DEFAULTS.bibliographyHangingCm),
    titlePage: zadano('opci-predlozak'),
    listsPosition: zadano('nakon-literature'),
  }
}

export interface FormatReportLine {
  key: keyof DocumentFormat
  label: string
  value: string
  source: FormatSource
}

const decimal = (value: number): string => String(value).replace('.', ',')

const LAYOUT_TEXT: Record<CitationLayout, string> = {
  'autor-godina': 'autor-godina',
  biljeske: 'bilješke',
  brojcani: 'brojčani',
  nepoznato: 'nije poznat',
}

function marginsText(margins: Margins): string {
  const values = [margins.top, margins.right, margins.bottom, margins.left]
  return values.every((value) => value === values[0])
    ? `${decimal(values[0])} cm sa svih strana`
    : `gore ${decimal(margins.top)}, desno ${decimal(margins.right)}, dolje ${decimal(margins.bottom)}, lijevo ${decimal(margins.left)} cm`
}

/** Popis vrijednosti za studenta: što je iz Lekta profila, što je tvoj unos, a što zadano. */
export function formatReport(format: DocumentFormat): FormatReportLine[] {
  const citation = format.citation.value
  return [
    { key: 'font', label: 'Font', value: format.font.value, source: format.font.source },
    { key: 'size', label: 'Veličina slova', value: `${decimal(format.size.value)} pt`, source: format.size.source },
    { key: 'lineSpacing', label: 'Prored', value: decimal(format.lineSpacing.value), source: format.lineSpacing.source },
    { key: 'marginsCm', label: 'Margine', value: marginsText(format.marginsCm.value), source: format.marginsCm.source },
    { key: 'justified', label: 'Poravnanje teksta', value: format.justified.value ? 'obostrano' : 'lijevo', source: format.justified.source },
    { key: 'pageNumbers', label: 'Brojevi stranica', value: 'dolje desno, naslovnica bez broja', source: format.pageNumbers.source },
    { key: 'headingNumbering', label: 'Numeracija naslova', value: format.headingNumbering.value ? '1., 1.1., 1.1.1.' : 'bez numeracije', source: format.headingNumbering.source },
    { key: 'tocPosition', label: 'Položaj sadržaja', value: format.tocPosition.value === 'nakon-naslovnice' ? 'odmah iza naslovnice' : 'iza sažetka i uvodnih dijelova', source: format.tocPosition.source },
    { key: 'citation', label: 'Citatni stil', value: citation.key ? `${citation.key} (${LAYOUT_TEXT[citation.layout]})` : 'nije zadan', source: format.citation.source },
    { key: 'bibliographyHangingCm', label: 'Popis literature', value: format.bibliographyHangingCm.value ? `viseća uvlaka ${decimal(format.bibliographyHangingCm.value)} cm` : 'bez viseće uvlake', source: format.bibliographyHangingCm.source },
    { key: 'titlePage', label: 'Naslovnica', value: 'opći predložak (ustanova, autor, naslov, vrsta rada, mentor, mjesto i godina)', source: format.titlePage.source },
    { key: 'listsPosition', label: 'Popis tablica i slika', value: 'iza literature, kad rad ima natpise tablica ili slika', source: format.listsPosition.source },
  ]
}

export const SOURCE_LABEL: Record<FormatSource, string> = {
  profil: 'iz Lekta profila',
  student: 'tvoj unos',
  zadano: 'zadano, provjeri s mentorom',
}

/** Napomene o profilu iznad popisa vrijednosti. */
export function formatNotes(facts: DocumentFacts): string[] {
  if (facts.packUnavailable) return ['Katalog Lekta profila trenutno nije dostupan, pa su sve vrijednosti zadane.']
  if (!facts.profileFound) return ['Lekta profil fakulteta nije odabran, pa su sve vrijednosti zadane.']
  return [facts.status === 'verified'
    ? `Profil: ${facts.profileLabel || 'odabrani profil'} (pravila potvrđena u Lekti).`
    : `Profil: ${facts.profileLabel || 'odabrani profil'} (djelomično potvrđen u Lekti).`]
}

const CITY_BY_LOCATIVE: Array<[RegExp, string]> = [
  [/\bu Zagrebu\b/, 'Zagreb'],
  [/\bu Splitu\b/, 'Split'],
  [/\bu Osijeku\b/, 'Osijek'],
  [/\bu Rijeci\b/, 'Rijeka'],
  [/\bu Puli\b/, 'Pula'],
  [/\bu Zadru\b/, 'Zadar'],
  [/\bu Dubrovniku\b/, 'Dubrovnik'],
  [/\bu Slavonskom Brodu\b/, 'Slavonski Brod'],
]

/** Mjesto za naslovnicu iz naziva sveučilišta ("Sveučilište u Zagrebu"); nepoznato ostaje prazno. */
export function cityFromInstitution(institution: string | undefined): string | undefined {
  if (!institution) return undefined
  return CITY_BY_LOCATIVE.find(([pattern]) => pattern.test(institution))?.[1]
}
