// Izvori u uputi modelu: stalni id, ključ autor-godina, porijeklo koje je istinito i dokazi
// (izvadak sažetka, odlomci punog teksta) umjesto samih naslova. Čisto i determinističko.
//
// Proračun: `budget` (ContextLimits.sourcesChars) pokriva retke izvora bez odlomaka i sve
// izvatke sažetaka. Izvori s odlomcima uvijek se prikazuju s odlomcima jer njihov broj već
// određuju evidenceTop i evidenceExtra (redoslijed rezanja u index.ts ostaje isti).
import { MARKERS } from '../../academic/markers'
import type { SectionRole } from '../../academic/section-roles'
import { rankPassages } from '../../evidence/rank'
import { tokenize } from '../../evidence/text'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { isInitials, normalizeAuthor, splitName } from '../sources/normalize'
import { FULL_TEXT_LABEL, METADATA_ONLY, NOT_IN_LIST, PROVENANCE_LABEL, sourceProvenance } from '../../manuscript/source-provenance'
import { clip } from './budget'
import { fenceData } from './fence'

export { FULL_TEXT_LABEL, METADATA_ONLY, NOT_IN_LIST, PROVENANCE_LABEL, sourceProvenance, type SourceProvenance } from '../../manuscript/source-provenance'

/** Izvadak sažetka: dulji za prve izvore, kraći kad ne stane. */
export const ABSTRACT_EXCERPT_CHARS = 600
const ABSTRACT_SHORT_CHARS = 280
const PASSAGE_QUOTE_CHARS = 700
const TITLE_CHARS = 220
const VENUE_CHARS = 120
const LOCATOR_CHARS = 120

const TYPE_LABEL: Readonly<Record<string, string>> = {
  article: 'članak',
  preprint: 'preprint',
  book: 'knjiga',
  chapter: 'poglavlje u knjizi',
  conference: 'konferencijski rad',
  report: 'izvještaj',
  thesis: 'ocjenski rad',
  legal: 'pravni izvor',
  dataset: 'skup podataka',
}

/**
 * "Prezime, Ime" a ne popis punih imena: prezime ne počinje inicijalom, a jedna je riječ, počinje
 * česticom, ili je ime samo od inicijala ili ime s inicijalima iza imena ("Jeroen K. G."). Popis
 * "J. Smith, A. Jones" ostaje dva autora.
 */
function familyGivenPair(pieces: string[]): boolean {
  if (pieces.length !== 2) return false
  const family = pieces[0].split(' ')
  const given = pieces[1].split(' ')
  if (isInitials(family[0])) return false
  return family.length === 1 || given.length === 1 || /^\p{Ll}/u.test(family[0]) || given.every((token) => isInitials(token)) || (!isInitials(given[0]) && given.some((token) => isInitials(token)))
}

/**
 * Prezimena iz "Prezime, Ime; Prezime, Ime" ili studentova zapisa ("Ime Prezime, Ime Prezime").
 * Čestice ostaju u prezimenu ("de Vreese"), a inicijali nikad nisu prezime ("Hopster, Jeroen K. G.").
 */
