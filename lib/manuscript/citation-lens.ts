// Klik na citat: gdje u odlomku rukopisa stoje citati i na koje izvore s popisa upućuju. Izvor razrješava isti parser
// kao lokalna provjera citata (citationUsage, citedSourceOrder), pojedinačno za svaki navod, pa ploča i provjera ne mogu
// misliti na različite izvore. Čisto, bez mreže i modela. Oblik citata se ne ocjenjuje: to radi Lekta.
import { familyNames } from '../academic/source-names'
import { citationUsage, citedSourceOrder, splitSentences } from './citation-check'
import { areReferenceNumbers, squareNumbers } from './citation-keys'
import { footnotePieces } from './footnote-citations'
import { inlineFootnote } from './footnotes'
import type { ManuscriptSourceV1 } from './types'

/** Jedan znak na mjestu atoma (fusnota, prijelom retka): pomak u tekstu odgovara položaju u uređivaču. */
export const ATOM = '\uFFFC'

/** Tekst jednog odlomka; `notes` su bilješke po pomaku atoma. */
export interface LensBlock { text: string; notes: ReadonlyMap<number, string> }

export interface CitationRef {
  /** Navod kako stoji u tekstu ("Horvat, 2020, str. 12", "[3]"). */
  raw: string
  /** Izvor s popisa; null kad ga na popisu nema. */
  sourceId: string | null
  /** Godina izvora na popisu kad se razlikuje od godine u navodu. */
  listYear?: string
  /** Drugi izvori istog autora i godine kojima navod jednako odgovara. */
  alsoMatches: string[]
  /** Stranice navedene uz citat. */
  pages: string[]
}

export interface CitationSpot {
  start: number
  end: number
  kind: 'zagrada' | 'narativni' | 'broj' | 'fusnota'
  refs: CitationRef[]
  /** Tekst fusnote. */
  note?: string
}

const YEAR = String.raw`(?:1[5-9]|20)\d{2}[a-z]?`
const PARENS = /\(([^()]{1,200})\)/g
const PAREN_NUMBERS = /^\s*\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\s*$/
const YEAR_ONLY = new RegExp(`^\\s*${YEAR}\\.?(?:\\s*[,:].*)?$`)
/** Uvodna riječ rečenice nije dio imena autora; "Budući da Horvat (2020)" inače izgleda kao prezime s česticom "da". */
const INTRO = /^(?:Budući\s+da|Prema|Kako|Kao|Sukladno|Vidi|Usporedi|Za|Uz|Kod|Po|Dok|Iako|Premda|Ako|Kad|Kada|Jer|I|Te|No|U|Na|Iz)\s+(?:i\s+)?(?=\p{Lu})/u
/** Ime neposredno ispred "(2020)": "Horvat", "Horvat i Kovač", "Horvat i sur.". */
const NAME_BEFORE = /\p{Lu}[\p{L}'’-]+(?:[\s,]+(?:i|te|sur\.|suradnici|dr\.|van|von|de|del|di|da|\p{Lu}[\p{L}'’-]+))*\s*$/u
/** Navod preko drugog izvora: student je čitao ovaj iza riječi "prema". */
const SECONDARY = /(?:\bprema|\bcitirano (?:u|prema)|\bas cited in)\s+/i
/** "Horvat i sur. (2020)": rez rečenica u provjeri citata dijeli tekst iza "sur.", pa se izvor traži bez te kratice. */
const CO_AUTHORS = /\s+(?:i|te)\s+(?:sur\.|suradnici|dr\.)/u
const MARKER = /\[[^\]]*\]/g

function pagesOf(raw: string): string[] {
  const match = /(?:(?<!\p{L})(?:str|s|pp?)\.\s*|\d{4}[a-z]?\s*:\s*)(\d{1,5})(?:\s*[–-]\s*(\d{1,5}))?/u.exec(raw)
  if (!match) return []
  const from = Number(match[1])
  const to = match[2] ? Number(match[2]) : from
  return Array.from({ length: Math.max(1, Math.min(to - from + 1, 50)) }, (_, index) => String(from + index))
}

const firstFamily = (source: ManuscriptSourceV1): string => (familyNames(source.authors)[0] ?? '').toLowerCase()

