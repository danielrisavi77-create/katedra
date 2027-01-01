/**
 * Provjera citata po poglavlju (F5, korak 3). Dva sloja: deterministicko lokalno skeniranje teksta
 * (oznake, citati u tekstu naspram popisa izvora, brojke bez izvora) i AI provjera sadrzajne potpore
 * tvrdnje (upute modelu sastavlja server: lib/server/writing-engine). Ovo je SADRZAJNA provjera: ne tvrdi nista o bibliografskoj mehanici ni obliku citata,
 * to je iskljucivo posao Lekte.
 */

import { firstAuthorLabel } from '../academic/author-names'
import { introducedActs, isAuthorlessLegal, matchesLegalKey } from '../academic/legal-source'
import { familyNames } from '../academic/source-names'
import { foldName, isInflectedName, plainHyphens } from '../academic/name-fold'
import { institutionName } from '../server/sources/normalize'
import { MARKERS } from '../academic/markers'
import { keyGroups, maskEquationNumbers, parenthesizedNumbers, squareNumbers, unmaskEquationNumbers } from './citation-keys'
import { describeOnly } from './finding-note'
import { literalCitations } from './literal-citation'
import { citedFamilies, footnotePieces, resolveFootnotePiece, type FootnotePiece } from './footnote-citations'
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
  /** Ključ izvora čiji prikazani odlomak nosi tvrdnju bez citata ("oslonac"): popravak smije dodati samo njegov citat. */
  supportKey?: string
  /** Id izvora iz rukopisa na koji se nalaz odnosi (iz ključa ili iz citata u rečenici): popravak ne mora pogađati izvor. */
  sourceId?: string
  /** Cijela rečenica točno kako stoji u tekstu, kad je `quote` skraćen ili ju je model odrezao: po njoj se tekst mijenja. */
  sentence?: string
  /** Brojka o kojoj je riječ (nalazi number-in-source). */
  number?: string
}

export interface CitationCounts {
  total: number
  kriticno: number
  vazno: number
  sitno: number
  /** Koliko od nalaza su oznake (TREBA IZVOR, PROVJERI ...). */
  markers: number
}