export function familyNames(authors: string | undefined): string[] {
  const raw = (authors ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return []
  const listed = /;/.test(raw)
  const out: string[] = []
  for (const part of raw.split(/;|&|\s+and\s+/i).map((item) => item.trim()).filter(Boolean)) {
    if (!part.includes(',')) { out.push(splitName(part).family); continue }
    const pieces = part.split(',').map((item) => item.trim()).filter(Boolean)
    if (listed || familyGivenPair(pieces)) out.push(normalizeAuthor({ family: pieces[0], given: pieces.slice(1).join(' ') }).family)
    else for (const name of pieces) out.push(splitName(name).family)
  }
  return out.filter((family) => family && !isInitials(family))
}

/** Ključ za citat po hrvatskoj konvenciji: do tri prezimena, a za više od tri prvo prezime i "i sur.". */
export function authorKey(families: readonly string[]): string | null {
  if (!families.length) return null
  if (families.length > 3) return `${families[0]} i sur.`
  if (families.length === 1) return families[0]
  return `${families.slice(0, -1).join(', ')} i ${families[families.length - 1]}`
}

/** Tekst iz registra kao čisti tekst (JATS i HTML oznake i nevidljivi znakovi smjera van, entiteti dekodirani). */
export function cleanAbstract(text: string | undefined): string {
  return (text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[name] ?? ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
}

function locatorOf(urlOrDoi: string | undefined): string | null {
  const value = urlOrDoi?.trim()
  if (!value) return null
  const doi = value.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\S+)$/i)?.[1] ?? (/^10\.\d{4,9}\/\S+$/.test(value) ? value : null)
  return clip(doi ? `doi:${doi}` : value, LOCATOR_CHARS)
}

function pageOf(passage: EvidenceSnapshot): string {
  if (passage.pageLabel === null || passage.pageKind === 'none') return `bez paginacije, odl. ${passage.passage}`
  if (passage.pageKind === 'physical') return `str. ${passage.pageLabel} fizička, ${MARKERS.checkPage}`
  return `str. ${passage.pageLabel}`
}

/** Pojmovi uloge dijela: teorija traži pojmove i pristupe, analiza podatke i slučaj. */
const ROLE_TERMS: Partial<Record<SectionRole, string>> = {
  teorija: 'teorija teorijski pojam koncept definicija pristup okvir ideologija stil perspektiva theory theoretical concept conceptual definition approach framework ideology style perspective',
  pregled_literature: 'teorija pristup istraživanje pregled literatura perspektiva theory approach research review literature perspective',
  metodologija: 'metoda analiza sadržaja uzorak kodiranje podaci method content analysis sample coding data measurement',
  analiza: 'analiza podaci slučaj empirijski izbori kampanja rezultati nalazi analysis data case empirical election campaign results findings evidence',
  rezultati: 'rezultati nalazi podaci analiza empirijski results findings data analysis empirical',
  rasprava: 'rasprava usporedba nalazi implikacije discussion comparison findings implications',
}

export interface SourceFocus {
  /** Naslov aktivnog dijela. */
  title?: string
  /** Plan za ovaj dio i tema rada. */
  text?: string
  role?: SectionRole | null
}

interface Entry {
  key: string
  index: number
  source: ManuscriptSourceV1 | null
  passages: EvidenceSnapshot[]
  abstract: string
  score: number
}

function headOf(entry: Entry, fullText: boolean): string {
  if (!entry.source) {
    return `[${entry.key}] (bez metapodataka; odlomci iz datoteke src:${entry.passages[0]?.sourceId ?? ''}) | ${NOT_IN_LIST} | ${FULL_TEXT_LABEL}`
  }
  const source = entry.source
  const author = authorKey(familyNames(source.authors)) ?? 'autor nepoznat'
  const year = source.year?.trim() || 'godina nepoznata'
  const parts = [
    `[${entry.key}] ${author} (${year})`,
    clip(cleanAbstract(source.title) || 'naslov nepoznat', TITLE_CHARS),
    ...(cleanAbstract(source.venue) ? [clip(cleanAbstract(source.venue), VENUE_CHARS)] : []),
    ...(source.type && TYPE_LABEL[source.type] ? [TYPE_LABEL[source.type]] : []),
    ...(locatorOf(source.urlOrDoi) ? [locatorOf(source.urlOrDoi) as string] : []),
    [PROVENANCE_LABEL[sourceProvenance(source)], ...(fullText ? [FULL_TEXT_LABEL] : [])].join('; '),
  ]
  return parts.join(' | ')
}

function passageLines(entry: Entry): string[] {
  return entry.passages.map((passage, index) => `  [${entry.key}.${index + 1}, ${pageOf(passage)}] "${clip(passage.text.replace(/\s+/g, ' ').trim(), PASSAGE_QUOTE_CHARS)}"`)
}

