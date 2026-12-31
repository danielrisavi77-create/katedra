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

import { workLanguage } from './work-language'
import { citationLayout, manuscriptCitationStyle, type CitationLayout } from './citation-style'
import type { DoctrineProfileHint } from './profile-hint'
import { normalizeSectionTitle } from './section-roles'
import type { DisplayRule } from '../manuscript/palette'

export { citationLayout, type CitationLayout } from './citation-style'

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
  /** Pravilo profila o datumu pristupa (writing.accessDate): true traži ga, false izričito ne traži; bez podatka nedefinirano. */
  accessDate?: boolean
  sections?: string[]
  /** Profil u obliku koji čita uputa piscu; iz njega se bira citatni stil. */
  hint?: DoctrineProfileHint
  /** Stil na kojem se slažu profili ustanove, kad ga profil ove vrste rada ne navodi. */
  unitCitation?: string
  /** Lektina sastavnica profila. */
  unitId?: string
  unitName?: string
  institution?: string
  /** Margine u cm iz Lektinih pravila profila (rules.margins); nema ih kad profil margine ne propisuje. */
  margins?: Margins
  /** Profil propisuje obostrano poravnanje. */
  justify?: boolean
  /** Shema brojeva stranica iz Lektinih pravila: od Uvoda, ili rimski prije Uvoda i arapski od Uvoda. */
  pageNumbering?: PageNumberScheme
  /** Veličina slova fusnote (pt) iz Lektinih pravila. */
  footnoteSize?: number
  /** Profil traži naslove poglavlja (1. razina) tiskanim slovima. */
  chapterTitlesUppercase?: boolean
  /** Položaj natpisa iz profila (writing.captions); bez podatka nedefinirano. */
  captions?: { table?: CaptionPosition; figure?: CaptionPosition }
  /** Što profil traži od boja i izgleda prikaza; nedefinirano kad o tome šuti. */
  displayRule?: DisplayRule
  /** Naslovnica iz Lektinih pravila: obvezni retci, raspored i obvezan mentor. */
  titlePage?: { lines?: string[]; typography?: string; mentorRequired?: boolean }
}

/**
 * Predložak naslovnice. `socijalni-rad`: Studijski centar socijalnog rada (Times New Roman 14 bold,
 * naslov 16 bold); `centrirano`: svi elementi po sredini (Pravni fakultet); ostalo opći predložak.
 */
export type TitleTemplate = 'opci-predlozak' | 'socijalni-rad' | 'centrirano'
export interface TitlePageFormat {
  outerCover?: boolean
  template: TitleTemplate
  /** Retci koje profil traži na naslovnici, a nisu ni sveučilište ni sastavnica (npr. studijski centar). */
  extraLines: string[]
  mentorRequired: boolean
}

/**
 * Brojevi stranica: neprekinuto od prve stranice iza naslovnice, od 1 na prvoj stranici Uvoda
 * (prednje stranice bez broja) ili rimski na prednjim stranicama pa arapski od 1 u Uvodu.
 */
export type PageNumberScheme = 'neprekinuto' | 'od-uvoda' | 'rimski-pa-arapski'

export type CaptionPosition = 'above' | 'below'

export type FormatSource = 'profil' | 'student' | 'zadano'
export interface Sourced<T> { value: T; source: FormatSource }

/** Vrsta dijela rada za usporedbu redoslijeda iz profila s poglavljima rukopisa. */
export type PartKey = 'izjava' | 'sazetak' | 'summary' | 'kljucne' | 'uvod' | 'tijelo' | 'zakljucak' | 'literatura' | 'popis' | 'prilozi' | 'zivotopis'

/**
 * Gdje ide sadržaj: iza dijelova koje profil navodi prije "sadržaj", ispred onih koje navodi iza.
 * Prazno `before` znači odmah iza naslovnice.
 */
export interface TocPlacement {
  before: PartKey[]
  after: PartKey[]
  /** Oznake iz profila ispred sadržaja, za prikaz studentu. */
  beforeLabels: string[]
}

export interface Margins { top: number; right: number; bottom: number; left: number }

