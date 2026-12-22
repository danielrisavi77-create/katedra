/**
 * Provjera citata po poglavlju (F5, korak 3). Dva sloja: deterministicko lokalno skeniranje teksta
 * (oznake, citati u tekstu naspram popisa izvora, brojke bez izvora) i AI provjera sadrzajne potpore
 * tvrdnje (upute modelu sastavlja server: lib/server/writing-engine). Ovo je SADRZAJNA provjera: ne tvrdi nista o bibliografskoj mehanici ni obliku citata,
 * to je iskljucivo posao Lekte.
 */

import { firstAuthorLabel } from '../academic/author-names'
import { isAuthorlessLegal, matchesLegalKey } from '../academic/legal-source'
import { familyNames } from '../academic/source-names'
import { institutionName } from '../server/sources/normalize'
import { MARKERS } from '../academic/markers'
import { footnotePieces, resolveFootnotePiece, type FootnotePiece } from './footnote-citations'
import { checkNumbersInSources, sourceMaterials, type CitedSentence, type NumberFinding } from '../quality/claims/number-in-source'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export type CitationProblem =
  | 'bez_izvora'
  | 'izvor_ne_podupire'
  | 'brojka_nije_u_izvoru'
  | 'provjeri_stranicu'
  | 'izvor_nije_na_popisu'
  /** Lokalno: oznaka koju je Katedra ostavila umjesto izmisljanja. */
  | 'oznaka'
  /** Lokalno: brojka ili postotak bez citata u blizini. */
  | 'brojka_bez_izvora'
  /** Lokalno (number-in-source): brojke nema u građi citiranog izvora, a ima je u građi drugog izvora rada. */
  | 'brojka_iz_drugog_izvora'
  /** Lokalno (number-in-source): brojke nema u prikazanoj građi citiranog izvora (sažetak, odlomci). */
  | 'brojka_nije_u_gradi'

/**
 * Odnos građe citiranog izvora prema tvrdnji (katedra-pkg pisanje_dokazi.md §2.1): `contextualizes` nije
 * isto što i `supports`, a `contradicts` se čuva i iznosi, ne briše. `unknown`: za izvor nije prikazana
 * građa (samo metapodaci), pa potpora nije procijenjena.
 */
export type CitationRelation = 'supports' | 'contextualizes' | 'contradicts' | 'unknown'

export type CitationSeverity = 'kriticno' | 'vazno' | 'sitno'
export type CitationOrigin = 'local' | 'ai' | 'both'

export interface CitationFinding {
  id: string
  /** Tocna recenica iz teksta poglavlja (najvise 200 znakova). */
  quote: string
  problem: CitationProblem
  note: string
  severity: CitationSeverity
  origin: CitationOrigin
  /** Citat je pronadjen u tekstu poglavlja pa ga je moguce istaknuti. */
  located: boolean
  /** Odnos citiranog izvora prema tvrdnji, kad ga je provjera utvrdila. */
  relation?: CitationRelation
  /** Ključ citiranog izvora u uputi ("I3"), kad ga je provjera navela. */
  sourceKey?: string
}

export interface CitationCounts {
  total: number
  kriticno: number
  vazno: number
  sitno: number
  /** Koliko od nalaza su oznake (TREBA IZVOR, PROVJERI ...). */
  markers: number
}

export interface LocalCitationScan {
  findings: CitationFinding[]
  /** Izvori s popisa koje ovo poglavlje nigdje ne citira (informativno). */
  uncitedSources: string[]
  citationsInText: number
}

export const PROBLEM_LABEL: Record<CitationProblem, string> = {
  bez_izvora: 'Bez izvora',
  izvor_ne_podupire: 'Izvor ne podupire tvrdnju',
  brojka_nije_u_izvoru: 'Brojka nije u izvoru',
  provjeri_stranicu: 'Provjeri stranicu',
  izvor_nije_na_popisu: 'Izvor nije na popisu',
  oznaka: 'Oznaka u tekstu',
  brojka_bez_izvora: 'Brojka bez izvora',
  brojka_iz_drugog_izvora: 'Brojka iz drugog izvora',
  brojka_nije_u_gradi: 'Brojka nije u građi izvora',
}

export const RELATION_LABEL: Record<CitationRelation, string> = {
  supports: 'Izvor podupire tvrdnju',
  contextualizes: 'Izvor samo kontekstualizira tvrdnju',
  contradicts: 'Izvor proturječi tvrdnji',
  unknown: 'Građa izvora nije prikazana',
}
export const RELATIONS: ReadonlySet<string> = new Set<string>(['supports', 'contextualizes', 'contradicts', 'unknown'])

/**
 * Odnos koji smije stajati uz problem. `supports` ide samo uz `provjeri_stranicu`: izvor nosi tvrdnju, nepotvrđena je
 * samo stranica. Uz ostale probleme (npr. izvor_ne_podupire) `supports` je proturječan pa se odbacuje, a nalaz ostaje.
 */