function render(entry: Entry, abstractChars: number, fullText: boolean, compact = false): string {
  const lines = [headOf(entry, fullText)]
  const abstract = abstractChars > 0 && entry.abstract ? clip(entry.abstract, abstractChars) : ''
  if (abstract) lines.push(`  sažetak (izvadak): ${abstract}`)
  lines.push(...passageLines(entry))
  if (!compact && !abstract && !entry.passages.length) lines[0] += ` | ${METADATA_ONLY}`
  return lines.join('\n')
}

function rank(entries: Entry[], focus: SourceFocus): void {
  const title = tokenize(focus.title ?? '')
  const query = [...title, ...title, ...tokenize(focus.text ?? ''), ...tokenize((focus.role && ROLE_TERMS[focus.role]) || '')]
  const documents = entries.map((entry, position) => ({
    id: String(position).padStart(6, '0'),
    sourceId: entry.key,
    pageLabel: null,
    pageKind: 'none' as const,
    passage: 0,
    text: [entry.source?.title ?? '', entry.source?.title ?? '', entry.source?.venue ?? '', entry.abstract, ...entry.passages.map((passage) => passage.text)].join(' '),
    charStart: 0,
    charEnd: 0,
  }))
  for (const { passage, score } of rankPassages(query, documents)) entries[Number(passage.id)].score = score
}

export interface SourceBlockInput {
  sources: readonly ManuscriptSourceV1[]
  /** Odlomci koji već jesu u proračunu (evidenceTop/evidenceExtra), redom kako ih je klijent rangirao. */
  passages?: readonly EvidenceSnapshot[]
  focus?: SourceFocus
  /** Znakovi za retke izvora bez odlomaka i izvatke sažetaka. */
  budget: number
  /** Bez sažetaka (provjera citata: samo popis s porijeklom). */
  compact?: boolean
}

/** Pravila koja idu uz blok izvora (izvan ograde, jer su uputa, ne podaci). */
export const SOURCE_RULES = [
  'PRAVILA ZA IZVORE:',
  '- [I1], [I2] ... su stalni id-ovi izvora (redom popisa rada), [I1.1] id odlomka iz punog teksta izvora. Ključ za citat je autor i godina iz retka izvora.',
  `- Porijeklo: "${PROVENANCE_LABEL.registry}" znači da su autori, godina i naslov iz bibliografskog registra, ne da je itko izvor pročitao; "${PROVENANCE_LABEL.student}" znači da ga je student dodao; "${FULL_TEXT_LABEL}" znači da su odlomci izvučeni iz punog teksta.`,
  '- O sadržaju izvora tvrdi samo ono što piše u njegovu izvatku sažetka ili odlomcima ispod. Ne zaključuj o sadržaju iz naslova.',
  `- Izvor s oznakom "${METADATA_ONLY}" smiješ spomenuti samo kao postojeću literaturu, bez tvrdnje o tome što u njemu piše; tvrdnja kojoj treba takav izvor nosi ${MARKERS.needsSource}.`,
  `- Citiraj u citatnom dijalektu ovog rada. Stranicu uzmi samo iz oznake "str." uz odlomak; za tvrdnju iz sažetka, iz odlomka bez paginacije ili sa stranicom za provjeru stavi ${MARKERS.checkPage} umjesto stranice.`,
  `- Odlomak izvora koji ${NOT_IN_LIST} smiješ koristiti, ali tvrdnja iz njega nosi ${MARKERS.needsSource} dok ga student ne doda na popis.`,
  '- Ne izmišljaj izvore, autore, godine, stranice ni brojke.',
].join('\n')

const NO_SOURCES = '- Nema dodanih izvora. Ne izmišljaj izvore ni bibliografske podatke.'