/** Izvor za jedan navod zapisan kao samostalan tekst; null kad parser u njemu ne vidi citat. */
function resolve(text: string, raw: string, sources: readonly ManuscriptSourceV1[]): CitationRef | null {
  const usage = citationUsage(text, sources)
  const pages = pagesOf(raw)
  if (!usage.cited.length) return usage.unmatched.length || usage.numeric ? { raw, sourceId: null, alsoMatches: [], pages } : null
  // `cited` ide redom popisa literature; navod je djelo koje u tekstu stoji prvo.
  const order = citedSourceOrder(text, sources)
  const source = sources[order[0] ?? usage.cited[0]]
  if (!order.length) return { raw, sourceId: source.id, listYear: source.year?.trim().slice(0, 4), alsoMatches: [], pages }
  // "2020a" i "2020b" istog autora parser ne razlikuje: prešutan izbor prvog pokazao bi krivi izvor kao siguran.
  const family = firstFamily(source)
  const alsoMatches = usage.numeric || !family ? [] : sources.filter((other) => other.id !== source.id && firstFamily(other) === family && citedSourceOrder(text, [other]).length > 0).map((other) => other.id)
  return { raw, sourceId: source.id, alsoMatches, pages }
}

/** Navodi unutar jedne zagrade: više izvora odvaja točka sa zarezom, isti autor može imati više godina. */
function parenRefs(inner: string, sources: readonly ManuscriptSourceV1[]): CitationRef[] {
  const refs: CitationRef[] = []
  let author = ''
  for (const piece of inner.split(';')) {
    const raw = piece.trim()
    const read = raw.replace(MARKER, ' ').split(SECONDARY).pop()?.trim() ?? ''
    const clean = author && YEAR_ONLY.test(read) ? `${author}, ${read}` : read
    const year = new RegExp(`[,\\s](${YEAR})(?!\\d)`).exec(clean)
    if (!year) continue
    // Otvorena oznaka [TREBA IZVOR] nije navod, a zagrada bez nje parseru izgleda kao običan citat.
    const ref = resolve(`(${clean})`, raw, sources)
    const name = clean.slice(0, year.index).replace(/[,\s]+$/, '')
    // "(u razdoblju od 2015)" nije citat: navod bez izvora na popisu mora imati ime velikim slovom.
    if (!ref || (!ref.sourceId && !/\p{Lu}/u.test(name))) continue
    refs.push(ref)
    author = name
    for (const extra of clean.slice(year.index + year[0].length).matchAll(new RegExp(`,\\s*(${YEAR})(?=\\s*(?:,|$))`, 'g'))) {
      const more = resolve(`(${author}, ${extra[1]})`, `${author}, ${extra[1]}`, sources)
      if (more?.sourceId && !more.listYear) refs.push(more)
    }
  }
  return refs
}

function numberRefs(list: string, raw: string, sources: readonly ManuscriptSourceV1[]): CitationRef[] {
  const refs: CitationRef[] = []
  for (const token of list.split(/[,;]/)) {
    const [from, to] = token.split(/[–-]/).map((part) => Number(part.trim()))
    for (let n = from; n <= Math.min(to || from, from + 20); n += 1) refs.push({ raw: `[${n}]`, sourceId: sources[n - 1]?.id ?? null, alsoMatches: [], pages: pagesOf(raw) })
  }
  return refs
}

function noteRefs(note: string, sources: readonly ManuscriptSourceV1[]): CitationRef[] {
  const inParens = [...note.matchAll(PARENS)].flatMap((match) => parenRefs(match[1], sources))
  if (inParens.length) return inParens
  return footnotePieces(note).flatMap((piece) => resolve(`Tvrdnja.${inlineFootnote(piece.raw)}`, piece.raw, sources) ?? [])
}

/** Zagrada "(Horvat, 2020)" bilo gdje u sekciji: tada "(3)" nije broj izvora (isto pravilo kao u provjeri citata). */
export function usesAuthorYear(texts: readonly string[]): boolean {
  return texts.some((text) => [...text.matchAll(PARENS)].some((match) => !YEAR_ONLY.test(match[1]) && !PAREN_NUMBERS.test(match[1]) && parenRefs(match[1], []).length > 0))
}