export function relationForProblem(problem: string, relation: unknown): CitationRelation | undefined {
  if (typeof relation !== 'string' || !RELATIONS.has(relation)) return undefined
  if (relation === 'supports' && problem !== 'provjeri_stranicu') return undefined
  return relation as CitationRelation
}

export const SEVERITY_LABEL: Record<CitationSeverity, string> = { kriticno: 'Kritično', vazno: 'Važno', sitno: 'Sitno' }
const SEVERITY_RANK: Record<CitationSeverity, number> = { kriticno: 0, vazno: 1, sitno: 2 }
/** Problemi koje smije prijaviti AI provjera (lokalni problemi nisu na popisu). */
export const AI_PROBLEMS: ReadonlySet<string> = new Set<string>(['bez_izvora', 'izvor_ne_podupire', 'brojka_nije_u_izvoru', 'provjeri_stranicu', 'izvor_nije_na_popisu'])
const QUOTE_MAX = 200

/** Oznaka za vrijednost koju student tek prikuplja (uz četiri fiksne); opis uz dvotočku je slobodan, pa je na popisu predložak. */
export const DATA_MARKER_TEMPLATE = '[PODATAK: opis]'
export const MARKER_LIST = [MARKERS.needsSource, MARKERS.checkPage, MARKERS.checkArticle, MARKERS.checkGazette, DATA_MARKER_TEMPLATE] as const
const DATA_MARKER_RE = /^\[PODATAK:/
const DATA_MARKER_NOTE = 'Vrijednost je označena kao podatak koji tek treba prikupiti. Upiši stvarnu vrijednost iz svoje građe ili izbriši tvrdnju prije predaje.'
const MARKER_SEVERITY: Record<string, CitationSeverity> = {
  [MARKERS.needsSource]: 'vazno',
  [MARKERS.checkPage]: 'sitno',
  [MARKERS.checkArticle]: 'sitno',
  [MARKERS.checkGazette]: 'sitno',
}
const MARKER_NOTE: Record<string, string> = {
  [MARKERS.needsSource]: 'Tvrdnja čeka izvor. Dodaj izvor koji je doista imaš, ili je ukloni.',
  [MARKERS.checkPage]: 'Stranica nije potvrđena. Provjeri je u samom izvoru prije predaje.',
  [MARKERS.checkArticle]: 'Broj članka nije potvrđen. Provjeri ga u propisu prije predaje.',
  [MARKERS.checkGazette]: 'Broj Narodnih novina nije potvrđen. Provjeri ga prije predaje.',
}

const markerPattern = /\[(?:TREBA IZVOR|PROVJERI STR\.|PROVJERI ČL\.|PROVJERI NN BR\.|PODATAK:[^\]\n]*)\]/g

/** Razdvaja tekst na dijelove: obicni tekst i oznake, za isticanje u sucelju. */
export function splitMarkers(text: string): Array<{ text: string; marker: boolean }> {
  const parts: Array<{ text: string; marker: boolean }> = []
  let last = 0
  for (const match of text.matchAll(markerPattern)) {
    const index = match.index ?? 0
    if (index > last) parts.push({ text: text.slice(last, index), marker: false })
    parts.push({ text: match[0], marker: true })
    last = index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last), marker: false })
  return parts
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
}
function normalizeQuote(value: string): string { return fold(value).replace(/\s+/g, ' ').trim() }
function trimQuote(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > QUOTE_MAX ? `${clean.slice(0, QUOTE_MAX - 1).trimEnd()}…` : clean
}

const ABBREVIATION = /(?:\b(?:str|br|npr|tzv|čl|god|usp|vol|izd|ur|prev|sl|tbl|op|cit|itd|itsl|dr|prof|sc|mr|tj|ibid|pp|st|stavak|al|et al)|\b\p{Lu})\.$/iu

/** Recenice s ocuvanim abrevijaturama i citatima ("str. 12", "J. Smith"). */
export function splitSentences(text: string): string[] {
  const rough = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=[\p{Lu}„"“(\[])/u)
  const merged: string[] = []
  for (const piece of rough) {
    const previous = merged[merged.length - 1]
    if (previous && ABBREVIATION.test(previous)) merged[merged.length - 1] = `${previous} ${piece}`
    else merged.push(piece)
  }
  return merged.filter((sentence) => sentence.trim().length > 0)
}

interface ParsedCitation { raw: string; kind: 'author-year' | 'numeric' | 'footnote'; author?: string; year?: string; numbers?: number[]; piece?: FootnotePiece }

const YEAR = /(?:1[5-9]|20)\d{2}[a-z]?/
function parseAuthorYear(part: string): ParsedCitation | null {
  const cleaned = part.replace(/^\s*(?:usp\.|vidi|v\.|npr\.|cf\.)\s*/i, '').trim()
  const match = cleaned.match(new RegExp(`^(.*?)[,\\s]+(${YEAR.source})\\.?(?:\\s*[,:]\\s*.*)?$`, 'u'))
  if (!match) return null
  const author = match[1].replace(/\s+(?:et al\.?|i sur\.?|i dr\.?)$/i, '').trim()
  if (!author || !/\p{L}{2}/u.test(author) || /^\d/.test(author)) return null
  return { raw: part.trim(), kind: 'author-year', author, year: match[2].slice(0, 4) }
}

/**
 * Citat uz koji stoji [TREBA IZVOR] ("(Montgomery 2018, [TREBA IZVOR])", "(Ilišin, 2011) [TREBA IZVOR]"): sekundarni navod
 * čiji izvornik nije na popisu. Uputa engina to izričito dopušta, a oznaka je već otvoreni nalaz, pa se citat ne prijavljuje
 * još jednom kao "izvor nije na popisu".
 */
export function isMarkedCitation(sentence: string, raw: string): boolean {
  if (/\[TREBA IZVOR\]/.test(raw)) return true
  const at = sentence.indexOf(raw)
  if (at < 0) return false
  const rest = sentence.slice(at + raw.length)
  return /^[^()]*?\)\s*[.,;]?\s*\[TREBA IZVOR\]/.test(rest)
}