export interface DocumentFormat {
  font: Sourced<string>
  /** Točke (pt). */
  size: Sourced<number>
  /** Višekratnik reda (1, 1,15, 1,5, 2). */
  lineSpacing: Sourced<number>
  marginsCm: Sourced<Margins>
  justified: Sourced<boolean>
  pageNumbers: Sourced<{ position: 'dolje-desno'; titlePageNumbered: false; scheme: PageNumberScheme }>
  headingNumbering: Sourced<boolean>
  tocPosition: Sourced<TocPlacement>
  citation: Sourced<{ key: string | null; layout: CitationLayout }>
  /** Datum pristupa u zapisu literature: profil ga traži ili izričito ne traži; bez podatka zadano da (kad izvor ima retrievedAt). */
  accessDate: Sourced<boolean>
  bibliographyHangingCm: Sourced<number>
  titlePage: Sourced<TitlePageFormat>
  /** Veličina slova fusnote (pt). */
  footnoteSize: Sourced<number>
  listsPosition: Sourced<'nakon-literature'>
  chapterTitlesUppercase: Sourced<boolean>
  /** Razmak iza odlomka teksta (pt). */
  paragraphAfterPt: Sourced<number>
  tableCaption: Sourced<CaptionPosition>
  figureCaption: Sourced<CaptionPosition>
  /** Pravilo profila o bojama i izgledu prikaza; ima prednost pred izborom studenta. */
  displayRule?: DisplayRule
  /** Samo za rad na engleskom (profil writing.language): stalni nizovi, zapisi literature i brojke na engleskom. */
  language?: 'en'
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
  footnoteSize: 10,
  paragraphAfterPt: 6,
} as const

/**
 * Vrste dijela iz naslova ili oznake profila ("sažetak / abstract" je i sažetak i summary).
 * Naslovnica i sam sadržaj nemaju vrstu; nepoznat naslov je dio tijela rada.
 */
export function partKeys(label: string): PartKey[] {
  const t = normalizeSectionTitle(label)
  if (!t || /^(naslovn|sadrzaj|kazalo)/.test(t)) return []
  if (/^izjava/.test(t)) return ['izjava']
  if (/^popis (slika|tablica|tabela|ilustracija|grafikona|grafickih|slikovnih)/.test(t)) return ['popis']
  if (/zivotopis|biografija/.test(t)) return ['zivotopis']
  if (/^(prilog|prilozi|dodatak|dodaci|appendix)/.test(t)) return ['prilozi']
  if (/literatur|bibliograf|referenc|^izvori|^references?\b/.test(t)) return ['literatura']
  const keys: PartKey[] = []
  if (/sazet|kartica/.test(t) && !/^abstract|summary|engl/.test(t)) keys.push('sazetak')
  if (/abstract|summary/.test(t)) keys.push('summary')
  if (/kljucn|keywords|key words/.test(t)) keys.push('kljucne')
  if (keys.length) return keys
  if (/^uvod/.test(t)) return ['uvod']
  if (/^zakljuc/.test(t)) return ['zakljucak']
  return ['tijelo']
}

/** Položaj sadržaja iz redoslijeda dijelova u profilu; null kad profil sadržaj ne navodi. */
function tocPlacementFromProfile(sections: readonly string[] | undefined): TocPlacement | null {
  if (!sections?.length) return null
  const index = sections.findIndex((label) => /^(sadrzaj|kazalo)\b/.test(normalizeSectionTitle(label)))
  if (index < 0) return null
  const beforeLabels = sections.slice(0, index).filter((label) => partKeys(label).length > 0)
  return {
    before: [...new Set(beforeLabels.flatMap(partKeys))],
    after: [...new Set(sections.slice(index + 1).flatMap(partKeys))],
    beforeLabels,
  }
}

const fold = (value: string): string => normalizeSectionTitle(value).replace(/[^a-z0-9]+/g, ' ').trim()

function titlePageFormat(facts: DocumentFacts): Sourced<TitlePageFormat> {
  const page = facts.titlePage
  // FPZG, Politologija, Pravilnik čl. 9. Predložak je i dalje predmet ručne provjere.
  if (!page && facts.hint?.id === 'fpzg-politologija-diplomski' &&
      facts.hint.manualChecks?.some(line => /vanjsku i unutarnju naslovnu stranicu/i.test(line))) {
    return { value: { template: 'opci-predlozak', extraLines: [], mentorRequired: false, outerCover: true }, source: 'zadano' }
  }
  if (!page) return { value: { template: 'opci-predlozak', extraLines: [], mentorRequired: false }, source: 'zadano' }
  const known = new Set([facts.institution, facts.unitName].filter((value): value is string => Boolean(value)).map(fold))
  const extraLines = (page.lines ?? []).filter((line) => line.trim() && !known.has(fold(line)) && !/^sveuciliste\b/.test(fold(line)))
  const template: TitleTemplate = page.typography === 'social-work' ? 'socijalni-rad' : page.typography === 'legal-centered' ? 'centrirano' : 'opci-predlozak'
  return { value: { template, extraLines, mentorRequired: page.mentorRequired === true }, source: 'profil' }
}

