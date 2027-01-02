// Zapis jednog izvora u popisu literature po citatnom stilu profila (fpzg autor-godina, harvard, apa, chicago, ieee,
// vancouver): redoslijed elemenata, imena ili inicijali, kurziv naslova knjige ili časopisa, DOI kao poveznica i datum
// pristupa za mrežne izvore. Čisto i deterministički, bez modela. Katedra samo sastavlja zapis; je li oblik formalno
// ispravan provjerava isključivo Lekta.
import { authorNames, initialsOf, type AuthorName } from '../academic/author-names'
import { legalReference } from '../academic/legal-source'
import { sentenceCaseTitle, venueCase } from './reference-format-title'
import type { ManuscriptSourceV1 } from './types'

export interface ReferenceSegment { text: string; italic?: boolean }

export type ReferenceStyleFamily = 'fpzg' | 'harvard' | 'apa' | 'chicago' | 'ieee' | 'vancouver'

export interface ReferenceFormatOptions {
  /** Ključ citatnog stila iz profila (format.citation.key) ili studentov unos; nepoznat daje autor-godina po FPZG-u. */
  style?: string | null
  /** Datum pristupa mrežnim izvorima (zadano da, kad izvor ima retrievedAt). */
  accessDate?: boolean
  /** Rad na engleskom: veznici, kratice i datum pristupa na engleskom; podaci izvora se ne prevode. */
  language?: 'en'
}

/** Stalne riječi zapisa literature. */
const WORDS = {
  hr: { and: ' i ', etAl: ' i dr.', etAlVancouver: ', i sur', editor: '(ur)', noYear: 'b.g.', noYearApa: 's. a.', in: 'U:', inApa: 'U', inIeee: ' u ', pages: 'str. ', volume: 'sv.', issue: 'br.', articleNo: 'br. članka', available: 'Dostupno na: ', availableOnline: '[Online]. Dostupno: ', accessed: 'pristupljeno', accessedFpzg: 'Pristupljeno', cited: 'citirano', quoteOpen: '„', quoteClose: '“' },
  en: { and: ' and ', etAl: ' et al.', etAlVancouver: ', et al', editor: '(ed.)', noYear: 'n.d.', noYearApa: 'n.d.', in: 'In:', inApa: 'In', inIeee: ' in ', pages: 'pp. ', volume: 'vol.', issue: 'no.', articleNo: 'article no.', available: 'Available at: ', availableOnline: '[Online]. Available: ', accessed: 'accessed', accessedFpzg: 'Accessed', cited: 'cited', quoteOpen: '"', quoteClose: '"' },
} as const
type Words = (typeof WORDS)[keyof typeof WORDS]

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "15 January 2013"; prazno kad datum nije valjan. */
function englishAccessDate(iso: string | undefined): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  return `${date.getUTCDate()} ${EN_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/** Hrvatska vrsta ocjenskog rada iz registra u engleskom popisu. */
function englishThesisKind(kind: string): string {
  if (/disertacija|doktorski/i.test(kind)) return 'doctoral dissertation'
  if (/diplomski|magistarski/i.test(kind)) return "master's thesis"
  if (/završni/i.test(kind)) return 'undergraduate thesis'
  if (/specijalistički/i.test(kind)) return 'specialist thesis'
  return 'thesis'
}

export function referenceStyleFamily(style: string | null | undefined): ReferenceStyleFamily {
  const key = (style ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (key.startsWith('harvard')) return 'harvard'
  if (key.startsWith('apa')) return 'apa'
  if (key.startsWith('chicago')) return 'chicago'
  if (key.startsWith('ieee')) return 'ieee'
  if (key.startsWith('vancouver')) return 'vancouver'
  return 'fpzg'
}

const DOI_URL = /^https?:\/\/(?:dx\.)?doi\.org\//i

/** DOI kao https://doi.org/..., ostalo kakvo jest. */
export function canonicalLink(urlOrDoi: string | undefined): string | undefined {
  const value = urlOrDoi?.trim()
  if (!value) return undefined
  const bare = /^(?:doi:\s*)?(10\.\d{4,9}\/\S+)$/i.exec(value)
  if (bare) return `https://doi.org/${bare[1]}`
  return value
}