function parseNumbers(inner: string): number[] | null {
  if (!/^\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*$/.test(inner.trim())) return null
  const numbers: number[] = []
  const tokens = inner.split(/[,;]/)
  for (const token of tokens) {
    const range = token.trim().match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/)
    if (range) { for (let n = Number(range[1]); n <= Math.min(Number(range[2]), Number(range[1]) + 50); n += 1) numbers.push(n) }
    else if (/^\d{1,3}$/.test(token.trim())) numbers.push(Number(token.trim()))
  }
  return numbers.length ? numbers : null
}

function findCitations(sentence: string, allowParenNumbers: boolean): { citations: ParsedCitation[]; stripped: string } {
  const citations: ParsedCitation[] = []
  let stripped = sentence
  for (const match of sentence.matchAll(/\(([^()]{1,200})\)/g)) {
    const inner = match[1]
    const parts = inner.split(';')
    const parsed = parts.map(parseAuthorYear)
    if (parsed.every(Boolean)) { citations.push(...(parsed as ParsedCitation[])); stripped = stripped.replace(match[0], ' '); continue }
    const numbers = allowParenNumbers ? parseNumbers(inner) : null
    if (numbers) { citations.push({ raw: match[0], kind: 'numeric', numbers }); stripped = stripped.replace(match[0], ' ') }
  }
  for (const match of sentence.matchAll(/\[(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)\]/g)) {
    const numbers = parseNumbers(match[1])
    if (numbers) { citations.push({ raw: match[0], kind: 'numeric', numbers }); stripped = stripped.replace(match[0], ' ') }
  }
  return { citations, stripped }
}

// Autor se traži u polju autora; naslov samo kad autor nije upisan (riječ iz naslova nije identitet autora).
function authorHaystack(source: ManuscriptSourceV1): string { return fold(source.authors?.trim() ? source.authors : source.title) }

// Vrsta izvora (pravni bez autora) računa se jednom po izvoru, ne za svaki citat dugog poglavlja.
const LEGAL_CACHE = new WeakMap<ManuscriptSourceV1, boolean>()
function authorlessLegal(source: ManuscriptSourceV1): boolean {
  let value = LEGAL_CACHE.get(source)
  if (value === undefined) { value = isAuthorlessLegal(source); LEGAL_CACHE.set(source, value) }
  return value
}

/** Riječi koje povezuju dijelove prezimena ili naziva ustanove. */
const LINK_WORDS = new Set(['de', 'del', 'della', 'der', 'den', 'des', 'di', 'da', 'das', 'do', 'dos', 'du', 'la', 'le', 'les', 'van', 'von', 'ter', 'ten', 'zu', 'za', 'of', 'for', 'the', 'aux', 'pour'])