export function resolveDocumentFormat(facts: DocumentFacts, meta: { citationStyle?: string; unitId?: string; institution?: string; program?: string } = {}): DocumentFormat {
  const zadano = <T,>(value: T): Sourced<T> => ({ value, source: 'zadano' })
  const fromProfile = <T,>(value: T | undefined, fallback: T): Sourced<T> =>
    value === undefined ? zadano(fallback) : { value, source: 'profil' }

  // Isti izbor kao u uputi piscu (citation-style): profil, nacrt, student, napomena, sloj, struka. Izvoz s vlastitim izborom
  // za 283 od 498 profila nije znao stil, pa je popis izlazio kao autor-godina uz brojeve ili fusnote u tekstu.
  const choice = manuscriptCitationStyle(meta, facts.hint ?? (facts.citation ? { citation: facts.citation, status: facts.status, label: facts.profileLabel } : null), { unitId: facts.unitId, citation: facts.unitCitation })
  const citation: Sourced<{ key: string | null; layout: CitationLayout }> = {
    value: { key: choice.known ? choice.key : null, layout: citationLayout(choice.key) },
    source: !choice.known ? 'zadano' : choice.origin === 'profil' || choice.origin === 'nacrt' || choice.origin === 'napomena' ? 'profil' : choice.origin === 'student' ? 'student' : 'zadano',
  }

  const toc = tocPlacementFromProfile(facts.sections)
  return {
    font: fromProfile(facts.font, FORMAT_DEFAULTS.font),
    size: fromProfile(facts.size, FORMAT_DEFAULTS.size),
    lineSpacing: fromProfile(facts.spacing, FORMAT_DEFAULTS.lineSpacing),
    // Margine, poravnanje i shema brojeva dolaze iz Lektinih pravila kad ih paket nosi; položaj
    // broja (dolje desno) paket ne nosi pa ostaje zadan i tako prijavljen.
    marginsCm: facts.margins ? { value: { ...facts.margins }, source: 'profil' } : zadano({ ...FORMAT_DEFAULTS.marginsCm }),
    justified: facts.justify === true ? { value: true, source: 'profil' } : zadano(true),
    pageNumbers: facts.pageNumbering
      ? { value: { position: 'dolje-desno', titlePageNumbered: false, scheme: facts.pageNumbering }, source: 'profil' }
      : zadano({ position: 'dolje-desno', titlePageNumbered: false, scheme: 'neprekinuto' }),
    headingNumbering: zadano(true),
    tocPosition: toc ? { value: toc, source: 'profil' } : zadano({ before: [], after: [], beforeLabels: [] }),
    citation,
    accessDate: typeof facts.accessDate === 'boolean' ? { value: facts.accessDate, source: 'profil' } : zadano(true),
    bibliographyHangingCm: zadano(citation.value.layout === 'brojcani' ? 0 : FORMAT_DEFAULTS.bibliographyHangingCm),
    titlePage: titlePageFormat(facts),
    footnoteSize: fromProfile(facts.footnoteSize, FORMAT_DEFAULTS.footnoteSize),
    listsPosition: zadano('nakon-literature'),
    chapterTitlesUppercase: facts.chapterTitlesUppercase === true ? { value: true, source: 'profil' } : zadano(false),
    // Pravne upute (stil pravo-fusnote) traže "razmak 0 i prije i poslije". Paket to pravilo ne nosi, pa je izvedeno iz
    // citatnog stila i prijavljeno kao zadano.
    paragraphAfterPt: zadano(citation.value.key === 'pravo-fusnote' ? 0 : FORMAT_DEFAULTS.paragraphAfterPt),
    tableCaption: fromProfile(facts.captions?.table, 'above'),
    figureCaption: fromProfile(facts.captions?.figure, 'above'),
    ...(facts.displayRule ? { displayRule: facts.displayRule } : {}),
    ...(workLanguage(facts.hint?.writing) === 'en' ? { language: 'en' as const } : {}),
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

const TEMPLATE_TEXT: Record<TitleTemplate, string> = {
  'opci-predlozak': 'opći predložak',
  'socijalni-rad': 'predložak Studijskog centra socijalnog rada (Times New Roman 14 bold, naslov 16 bold)',
  centrirano: 'svi elementi po sredini',
}

function titlePageText(page: TitlePageFormat): string {
  const parts = [`${TEMPLATE_TEXT[page.template]} (ustanova, autor, naslov, vrsta rada, mentor, mjesto i godina)`]
  if (page.outerCover) parts.push('vanjska i unutarnja naslovnica, provjeri prema predlošku FPZG-a')
  if (page.extraLines.length) parts.push(`uz redak: ${page.extraLines.join(', ')}`)
  if (page.mentorRequired) parts.push('mentor obvezan')
  return parts.join('; ')
}

const SCHEME_TEXT: Record<PageNumberScheme, string> = {
  neprekinuto: 'naslovnica bez broja, ostalo redom od 1',
  'od-uvoda': 'od 1 na prvoj stranici Uvoda, prednje stranice bez broja',
  'rimski-pa-arapski': 'rimski brojevi prije Uvoda, arapski od 1 u Uvodu',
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
    { key: 'pageNumbers', label: 'Brojevi stranica', value: `dolje desno, ${SCHEME_TEXT[format.pageNumbers.value.scheme]}`, source: format.pageNumbers.source },
    { key: 'headingNumbering', label: 'Numeracija naslova', value: format.headingNumbering.value ? '1., 1.1., 1.1.1.' : 'bez numeracije', source: format.headingNumbering.source },
    { key: 'tocPosition', label: 'Položaj sadržaja', value: format.tocPosition.value.beforeLabels.length ? `iza dijelova: ${format.tocPosition.value.beforeLabels.join(', ')}` : 'odmah iza naslovnice', source: format.tocPosition.source },
    { key: 'citation', label: 'Citatni stil', value: citation.key ? `${citation.key} (${LAYOUT_TEXT[citation.layout]})` : 'nije zadan', source: format.citation.source },
    { key: 'bibliographyHangingCm', label: 'Popis literature', value: format.bibliographyHangingCm.value ? `viseća uvlaka ${decimal(format.bibliographyHangingCm.value)} cm` : 'bez viseće uvlake', source: format.bibliographyHangingCm.source },
    { key: 'titlePage', label: 'Naslovnica', value: titlePageText(format.titlePage.value), source: format.titlePage.source },
    { key: 'footnoteSize', label: 'Fusnote', value: `${decimal(format.footnoteSize.value)} pt, jednostruki prored`, source: format.footnoteSize.source },
    { key: 'listsPosition', label: 'Popis tablica i slika', value: 'iza literature, kad rad ima natpise tablica ili slika', source: format.listsPosition.source },
    { key: 'chapterTitlesUppercase', label: 'Naslovi poglavlja', value: format.chapterTitlesUppercase.value ? 'tiskanim slovima, u veličini teksta' : 'kako su napisani', source: format.chapterTitlesUppercase.source },
    { key: 'paragraphAfterPt', label: 'Razmak iza odlomka', value: `${decimal(format.paragraphAfterPt.value)} pt`, source: format.paragraphAfterPt.source },
    { key: 'tableCaption', label: 'Natpis tablice', value: format.tableCaption.value === 'above' ? 'iznad tablice' : 'ispod tablice', source: format.tableCaption.source },
    { key: 'figureCaption', label: 'Natpis slike i grafikona', value: format.figureCaption.value === 'above' ? 'iznad slike' : 'ispod slike', source: format.figureCaption.source },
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
  const notes = [facts.status === 'verified'
    ? `Profil: ${facts.profileLabel || 'odabrani profil'} (pravila potvrđena u Lekti).`
    : `Profil: ${facts.profileLabel || 'odabrani profil'} (djelomično potvrđen u Lekti).`]
  const style = facts.hint?.citation ?? facts.citation
  if (style && citationLayout(style) === 'nepoznato') {
    notes.push('Provjera fakultetskog citatnog stila nije dostupna. Prije predaje usporedi citate i popis literature sa službenim uputama.')
  }
  return notes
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