/** Citati odlomka redom pojave. Narativni oblik bez izvora na popisu je `uncertain`: "U Zagrebu (2020)" nije citat. */
export function citationSpots(block: LensBlock, sources: readonly ManuscriptSourceV1[], options: { parenNumbers?: boolean } = {}): Array<CitationSpot & { uncertain?: boolean }> {
  const { text } = block
  const out: Array<CitationSpot & { uncertain?: boolean }> = []
  let previousEnd = 0
  for (const match of text.matchAll(PARENS)) {
    const at = match.index ?? 0
    const end = at + match[0].length
    if (PAREN_NUMBERS.test(match[1])) {
      if (options.parenNumbers && areReferenceNumbers(match[1].trim(), { before: text.slice(Math.max(0, at - 40), at), after: text.slice(end, end + 8), count: sources.length })) out.push({ start: at, end, kind: 'broj', refs: numberRefs(match[1], match[0], sources) })
    } else if (YEAR_ONLY.test(match[1])) {
      const before = text.slice(Math.max(previousEnd, at - 120), at)
      const name = NAME_BEFORE.exec(before)
      if (name) {
        const lead = INTRO.exec(name[0])?.[0].length ?? 0
        const start = at - name[0].length + lead
        const raw = text.slice(start, end)
        const ref = resolve(raw.replace(MARKER, ' ').replace(CO_AUTHORS, ''), raw, sources) ?? { raw, sourceId: null, alsoMatches: [], pages: pagesOf(raw) }
        out.push({ start, end, kind: 'narativni', refs: [ref], ...(ref.sourceId ? {} : { uncertain: true }) })
      }
    } else {
      const refs = parenRefs(match[1], sources)
      if (refs.length) out.push({ start: at, end, kind: 'zagrada', refs })
    }
    previousEnd = end
  }
  for (const { raw, at, inner } of squareNumbers(text, sources.length)) out.push({ start: at, end: at + raw.length, kind: 'broj', refs: numberRefs(inner, raw, sources) })
  for (const [start, note] of block.notes) out.push({ start, end: start + 1, kind: 'fusnota', refs: noteRefs(note, sources), note })
  return out.sort((a, b) => a.start - b.start)
}

/** Kraj rečenice iza znaka fusnote ("tvrdnja.¹ Sljedeća rečenica"). */
const AFTER_NOTE = new RegExp(`(?<=[.!?…]["”)]?${ATOM}+)\\s+(?=[\\p{Lu}„"“(])`, 'u')
const collapse = (text: string): string => text.replace(/\s+/g, ' ')

/** Rečenice odlomka; razmaci su svedeni na jedan, atomi ostaju. */
export function lensSentences(text: string): string[] {
  const out: string[] = []
  for (const sentence of splitSentences(text).flatMap((item) => item.split(AFTER_NOTE))) {
    if (/\s(?:i|te) sur\.$/.test(out[out.length - 1] ?? '')) out[out.length - 1] += ` ${sentence}`
    else out.push(sentence)
  }
  return out
}

export interface CitedSentence {
  /** Rečenica za prikaz, bez znakova fusnota. */
  text: string
  /** Tvrdnja bez citata: po njoj se traži najbliži odlomak. */
  claim: string
  /** Rečenice odlomka od kojih se sastoji, sa zapisom ^[bilješka], za usporedbu s ranijom provjerom. */
  parts: string[]
}

const WORDS = /\p{L}{3,}/gu

/** Rečenica koju citat nosi. Citat iza točke ("Tvrdnja. (Horvat, 2020)") pripada rečenici ispred njega. */
export function sentenceOf(block: LensBlock, spot: Pick<CitationSpot, 'start'>, spots: readonly CitationSpot[]): CitedSentence {
  const sentences = lensSentences(block.text)
  const offset = collapse(block.text.slice(0, spot.start)).trimStart().length
  const noteTexts = [...block.notes].sort(([a], [b]) => a - b).map(([, note]) => note)
  const ranges: Array<{ from: number; text: string; full: string }> = []
  let from = 0
  let nextNote = 0
  // Atom koji nije fusnota (prijelom retka) nema bilješku: broji se po stvarnim pomacima.
  const atoms = [...block.text].flatMap((char, index) => (char === ATOM ? [block.notes.has(index)] : []))
  let nextAtom = 0
  for (const text of sentences) {
    const full = text.replace(new RegExp(ATOM, 'g'), () => (atoms[nextAtom++] ? inlineFootnote(noteTexts[nextNote++] ?? '') : ' '))
    ranges.push({ from, text, full })
    from += text.length + 1
  }
  let index = ranges.findIndex((range) => offset < range.from + range.text.length + 1)
  if (index < 0) index = ranges.length - 1
  if (index < 0) return { text: '', claim: '', parts: [] }
  const raws = spots.map((item) => collapse(block.text.slice(item.start, item.end)))
  const claimOf = (text: string) => collapse(raws.reduce((rest, raw) => rest.replace(raw, ' '), text).replace(new RegExp(ATOM, 'g'), ' ')).trim()
  const wanted = (claimOf(ranges[index].text).match(WORDS)?.length ?? 0) < 2 && index > 0 ? [ranges[index - 1], ranges[index]] : [ranges[index]]
  return {
    text: collapse(wanted.map((range) => range.text).join(' ').replace(new RegExp(ATOM, 'g'), '')).trim(),
    claim: wanted.map((range) => claimOf(range.text)).join(' ').trim(),
    parts: wanted.map((range) => collapse(range.full).trim()),
  }
}