function matchSource(citation: ParsedCitation, sources: readonly ManuscriptSourceV1[]): { index: number; yearMismatch?: string } | null {
  if (citation.kind === 'numeric') return null
  if (citation.kind === 'footnote') return citation.piece ? resolveFootnotePiece(citation.piece, sources) : null
  const tokens = fold(citation.author ?? '').split(/[^\p{L}]+/u).filter((token) => token.length > 1 && !['i', 'et', 'al', 'and', 'te', 'sur', 'dr'].includes(token))
  // Čestice i veznici ("de", "za", "la") nisu ime: po njima bi "(Državni zavod za statistiku, 2023)" pao na AZOP iste godine.
  const named = tokens.filter((token) => !LINK_WORDS.has(token))
  const surnames = named.length ? named : tokens
  if (!surnames.length) return null
  // Ustanova se prepoznaje po punom nazivu, prije usporedbe riječ po riječ.
  const institution = institutionName(citation.author ?? '')
  if (institution) {
    const own = sources.map((source, index) => ({ index, year: source.year?.trim().slice(0, 4) })).filter(({ index }) => familyNames(sources[index].authors).some((family) => fold(family) === fold(institution)))
    const exact = own.find((item) => !item.year || item.year === citation.year)
    if (exact) return { index: exact.index }
    if (own.length) return { index: own[0].index, yearMismatch: own[0].year as string }
  }
  let mismatch: { index: number; yearMismatch: string } | null = null
  for (let index = 0; index < sources.length; index += 1) {
    // Pravni izvor bez autora (UEU, UFEU, propis): citat ga mora imenovati kraticom ili naslovom, ne jednom riječju
    // naslova, inače bi "(UFEU, 2016)" pao na UEU jer oba naslova imaju riječ "Ugovor".
    if (authorlessLegal(sources[index])) {
      if (!matchesLegalKey(citation.author ?? '', sources[index])) continue
      const legalYear = sources[index].year?.trim().slice(0, 4)
      if (!legalYear || legalYear === citation.year) return { index }
      mismatch = mismatch ?? { index, yearMismatch: legalYear }
      continue
    }
    const haystack = authorHaystack(sources[index])
    const hits = surnames.filter((surname) => new RegExp(`(?:^|[^\\p{L}])${surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^\\p{L}]|$)`, 'u').test(haystack))
    // Dvije ustanove dijele opće riječi naziva ("zavod", "agencija"), pa jedna zajednička riječ nije isti autor.
    if (hits.length === 0 || (institution && hits.length * 2 <= surnames.length)) continue
    const year = sources[index].year?.trim().slice(0, 4)
    if (!year || year === citation.year) return { index }
    mismatch = mismatch ?? { index, yearMismatch: year }
  }
  return mismatch
}

/** Oznaka propisa ili predmeta (NN 93/14, (EU) 2016/679, C-34/21, br. 61496/08) je identifikator, ne podatak koji mora biti u građi. */
const LEGAL_NUMBER = /(?<![\d.,])(?:\b[CT]-)?\d{1,5}\/\d{2,4}(?![\d/])/gu
const STAT_NUMBER = /(?:\d+(?:[.,]\d+)?\s?(?:%|posto|postotn)|\d[\d.,\s]*\d?\s*(?:milijun|milijard|tisuć|eura|EUR|kuna|kn|€|\$)|\b\d{1,3}(?:\.\d{3})+\b|\b\d+,\d+\b|\b\d{2,}\b)/giu
function hasStatNumber(sentence: string): boolean {
  const cleaned = sentence.replace(markerPattern, ' ').replace(LEGAL_NUMBER, ' ').replace(/\b(?:str|čl|br|odl|toč|t)\.?\s*\d+(?:[–-]\d+)?/gi, ' ')
  const heading = /^\s*\d+(?:\.\d+)*\.?\s+\p{Lu}/u.test(cleaned) && cleaned.length < 80
  if (heading) return false
  for (const match of cleaned.matchAll(STAT_NUMBER)) {
    const token = match[0].trim()
    if (/^(?:1[5-9]|20)\d{2}$/.test(token)) continue
    return true
  }
  return false
}

let findingSeq = 0
function makeFinding(input: Omit<CitationFinding, 'id' | 'located'> & { located?: boolean }): CitationFinding {
  findingSeq += 1
  return { id: `cf-${findingSeq}`, located: input.located ?? true, ...input, quote: trimQuote(input.quote) }
}

function sourceLabel(source: ManuscriptSourceV1): string {
  const author = firstAuthorLabel(source.authors)
  return [author, source.year, source.title].filter(Boolean).join(', ') || source.title
}

// Narativni citat "Horvat (2020)", "Horvat i Kovač (2020: 45)", "Prema Horvat i sur. (2020)" (port
// CITE_AY_NARRATIVE_RE iz rad-audit common.py). Služi samo vezi rečenice s izvorom (brojke, redoslijed
// citiranja i necitirani izvori); citat koji se ne poveže s popisom ovdje se ne prijavljuje.
const NARRATIVE = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}'’-]+(?:[\s,]+(?:i|te|sur\.|suradnici|dr\.|van|von|de|del|di|da|\p{Lu}[\p{L}'’-]+))*)\s*\(((?:1[5-9]|20)\d{2})\.?[a-z]?(?:\s*[:,]\s*(?:str\.|s\.|p\.|pp\.|čl\.)?\s*(?:[\dxivlcdmXIVLCDM]+(?:\s*[-–]\s*[\dxivlcdmXIVLCDM]+)?|\[PROVJERI (?:STR\.|ČL\.|NN BR\.)\]))?\)/gu
const INTRO_WORDS = new Set(['prema', 'sukladno', 'kako', 'kao', 'poput', 'usporedi', 'vidi', 'npr', 'primjerice', 'slicno', 'za', 'uz', 'kod', 'po', 'u', 'na', 'o', 'iz', 'sa', 's', 'i', 'te', 'no', 'dok', 'ako', 'jer', 'iako', 'buduci', 'istrazivanje', 'studija', 'analiza', 'autor', 'autori', 'autorica', 'rad', 'radovi', 'podaci', 'rezultati', 'tablica', 'grafikon', 'slika', 'prilog', 'poglavlje', 'dio', 'uvod', 'zakljucak', 'metodologija', 'rasprava', 'sazetak'])