/**
 * Blok izvora za uputu. Redoslijed: izvori s odlomcima, zatim po relevantnosti za dio (BM25 nad
 * naslovom, sažetkom i odlomcima, uz pojmove uloge), zatim redom popisa. Retci izvora bez odlomaka
 * ulaze dok stanu u proračun; ostatak sažima jedan redak. Zatim se redom ranga dodaju izvaci sažetaka
 * (puni, pa kraći) dok stanu. Izvor kojem u uputi nije ostao ni sažetak ni odlomak nosi METADATA_ONLY.
 */
export function buildSourceBlock({ sources, passages = [], focus = {}, budget, compact = false }: SourceBlockInput): string {
  const byId = new Map<string, Entry>()
  const entries: Entry[] = sources.map((source, index) => {
    const entry: Entry = { key: `I${index + 1}`, index, source, passages: [], abstract: compact ? '' : cleanAbstract(source.abstract), score: 0 }
    if (!byId.has(source.id)) byId.set(source.id, entry)
    return entry
  })
  let orphans = 0
  for (const passage of passages) {
    let entry = byId.get(passage.sourceId)
    if (!entry) {
      orphans += 1
      entry = { key: `X${orphans}`, index: sources.length + orphans, source: null, passages: [], abstract: '', score: 0 }
      byId.set(passage.sourceId, entry)
      entries.push(entry)
    }
    entry.passages.push(passage)
  }
  if (!entries.length) return NO_SOURCES
  rank(entries, focus)
  const ordered = [...entries].sort((a, b) => Number(b.passages.length > 0) - Number(a.passages.length > 0) || b.score - a.score || a.index - b.index)
  const position = new Map(ordered.map((entry, at) => [entry, at]))
  const byRank = (a: Entry, b: Entry) => (position.get(a) ?? 0) - (position.get(b) ?? 0)
  const fullText = (entry: Entry) => entry.passages.length > 0

  // Izvori s odlomcima su izvan proračuna (broj odlomaka već je ograničen); ostali ulaze dok stanu.
  const shown = ordered.filter((entry) => entry.passages.length > 0)
  const rest = ordered.filter((entry) => entry.passages.length === 0)
  const omittedNote = (count: number) => `- (još ${count} izvora nije prikazano zbog ograničenja konteksta: ne citiraj ih i ne pripisuj im tvrdnje)`
  let used = 0
  let index = 0
  for (; index < rest.length; index += 1) {
    const cost = render(rest[index], 0, false, compact).length + 1
    const note = index + 1 < rest.length ? omittedNote(rest.length - index - 1).length + 1 : 0
    if (used + cost + note > budget) break
    used += cost
    shown.push(rest[index])
  }
  const omitted = rest.length - index
  if (omitted) used += omittedNote(omitted).length + 1

  // Izvaci sažetaka redom ranga dok stanu u preostali proračun.
  const abstractChars = new Map<Entry, number>()
  if (!compact) {
    const ranked = shown.filter((entry) => entry.abstract).sort(byRank)
    for (const size of [ABSTRACT_EXCERPT_CHARS, ABSTRACT_SHORT_CHARS]) {
      for (const entry of ranked) {
        if (abstractChars.has(entry)) continue
        const extra = render(entry, size, fullText(entry)).length - render(entry, 0, fullText(entry)).length
        if (used + extra > budget) continue
        used += extra
        abstractChars.set(entry, size)
      }
    }
  }

  const lines = shown
    .sort(byRank)
    .map((entry) => render(entry, abstractChars.get(entry) ?? 0, fullText(entry), compact))
  if (omitted) lines.push(omittedNote(omitted))
  return lines.join('\n')
}

/** Blok s pravilima i ogradom: sažeci i odlomci dolaze iz tuđih dokumenata, pa su podaci. */
export function formatSourceSection(input: SourceBlockInput): string {
  if (!input.sources.length && !input.passages?.length) return NO_SOURCES
  return `${SOURCE_RULES}\n${fenceData('izvori rada', buildSourceBlock(input))}`
}