export interface CitationScanOptions {
  /** Je li brojka iz studentovih izračunatih rezultata (lib/empirical/data/check.ts studentNumberTest): takva ne traži izvor. */
  ownNumber?: (raw: string, percent: boolean) => boolean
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
  provjeri_stranicu: 'Stranica nije potvrđena',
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
  [MARKERS.needsSource]: 'Za ovu tvrdnju još nije nađen izvor koji je nosi.',
  [MARKERS.checkPage]: 'Nijedan pročitani odlomak izvora još ne nosi potvrdu te stranice.',
  [MARKERS.checkArticle]: 'Broj članka stoji u tekstu bez potvrde u propisu.',
  [MARKERS.checkGazette]: 'Broj objave stoji u tekstu bez potvrde.',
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

const fold = foldName
function normalizeQuote(value: string): string { return fold(value).replace(/\s+/g, ' ').trim() }
function trimQuote(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > QUOTE_MAX ? `${clean.slice(0, QUOTE_MAX - 1).trimEnd()}…` : clean
}

const ABBREVIATION = /(?<![\p{L}\p{N}])(?:str|br|npr|tzv|čl|toč|god|usp|vol|izd|ur|prev|sl|tbl|op|cit|itd|itsl|dr|doc|prof|sc|mr|mag|tj|ibid|pp|st|stavak|al|et al|\p{L})\.$/iu
/**
 * "X i sur. (2007)": kratica skupine autora ispred godine ili oznake. Bez ovoga se narativni citat prerezao na "X i sur." i
 * "(2007) ...", pa izvor nije bio prepoznat i nije ušao u popis literature (test engina out11, FFZG). Ispred velikog slova
 * "sur." i dalje smije završiti rečenicu.
 */
const GROUP_ABBREVIATION = /(?<!\p{L})(?:sur|suradn|al)\.$/iu
const YEAR_OPENS = /^\((?:1[5-9]|20)\d{2}/

/** Recenice s ocuvanim abrevijaturama i citatima ("str. 12", "J. Smith"). */
export function splitSentences(text: string): string[] {
  const rough = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=[\p{Lu}„"“(\[])/u)
  const merged: string[] = []
  for (const piece of rough) {
    const previous = merged[merged.length - 1]
    if (previous && (ABBREVIATION.test(previous) || YEAR_OPENS.test(piece) || (GROUP_ABBREVIATION.test(previous) && /^[([]/.test(piece)))) merged[merged.length - 1] = `${previous} ${piece}`
    else merged.push(piece)
  }
  return merged.filter((sentence) => sentence.trim().length > 0)
}

interface ParsedCitation { raw: string; kind: 'author-year' | 'numeric' | 'footnote'; author?: string; year?: string; numbers?: number[]; /** Citat ključem izvora ([@...]); broj je tada indeks izvora plus jedan, ne broj iz teksta. */ keyed?: boolean; piece?: FootnotePiece; /** Izvori koje je već razriješio puni naziv ustanove. */ resolved?: number[] }

const YEAR = /(?:1[5-9]|20)\d{2}[a-z]?|b\.\s*g\.|n\.\s*d\./
const yearKey = (value: string) => /^(?:b\.\s*g\.|n\.\s*d\.)$/iu.test(value) ? 'b.g.' : /^\d{4}[a-z]$/u.test(value) ? value : value.slice(0, 4)
const LEAD_IN = /^\s*(?:(?:usp\.|usporedi|vidi|v\.|npr\.|primjerice|cf\.|o tome|više)(?:\s+(?:i|npr\.|više|u|kod))*:?\s+)+/iu
const GROUP_TAIL = /[,\s]+(?:et al\.?|i sur\.?|i suradni(?:ci|ce|ka|cima)|i dr\.?)$/iu
/** "X, 1974, prema Y, 2024": u popisu je Y, djelo koje je student čitao; X je izvorni autor sekundarnog navoda. */
const SECONDARY = /(?<!\p{L})prema\s+(?=[^]*(?:1[5-9]|20)\d{2})/iu

function parseAuthorYear(part: string): ParsedCitation | null {
  const pieces = part.split(SECONDARY)
  const cleaned = pieces[pieces.length - 1].replace(LEAD_IN, '').trim()
  const match = cleaned.match(new RegExp(`^(.*?)[,\\s]+(${YEAR.source})\\.?(?:\\s*[,:]\\s*.*)?$`, 'u'))
  if (!match) return null
  const author = match[1].replace(GROUP_TAIL, '').trim()
  if (!author || !/\p{L}{2}/u.test(author) || /^\d/.test(author)) return null
  return { raw: part.trim(), kind: 'author-year', author, year: yearKey(match[2]) }
}

/** Citati jedne zagrade: "(Horvat, 2019; 2021; usp. i Kovač, 2020)". Samo godina iza točke sa zarezom ima autora prethodnog dijela. */
function splitKnownReferences(inner: string, sources: readonly ManuscriptSourceV1[]): string[] {
  const parts: string[] = []
  for (const group of inner.split(';')) {
    let start = 0
    // A second year may be part of a locator. Split only before an explicit
    // author from the library followed by that author's publication year.
    if (!SECONDARY.test(group) && (group.match(/\d{4}/g)?.length ?? 0) > 1) {
      for (const match of group.matchAll(/,\s+|\s+i\s+/gu)) {
        const pos = match.index ?? 0
        if (!parseAuthorYear(group.slice(start, pos))) continue
        const next = pos + match[0].length
        const ref = parseAuthorYear(group.slice(next))
        if (!ref?.author || !sources.some((s) => s.authors && yearOf(s) === ref.year &&
          [s.authors, s.authors.split(',')[0]].some((name) => fold(name.trim()) === fold(ref.author!)))) continue
        parts.push(group.slice(start, pos))
        start = next
      }
    }
    parts.push(group.slice(start))
  }
  return parts
}

function parseBracket(inner: string, sources: readonly ManuscriptSourceV1[]): ParsedCitation[] {
  const out: ParsedCitation[] = []
  // The issuer can introduce several amendments in a single parenthesis.
  const separated = inner.replace(/(?:,\s+|\s+i\s+)(?=(?:19|20)\d{2},\s*(?:čl\.|NN\s+\d+\/))/gu, (sep, at) =>
    /\d{4},\s*(?:NN\s+|čl\.)/u.test(inner.slice(0, at)) ? ';' : sep)
  for (const part of splitKnownReferences(separated, sources)) {
    const parsed = parseAuthorYear(part)
    if (parsed) { out.push(parsed); continue }
    const previous = out[out.length - 1]
    const year = new RegExp(`^\\s*(${YEAR.source})\\.?(?:\\s*[,:].*)?$`, 'u').exec(part)?.[1]
    if (previous && year) out.push({ ...previous, raw: part.trim(), year: yearKey(year) })
  }
  return out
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

function findCitations(sentence: string, allowParenNumbers: boolean, sources: readonly ManuscriptSourceV1[]): { citations: ParsedCitation[]; stripped: string } {
  const citations: ParsedCitation[] = []
  let stripped = sentence
  for (const group of keyGroups(sentence, sources)) {
    citations.push({ raw: group.raw, kind: 'numeric', keyed: true, numbers: group.items.map((item) => (item.index === null ? 0 : item.index + 1)) })
    stripped = stripped.replace(group.raw, ' ')
  }
  for (const match of sentence.matchAll(/\(([^()]{1,200})\)/g)) {
    const inner = match[1]
    const parsed = parseBracket(inner, sources)
    if (parsed.length) { citations.push(...parsed); stripped = stripped.replace(match[0], ' '); continue }
  }
  if (allowParenNumbers) for (const { raw, inner } of parenthesizedNumbers(sentence, sources.length)) {
    const numbers = parseNumbers(inner)
    if (numbers) { citations.push({ raw, kind: 'numeric', numbers }); stripped = stripped.replace(raw, ' ') }
  }
  for (const { raw, inner } of squareNumbers(sentence, sources.length)) {
    const numbers = parseNumbers(inner)
    if (numbers) { citations.push({ raw, kind: 'numeric', numbers }); stripped = stripped.replace(raw, ' ') }
  }
  return { citations, stripped }
}

// Autor se traži u polju autora; naslov samo kad autor nije upisan (riječ iz naslova nije identitet autora).
function authorHaystack(source: ManuscriptSourceV1): string { return fold(source.authors?.trim() ? source.authors : source.title) }

// Prezimena autora i tekst za usporedbu računaju se jednom po izvoru: provjera ih traži za svaki citat dugog poglavlja.
const NAMES_CACHE = new WeakMap<ManuscriptSourceV1, { families: string[]; haystack: string }>()
function namesOf(source: ManuscriptSourceV1): { families: string[]; haystack: string } {
  let value = NAMES_CACHE.get(source)
  if (!value) { value = { families: citedFamilies(source.authors), haystack: authorHaystack(source) }; NAMES_CACHE.set(source, value) }
  return value
}

// Vrsta izvora (pravni bez autora) računa se jednom po izvoru, ne za svaki citat dugog poglavlja.
const LEGAL_CACHE = new WeakMap<ManuscriptSourceV1, boolean>()
function authorlessLegal(source: ManuscriptSourceV1): boolean {
  let value = LEGAL_CACHE.get(source)
  if (value === undefined) { value = isAuthorlessLegal(source); LEGAL_CACHE.set(source, value) }
  return value
}

/** Riječi koje povezuju dijelove prezimena ili naziva ustanove. */
const LINK_WORDS = new Set(['de', 'del', 'della', 'der', 'den', 'des', 'di', 'da', 'das', 'do', 'dos', 'du', 'la', 'le', 'les', 'van', 'von', 'ter', 'ten', 'zu', 'za', 'of', 'for', 'the', 'aux', 'pour'])

interface SourceMatch {
  index: number
  yearMismatch?: string
  /** Djela istih autora i iste godine: citat bez slova uz godinu ("1998a") ne kaže koje je, pa vrijede sva. */
  same?: number[]
}

const hasWord = (haystack: string, word: string): boolean => new RegExp(`(?:^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^\\p{L}]|$)`, 'u').test(haystack)
const wordsOfName = (name: string): string[] => fold(name).split(/[^\p{L}]+/u).filter((word) => word.length > 1)
const yearOf = (source: ManuscriptSourceV1): string => yearKey(source.year?.trim() ?? '')
const NOT_NAMES = new Set(['i', 'et', 'al', 'and', 'te', 'sur', 'dr', 'suradnici', 'suradnika', 'suradnicima', 'suradnice'])

/** Riječi prvog autora iz citata: "Plantić Tadić, Ivanković i Džajić" daje "plantic", "tadic". */
const leadWords = (author: string): string[] => wordsOfName(author.split(/,|\s(?:i|and|te|et)\s|&/u)[0]).filter((word) => !NOT_NAMES.has(word) && !LINK_WORDS.has(word))

function calendarDay(text: string): string | undefined {
  const match = /\b(\d{1,2})\.\s*(siječnja|veljače|ožujka|travnja|svibnja|lipnja|srpnja|kolovoza|rujna|listopada|studenoga|studenog|prosinca)\b/iu.exec(text)
  return match ? Number(match[1]) + '.' + match[2].toLowerCase().replace(/^studenog$/, 'studenoga') : undefined
}

function gazetteIssue(text: string): string | undefined {
  const match = /\bNN\s+(\d+)\/((?:19|20)?\d{2})\b/iu.exec(text)
  return match ? match[1] + '/' + match[2].slice(-2) : undefined
}

/** "GT (Grad Trogir)" i "Grad Trogir (GT)": kratica i puni naziv ustanove isti su autor, a citat navodi jedno od njih. */
const ACRONYM = /^\p{Lu}[\p{Lu}\p{N}-]{1,11}$/u
const ALIAS_CACHE = new WeakMap<ManuscriptSourceV1, string[]>()
function acronymNames(source: ManuscriptSourceV1): string[] {
  let value = ALIAS_CACHE.get(source)
  if (!value) {
    value = (source.authors ?? '').split(';').flatMap((part) => {
      const match = /^([^()]+?)\s*\(([^()]+)\)$/u.exec(part.trim())
      return match && (ACRONYM.test(match[1]) || ACRONYM.test(match[2].trim())) ? [fold(match[1]), fold(match[2].trim())] : []
    })
    ALIAS_CACHE.set(source, value)
  }
  return value
}

function matchSource(citation: ParsedCitation, sources: readonly ManuscriptSourceV1[], form: 'zagrada' | 'narativni' | 'padež' = 'zagrada'): SourceMatch | null {
  // Keep the old ambiguity warning when a letter is omitted, but an explicit
  // 1919b must never select 1919a from the same collected edition.
  const matchesYear = (year: string) => year === citation.year ||
    (year.length !== citation.year?.length && /^\d{4}/.test(year) && year.slice(0, 4) === citation.year?.slice(0, 4))
  const inflected = form === 'padež'
  if (citation.kind === 'numeric') return null
  if (citation.kind === 'footnote') return citation.piece ? resolveFootnotePiece(citation.piece, sources) : null
  if (citation.resolved?.length) return { index: citation.resolved[0], ...(citation.resolved.length > 1 ? { same: citation.resolved.slice(1) } : {}) }
  const tokens = wordsOfName(citation.author ?? '').filter((token) => !NOT_NAMES.has(token))
  // Čestice i veznici ("de", "za", "la") nisu ime: po njima bi "(Državni zavod za statistiku, 2023)" pao na AZOP iste godine.
  const named = tokens.filter((token) => !LINK_WORDS.has(token))
  const surnames = named.length ? named : tokens
  if (!surnames.length) return null
  // Ustanova se prepoznaje po punom nazivu, prije usporedbe riječ po riječ.
  const issue = gazetteIssue(citation.raw)
  const issueOf = (s: ManuscriptSourceV1) => gazetteIssue([s.title, s.venue].join(' '))
  const distinguishActs = issue && sources.some(s => matchesYear(yearOf(s)) && issueOf(s))
  const institution = institutionName(citation.author ?? '')
  const alias = fold((citation.author ?? '').trim())
  const aliased = sources.some((source) => acronymNames(source).includes(alias))
  if (institution || aliased) {
    const own = sources.map((source, index) => ({ index, year: yearOf(source) })).filter(({ index }) => acronymNames(sources[index]).includes(alias) ||
      (institution !== null && familyNames(sources[index].authors).some((family) => fold(family) === fold(institution))))
    let exact = own.filter((item) => matchesYear(item.year))
    const day = calendarDay(citation.raw)
    if (day && exact.some(item => calendarDay(sources[item.index].title))) {
      exact = exact.filter(item => calendarDay(sources[item.index].title) === day)
      if (!exact.length) return null
    }
    if (issue && exact.some(item => issueOf(sources[item.index]))) {
      const byIssue = exact.filter(item => issueOf(sources[item.index]) === issue)
      if (!byIssue.length) return null
      return { index: byIssue[0].index, ...(byIssue.length > 1 ? { same: byIssue.slice(1).map(item => item.index) } : {}) }
    }
    if (exact.length) return { index: exact[0].index, ...(exact.length > 1 ? { same: exact.slice(1).map((item) => item.index) } : {}) }
    const undated = own.find((item) => !item.year)
    if (undated) return { index: undated.index }
    if (own.length) return { index: own[0].index, yearMismatch: own[0].year }
  }
  let mismatch: SourceMatch | null = null
  const found: Array<{ index: number; score: number }> = []
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index]
    const year = yearOf(source)
    if (distinguishActs && issueOf(source) !== issue) continue
    // Pravni izvor bez autora (UEU, UFEU, propis): citat ga mora imenovati kraticom ili naslovom, ne jednom riječju
    // naslova, inače bi "(UFEU, 2016)" pao na UEU jer oba naslova imaju riječ "Ugovor".
    if (authorlessLegal(source)) {
      if (!matchesLegalKey(citation.author ?? '', source)) continue
      if (!year || year === citation.year) return { index }
      mismatch = mismatch ?? { index, yearMismatch: year }
      continue
    }
    const { families, haystack } = namesOf(source)
    let hits: string[]
    if (inflected) {
      const own = families.flatMap(wordsOfName)
      hits = surnames.filter((surname) => own.some((word) => isInflectedName(surname, word)))
    } else {
      hits = surnames.filter((surname) => hasWord(haystack, surname))
      // Izvor bez autora citira se izdavačem ("(OECD, 2021)"): samo kad izdavač nosi cijelo ime iz citata, a godina je ista.
      if (!hits.length && !source.authors?.trim() && source.venue && year === citation.year && surnames.every((surname) => hasWord(fold(source.venue as string), surname))) hits = surnames
    }
    // Dvije ustanove dijele opće riječi naziva ("zavod", "agencija"), pa jedna zajednička riječ nije isti autor.
    if (hits.length === 0 || (institution && hits.length * 2 <= surnames.length)) continue
    // Prvi autor citata je prvi autor djela. U zagradi je to uvjet: "(Kovač i Horvat, 2020)" nije Horvatov rad iz iste godine.
    // U rečenici ispred imena može stajati druga velika riječ ("Nadalje, Horvat (2020)"), pa ondje samo odlučuje među pogocima.
    const own = families.length ? wordsOfName(families[0]) : []
    const chunk = leadWords(citation.author ?? '')
    const lead = chunk.some((word) => own.includes(word) || (inflected && own.some((name) => isInflectedName(word, name))))
      // Svaka riječ prvog autora u zagradi mora biti njegova: "(Sviličić Kovač, 2024)" nije "Sviličić, Nikša".
      && (form !== 'zagrada' || chunk.every((word) => hasWord(haystack, word)))
    if (form === 'zagrada' && families.length && !institution && !lead) continue
    if (year && !matchesYear(year)) { mismatch = mismatch ?? { index, yearMismatch: year }; continue }
    found.push({ index, score: (year ? 4 : 0) + (lead ? 2 : 0) + hits.length / surnames.length })
  }
  if (!found.length) return mismatch
  const best = Math.max(...found.map((item) => item.score))
  const [first, ...rest] = found.filter((item) => item.score === best)
  const authorsOf = (index: number): string => namesOf(sources[index]).families.map(fold).join('|')
  const same = rest.filter(({ index }) => yearOf(sources[index]) && authorsOf(index) && authorsOf(index) === authorsOf(first.index)).map((item) => item.index)
  const day = calendarDay(citation.raw)
  const candidates = [first.index, ...same]
  if (day && candidates.some(i => calendarDay(sources[i].title))) {
    const [index, ...others] = candidates.filter(i => calendarDay(sources[i].title) === day)
    return index === undefined ? null : { index, ...(others.length ? { same: others } : {}) }
  }
  return { index: first.index, ...(same.length ? { same } : {}) }
}

/** Narativni citat smije imati prezime u padežu ("Analiza Keatinga (2017)"); sklonidba vrijedi tek kad nominativ ne daje isti rad i godinu. */
function matchNarrative(citation: ParsedCitation, sources: readonly ManuscriptSourceV1[]): SourceMatch | null {
  const direct = matchSource(citation, sources, 'narativni')
  if (direct && !direct.yearMismatch) return direct
  const cased = matchSource(citation, sources, 'padež')
  return cased && !cased.yearMismatch ? cased : direct
}

const indexesOf = (match: SourceMatch): number[] => [match.index, ...(match.same ?? [])]

/** Oznaka propisa ili predmeta (NN 93/14, (EU) 2016/679, C-34/21, br. 61496/08) je identifikator, ne podatak koji mora biti u građi. */
const LEGAL_NUMBER = /(?<![\d.,])(?:\b[CT]-)?\d{1,5}\/\d{2,4}(?![\d/])/gu
/** Lokator i broj odredbe ("str. 12", "članak 88.", "stavaka 2., 6. i 7.") i dan u datumu ("25. svibnja") nisu podatak. */
const REFERENCE_NUMBER = /(?<![\p{L}\p{N}])(?:(?:str|čl|br|odl|toč|st|t)\.?|član(?:ak|k)\p{L}*|stav\p{L}*|točk\p{L}*|poglavlj\p{L}*|potpoglavlj\p{L}*)\s*\d+(?:\.\d+)*\.?(?:\s*(?:[–-]|,|i|do)\s*\d+\.?(?![\d,]))*/giu
const DAY_IN_DATE = /(?<![\d.,])\d{1,2}\.\s*(?:siječnj|veljač|ožujk|travnj|svibnj|lipnj|srpnj|kolovoz|rujn|listopad|studen|prosinc|\d{1,2}\.\s*(?:19|20)\d{2})\p{L}*/giu
const STAT_NUMBER = /(?:\d+(?:[.,]\d+)?\s?(?:%|posto|postotn)|\d[\d.,\s]*\d?\s*(?:milijun|milijard|tisuć|eura|EUR|kuna|kn|€|\$)|\b\d{1,3}(?:\.\d{3})+\b|\b\d+,\d+\b|\b\d{2,}\b)/giu
/** Pretpostavljeni primjer i prag koji rad sam postavlja nisu podatak iz izvora. */
const OWN_ASSUMPTION = /(?<!\p{L})(?:uzme\s+li\s+se|uzmimo|pretpostav\p{L}*|za\s+primjer|razin\p{L}*\s+(?:statističk\p{L}*\s+)?(?:značajnosti|rizika)\s+(?:je\s+)?(?:postavljen|odabran|određen)\p{L}*)(?!\p{L})/iu
/** Poglavlje s vlastitim proračunom: tablica autorova izračuna ili više računskih redaka. */
const OWN_TABLE = /^\s*(?:\*|_)?Izvor\s*:\s*(?:autorov|vlastit|izrad)\p{L}*\s+(?:izračun|proračun|izbor|mjerenj)/imu
const COMPUTED_LINE = /^[^\n.]{0,120}[=≈]\s*[^\n]*[·×÷/+*√−][^\n]*[=≈]\s*[-−]?\d[\d.,]*[^\n]{0,12}$/gmu
/** Tvrdnja o svijetu izvan proračuna i u takvu poglavlju traži izvor. */
const WORLD_CLAIM = /(?<!\p{L})(?:istraživan\p{L}*|studij\p{L}*|autor(?:i|a|ica)|literatur\p{L}*|statistik\p{L}*|u\s+praksi|industrij\p{L}*|tržiš\p{L}*|svijet\p{L}*|hrvatsk\p{L}*|europ\p{L}*|godišnj\p{L}*|kvarov\p{L}*|nesreć\p{L}*|stanovni\p{L}*|korisni[kc]\p{L}*|poduzeć\p{L}*|ispitani\p{L}*|bolesni\p{L}*|u\s+pravilu|obično|najčešće|tipičn\p{L}*)(?!\p{L})/iu
const hasOwnCalculation = (text: string): boolean => OWN_TABLE.test(text) || (text.match(COMPUTED_LINE) ?? []).length >= 2

function hasStatNumber(sentence: string, ownNumber?: CitationScanOptions['ownNumber']): boolean {
  const cleaned = sentence.replace(markerPattern, ' ').replace(LEGAL_NUMBER, ' ').replace(REFERENCE_NUMBER, ' ').replace(DAY_IN_DATE, ' ')
  const heading = /^\s*\d+(?:\.\d+)*\.?\s+\p{Lu}/u.test(cleaned) && cleaned.length < 80
  if (heading) return false
  for (const match of cleaned.matchAll(STAT_NUMBER)) {
    const token = match[0].trim()
    if (/^(?:1[5-9]|20)\d{2}$/.test(token)) continue
    // "95-postotni interval" i "95 % IP" su razina pouzdanosti, ne podatak.
    const after = cleaned.slice((match.index ?? 0) + match[0].length)
    if (/^9[059](?:,\d)?\s?(?:%|posto|postotn)?$/i.test(token) && /^\s*(?:%|posto|-?\s?postotn\p{L}*|-?tn\p{L}*|\p{L}{0,4})?\s*(?:interval|raspon\p{L}*\s+pouzdanosti|IP\b|CI\b)/iu.test(after)) continue
    // Prag "p < 0,001" je zapis testa, a Summary piše decimalnu točku.
    if (/^0[.,](?:001|01|05)$/.test(token) && /(?<!\p{L})p\s*[<≤>]\s*$/iu.test(cleaned.slice(0, match.index))) continue
    const raw = /\d+(?:\.\d{3}(?!\d))*(?:,\d+)?/.exec(token.replace(/^(\d+)\.(\d{1,2})(?!\d)/, '$1,$2'))?.[0]
    if (raw && ownNumber?.(raw, /%|posto/i.test(token) || /^\s*(?:%|posto)/i.test(after))) continue
    return true
  }
  return false
}

let findingSeq = 0
function makeFinding(input: Omit<CitationFinding, 'id' | 'located'> & { located?: boolean }): CitationFinding {
  findingSeq += 1
  const quote = trimQuote(input.quote)
  const sentence = input.sentence ?? (quote.endsWith('…') ? input.quote.trim() : undefined)
  return { id: `cf-${findingSeq}`, located: input.located ?? true, ...input, quote, ...(sentence && sentence !== quote ? { sentence } : {}) }
}

function sourceLabel(source: ManuscriptSourceV1): string {
  const author = firstAuthorLabel(source.authors)
  return [author, source.year, source.title].filter(Boolean).join(', ') || source.title
}

// Narativni citat "Horvat (2020)", "Horvat i Kovač (2020: 45)", "Prema Horvat i sur. (2020)", "Klassen, R. M., et al. (2007)"
// (port CITE_AY_NARRATIVE_RE iz rad-audit common.py). Služi vezi rečenice s izvorom (brojke, redoslijed citiranja, popis
// literature). Bez izvora na popisu prijavljuje se samo citat sa skupinom autora ("X i sur. (2007)"): velika riječ ispred
// godine može biti i događaj ili propis.
const LOCATOR = String.raw`(?:(?:autorski\s+)?PDF\s*,?\s*)?(?:(?:str|s|p|pp|čl|st|toč|t|pogl|odj|odl|tablica|tabl?|slika|sl)\.?\s*)?(?:[\dxivlcdmXIVLCDM]+(?:\.\d+)*[a-z]?(?:\s*(?:[-–]|i|do)\s*[\dxivlcdmXIVLCDM]+)*\.?|\[PROVJERI (?:STR\.|ČL\.|NN BR\.)\])`
const NARRATIVE = new RegExp(String.raw`(?<![\p{L}\p{N}])(\p{Lu}[\p{L}'’-]+(?:[\s,]+(?:i|te|and|&|et|al\.?|sur\.?|suradni(?:ci|ce|ka|cima)|dr\.|van|von|der|de|del|di|da|la|(?:\p{Lu}\.[\s-]?)+|\p{Lu}[\p{L}'’-]+))*),?\s*\(((?:1[5-9]|20)\d{2}[a-z]?)\.?((?:\s*[:,;]\s*${LOCATOR})*)\s*\)`, 'gu')
const GROUP_CITED = /(?<!\p{L})(?:sur\.?|dr\.|al\.?|suradni(?:ci|ce|ka|cima))$/u
const INTRO_WORDS = new Set(['prema', 'sukladno', 'kako', 'kao', 'poput', 'usporedi', 'vidi', 'npr', 'primjerice', 'slicno', 'za', 'uz', 'kod', 'po', 'u', 'na', 'o', 'iz', 'sa', 's', 'i', 'te', 'no', 'dok', 'ako', 'jer', 'iako', 'buduci', 'istrazivanje', 'studija', 'analiza', 'autor', 'autori', 'autorica', 'rad', 'radovi', 'podaci', 'rezultati', 'tablica', 'grafikon', 'slika', 'prilog', 'poglavlje', 'dio', 'uvod', 'zakljucak', 'metodologija', 'rasprava', 'sazetak'])

interface NarrativeCitation extends ParsedCitation { at: number; length: number; /** "X i sur.": siguran citat i kad izvora nema na popisu. */ group: boolean }

/** Puni naziv ustanove s popisa u tekstu ("Prema Državnom zavodu za statistiku (2023)"): riječi naziva u bilo kojem padežu. */
const INSTITUTION_CACHE = new WeakMap<ManuscriptSourceV1, RegExp | null>()
function institutionPattern(source: ManuscriptSourceV1): RegExp | null {
  const cached = INSTITUTION_CACHE.get(source)
  if (cached !== undefined) return cached
  const name = institutionName((source.authors ?? '').split(';')[0])
  const year = yearOf(source)
  const words = name ? fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean) : []
  const pattern = words.length > 1 && year
    ? new RegExp(`(?<!\\p{L})${words.map((word) => (word.length <= 4 ? word : `${word.slice(0, -2)}\\p{L}{0,4}`)).join('[\\s,]+')}(?:\\s*\\([^()]*\\))?\\s*(\\(\\s*${year}\\.?[a-z]?(?:\\s*[,:;][^()]*)?\\))`, 'gu')
    : null
  INSTITUTION_CACHE.set(source, pattern)
  return pattern
}

function findNarrative(original: string, sources: readonly ManuscriptSourceV1[]): NarrativeCitation[] {
  const out: NarrativeCitation[] = []
  const sentence = plainHyphens(original)
  for (const match of sentence.matchAll(NARRATIVE)) {
    const words = match[1].split(/[\s,]+/).filter(Boolean)
    while (words.length && INTRO_WORDS.has(fold(words[0]).replace(/\.$/, ''))) words.shift()
    if (!words.length) continue
    const at = match.index ?? 0
    const base = { raw: original.slice(at, at + match[0].length), kind: 'author-year' as const, author: words.join(' '), at, length: match[0].length }
    out.push({ ...base, year: match[2], group: GROUP_CITED.test(match[1].trim()) })
    // "Horvat (2019, 2021)": druga godina je drugo djelo istog autora, a "str. 2021" nije godina.
    for (const more of match[3].matchAll(/[,;]\s*((?:1[5-9]|20)\d{2})[a-z]?(?=\s*(?:[,;]|$))/g)) out.push({ ...base, year: more[1], group: false })
  }
  const folded = fold(sentence)
  const named = new Map<string, NarrativeCitation>()
  sources.forEach((source, index) => {
    const pattern = institutionPattern(source)
    if (!pattern) return
    for (const match of folded.matchAll(pattern)) {
      const known = named.get(match[0])
      if (known) known.resolved?.push(index)
      else named.set(match[0], { raw: match[1], kind: 'author-year', year: yearOf(source), resolved: [index], at: match.index ?? 0, length: match[0].length, group: false })
    }
  })
  return [...out, ...Array.from(named.values())]
}

/** Tekst rečenice za brojke: bez citata (lokator nije podatak), oznaka i "str. N". */
function claimTextOf(stripped: string, narrative: ReadonlyArray<{ raw: string }>): string {
  let text = stripped
  for (const citation of narrative) text = text.replace(citation.raw.slice(citation.raw.lastIndexOf('(')), ' ')
  return text.replace(markerPattern, ' ').replace(LEGAL_NUMBER, ' ').replace(REFERENCE_NUMBER, ' ').replace(DAY_IN_DATE, ' ')
}

interface SentenceCitations {
  sentence: string
  citations: ParsedCitation[]
  stripped: string
  /** Izvori s popisa koje rečenica citira (indeksi), redom pojave; samo sigurne veze (bez razlike u godini). */
  sources: number[]
  claimText: string
  own: boolean
}

const FOOTNOTE_MASK = '\u0001'
const FOOTNOTE_IN_TEXT = /\^\[([^[\]\n]+)\]/g
// Kraj rečenice iza fusnote: "tvrdnja.^[bilješka] [PROVJERI STR.] Sljedeća rečenica" (točka stoji ispred bilješke).
const AFTER_FOOTNOTE = /(?<=[.!?…]["”)]?\u0001(?:\s*\[(?:TREBA IZVOR|PROVJERI [^\]]*|PODATAK:[^\]]*)\])*)\s+(?=[\p{Lu}„"“(](?!REBA IZVOR))/u

interface ParsedSentence { sentence: string; citations: ParsedCitation[]; stripped: string; /** Vlastiti račun ili prikaz: jednadžba s brojem, poziv na nju, račun s jednakošću ili prikaz autorove izrade. */ own: boolean }

/** "0,8289 + 2 + 0,25 = 3,0789", "√1,0789 = 1,039": računska radnja s ishodom. "r = -0,36" i "p < 0,05" to nisu. */
const ARITHMETIC = /(?:[·×÷√²³⁴]|\d\s*[+*/−]\s*[\d(])[^.!?]*?[=≈]\s*[-−√]?\d|[=≈][^.!?]*?\d\s*(?:[·×÷+*/]|−\s)\s*[\d(√]/u
const OWN_DISPLAY = /(?:Izvor|Izvori)\s*:\s*(?:vlastit|izrada|izračun|obrada|autor)/iu

/** Rečenice poglavlja s citatima i izvorima koje citiraju (isti parser kao lokalna provjera). Fusnote ^[...] su citati. */
function parseSentences(chapterText: string, sources: readonly ManuscriptSourceV1[]): ParsedSentence[] {
  const notes: string[] = []
  const masked = maskEquationNumbers(chapterText).replace(FOOTNOTE_IN_TEXT, (_m, note: string) => { notes.push(unmaskEquationNumbers(note.trim())); return FOOTNOTE_MASK })
  const sentences = splitSentences(masked).flatMap((sentence) => (sentence.includes(FOOTNOTE_MASK) ? sentence.split(AFTER_FOOTNOTE) : [sentence]))
  let next = 0
  const restored = sentences.map((masked) => {
    const own: string[] = []
    const sentence = masked.replace(/\u0001/g, () => { const note = notes[next] ?? ''; next += 1; own.push(note); return `^[${note}]` })
    return { masked, sentence, own }
  })
  const scanned = restored.map((item) => {
    const found = findCitations(item.masked, false, sources)
    return { ...item, ...found }
  })
  // "(3)" je citat samo u brojčanom radu: kad takvih zagrada ima više nego citata autor-godina. Jedna zalutala
  // "(Autor, godina)" prije je gasila prepoznavanje svih brojeva u poglavlju.
  const authorYear = scanned.reduce((sum, item) => sum + item.citations.filter((citation) => citation.kind === 'author-year').length, 0)
  // Rad koji citira uglatim zagradama broj u oblim zagradama rabi za nabrajanje i jednadžbe, ne za citat.
  const square = scanned.reduce((sum, item) => sum + item.citations.filter((citation) => citation.kind === 'numeric' && !citation.keyed).length, 0)
  const rounded = parenthesizedNumbers(masked, sources.length).length
  const numbered = rounded > square ? rounded : 0
  const result = numbered <= authorYear ? scanned : restored.map((item) => ({ ...item, ...findCitations(item.masked, true, sources) }))
  // Rad koji pretežno citira autor-godina u zagradi rabi fusnote za objašnjenja: citat u njima je zagrada, a ostatak se
  // samo povezuje s popisom, ne prijavljuje. Jedna zalutala zagrada u pravnom radu ne mijenja fusnotni stil.
  const bracketed = result.reduce((sum, item) => sum + item.citations.filter((citation) => citation.kind === 'author-year').length, 0)
  const pieces = result.map((item) => item.own.map((note) => ({ note, pieces: footnotePieces(note) })))
  const explanatory = bracketed > pieces.flat().flatMap((entry) => entry.pieces).filter((piece) => piece.checkable || piece.legalLike).length
  return result.map((item, index) => {
    const noteCitations = pieces[index].flatMap((entry): ParsedCitation[] => {
      const all = entry.pieces.map((piece): ParsedCitation => ({ raw: piece.raw, kind: 'footnote', piece }))
      if (!explanatory) return all
      const inBrackets = findCitations(entry.note, false, sources).citations.filter((citation) => citation.kind === 'author-year')
      return inBrackets.length ? inBrackets : all.filter(({ piece }) => piece && (piece.years.length > 0 || piece.legalLike)).map((citation) => ({ ...citation, piece: { ...citation.piece as FootnotePiece, checkable: false } }))
    })
    return { own: item.sentence.includes('\uE000') || ARITHMETIC.test(item.sentence) || OWN_DISPLAY.test(item.sentence), sentence: unmaskEquationNumbers(item.sentence), citations: [...item.citations, ...noteCitations], stripped: unmaskEquationNumbers(item.stripped).replace(/\u0001/g, ' ') }
  })
}

// Within one chapter the bibliography is fixed. Resolve repeated author–year
// citations once, including ambiguous matches and misses. Never share between revisions.
function chapterResolver(sources: readonly ManuscriptSourceV1[]) {
  const resolved = new Map<string, SourceMatch | null>()
  return (citation: ParsedCitation) => {
    if (citation.kind !== 'author-year') return matchSource(citation, sources)
    const key = JSON.stringify([citation.raw, citation.author, citation.year, citation.resolved])
    const known = resolved.get(key)
    if (known !== undefined) return known
    const match = matchSource(citation, sources)
    resolved.set(key, match)
    return match
  }
}

function sentenceCitations(chapterText: string, sources: readonly ManuscriptSourceV1[]): SentenceCitations[] {
  const resolve = chapterResolver(sources)
  const parsed = parseSentences(chapterText, sources)
  return parsed.map((item) => {
    const narrative = findNarrative(item.sentence, sources)
    const positioned: Array<{ at: number; indexes: number[] }> = []
    for (const citation of item.citations) {
      const at = Math.max(0, item.sentence.indexOf(citation.raw))
      if (citation.kind === 'numeric') positioned.push({ at, indexes: (citation.numbers ?? []).filter((n) => n >= 1 && n <= sources.length).map((n) => n - 1) })
      else {
        const match = resolve(citation)
        if (match && !match.yearMismatch) positioned.push({ at, indexes: indexesOf(match) })
      }
    }
    for (const citation of narrative) {
      const match = matchNarrative(citation, sources)
      if (match && !match.yearMismatch) positioned.push({ at: citation.at, indexes: indexesOf(match) })
    }
    for (const act of introducedActs(item.sentence, sources)) positioned.push({ at: act.at, indexes: [act.index] })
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

/** Rečenica s citatom i djela (indeksi) na koja upućuje. */
export interface CitedClaim { sentence: string; claimText: string; sources: number[] }

export function citedClaims(text: string, sources: readonly ManuscriptSourceV1[]): CitedClaim[] {
  const all = sentenceCitations(text, sources)
  return all.flatMap(({ sentence, claimText, sources: cited }, index) => {
    if (!cited.length) return []
    // "ukinuta je 1990. (Anić, 2020)": točka iza godine odvoji zagradu od tvrdnje, pa tvrdnja ostane u prethodnoj rečenici.
    const before = /\p{L}{3,}/u.test(claimText) ? undefined : all[index - 1]
    return [before ? { sentence: `${before.sentence} ${sentence}`, claimText: before.claimText, sources: cited } : { sentence, claimText, sources: cited }]
  })
}

export interface CitationUsage {
  /** Indeksi izvora s popisa koje tekst citira (i uz razliku u godini: citat ipak upućuje na taj izvor). */
  cited: number[]
  /** Citati (autor, godina) i narativni "X i sur. (godina)" bez ijednog izvora na popisu. */
  unmatched: string[]
  /** Citati povezani s izvorom na popisu, kako stoje u tekstu. */
  recognized: string[]
  /** Citati čiji je autor na popisu, ali s drugom godinom. */
  wrongYear: string[]
  /** Izvori koje tekst navodi samo s krivom godinom (indeksi). */
  mismatched: number[]
  /** Djela istih autora i iste godine koja tekst ne razlikuje slovom (indeksi po skupini): u popis idu sva. */
  ambiguous: number[][]
  /** Tekst citira golim brojevima ([3], stariji rukopis); redoslijed popisa tada nosi značenje pa se popis ne smije prorijediti. */
  numeric: boolean
  /** Tekst citira ključevima izvora ([@...], citation-keys): broj i poredak dodjeljuje kod. */
  keyed: boolean
}

/** Koje izvore s popisa cijeli tekst citira, istim parserom kao lokalna provjera citata. Ne mijenja tekst ni popis. */
export function citationUsage(text: string, sources: readonly ManuscriptSourceV1[]): CitationUsage {
  const resolve = chapterResolver(sources)
  const cited = new Set<number>()
  const unmatched = new Set<string>()
  const ambiguous = new Map<string, number[]>()
  const exact = new Set<number>()
  const wrongYear = new Set<string>()
  const recognized = new Set<string>()
  let numeric = false
  let keyed = false
  const note = (match: SourceMatch, citation: ParsedCitation): void => {
    for (const index of indexesOf(match)) { cited.add(index); if (!match.yearMismatch) exact.add(index) }
    if (match.yearMismatch) wrongYear.add(citation.raw)
    else recognized.add(citation.raw)
    if (match.same?.length && !/\d{4}[a-z]/.test(citation.raw)) ambiguous.set(indexesOf(match).join(','), indexesOf(match))
  }
  for (const item of parseSentences(text, sources)) {
    for (const citation of item.citations) {
      if (citation.kind === 'numeric') {
        if (citation.keyed) keyed = true
        else numeric = true
        for (const number of citation.numbers ?? []) {
          if (number >= 1 && number <= sources.length) { cited.add(number - 1); exact.add(number - 1) }
          else if (citation.keyed) unmatched.add(citation.raw)
        }
        continue
      }
      const match = resolve(citation)
      if (match) note(match, citation)
      else if (citation.kind === 'footnote' ? citation.piece?.checkable : !isMarkedCitation(item.sentence, citation.raw)) unmatched.add(citation.kind === 'footnote' ? citation.raw : `(${citation.raw})`)
    }
    for (const citation of findNarrative(item.sentence, sources)) {
      const match = matchNarrative(citation, sources)
      if (match) note(match, citation)
      else if (citation.group && !isMarkedCitation(item.sentence, citation.raw)) unmatched.add(citation.raw)
    }
  }
  for (const act of introducedActs(text, sources)) { cited.add(act.index); exact.add(act.index); recognized.add(act.raw) }
  for (const { index, raw } of literalCitations(text, sources, cited)) {
    cited.add(index); exact.add(index); recognized.add(raw)
    for (const item of Array.from(unmatched)) if (item.includes(raw) && !item.includes(';')) unmatched.delete(item)
  }
  return { recognized: Array.from(recognized), wrongYear: Array.from(wrongYear), mismatched: Array.from(cited).filter((index) => !exact.has(index)), cited: Array.from(cited).sort((a, b) => a - b), unmatched: Array.from(unmatched), ambiguous: Array.from(ambiguous.values()), numeric, keyed }
}

/**
 * "odl. 374": redni broj odlomka u Katedri zalutao u citat. Izgleda kao točan navod, a u izvoru ne postoji (test engina
 * 2026-12-22, pravo). Oznaka odluke ("odl. 12/2019", "odl. br. 5") nije taj oblik.
 */
export const INTERNAL_LOCATOR = /(?<![\p{L}\p{N}])odl\.\s*\d{1,4}(?![\d/]|\.?\s*\/)(?:\.?\s*(?:[,–-]|do|i)\s*\d{1,4}(?![\d/]))*/giu
export const INTERNAL_LOCATOR_NOTE = 'je interni redni broj odlomka, ne oznaka u izvoru.'

/** Odlomak punog teksta izvora (EvidenceSnapshot), dovoljno za provjeru brojki. */
export interface CitationPassage { sourceId: string; text: string }

function numberFinding(finding: NumberFinding, label: (id: string) => string): CitationFinding {
  const cited = finding.cited.map(label).join('; ')
  if (finding.verdict === 'krivi_izvor') {
    return makeFinding({
      quote: finding.sentence, problem: 'brojka_iz_drugog_izvora', severity: 'kriticno', origin: 'local',
      number: finding.number, sourceId: finding.cited[0],
      note: `Brojka ${finding.number} nije u građi izvora koji rečenica citira (${cited}), a stoji u građi izvora ${finding.foundIn.map(label).join('; ')}.`,
    })
  }
  return makeFinding({
    quote: finding.sentence, problem: 'brojka_nije_u_gradi', severity: finding.citedFullText ? 'vazno' : 'sitno', origin: 'local',
    number: finding.number, sourceId: finding.cited[0],
    note: finding.citedFullText
      ? `Brojke ${finding.number} nema u sažetku ni u pročitanim odlomcima izvora ${cited}.`
      : `Brojke ${finding.number} nema u sažetku izvora ${cited}; s punim tekstom ovdje nije uspoređena.`,
  })
}

/**
 * Deterministicko lokalno skeniranje poglavlja. Ne zove model i ne mijenja tekst. Uz odlomke punog teksta
 * (i sažetke s popisa izvora) provjerava i je li brojka u građi izvora koji je rečenica citira (number-in-source).
 */
export function scanChapterCitations(chapterText: string, sources: ManuscriptSourceV1[], passages: readonly CitationPassage[] = [], options: CitationScanOptions = {}): LocalCitationScan {
  const parsed = sentenceCitations(chapterText, sources)
  const calculated = hasOwnCalculation(chapterText)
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
          else if (citation.keyed) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Ključ ${citation.raw} ne odgovara nijednom izvoru ovog rada.`, severity: 'kriticno', origin: 'local' }))
          else findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Citat ${citation.raw} upućuje na izvor br. ${number}, a na popisu izvora ih je ${sources.length}.`, severity: 'kriticno', origin: 'local' }))
        }
        continue
      }
      const match = matchSource(citation, sources)
      if (!match) { if (citation.kind === 'footnote' ? citation.piece?.checkable : !isMarkedCitation(sentence, citation.raw)) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `${citation.kind === 'footnote' ? 'Fusnota' : 'Citat'} ${citation.raw} nema pripadajući izvor na popisu izvora ovog rada.`, severity: 'kriticno', origin: 'local' })) }
      else {
        for (const index of indexesOf(match)) cited.add(index)
        if (match.yearMismatch) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `${citation.kind === 'footnote' ? 'Fusnota' : 'Citat'} ${citation.raw} navodi godinu ${citation.year ?? citation.piece?.years.join(', ')}, a izvor na popisu je iz ${match.yearMismatch}.`, severity: 'vazno', origin: 'local' }))
      }
    }
    // Brojke vlastitog proračuna i pretpostavke ne traže izvor; tvrdnja o praksi ili istraživanjima ga traži i ondje.
    const ownWork = OWN_ASSUMPTION.test(sentence) || (calculated && !WORLD_CLAIM.test(sentence))
    if (!item.own && !ownWork && hasStatNumber(stripped, options.ownNumber) && !sentence.match(markerPattern)) {
      const near = [parsed[position - 1], item, parsed[position + 1]].some((other) => other && (other.own || other.citations.length > 0 || other.sources.length > 0))
      if (!near) findings.push(makeFinding({ quote: sentence, problem: 'brojka_bez_izvora', note: 'Brojka ili postotak bez citata u blizini.', severity: 'vazno', origin: 'local' }))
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
    const supportKey = lead.supportKey ?? other.supportKey
    const extra = { sourceId: lead.sourceId ?? other.sourceId, sentence: lead.sentence ?? other.sentence, number: lead.number ?? other.number }
    byQuote.set(key, { ...lead, note, origin: ORIGIN_JOIN(existing.origin, finding.origin), located: existing.located || finding.located, ...(relation ? { relation } : {}), ...(sourceKey ? { sourceKey } : {}), ...(supportKey ? { supportKey } : {}), ...(extra.sourceId ? { sourceId: extra.sourceId } : {}), ...(extra.sentence ? { sentence: extra.sentence } : {}), ...(extra.number ? { number: extra.number } : {}) })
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

/** Rečenica poglavlja kojoj pripada citat provjere: model citat zna odrezati na 200 znakova ili izostaviti završnu točku. */
function sentenceOf(quote: string, sentences: ReadonlyArray<{ text: string; folded: string }>): string | undefined {
  const needle = normalizeQuote(quote).replace(/(?:…|\.{3})$/, '').trim()
  if (needle.length < 12) return undefined
  const hits = sentences.filter((item) => item.folded.includes(needle))
  return hits.length === 1 ? hits[0].text : hits.find((item) => item.folded.startsWith(needle))?.text
}

/**
 * Tolerantno parsira odgovor modela. Nikad ne baca: neuspjeh je vidljiv rezultat. Uz popis izvora (istim redom kao u uputi)
 * nalaz nosi i id izvora, a uvijek i cijelu rečenicu iz teksta, da se može popraviti bez pogađanja.
 */
export function parseCitationCheckResponse(raw: string, chapterText: string, sources: readonly Pick<ManuscriptSourceV1, 'id'>[] = []): CitationParseResult {
  let data: unknown
  try { data = extractCitationJson(raw) } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.' } }
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { findings?: unknown }).findings) ? (data as { findings: unknown[] }).findings : null
  if (!list) return { ok: false, reason: 'JSON nema popis nalaza.' }
  const haystack = normalizeQuote(chapterText)
  const sentences = chapterText.split(/\n+/).flatMap((line) => parseSentences(line, []).map((item) => ({ text: item.sentence, folded: normalizeQuote(item.sentence) })))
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
    const supportKey = problem === 'bez_izvora' && typeof row.oslonac === 'string' ? /^\[?(I\d{1,4})(?:\.\d+)?(?![\d.])/.exec(row.oslonac.trim())?.[1] : undefined
    // Model zna napisati i nalog studentu; u bilješku ulazi samo opis otvorenog mjesta.
    const base = (typeof row.note === 'string' ? describeOnly(row.note.trim().slice(0, 400)) : '') || `${PROBLEM_LABEL[problem as CitationProblem]}.`
    // Kontekstualizacija, proturječje i potpora uz nepotvrđenu stranicu vidljivi su u bilješci (sučelje prikazuje bilješku).
    const note = relation === 'contextualizes' || relation === 'contradicts' || relation === 'supports' ? `${RELATION_LABEL[relation]}${sourceKey ? ` (${sourceKey})` : ''}. ${base}` : base
    const sentence = sentenceOf(quote, sentences)
    const sourceId = sourceKey?.startsWith('I') ? sources[Number(sourceKey.slice(1)) - 1]?.id : undefined
    findings.push(makeFinding({ quote, problem: problem as CitationProblem, note, severity, origin: 'ai', ...(sentence ? { sentence } : {}), ...(sourceId ? { sourceId } : {}), ...(supportKey ? { supportKey } : {}), located: haystack.includes(normalizeQuote(trimQuote(quote)).replace(/…$/, '')), ...(relation ? { relation } : {}), ...(sourceKey ? { sourceKey } : {}) }))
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