function findNarrative(sentence: string): Array<ParsedCitation & { at: number; length: number }> {
  const out: Array<ParsedCitation & { at: number; length: number }> = []
  for (const match of sentence.matchAll(NARRATIVE)) {
    const words = match[1].split(/[\s,]+/).filter(Boolean)
    while (words.length && INTRO_WORDS.has(fold(words[0]).replace(/\.$/, ''))) words.shift()
    if (!words.length) continue
    out.push({ raw: match[0], kind: 'author-year', author: words.join(' '), year: match[2], at: match.index ?? 0, length: match[0].length })
  }
  return out
}

/** Tekst rečenice za brojke: bez citata (lokator nije podatak), oznaka i "str. N". */
function claimTextOf(stripped: string, narrative: ReadonlyArray<{ raw: string }>): string {
  let text = stripped
  for (const citation of narrative) text = text.replace(citation.raw.slice(citation.raw.lastIndexOf('(')), ' ')
  return text.replace(markerPattern, ' ').replace(LEGAL_NUMBER, ' ').replace(/\b(?:str|čl|br|odl|toč|t)\.?\s*\d+(?:[–-]\d+)?/giu, ' ')
}

interface SentenceCitations {
  sentence: string
  citations: ParsedCitation[]
  stripped: string
  /** Izvori s popisa koje rečenica citira (indeksi), redom pojave; samo sigurne veze (bez razlike u godini). */
  sources: number[]
  claimText: string
}