/**
 * "20. 12. 2026." iz ISO datuma (UTC), kako traži hrvatski pravopis: razmak iza svake točke, bez vodeće nule. Prazno kad
 * datum nije valjan. Lekta (src/citations/access-date.ts) prepoznaje datum pristupa i s razmacima iza točaka.
 */
export function croatianAccessDate(iso: string | undefined): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  return `${date.getUTCDate()}. ${date.getUTCMonth() + 1}. ${date.getUTCFullYear()}.`
}

/** Entiteti koje registri ostave u naslovu ili časopisu ("Skin &amp; Wound Care"), i kad su kodirani dvaput. */
function decodeEntities(text: string): string {
  const once = (value: string): string => value.replace(/&(amp|lt|gt|quot|apos|nbsp|#0?39);/gi, (_match, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[name.toLowerCase()] ?? "'")
  return once(once(text))
}

/** Raspon stranica s kratkom crtom među brojevima ("171–191"). */
const pageRange = (pages: string | undefined): string => (pages ?? '').trim().replace(/\s*[-\u2010-\u2014]\s*/g, '–')

/** Razmak ispred dvotočke ("naslov : podnaslov", francuska i bibliografska tipografija) nije hrvatski; naslov izvora gubi ga. */
function cleanTitle(title: string): string {
  return decodeEntities(title).replace(/\s+([:;])(?=\s|$)/g, '$1')
}

/** Broj članka izdanja bez paginacije ("7302", "e14534", "CD006471"): to nije stranica. */
const isArticleNumber = (pages: string): boolean => /^(?:[A-Za-z]+\d+|\d{4,})$/.test(pages)

/** Digitalni arhiv čuva kopiju djela, ali nije ni časopis ni nakladnik ni ustanova rada. */
const ARCHIVE = /\bCROSBI\b|\bCroRIS\b|digital repository|institutional repository|^repository\b|repozitorij/iu
const THESIS_KIND = /^(?:(?:specijalistički )?(?:završni|diplomski|doktorski|magistarski) rad|doktorska disertacija|ocjenski rad)\b/iu

/** Mjesto objave za popis: bez arhiva, bez podnaslova časopisa ("Acta Medica Croatica : Časopis Akademije ...") i bez "eBooks". */
function publicationPlace(source: ManuscriptSourceV1): string {
  const raw = (source.venue ?? '').replace(/\s+/g, ' ').trim()
  if (ARCHIVE.test(raw)) {
    const owner = source.type === 'thesis' ? /\(([^()]+)\)$/.exec(raw)?.[1] ?? /^Repository of (?:the )?(.+)$/i.exec(raw)?.[1] : undefined
    return owner && !ARCHIVE.test(owner) ? owner : ''
  }
  // "Routledge eBooks" uz poglavlje ne govori u kojoj je knjizi.
  if (/\beBooks$/i.test(raw)) return source.type === 'chapter' ? '' : raw.replace(/\s+eBooks$/i, '')
  const [journal, subtitle] = raw.split(/\s:\s/)
  return venueCase(cleanTitle(source.type === 'article' && /(?:časopis|zbornik|revija|glasilo|journal|review|revue)/iu.test(subtitle ?? '') ? journal : raw))
}

/** Vrsta i ustanova ocjenskog rada; bez podatka o vrsti stoji opći naziv, a ustanova koju registar ne navodi ostaje prazna. */
function thesisLabel(place: string): string {
  if (THESIS_KIND.test(place)) return place
  return ['Ocjenski rad', place].filter(Boolean).join(', ')
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)

const endStop = (text: string): string => (/[.?!]$/.test(text) ? text : `${text}.`)

function joinNames(names: string[], and: string, comma = ', '): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(comma)}${and}${names[names.length - 1]}`
}

function fullName(author: AuthorName): string {
  return author.given ? `${author.family}, ${author.given}` : author.family
}

function initialName(author: AuthorName): string {
  return author.given ? `${author.family}, ${initialsOf(author.given)}` : author.family
}

/** Pravila navođenja FPZG-a: "Anić, Vladimir i Silić, Josip", od trećeg autora "Babić, Stjepan i dr.", urednici uz oznaku "(ur)". */
function fpzgAuthors(authors: AuthorName[], editors: boolean, words: Words): string {
  const names = authors.length >= 3 ? `${fullName(authors[0])}${words.etAl}` : authors.map(fullName).join(words.and)
  return names && editors ? `${names} ${words.editor}` : names
}

function authorText(family: ReferenceStyleFamily, authors: AuthorName[], words: Words): string {
  if (!authors.length) return ''
  switch (family) {
    case 'fpzg': return authors.map(fullName).join('; ')
    case 'harvard': return joinNames(authors.map(initialName), words.and, ', ')
    case 'apa': return authors.length === 1 ? initialName(authors[0]) : `${authors.slice(0, -1).map(initialName).join(', ')}, & ${initialName(authors[authors.length - 1])}`
    case 'chicago': {
      const [first, ...rest] = authors
      const others = rest.map((author) => (author.given ? `${author.given} ${author.family}` : author.family))
      return joinNames([fullName(first), ...others], words.and, ', ')
    }
    case 'ieee': return joinNames(authors.map((author) => (author.given ? `${initialsOf(author.given)} ${author.family}` : author.family)), words.and, ', ')
    case 'vancouver': {
      const names = authors.map((author) => (author.given ? `${author.family} ${initialsOf(author.given).replace(/[.\s-]/g, '').replace(',', ' ')}` : author.family))
      // ICMJE: do šest autora svi, inače prvih šest i "i sur." (tako glasi i uputa za pisanje, lib/agents/doctrine).
      return names.length > 6 ? `${names.slice(0, 6).join(', ')}${words.etAlVancouver}` : names.join(', ')
    }
  }
}

/**
 * Izričit stil FPZG-a, ne zadani autor-godina. Službena "Pravila navođenja bibliografskih jedinica i citatnica na Fakultetu političkih
 * znanosti" (fpzg.unizg.hr/images/50442907/Pravila_navodenja_bibliografskih_jedinica_i_citatnica_na_Fakultetu_politickih_znanosti.pdf,
 * izvor u Lektinu profilu fpzg-politologija-zavrsni; provjereno 2026-12-22): članak je "Politička misao 38(1): 5-11.", poglavlje
 * "(str. 101-131)" (spojnica među stranicama), ocjenski rad "(neobjavljen diplomski rad)", a naslov se piše slovima izvornika (bilj. 1).
 */
const MONTHS = ['siječnja', 'veljače', 'ožujka', 'travnja', 'svibnja', 'lipnja', 'srpnja', 'kolovoza', 'rujna', 'listopada', 'studenoga', 'prosinca']
/** "15. siječnja 2013.", kako datum pristupa pišu Pravila navođenja FPZG-a. */
function wordyDate(iso: string | undefined): string {
  const date = new Date(iso ?? '')
  return `${date.getUTCDate()}. ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}.`
}

const isFpzgStyle = (style: string | null | undefined): boolean => /^fpzg/.test((style ?? '').toLowerCase().trim())

/** Zapis kao odsječci teksta (kurziv gdje stil traži). */
export function referenceSegments(source: ManuscriptSourceV1, options: ReferenceFormatOptions = {}): ReferenceSegment[] {
  const link = canonicalLink(source.urlOrDoi)
  const legal = legalReference({ title: source.title, authors: source.authors, year: source.year, type: source.type, venue: source.venue, urlOrDoi: link })
  if (legal) return [{ text: legal }]

  const family = referenceStyleFamily(options.style)
  const words = WORDS[options.language ?? 'hr']
  const english = options.language === 'en'
  const year = source.year || ''
  const fpzg = isFpzgStyle(options.style)
  const names = authorNames(source.authors)
  const authors = fpzg ? fpzgAuthors(names, source.type === 'book' && /navedene osobe su urednici/.test(source.notes ?? ''), words) : authorText(family, names, words)
  const title = cleanTitle(fpzg ? source.title.trim() : sentenceCaseTitle(source.title.trim(), source.abstract)).replace(/[\s,;]+$/, '')
  const place = publicationPlace(source)
  const thesis = source.type === 'thesis'
  const venue = thesis ? thesisLabel(place) : place
  // Registar zna uz svezak upisati i godinu ("54 (2025)"); godina već stoji u zapisu.
  const volume = (source.volume?.trim() ?? '').replace(/\s*\((?:19|20)\d{2}\)$/, '')
  // Sažetak s kongresa objavljen u svesku časopisa navodi se kao članak: inače iz zapisa nestanu svezak i broj.
  const article = source.type === 'article' || (source.type === 'conference' && Boolean(volume) && !/proceedings|zbornik|conference|konferencij|lecture notes/i.test(venue))
  const chapter = !article && (source.type === 'chapter' || source.type === 'conference') && Boolean(venue)
  const isBook = source.type === 'book'
  const issue = fpzg ? pageRange(source.issue).replace(/–/g, '-') : pageRange(source.issue)
  const pages = fpzg ? pageRange(source.pages).replace(/–/g, '-') : pageRange(source.pages)
  const venueItalic = !isBook && (source.type === 'article' || source.type === 'chapter' || source.type === 'conference')
  const web = Boolean(link) && !DOI_URL.test(link as string)
  const accessed = options.accessDate !== false && web ? (english ? englishAccessDate(source.retrievedAt) : croatianAccessDate(source.retrievedAt)) : ''
  const accessText = accessed ? (family === 'vancouver' ? `[${words.cited} ${accessed}]` : fpzg ? `${words.accessedFpzg} ${english ? `${accessed}.` : wordyDate(source.retrievedAt)}` : `(${words.accessed} ${accessed})`) : ''

  const out: ReferenceSegment[] = []
  const push = (text: string, italic = false) => { if (text) out.push(italic ? { text, italic } : { text }) }
  const titleParts = (quoted = false): void => {
    if (quoted) { push(`${words.quoteOpen}${title.replace(/[.,]$/, '')}${words.quoteClose}`); return }
    if (isBook) push(endStop(title), true)
    else push(endStop(title))
  }
  /** Poglavlje: "U: *Naslov knjige* (str. 71–96)." */
  const chapterPart = (lead: string): void => {
    push(` ${lead} `)
    // FPZG: "U: Prezime, Ime (ur) *Knjiga* (str. 101-131). Mjesto: Nakladnik."; nepoznato se izostavlja, a samo mjesto bez nakladnika ne stoji.
    const editors = fpzg ? fpzgAuthors(authorNames(source.bookEditors), true, words) : ''
    if (editors) push(`${editors} `)
    push(venue.replace(/\.$/, ''), true)
    push(`${pages ? ` (${words.pages}${pages})` : ''}.`)
    const publisher = fpzg ? source.publisher?.trim() ?? '' : ''
    if (publisher) push(` ${source.place?.trim() ? `${source.place.trim()}: ` : ''}${endStop(publisher)}`)
  }
  const venuePart = (sep = ' '): void => {
    if (!venue) return
    if (chapter) { chapterPart(words.in); return }
    push(sep)
    if (venueItalic) { push(venue.replace(/\.$/, ''), true); push('.') } else push(endStop(venue))
  }
  /** Članak s poznatim sveskom ili stranicama: "*Časopis* 39 (1): 377–406."; nepoznato se izostavlja. Vraća je li zapis nastao. */
  const journalPart = (beforeVolume: string, beforeIssue: string, beforePages: string): boolean => {
    if (!venue || !article || !(volume || pages)) return false
    push(' '); push(venue.replace(/\.$/, ''), true)
    push(`${volume ? `${beforeVolume}${volume}${issue ? `${beforeIssue}(${issue})` : ''}` : ''}${pages ? `${beforePages}${pages}` : ''}.`)
    return true
  }
  const tail = (prefix = ''): void => {
    if (link) push(`${out.length ? ' ' : ''}${prefix}${link}`)
    if (accessText) push(` ${accessText}`)
  }

  switch (family) {
    case 'fpzg': {
      push([authors, year ? `(${year})` : `(${words.noYear})`].filter(Boolean).join(' ') + ' ')
      if (fpzg && thesis) {
        const [kind, ...institution] = venue.split(', ')
        push(`${title.replace(/\.$/, '')} (${english ? `unpublished ${englishThesisKind(kind)}` : `${/disertacija$/i.test(kind) ? 'neobjavljena' : 'neobjavljen'} ${lowerFirst(kind)}`}).`)
        if (institution.length) push(` ${endStop(institution.join(', '))}`)
      } else if (fpzg && source.type === 'book' && venue && source.place) { titleParts(); push(` ${source.place}: ${endStop(venue)}`) }
      else { titleParts(); if (!journalPart(' ', '', ': ')) venuePart() }
      tail()
      break
    }
    case 'harvard': {
      push([authors, year ? `(${year})` : `(${words.noYear})`].filter(Boolean).join(' ') + ' ')
      titleParts(); if (!journalPart(', ', '', isArticleNumber(pages) ? ', ' : `, ${words.pages}`)) venuePart(); tail(words.available)
      break
    }
    case 'apa': {
      push(`${authors ? `${authors} ` : ''}(${year || words.noYearApa}). `)
      if (thesis) { push(title.replace(/\.$/, ''), true); push(` [${venue}].`); tail(); break }
      titleParts()
      if (chapter) chapterPart(words.inApa)
      else if (venue && article && (volume || pages)) {
        push(' '); push(venue.replace(/\.$/, ''), true)
        if (volume) { push(', '); push(volume, true) }
        push(`${volume && issue ? `(${issue})` : ''}${pages ? `, ${pages}` : ''}.`)
      } else venuePart()
      tail()
      break
    }
    case 'chicago': {
      push(`${authors ? `${endStop(authors)} ` : ''}${year ? `${year}. ` : ''}`)
      titleParts(); if (!journalPart(' ', ' ', ': ')) venuePart(); tail()
      break
    }
    case 'ieee': {
      push(authors ? `${authors}, ` : '')
      titleParts(true); push(',')
      if (thesis) { push(` ${lowerFirst(venue)},`) } else if (venue) { push(chapter ? words.inIeee : ' '); if (venueItalic) push(venue.replace(/\.$/, ''), true); else push(venue.replace(/\.$/, '')); push(',') }
      if (article || chapter) push([volume && ` ${words.volume} ${volume},`, volume && issue && ` ${words.issue} ${issue},`, pages && ` ${isArticleNumber(pages) ? words.articleNo : words.pages.trim()} ${pages},`].filter(Boolean).join(''))
      push(year ? ` ${year}.` : '.'); tail(words.availableOnline)
      break
    }
    case 'vancouver': {
      push(authors ? `${endStop(authors)} ` : '')
      titleParts(); if (venue) push(` ${chapter ? `${words.in} ` : ''}${endStop(venue)}`)
      if (article && year && (volume || pages)) push(` ${year};${volume}${volume && issue ? `(${issue})` : ''}${pages ? `:${pages}` : ''}.`)
      else push(year ? ` ${year}${chapter && pages ? `:${pages}` : ''}.` : '')
      tail(words.available)
      break
    }
  }
  return out.map((segment, index) => (index === 0 ? { ...segment, text: segment.text.replace(/^\s+/, '') } : segment)).filter((segment) => segment.text)
}

/** Isti zapis kao običan tekst. */
export function referenceText(source: ManuscriptSourceV1, options: ReferenceFormatOptions = {}): string {
  return referenceSegments(source, options).map((segment) => segment.text).join('').replace(/\s+/g, ' ').trim()
}