const FOOTNOTE_MASK = '\u0001'
const FOOTNOTE_IN_TEXT = /\^\[([^[\]\n]+)\]/g
// Kraj rečenice iza fusnote: "tvrdnja.^[bilješka] [PROVJERI STR.] Sljedeća rečenica" (točka stoji ispred bilješke).
const AFTER_FOOTNOTE = /(?<=[.!?…]["”)]?\u0001(?:\s*\[(?:TREBA IZVOR|PROVJERI [^\]]*|PODATAK:[^\]]*)\])*)\s+(?=[\p{Lu}„"“(](?!REBA IZVOR))/u

interface ParsedSentence { sentence: string; citations: ParsedCitation[]; stripped: string }

/** Rečenice poglavlja s citatima i izvorima koje citiraju (isti parser kao lokalna provjera). Fusnote ^[...] su citati. */
function parseSentences(chapterText: string): ParsedSentence[] {
  const notes: string[] = []
  const masked = chapterText.replace(FOOTNOTE_IN_TEXT, (_m, note: string) => { notes.push(note.trim()); return FOOTNOTE_MASK })
  const sentences = splitSentences(masked).flatMap((sentence) => (sentence.includes(FOOTNOTE_MASK) ? sentence.split(AFTER_FOOTNOTE) : [sentence]))
  let next = 0
  const restored = sentences.map((masked) => {
    const own: string[] = []
    const sentence = masked.replace(/\u0001/g, () => { const note = notes[next] ?? ''; next += 1; own.push(note); return `^[${note}]` })
    return { masked, sentence, own }
  })
  const scanned = restored.map((item) => {
    const found = findCitations(item.masked, false)
    return { ...item, ...found }
  })
  const hasAuthorYear = scanned.some((item) => item.citations.some((citation) => citation.kind === 'author-year'))
  const result = hasAuthorYear ? scanned : restored.map((item) => ({ ...item, ...findCitations(item.masked, true) }))
  // Rad koji pretežno citira autor-godina u zagradi rabi fusnote za objašnjenja: citat u njima je zagrada, a ostatak se
  // samo povezuje s popisom, ne prijavljuje. Jedna zalutala zagrada u pravnom radu ne mijenja fusnotni stil.
  const bracketed = result.reduce((sum, item) => sum + item.citations.filter((citation) => citation.kind === 'author-year').length, 0)
  const pieces = result.map((item) => item.own.map((note) => ({ note, pieces: footnotePieces(note) })))
  const explanatory = bracketed > pieces.flat().flatMap((entry) => entry.pieces).filter((piece) => piece.checkable || piece.legalLike).length
  return result.map((item, index) => {
    const noteCitations = pieces[index].flatMap((entry): ParsedCitation[] => {
      const all = entry.pieces.map((piece): ParsedCitation => ({ raw: piece.raw, kind: 'footnote', piece }))
      if (!explanatory) return all
      const inBrackets = findCitations(entry.note, false).citations.filter((citation) => citation.kind === 'author-year')
      return inBrackets.length ? inBrackets : all.filter(({ piece }) => piece && (piece.years.length > 0 || piece.legalLike)).map((citation) => ({ ...citation, piece: { ...citation.piece as FootnotePiece, checkable: false } }))
    })
    return { sentence: item.sentence, citations: [...item.citations, ...noteCitations], stripped: item.stripped.replace(/\u0001/g, ' ') }
  })
}

function sentenceCitations(chapterText: string, sources: readonly ManuscriptSourceV1[]): SentenceCitations[] {
  const parsed = parseSentences(chapterText)
  return parsed.map((item) => {
    const narrative = findNarrative(item.sentence)
    const positioned: Array<{ at: number; indexes: number[] }> = []
    for (const citation of item.citations) {
      const at = Math.max(0, item.sentence.indexOf(citation.raw))
      if (citation.kind === 'numeric') positioned.push({ at, indexes: (citation.numbers ?? []).filter((n) => n >= 1 && n <= sources.length).map((n) => n - 1) })
      else {
        const match = matchSource(citation, sources)
        if (match && !match.yearMismatch) positioned.push({ at, indexes: [match.index] })
      }
    }
    for (const citation of narrative) {
      const match = matchSource(citation, sources)
      if (match && !match.yearMismatch) positioned.push({ at: citation.at, indexes: [match.index] })
    }
    const ordered = positioned.sort((a, b) => a.at - b.at).flatMap((entry) => entry.indexes)
    return { ...item, sources: Array.from(new Set(ordered)), claimText: claimTextOf(item.stripped, narrative) }
  })
}

/**
 * Izvori s popisa koje tekst citira, redom prvog citata (indeksi u popisu). Uputa provjere citata šalje građu
 * (sažetak, odlomke) baš tih izvora, tim redom.
 */
export function citedSourceOrder(chapterText: string, sources: readonly ManuscriptSourceV1[]): number[] {
  const seen = new Set<number>()
  for (const item of sentenceCitations(chapterText, sources)) for (const index of item.sources) seen.add(index)
  return Array.from(seen)
}

export interface CitationUsage {
  /** Indeksi izvora s popisa koje tekst citira (i uz razliku u godini: citat ipak upućuje na taj izvor). */
  cited: number[]
  /** Citati u zagradi (autor, godina) bez ijednog izvora na popisu. */
  unmatched: string[]
  /** Tekst citira brojevima ([3]); redoslijed popisa tada nosi značenje pa se popis ne smije prorijediti. */
  numeric: boolean
}

/** Koje izvore s popisa cijeli tekst citira, istim parserom kao lokalna provjera citata. Ne mijenja tekst ni popis. */
export function citationUsage(text: string, sources: readonly ManuscriptSourceV1[]): CitationUsage {
  const cited = new Set<number>()
  const unmatched = new Set<string>()
  let numeric = false
  for (const item of parseSentences(text)) {
    for (const citation of item.citations) {
      if (citation.kind === 'numeric') {
        numeric = true
        for (const number of citation.numbers ?? []) if (number >= 1 && number <= sources.length) cited.add(number - 1)
        continue
      }
      const match = matchSource(citation, sources)
      if (match) cited.add(match.index)
      else if (citation.kind === 'footnote' ? citation.piece?.checkable : !isMarkedCitation(item.sentence, citation.raw)) unmatched.add(citation.kind === 'footnote' ? citation.raw : `(${citation.raw})`)
    }
    for (const citation of findNarrative(item.sentence)) {
      const match = matchSource(citation, sources)
      if (match) cited.add(match.index)
    }
  }
  return { cited: Array.from(cited).sort((a, b) => a - b), unmatched: Array.from(unmatched), numeric }
}

/**
 * "odl. 374": redni broj odlomka u Katedri zalutao u citat. Izgleda kao točan navod, a u izvoru ne postoji (test engina
 * 2026-12-22, pravo). Oznaka odluke ("odl. 12/2019", "odl. br. 5") nije taj oblik.
 */
export const INTERNAL_LOCATOR = /(?<![\p{L}\p{N}])odl\.\s*\d{1,4}(?![\d/]|\.?\s*\/)(?:\.?\s*(?:[,–-]|do|i)\s*\d{1,4}(?![\d/]))*/giu
export const INTERNAL_LOCATOR_NOTE = 'je interni redni broj odlomka, ne oznaka u izvoru. Zamijeni ga stranicom, a u sudskoj odluci brojem točke; dok ih ne potvrdiš, stavi [PROVJERI STR.].'

/** Odlomak punog teksta izvora (EvidenceSnapshot), dovoljno za provjeru brojki. */
export interface CitationPassage { sourceId: string; text: string }

function numberFinding(finding: NumberFinding, label: (id: string) => string): CitationFinding {
  const cited = finding.cited.map(label).join('; ')
  if (finding.verdict === 'krivi_izvor') {
    return makeFinding({
      quote: finding.sentence, problem: 'brojka_iz_drugog_izvora', severity: 'kriticno', origin: 'local',
      note: `Brojka ${finding.number} nije u građi izvora koji rečenica citira (${cited}), a stoji u građi izvora ${finding.foundIn.map(label).join('; ')}. Provjeri kojem izvoru brojka pripada.`,
    })
  }
  return makeFinding({
    quote: finding.sentence, problem: 'brojka_nije_u_gradi', severity: finding.citedFullText ? 'vazno' : 'sitno', origin: 'local',
    note: finding.citedFullText
      ? `Brojke ${finding.number} nema u sažetku ni u pročitanim odlomcima izvora ${cited}. Provjeri je u izvoru ili je ukloni.`
      : `Brojke ${finding.number} nema u sažetku izvora ${cited}; puni tekst nije pročitan, pa je provjeri u izvoru.`,
  })
}

/**
 * Deterministicko lokalno skeniranje poglavlja. Ne zove model i ne mijenja tekst. Uz odlomke punog teksta
 * (i sažetke s popisa izvora) provjerava i je li brojka u građi izvora koji je rečenica citira (number-in-source).
 */
export function scanChapterCitations(chapterText: string, sources: ManuscriptSourceV1[], passages: readonly CitationPassage[] = []): LocalCitationScan {
  const parsed = sentenceCitations(chapterText, sources)
  const findings: CitationFinding[] = []
  const cited = new Set<number>()
  let citationsInText = 0

  parsed.forEach((item, position) => {
    const { sentence, citations, stripped } = item
    for (const index of item.sources) cited.add(index)
    for (const marker of new Set(sentence.match(markerPattern) ?? [])) {
      findings.push(makeFinding({ quote: sentence, problem: 'oznaka', note: DATA_MARKER_RE.test(marker) ? DATA_MARKER_NOTE : MARKER_NOTE[marker], severity: DATA_MARKER_RE.test(marker) ? 'vazno' : MARKER_SEVERITY[marker], origin: 'local' }))
    }
    for (const [locator] of sentence.matchAll(INTERNAL_LOCATOR)) {
      findings.push(makeFinding({ quote: sentence, problem: 'provjeri_stranicu', note: `"${locator.trim()}" ${INTERNAL_LOCATOR_NOTE}`, severity: 'vazno', origin: 'local' }))
    }
    for (const citation of citations) {
      citationsInText += 1
      if (citation.kind === 'numeric') {
        for (const number of citation.numbers ?? []) {
          if (number >= 1 && number <= sources.length) cited.add(number - 1)
          else findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Citat ${citation.raw} upućuje na izvor br. ${number}, a na popisu izvora ih je ${sources.length}.`, severity: 'kriticno', origin: 'local' }))
        }
        continue
      }
      const match = matchSource(citation, sources)
      if (!match) { if (citation.kind === 'footnote' ? citation.piece?.checkable : !isMarkedCitation(sentence, citation.raw)) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `${citation.kind === 'footnote' ? 'Fusnota' : 'Citat'} ${citation.raw} nema pripadajući izvor na popisu izvora ovog rada.`, severity: 'kriticno', origin: 'local' })) }
      else {
        cited.add(match.index)
        if (match.yearMismatch) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `${citation.kind === 'footnote' ? 'Fusnota' : 'Citat'} ${citation.raw} navodi godinu ${citation.year ?? citation.piece?.years.join(', ')}, a izvor na popisu je iz ${match.yearMismatch}. Provjeri na koji se izvor misli.`, severity: 'vazno', origin: 'local' }))
      }
    }
    if (hasStatNumber(stripped) && !sentence.match(markerPattern)) {
      const near = [parsed[position - 1], item, parsed[position + 1]].some((other) => other && (other.citations.length > 0 || other.sources.length > 0))
      if (!near) findings.push(makeFinding({ quote: sentence, problem: 'brojka_bez_izvora', note: 'Brojka ili postotak bez citata u blizini. Dodaj izvor u kojem ta brojka stvarno stoji ili je ukloni.', severity: 'vazno', origin: 'local' }))
    }
  })

  // Brojka mora biti u građi izvora koji rečenica citira (port check_tvrdnja_izvor.py).
  const byId = new Map(sources.map((source) => [source.id, source]))
  const numberInput: CitedSentence[] = parsed.map((item) => ({ sentence: item.sentence, claimText: item.claimText, cited: item.sources.map((index) => sources[index].id) }))
  const numbers = checkNumbersInSources(numberInput, sourceMaterials(sources, passages))
  for (const finding of numbers.findings) findings.push(numberFinding(finding, (id) => { const source = byId.get(id); return source ? sourceLabel(source) : id }))

  const uncitedSources = sources.map((source, index) => (cited.has(index) ? null : sourceLabel(source))).filter((label): label is string => Boolean(label))
  return { findings: mergeFindings(findings, []), uncitedSources, citationsInText }
}

const ORIGIN_JOIN = (a: CitationOrigin, b: CitationOrigin): CitationOrigin => (a === b ? a : 'both')

/** Spaja nalaze po citatu (recenici): najozbiljniji ostaje, biljeske se zbrajaju. */
export function mergeFindings(local: CitationFinding[], ai: CitationFinding[]): CitationFinding[] {
  const byQuote = new Map<string, CitationFinding>()
  for (const finding of [...local, ...ai]) {
    const key = normalizeQuote(finding.quote)
    const existing = byQuote.get(key)
    if (!existing) { byQuote.set(key, finding); continue }
    const lead = SEVERITY_RANK[finding.severity] < SEVERITY_RANK[existing.severity] ? finding : existing
    const other = lead === existing ? finding : existing
    const note = lead.note.includes(other.note) || other.note.trim() === '' ? lead.note : `${lead.note} ${other.note}`
    const relation = lead.relation ?? other.relation
    const sourceKey = lead.sourceKey ?? other.sourceKey
    byQuote.set(key, { ...lead, note, origin: ORIGIN_JOIN(existing.origin, finding.origin), located: existing.located || finding.located, ...(relation ? { relation } : {}), ...(sourceKey ? { sourceKey } : {}) })
  }
  const order = new Map<string, number>()
  Array.from(byQuote.keys()).forEach((key, index) => order.set(key, index))
  return Array.from(byQuote.entries())
    .sort(([keyA, a], [keyB, b]) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (order.get(keyA) ?? 0) - (order.get(keyB) ?? 0))
    .map(([, finding]) => finding)
}

export function countFindings(findings: CitationFinding[]): CitationCounts {
  return {
    total: findings.length,
    kriticno: findings.filter((finding) => finding.severity === 'kriticno').length,
    vazno: findings.filter((finding) => finding.severity === 'vazno').length,
    sitno: findings.filter((finding) => finding.severity === 'sitno').length,
    markers: findings.filter((finding) => finding.problem === 'oznaka').length,
  }
}

export const CITATION_JSON_OPEN = '<!-- CITATI:JSON -->'
export const CITATION_JSON_CLOSE = '<!-- /CITATI:JSON -->'

export type CitationParseResult = { ok: true; findings: CitationFinding[] } | { ok: false; reason: string }

/** JSON blok odgovora provjere citata (tolerantno: ograde koda, zarez na kraju). Baca kad bloka nema. */
export function extractCitationJson(raw: string): unknown {
  const start = raw.indexOf(CITATION_JSON_OPEN)
  const end = raw.indexOf(CITATION_JSON_CLOSE)
  if (start < 0 || end < 0 || end < start) throw new Error('Nema JSON bloka.')
  let body = raw.slice(start + CITATION_JSON_OPEN.length, end).trim()
  body = body.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(body) } catch {
    const object = body.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
    if (!object) throw new Error('JSON nije čitljiv.')
    return JSON.parse(object[0].replace(/,(\s*[}\]])/g, '$1'))
  }
}

/** Tolerantno parsira odgovor modela. Nikad ne baca: neuspjeh je vidljiv rezultat. */
export function parseCitationCheckResponse(raw: string, chapterText: string): CitationParseResult {
  let data: unknown
  try { data = extractCitationJson(raw) } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.' } }
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { findings?: unknown }).findings) ? (data as { findings: unknown[] }).findings : null
  if (!list) return { ok: false, reason: 'JSON nema popis nalaza.' }
  const haystack = normalizeQuote(chapterText)
  const findings: CitationFinding[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const quote = typeof row.quote === 'string' ? row.quote.trim() : ''
    const problem = typeof row.problem === 'string' ? row.problem : ''
    if (!quote || !AI_PROBLEMS.has(problem)) continue
    const severity: CitationSeverity = row.severity === 'kriticno' || row.severity === 'vazno' || row.severity === 'sitno' ? row.severity : 'vazno'
    const relation = relationForProblem(problem, row.relation)
    const sourceKey = typeof row.source === 'string' && /^[IX]\d{1,4}$/.test(row.source.trim()) ? row.source.trim() : undefined
    const base = typeof row.note === 'string' && row.note.trim() ? row.note.trim().slice(0, 400) : PROBLEM_LABEL[problem as CitationProblem]
    // Kontekstualizacija, proturječje i potpora uz nepotvrđenu stranicu vidljivi su u bilješci (sučelje prikazuje bilješku).
    const note = relation === 'contextualizes' || relation === 'contradicts' || relation === 'supports' ? `${RELATION_LABEL[relation]}${sourceKey ? ` (${sourceKey})` : ''}. ${base}` : base
    findings.push(makeFinding({ quote, problem: problem as CitationProblem, note, severity, origin: 'ai', located: haystack.includes(normalizeQuote(trimQuote(quote)).replace(/…$/, '')), ...(relation ? { relation } : {}), ...(sourceKey ? { sourceKey } : {}) }))
  }
  // Model je vratio nalaze, ali nijedan nije razumljiv: to nije "bez nalaza", nego neuspjela provjera.
  if (list.length > 0 && findings.length === 0) return { ok: false, reason: 'Nalazi provjere nisu u očekivanom obliku.' }
  return { ok: true, findings }
}

/** Jedna crta ispod poglavlja u traci: "Citati: 2 za provjeru". */
export function citationSummaryLine(input: { status: 'idle' | 'running' | 'done' | 'failed'; counts: CitationCounts; aiFailed?: boolean }): string {
  const { status, counts } = input
  if (status === 'idle') return ''
  if (status === 'running') return 'Citati: provjera u tijeku'
  const base = counts.total === 0 ? 'bez nalaza' : `${counts.total} za provjeru`
  return status === 'failed' || input.aiFailed ? `Citati: ${counts.total === 0 ? 'bez lokalnih nalaza' : `${counts.total} za provjeru`}, AI provjera nije uspjela` : `Citati: ${base}`
}
