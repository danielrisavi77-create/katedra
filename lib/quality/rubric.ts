// Deterministička rubrika kvalitete rukopisa. Čista funkcija: bez I/O, bez modela, bez slučajnosti.
// Mjeri samo ono što se može izbrojati u tekstu (struktura, oznake, citati, opseg, ponavljanje,
// ritam). Ne ocjenjuje argumentaciju ni sadržaj; to je posao suca (judge.ts) uz obvezne citate.
// Informativno: formu dokumenta (margine, fontovi, polja) provjerava samo Lekta.
//
// RP6: uz brojcane dimenzije rubrika daje i POJAS, ali ga izvodi ISKLJUCIVO iz artefakata deterministickih provjera
// (port `katedra-lite/scripts/rubrika.py`). Kljucni kriterij bez artefakta daje "nepoznato", pa se pojas ne procjenjuje:
// nedostatak dokaza nije dokaz. Pojas nikad ne dolazi iz dojma modela, i po `prioriteti.md` je SIGNAL, ne ocjena.

import { foldName } from '../academic/name-fold'
import { citationUsage } from '../manuscript/citation-check'
import { keyGroups, parenthesizedNumbers, squareNumbers } from '../manuscript/citation-keys'
import { checkArgument } from './argument/check-argument'
import { isAuthorlessLegal, matchesLegalKey } from '../academic/legal-source'
import { institutionName } from '../server/sources/normalize'
import { cmp } from './numbers/common'
import { checkCalculations } from './numbers/calculations'
import { checkEnglish } from './summary/english'
import { footnotePieces, inlineFootnotes, resolveFootnotePiece, type FootnotePiece } from '../manuscript/footnote-citations'
import { isDisplayLine, withoutFixedMarkers, withoutFootnoteBodies } from './style/text'
import { checkSummary, rowsFromSections } from './summary/summary'
import { foreignAbstractLanguage, sectionRole } from '../academic/section-roles'

export const RUBRIC_DIMENSIONS = [
  'thesis',
  'introElements',
  'conclusionAnswers',
  'markers',
  'citationDensity',
  'sourceConsistency',
  'sectionWords',
  'repetition',
  'sentenceVariance',
  'paragraphLength',
  'fillers',
] as const
export type RubricDimension = typeof RUBRIC_DIMENSIONS[number]

export interface QualitySection {
  id?: string
  title: string
  /** Uloga dijela (uvod, zakljucak, literatura...); bez nje se izvodi iz naslova. */
  role?: string
  text: string
}

export interface QualitySource {
  id?: string
  title?: string
  authors?: string
  year?: string
  /** Vrsta, poveznica i mjesto objave: samo za prepoznavanje pravnog akta bez autora (legal-source). */
  type?: string
  urlOrDoi?: string
  venue?: string
}

export interface QualityManuscript {
  title?: string
  researchQuestion?: string
  thesis?: string
  sections: QualitySection[]
  sources: QualitySource[]
}

/** Podskup PaperSpec-a koji rubrika čita; PaperSpec iz writing-enginea mu strukturno odgovara. */
export interface QualitySpec {
  sections: ReadonlyArray<{ title: string; role: string; required?: boolean; wordTarget: number; wordMin: number; wordMax: number; outsideTotal?: boolean }>
  totalWords?: { min: number; max: number; target?: number }
  citation?: { key: string }
  minSources?: { total: number }
}

export type FindingSeverity = 'info' | 'warn' | 'fail'
export interface RubricFinding {
  dimension: RubricDimension
  severity: FindingSeverity
  message: string
  evidence?: string
}

export interface RubricResult {
  /** 0 do 1 po dimenziji; null kad dimenzija ne vrijedi (npr. nema specifikacije). */
  scores: Record<RubricDimension, number | null>
  overall: number
  findings: RubricFinding[]
  stats: { words: number; sentences: number; paragraphs: number; citations: number; markers: number; pageChecks: number }
  /** Pojas samo iz artefakata (SIGNAL); "nepoznato" kad kljucni kriterij nema artefakt. */
  band: BandResult
}

export interface RubricOptions {
  spec?: QualitySpec | null
  /** Artefakti drugih alata (zadatak, evidence_gate, zamjerke...); nadjacavaju artefakte izvedene iz rukopisa. */
  artifacts?: RubricArtifacts
}

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
const round3 = (value: number): number => Math.round(value * 1000) / 1000

function fold(text: string): string {
  return foldName(text)
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
export function wordsOf(text: string): string[] {
  return text.match(WORD) ?? []
}
export function countWords(text: string): number {
  return wordsOf(text).length
}

const TABLE_LINE = /^\s*\|.*\|\s*$/
const TABLE_APPARATUS = /^\s*(?:\*\*|_)?(?:(?:Tablica|Table|Tableau)\s+\d+[.:]|(?:Izvor|Source)\s*:)/

/**
 * Proza za mjerenje opsega: bez teksta fusnota, naslova (#), redaka tablice te naslova i izvora tablice koji stoje uz
 * nju. Rečenica proze koja samo spominje tablicu ("Tablica 1 sažima...") ostaje.
 */
export function proseOnly(text: string): string {
  const lines = withoutFootnoteBodies(text.replace(/\r\n?/g, '\n')).split('\n')
  const drop = lines.map((line) => TABLE_LINE.test(line) || /^\s*#{1,6}\s/.test(line) || isDisplayLine(line))
  // Naslov tablice stoji iznad, a izvor ispod nje, uz najviše prazne retke između.
  lines.forEach((line, at) => {
    if (!TABLE_APPARATUS.test(line)) return
    for (const step of [-1, 1]) {
      let next = at + step
      while (next >= 0 && next < lines.length && !lines[next].trim()) next += step
      if (next >= 0 && next < lines.length && TABLE_LINE.test(lines[next])) drop[at] = true
    }
  })
  return lines.filter((_, at) => !drop[at]).join('\n')
}

type Role = 'uvod' | 'zakljucak' | 'sazetak' | 'literatura' | 'tijelo'

function roleOf(section: QualitySection): Role {
  const role = fold(section.role ?? '')
  if (role === 'uvod' || role === 'zakljucak' || role === 'sazetak' || role === 'literatura') return role
  if (foreignAbstractLanguage(section.title)) return 'sazetak'
  const title = fold(section.title).replace(/^[\d.\s]+/, '')
  if (/^(uvod|introduction)\b/.test(title)) return 'uvod'
  if (/^(zakljucak|zakljucna|zakljucci|conclusion|conclusions)\b/.test(title)) return 'zakljucak'
  if (/^(sazetak|summary|abstract)\b/.test(title)) return 'sazetak'
  if (/^(literatura|popis literature|bibliografija|reference|references|izvori|popis izvora)\b/.test(title)) return 'literatura'
  return 'tijelo'
}

/** Poglavlja tijela rada: bez sažetaka, Summaryja i popisa literature. */
export function bodySections(manuscript: Pick<QualityManuscript, 'sections'>): QualitySection[] {
  return manuscript.sections.filter((section) => {
    const role = roleOf(section)
    return role !== 'literatura' && role !== 'sazetak'
  })
}

function sentencesOf(text: string): string[] {
  return withoutFixedMarkers(text)
    .replace(/\b(npr|tj|itd|itp|usp|str|sl|tbl|god|br|dr|prof|mr|sc|vs|et al|i sur|Fig|No)\./gi, '$1')
    .replace(/\b\d+\./g, (match) => match.slice(0, -1))
    .split(/(?<=[.!?…])\s+(?=[\p{Lu}"„(\[])/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => countWords(sentence) > 0)
}

function paragraphsOf(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
}

function quote(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

// ---------------------------------------------------------------------------------------------
// 1. Teza u uvodu

const THESIS_CUES = [
  /\bteza (ovog )?rada\b/, /\bglavna teza\b/, /\bpolazna teza\b/, /\bu radu se (tvrdi|argumentira|brani|nastoji pokazati|pokazuje)\b/,
  /\brad (tvrdi|argumentira|brani|pokazuje)\b/, /\b(tvrdim|argumentiram|branim)\b/, /\bhipoteza\b/, /\bhipotez[eau]\b/,
  /\bthis (paper|thesis|essay|study) (argues|claims|contends|shows|proposes)\b/, /\bi argue\b/, /\bthe (central )?(thesis|argument|hypothesis)\b/,
]

function checkThesis(manuscript: QualityManuscript, findings: RubricFinding[]): number {
  const intro = manuscript.sections.find((section) => roleOf(section) === 'uvod')
  const hasCue = (text: string): string | null => {
    const folded = fold(text)
    for (const cue of THESIS_CUES) {
      const match = cue.exec(folded)
      if (match) return match[0]
    }
    return null
  }
  if (intro) {
    const cue = hasCue(intro.text)
    if (cue) return 1
  }
  if (manuscript.thesis && manuscript.thesis.trim().length > 20) {
    findings.push({ dimension: 'thesis', severity: 'warn', message: 'Teza je zadana u planu, ali je uvod ne izriče izričito.' })
    return 0.5
  }
  const elsewhere = manuscript.sections.find((section) => roleOf(section) !== 'uvod' && hasCue(section.text))
  if (elsewhere) {
    findings.push({ dimension: 'thesis', severity: 'warn', message: `Teza se izriče tek u dijelu "${elsewhere.title}", ne u uvodu.` })
    return 0.5
  }
  findings.push({ dimension: 'thesis', severity: 'fail', message: intro ? 'Uvod ne izriče tezu ni hipotezu.' : 'Rad nema uvod, pa ni tezu u uvodu.' })
  return 0
}

// ---------------------------------------------------------------------------------------------
// 2. Šest elemenata uvoda

const INTRO_ELEMENTS: ReadonlyArray<{ key: string; label: string; cue: RegExp }> = [
  { key: 'tema', label: 'tema i kontekst', cue: /\b(tema|temom|bavi se|predmet (rada|istrazivanja)|kontekst|podrucje|this (paper|thesis|study) (examines|addresses|focuses|deals)|the topic)\b/ },
  { key: 'problem', label: 'problem ili istraživački jaz', cue: /\b(problem|jaz|nedostaje|nedovoljno (je )?istrazen|slabo (je )?istrazen|otvoreno (je )?pitanje|dosadasnja istrazivanja|gap|remains unclear|little is known)\b/ },
  { key: 'pitanje', label: 'istraživačko pitanje', cue: /\b(istrazivacko pitanje|istrazivacka pitanja|postavlja se pitanje|research question)\b|\?/ },
  { key: 'cilj', label: 'cilj rada', cue: /\b(cilj (rada|istrazivanja|ovog|je)|svrha (rada|istrazivanja)|ciljem|rad (nastoji|ima za cilj)|the (aim|goal|purpose) of)\b/ },
  { key: 'metoda', label: 'metoda i izvori', cue: /\b(metod[aeiu]|metodolog\w+|analiz\w+ (se )?(temelji|provodi)|koristi se|koristen[ao]?|izvor\w*|korpus\w*|grad(a|e|u|om)|uzorak|method|sources|data)\b/ },
  { key: 'struktura', label: 'struktura rada', cue: /\b(rad (je )?(strukturiran|podijeljen|organiziran)|struktura rada|u (prvom|drugom|trecem|cetvrtom) (poglavlju|dijelu)|poglavlj\w+ (slijede|obraduje)|slijedi|the (paper|thesis) is (structured|organi[sz]ed)|section \d)\b/ },
]

/**
 * Pregled strukture može stajati i bez riječi "struktura": uvod koji redom imenuje barem dva kasnija poglavlja rada
 * ("teorijski okvir ... analiza ... zaključak") strukturu doista iznosi. Nazivi dolaze iz rukopisa, ne iz popisa riječi.
 */
function namesLaterChapters(introText: string, manuscript: QualityManuscript): boolean {
  const folded = fold(introText)
  const named = manuscript.sections.filter((section) => {
    const role = roleOf(section)
    if (role === 'uvod' || role === 'literatura' || role === 'sazetak') return false
    const first = fold(section.title).replace(/^[\d.\s]+/, '').split(/\s+/)[0] ?? ''
    if (first.length < 5) return false
    return new RegExp(`\\b${first.slice(0, Math.max(5, first.length - 2))}`).test(folded)
  })
  return named.length >= 2
}

function checkIntroElements(manuscript: QualityManuscript, findings: RubricFinding[]): number {
  const intro = manuscript.sections.find((section) => roleOf(section) === 'uvod')
  if (!intro) {
    findings.push({ dimension: 'introElements', severity: 'fail', message: 'Rad nema uvod.' })
    return 0
  }
  const folded = fold(intro.text) + (manuscript.researchQuestion ? ' istrazivacko pitanje' : '')
  const missing: string[] = []
  let found = 0
  for (const element of INTRO_ELEMENTS) {
    const present = element.cue.test(folded) || (element.key === 'struktura' && namesLaterChapters(intro.text, manuscript))
    if (present) found += 1
    else missing.push(element.label)
  }
  if (missing.length) {
    findings.push({ dimension: 'introElements', severity: missing.length >= 3 ? 'fail' : 'warn', message: `Uvodu nedostaju elementi (${found} od ${INTRO_ELEMENTS.length}): ${missing.join(', ')}.` })
  }
  return found / INTRO_ELEMENTS.length
}

// ---------------------------------------------------------------------------------------------
// 3. Zaključak odgovara na pitanje

const STOP = new Set(fold('je su li da se na u i o od za s sa kao koji koja koje što sto kako zašto zasto ili ali te to ta ti the of and in to is are a an how what why whether does do can').split(/\s+/))

function stems(text: string): Set<string> {
  const out = new Set<string>()
  for (const word of wordsOf(fold(text))) {
    if (word.length < 4 || STOP.has(word)) continue
    out.add(word.slice(0, 5))
  }
  return out
}

function extractQuestion(manuscript: QualityManuscript): string | null {
  if (manuscript.researchQuestion?.trim()) return manuscript.researchQuestion.trim()
  const intro = manuscript.sections.find((section) => roleOf(section) === 'uvod')
  if (!intro) return null
  const sentences = sentencesOf(intro.text)
  return sentences.find((sentence) => /\?\s*$/.test(sentence)) ?? sentences.find((sentence) => /istraživačko pitanje|research question/i.test(sentence)) ?? null
}

function checkConclusion(manuscript: QualityManuscript, findings: RubricFinding[]): number {
  const conclusion = manuscript.sections.find((section) => roleOf(section) === 'zakljucak')
  if (!conclusion || !conclusion.text.trim()) {
    findings.push({ dimension: 'conclusionAnswers', severity: 'fail', message: 'Rad nema zaključak.' })
    return 0
  }
  const question = extractQuestion(manuscript)
  if (!question) {
    findings.push({ dimension: 'conclusionAnswers', severity: 'warn', message: 'Istraživačko pitanje se ne može pronaći, pa se ne može provjeriti odgovara li zaključak na njega.' })
    return 0
  }
  const questionStems = stems(question)
  if (!questionStems.size) return 0
  const conclusionStems = stems(conclusion.text)
  let shared = 0
  for (const stem of questionStems) if (conclusionStems.has(stem)) shared += 1
  const overlap = shared / questionStems.size
  if (overlap < 0.4) {
    findings.push({ dimension: 'conclusionAnswers', severity: overlap < 0.2 ? 'fail' : 'warn', message: `Zaključak preklapa samo ${Math.round(overlap * 100)} posto pojmova istraživačkog pitanja.`, evidence: quote(question) })
  }
  return clamp01(overlap / 0.6)
}

// ---------------------------------------------------------------------------------------------
// 4. Oznake

const MARKER_RE = /\[(?:TREBA IZVOR|PROVJERI[^\]\n]*)\]/g
/**
 * [PROVJERI STR.] nastaje po pravilu engina kad odlomak nema tiskanu paginaciju: provjera stranice je studentov zadatak
 * (popis zadataka), a ne nedostatak teksta. Broji se zasebno i ne obara rubriku. [TREBA IZVOR] i [PROVJERI ČL./NN BR.]
 * ostaju tvrde oznake: tvrdnja bez izvora ili izmišljen broj članka ne smiju u predaju.
 */
const PAGE_MARKER_RE = /\[PROVJERI STR\.?\]/g

function checkMarkers(manuscript: QualityManuscript, words: number, findings: RubricFinding[]): { score: number; count: number; pageChecks: number } {
  let count = 0
  let pageChecks = 0
  for (const section of manuscript.sections) {
    count += (section.text.match(MARKER_RE) ?? []).length
    pageChecks += (section.text.match(PAGE_MARKER_RE) ?? []).length
  }
  const hard = count - pageChecks
  if (pageChecks) {
    const pageRate = words ? (pageChecks * 1000) / words : pageChecks
    findings.push({ dimension: 'markers', severity: 'info', message: `${pageChecks} stranica za provjeru u izvoru (zadatak studenta, ${pageRate.toFixed(1)} na 1000 riječi); ne obara rubriku.` })
  }
  if (!hard) return { score: 1, count, pageChecks }
  const per1000 = words ? (hard * 1000) / words : hard
  // Oznake su pošteno označene praznine; do 2 na 1000 riječi je uredno, od 10 nadalje rad nije predaje spreman.
  const score = clamp01(1 - (per1000 - 2) / 8)
  findings.push({ dimension: 'markers', severity: per1000 > 6 ? 'fail' : 'info', message: `${hard} oznaka koje student mora razriješiti (${per1000.toFixed(1)} na 1000 riječi).` })
  return { score, count, pageChecks }
}

// ---------------------------------------------------------------------------------------------
// 5 i 6. Citati: gustoća i usklađenost s popisom

const TREBA_IZVOR_RE = /\[TREBA IZVOR\]/
const TREBA_IZVOR_AFTER = /^\s*[.,;]?\s*\[TREBA IZVOR\]/
const AUTHOR_YEAR = /\(([^()]*?(?:\d{4}[a-z]?|b\.\s*g\.|n\.\s*d\.)[^()]*?)\)/g
const FOOTNOTE = /\[\^(\d+)\]|\^(\d+)\b|[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g

interface CitationScan {
  total: number
  pairs: Array<{ surname: string; /** Prvi autor ili ključ pravnog akta kako stoji u tekstu (izvorna slova). */ author: string; /** Cijeli popis autora ispred godine (složen), za dvostruka prezimena. */ lead: string; year: string; raw: string }>
  numbers: Set<number>
  footnotes: number
  /** Jedinice inline fusnota ^[...] koje nose izvor. */
  notePieces: FootnotePiece[]
}

function scanCitations(text: string): CitationScan {
  const pairs: CitationScan['pairs'] = []
  let total = 0
  for (const match of text.matchAll(AUTHOR_YEAR)) {
    // Citat uz koji stoji [TREBA IZVOR] (sekundarni navod bez izvornika) već je otvorena oznaka: njome se broji, ne kao citat bez izvora.
    const marked = TREBA_IZVOR_RE.test(match[1]) || TREBA_IZVOR_AFTER.test(text.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 40))
    for (const whole of match[1].split(';')) {
      // Sekundarni navod "(X 2018, prema Y 2024)": u popisu mora biti Y (izvor koji je student čitao), X je izvorni autor.
      const secondary = /\bprema\s+([\s\S]+)$/.exec(whole)
      const part = secondary && /\d{4}/.test(secondary[1]) ? secondary[1] : whole
      // Popis autora: "A i B", "A, B i C" (tri i više autora u hrvatskom zapisu), "A et al.", "A i sur."; prvi autor je ključ.
      // U nedatiranom izvoru naslov odlomka može sadržavati godinu događaja.
      // Vezu s popisom već provjerava citationUsage. Ne tumači lokator kao drugi navod.
      const undated = /^([^:;]+?),?\s+(b\.\s*g\.|n\.\s*d\.)(?:\s*[:,]|$)/iu.exec(part.trim())
      if (undated) {
        const author = undated[1].trim()
        if (!marked) pairs.push({ surname: fold(author), author, lead: fold(author), year: undated[2], raw: whole.trim() })
        total += 1
        continue
      }
      const found = /(\p{Lu}[\p{L}'’-]+)(?:(?:,\s+\p{Lu}[\p{L}'’-]+)*\s+(?:i|and|&)\s+\p{Lu}[\p{L}'’-]+|\s+et al\.?|\s+i sur\.?)?[,\s]+(\d{4}[a-z]?)/u.exec(part.trim())
      if (found) {
        const lead = /^(\p{Lu}[^\d]*?)[,\s]+(?:1[89]|20)\d{2}/u.exec(part.trim())?.[1] ?? found[1]
        if (!marked) pairs.push({ surname: fold(found[1]), author: found[1], lead: fold(lead), year: found[2], raw: whole.trim() })
        total += 1
      }
    }
  }
  const numbers = new Set<number>()
  // Vancouver "(3, 4)": samo u brojčanom radu (više takvih zagrada nego citata autor-godina), pa "(2019)", "(5 %)" ni
  // nabrajanje "(1) prvi" nisu citat. Bez ovoga je rad u ovalnim zagradama imao gustoću citata nula.
  const keys = keyGroups(text, [])
  // U radu s uglatim zagradama "(15)" je broj jednadžbe ili nabrajanje.
  const square = squareNumbers(text).map((item) => item.inner)
  const rounded = keys.length ? [] : parenthesizedNumbers(text)
  const numeric: string[] = [...square, ...(rounded.length > pairs.length && rounded.length > square.length ? rounded.map((item) => item.inner) : [])]
  // Ključ izvora ([@...], brojčani stil prije izvoza) je citat; s popisom ga povezuje citationUsage.
  total += keys.length
  for (const inner of numeric) {
    for (const piece of inner.split(/[,;]/)) {
      const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(piece.trim())
      if (range) {
        const from = Number(range[1])
        const to = Math.min(Number(range[2]), from + 50)
        for (let n = from; n <= to; n += 1) numbers.add(n)
      } else if (/^\d+$/.test(piece.trim())) numbers.add(Number(piece.trim()))
    }
    total += 1
  }
  // Fusnotni stil (pravo, Chicago): ^[Prezime, Naslov, godina] je citat; jedinice se povezuju s popisom u checkSourceConsistency.
  const notePieces = inlineFootnotes(text).flatMap(footnotePieces).filter((piece) => piece.legalLike || piece.years.length > 0)
  const footnotes = (text.match(FOOTNOTE) ?? []).length + notePieces.length
  total += footnotes
  return { total, pairs, numbers, footnotes, notePieces }
}

function checkCitationDensity(manuscript: QualityManuscript, words: number, scan: CitationScan, findings: RubricFinding[]): number {
  if (!words) return 0
  const per1000 = (scan.total * 1000) / words
  // Akademski rad bez citata je nepotkrijepljen; oko 5 na 1000 riječi dovoljno je za puni rezultat.
  const score = clamp01(per1000 / 5)
  if (score < 1) {
    findings.push({ dimension: 'citationDensity', severity: scan.total === 0 ? 'fail' : 'warn', message: `${scan.total} citata na ${words} riječi (${per1000.toFixed(1)} na 1000; cilj je barem 5).` })
  }
  return score
}

function firstAuthorSurname(authors: string | undefined): string {
  // Ustanova se citira punim nazivom ("Državni zavod za statistiku", "Délégation générale à la langue française ...").
  const institution = institutionName((authors ?? '').split(';')[0])
  if (institution) return fold(institution)
  const first = (authors ?? '').split(/;|\s+i\s+|\s+and\s+|&/)[0] ?? ''
  const beforeComma = first.split(',')[0]?.trim() ?? ''
  const tokens = beforeComma.split(/\s+/).filter(Boolean)
  // "Horvat, Ana" daje Horvat; "Ana Horvat" daje Horvat.
  const surname = first.includes(',') ? beforeComma : tokens[tokens.length - 1] ?? ''
  return fold(surname)
}

/** Kratice koje tekst uvodi izrazom "u nastavku: X" (složene, bez dijakritika, malim slovima). */
function declaredAbbreviations(text: string): Set<string> {
  const out = new Set<string>()
  for (const match of text.matchAll(/u nastavku(?:\s+teksta)?\s*:\s*([\p{Lu}][\p{L}\d]{1,15})/gu)) out.add(fold(match[1]))
  return out
}

/** Narativni citat "Prezime, Drugi i Treći (2024, str. ...)": prvi autor izvora, do 120 znakova bez zagrade, pa "(godina". */
function narrativeCites(foldedText: string, surname: string, year: string): boolean {
  const escaped = surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![a-z])${escaped}(?![a-z])[^()\\n]{0,120}\\(\\s*${year ? year : '(?:1[89]|20)\\d{2}'}[a-z]?\\s*[,)]`).test(foldedText)
}

function checkSourceConsistency(manuscript: QualityManuscript, scan: CitationScan, bodyText: string, findings: RubricFinding[]): number {
  const sources = manuscript.sources
  if (!sources.length && !scan.total) {
    findings.push({ dimension: 'sourceConsistency', severity: 'fail', message: 'Rad nema ni popis izvora ni citate.' })
    return 0
  }
  const folded = fold(bodyText)
  const cited = new Set<number>()
  const orphanCitations: string[] = []
  // Isti parser kao provjera citata i popis literature: bez njega je rubrika javljala necitirane izvore koje popis ima.
  const usage = citationUsage(bodyText, sources.map((source, index) => ({ ...source, id: source.id ?? `s${index}`, title: source.title ?? '', verified: false })))
  for (const index of usage.cited) if (!usage.mismatched.includes(index)) cited.add(index)
  // Pravni izvor bez autora citira se kraticom koju tekst sam uvodi ("... SL C 202; u nastavku: UEU"): (UEU, 2016: čl. 24).
  const abbreviations = declaredAbbreviations(bodyText)
  // Dvostruko prezime prvog autora ("Plantić Tadić, Ivanković i Džajić 2024"): parser daje zadnju riječ prezimena, pa se
  // izvor prepoznaje i po popisu autora ispred godine.
  // Parser daje zadnju riječ prvog dvostrukog prezimena, a u slučaju "Sviličić i Mihanović Ijevljev, 2024" prezime drugog autora:
  // zato se prvi autor popisa traži i u cijelom popisu ispred godine. Crtica i razmak u dvostrukom prezimenu su isto.
  const spaced = (value: string) => value.replace(/-/g, ' ')
  // Čestica na početku ("de Saussure") u tekstu ostaje malim slovom, pa je parser citata ne uzima: uspoređuje se i bez nje.
  const bare = (value: string) => value.replace(/^(?:(?:de|del|della|der|den|des|di|da|das|do|dos|du|la|le|van|von|ter|ten|zu)\s+)+/, '')
  const matchesSurname = (surname: string, pair: { surname: string; lead: string }): boolean => {
    const key = spaced(surname)
    const lead = spaced(pair.lead)
    if (!key) return false
    if (bare(key) !== key && matchesSurname(bare(key), pair)) return true
    if (spaced(pair.surname) === key || lead === key) return true
    if (key.includes(' ')) return lead.startsWith(`${key},`) || lead.startsWith(`${key} `)
    return /^(?:,|\s+i\s|\s+and\s|\s+&\s|\s+et al|\s+i sur)/.test(lead.slice(key.length)) && lead.startsWith(key)
  }
  // Pravni akt bez autora (OUZP, ZR, UEU): citat ga imenuje kraticom ili naslovom (legal-source), ne prezimenom.
  const legalOf = (source: QualitySource) => ({ title: source.title ?? '', authors: source.authors, year: source.year, type: source.type, urlOrDoi: source.urlOrDoi, venue: source.venue })
  const matchesLegal = (source: QualitySource, pair: { author: string; year: string }) => {
    const legal = legalOf(source)
    return isAuthorlessLegal(legal) && matchesLegalKey(pair.author, legal) && (!source.year || source.year.trim().slice(0, 4) === pair.year)
  }
  const matchesAbbreviation = (source: QualitySource, pair: { surname: string; year: string }) =>
    !firstAuthorSurname(source.authors) && abbreviations.has(pair.surname) && (!source.year || source.year.trim() === pair.year)
  sources.forEach((source, index) => {
    const surname = firstAuthorSurname(source.authors)
    const year = (source.year ?? '').trim()
    if (scan.pairs.some((pair) => matchesAbbreviation(source, pair) || matchesLegal(source, pair))) cited.add(index)
    if (scan.numbers.has(index + 1)) cited.add(index)
    if (surname && scan.pairs.some((pair) => matchesSurname(surname, pair) && (!year || pair.year === year))) cited.add(index)
    else if (surname && narrativeCites(folded, surname, year)) cited.add(index)
    // Naziv ustanove u zagradi završava malim slovom ("Državni zavod za statistiku, 2023"), pa ga parser autora ne vidi.
    else if (surname.includes(' ') && year && (folded.includes(`${surname}, ${year}`) || folded.includes(`${surname} ${year}`))) cited.add(index)
    else if (surname.length >= 4 && scan.pairs.length === 0 && scan.numbers.size === 0 && new RegExp(`\\b${surname}\\b`).test(folded)) cited.add(index)
  })
  // Fusnotni citat: jedinica bilješke imenuje izvor autorom, naslovom ili kraticom akta. Bez izvora je samo jedinica s autorom i
  // godinom u radu koji citira fusnotama (u autor-godina radu fusnota je objašnjenje); presuda i propis izvan popisa nisu nalaz.
  const legalSources = sources.map(legalOf)
  const byFootnote = scan.notePieces.filter((piece) => piece.checkable || piece.legalLike).length >= scan.pairs.length
  for (const piece of scan.notePieces) {
    const match = resolveFootnotePiece(piece, legalSources)
    if (match) cited.add(match.index)
    if (byFootnote && piece.checkable && (!match || match.yearMismatch)) orphanCitations.push(piece.raw)
  }
  for (const pair of scan.pairs) {
    const known = sources.some((source) => (matchesSurname(firstAuthorSurname(source.authors), pair) && (!source.year || source.year.trim() === pair.year)) || matchesAbbreviation(source, pair) || matchesLegal(source, pair))
    if (!known && (usage.wrongYear.includes(pair.raw) || usage.unmatched.some((raw) => raw.includes(pair.raw)) || !usage.recognized.includes(pair.raw))) orphanCitations.push(pair.raw)
  }
  for (const number of scan.numbers) if (number < 1 || number > sources.length) orphanCitations.push(`[${number}]`)
  const unusedSources = sources.filter((_, index) => !cited.has(index))
  if (orphanCitations.length) {
    findings.push({ dimension: 'sourceConsistency', severity: 'fail', message: `${orphanCitations.length} citata bez izvora u popisu.`, evidence: orphanCitations.slice(0, 3).join(' | ') })
  }
  if (unusedSources.length) {
    findings.push({ dimension: 'sourceConsistency', severity: 'warn', message: `${unusedSources.length} izvora u popisu nije citirano u tekstu.`, evidence: unusedSources.slice(0, 3).map((s) => s.title ?? s.authors ?? '?').join(' | ') })
  }
  const universe = Math.max(1, sources.length + scan.pairs.length + scan.numbers.size + scan.notePieces.length)
  return clamp01(1 - (orphanCitations.length + unusedSources.length) / universe)
}

// ---------------------------------------------------------------------------------------------
// 7. Opseg dijelova prema specifikaciji

function matchSpecSection(spec: QualitySpec, section: QualitySection): QualitySpec['sections'][number] | undefined {
  const title = fold(section.title).replace(/^[\d.\s]+/, '')
  const exact = spec.sections.find((item) => fold(item.title).replace(/^[\d.\s]+/, '') === title)
  if (exact) return exact
  // Sažetak na jeziku studija ("Résumé") ima isti identitet kao dio spec. "Sažetak na jeziku studija (francuski)": uloga i jezik, ne naslov.
  // Ne smije pasti na hrvatski sažetak (isti rubrički `sazetak`), jer bi pravi sažetak ostao nepodudaren i dobio krivi opseg.
  const foreign = foreignAbstractLanguage(section.title)
  if (foreign) {
    const sameLanguage = spec.sections.filter((item) => fold(item.role) === 'sazetak_strani' && foreignAbstractLanguage(item.title)?.code === foreign.code)
    return sameLanguage.length === 1 ? sameLanguage[0] : undefined
  }
  const role = roleOf(section)
  // Hrvatski i engleski sažetak dijele rubričku ulogu `sazetak`, a u specifikaciji su dva dijela ('sazetak', 'summary').
  if (role === 'sazetak') {
    const wanted = sectionRole(section.title) === 'summary' ? 'summary' : 'sazetak'
    return spec.sections.find((item) => fold(item.role) === wanted)
  }
  if (role !== 'tijelo') return spec.sections.find((item) => fold(item.role) === role)
  // Dio tijela se uspoređuje po ulozi, ne samo po naslovu: "Analiza i rasprava" iste je uloge kao dio "Analiza".
  // Samo kad je uloga u specifikaciji jedinstvena; opća "razrada" nosi više dijelova pa po njoj nema para.
  const declared = fold(section.role ?? '')
  if (declared && declared !== 'razrada') {
    const sameRole = spec.sections.filter((item) => fold(item.role) === declared)
    if (sameRole.length === 1) return sameRole[0]
  }
  return undefined
}

const KEYWORD_LINE = /^[\s*_]*(?:klju[čc]ne\s+rije[čc]i|key\s*-?\s*words?|mots[\s-]cl[ée]s|schl[üu]ssel(?:w[öo]rter|begriffe)|parole\s+chiave|palabras\s+clave|palavras[\s-]chave|ключевые\s+слова)[\s*_]*:.*$/gimu

/** Opseg sažetka je tekst sažetka: redak ključnih riječi ne ulazi (tako glasi i uputa za pisanje). */
function sectionWordCount(section: QualitySection): number {
  return countWords(proseOnly(roleOf(section) === 'sazetak' ? section.text.replace(KEYWORD_LINE, '') : section.text))
}

function checkSectionWords(manuscript: QualityManuscript, spec: QualitySpec | null | undefined, totalBody: number, findings: RubricFinding[]): number | null {
  if (!spec) return null
  const scores: number[] = []
  const used = new Set<QualitySpec['sections'][number]>()
  for (const section of manuscript.sections) {
    const match = matchSpecSection(spec, section)
    if (!match || !match.wordTarget) continue
    used.add(match)
    const words = sectionWordCount(section)
    if (words >= match.wordMin && words <= match.wordMax) { scores.push(1); continue }
    const bound = words < match.wordMin ? match.wordMin : match.wordMax
    const deviation = Math.abs(words - bound) / Math.max(1, bound)
    scores.push(clamp01(1 - deviation / 0.5))
    findings.push({ dimension: 'sectionWords', severity: deviation > 0.5 ? 'fail' : 'warn', message: `"${section.title}" ima ${words} riječi, spec traži ${match.wordMin} do ${match.wordMax}.` })
  }
  for (const item of spec.sections) {
    if (used.has(item) || !item.required || !item.wordTarget) continue
    scores.push(0)
    findings.push({ dimension: 'sectionWords', severity: 'fail', message: `Obvezni dio "${item.title}" nedostaje u rukopisu.` })
  }
  if (spec.totalWords) {
    const { min, max } = spec.totalWords
    if (totalBody < min || totalBody > max) {
      const bound = totalBody < min ? min : max
      const deviation = Math.abs(totalBody - bound) / Math.max(1, bound)
      scores.push(clamp01(1 - deviation / 0.5))
      findings.push({ dimension: 'sectionWords', severity: deviation > 0.5 ? 'fail' : 'warn', message: `Ukupno ${totalBody} riječi, spec traži ${min} do ${max}.` })
    } else scores.push(1)
  }
  if (!scores.length) return null
  return scores.reduce((sum, value) => sum + value, 0) / scores.length
}

// ---------------------------------------------------------------------------------------------
// 8. Ponavljanje

const NGRAM = 5

function checkRepetition(sections: QualitySection[], findings: RubricFinding[]): number {
  const seenIn = new Map<string, Set<number>>()
  sections.forEach((section, index) => {
    // Oznake ([TREBA IZVOR], [PROVJERI STR.]) nisu autorski tekst: njihovo ponavljanje nije ponavljanje sadržaja.
    const tokens = wordsOf(fold(section.text.replace(/\[(?:TREBA IZVOR|PROVJERI[^\]\n]*)\]/g, ' ')))
    for (let i = 0; i + NGRAM <= tokens.length; i += 1) {
      const gram = tokens.slice(i, i + NGRAM)
      // N-gram od samih funkcijskih riječi nije ponavljanje sadržaja.
      if (gram.filter((token) => !STOP.has(token) && token.length > 3).length < 2) continue
      const key = gram.join(' ')
      const set = seenIn.get(key) ?? new Set<number>()
      set.add(index)
      seenIn.set(key, set)
    }
  })
  if (!seenIn.size) return 1
  const repeated = [...seenIn.entries()].filter(([, set]) => set.size >= 2)
  const ratio = repeated.length / seenIn.size
  if (repeated.length) {
    const sample = repeated.slice(0, 3).map(([gram]) => gram).join(' | ')
    if (ratio > 0.02) findings.push({ dimension: 'repetition', severity: ratio > 0.05 ? 'fail' : 'warn', message: `${repeated.length} izraza od ${NGRAM} riječi ponavlja se u više poglavlja (${(ratio * 100).toFixed(1)} posto).`, evidence: sample })
  }
  return clamp01(1 - ratio * 10)
}

// ---------------------------------------------------------------------------------------------
// 9. Varijanca duljine rečenica

function checkSentenceVariance(sentences: string[], findings: RubricFinding[]): number {
  if (sentences.length < 5) return 0
  const lengths = sentences.map(countWords)
  const mean = lengths.reduce((sum, value) => sum + value, 0) / lengths.length
  const variance = lengths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lengths.length
  const cv = mean ? Math.sqrt(variance) / mean : 0
  if (cv < 0.3) findings.push({ dimension: 'sentenceVariance', severity: 'warn', message: `Rečenice su jednolike duljine (varijacija ${cv.toFixed(2)}, prosjek ${mean.toFixed(1)} riječi).` })
  if (mean > 35) findings.push({ dimension: 'sentenceVariance', severity: 'warn', message: `Prosječna rečenica ima ${mean.toFixed(1)} riječi; pretežak ritam.` })
  const longPenalty = mean > 30 ? clamp01(1 - (mean - 30) / 20) : 1
  return clamp01(cv / 0.5) * longPenalty
}

// ---------------------------------------------------------------------------------------------
// 10. Raspodjela duljine odlomaka

function checkParagraphs(paragraphs: string[], findings: RubricFinding[]): number {
  const prose = paragraphs.filter((paragraph) => countWords(paragraph) >= 4)
  if (!prose.length) return 0
  let inRange = 0
  let tooLong = 0
  let tooShort = 0
  for (const paragraph of prose) {
    const words = countWords(paragraph)
    if (words >= 40 && words <= 250) inRange += 1
    else if (words > 250) tooLong += 1
    else tooShort += 1
  }
  if (tooLong) findings.push({ dimension: 'paragraphLength', severity: 'warn', message: `${tooLong} odlomaka ima više od 250 riječi.` })
  if (tooShort > prose.length / 2) findings.push({ dimension: 'paragraphLength', severity: 'warn', message: `${tooShort} od ${prose.length} odlomaka ima manje od 40 riječi.` })
  return inRange / prose.length
}

// ---------------------------------------------------------------------------------------------
// 11. Generičke fraze

export const FILLER_PHRASES: readonly string[] = [
  'u danasnje vrijeme', 'u danasnjem svijetu', 'od davnina', 'od pamtivijeka', 'kao sto je poznato', 'poznato je da', 'nema sumnje da',
  'ne moze se zanijekati', 'vazno je napomenuti', 'treba istaknuti da', 'valja napomenuti da', 'nije tajna da', 'u svjetlu navedenog',
  'sve u svemu', 'na kraju dana', 'igra kljucnu ulogu', 'igra vaznu ulogu', 'sve veca vaznost', 'u konacnici',
  "in today's world", "in today's society", 'it is important to note', 'it is worth noting', 'plays a crucial role', 'plays a vital role',
  'in the realm of', 'rich tapestry', 'delve into', 'since the dawn of time', 'it goes without saying',
]

function checkFillers(manuscript: QualityManuscript, words: number, findings: RubricFinding[]): number {
  const folded = ' ' + wordsOf(fold(manuscript.sections.map((section) => section.text).join('\n'))).join(' ') + ' '
  const hits: string[] = []
  for (const phrase of FILLER_PHRASES) {
    const needle = ` ${phrase} `
    let from = 0
    for (;;) {
      const at = folded.indexOf(needle, from)
      if (at < 0) break
      hits.push(phrase)
      from = at + needle.length - 1
    }
  }
  if (!hits.length) return 1
  const per1000 = words ? (hits.length * 1000) / words : hits.length
  findings.push({ dimension: 'fillers', severity: per1000 > 3 ? 'fail' : 'warn', message: `${hits.length} generičkih fraza (${per1000.toFixed(1)} na 1000 riječi).`, evidence: [...new Set(hits)].slice(0, 4).join(' | ') })
  return clamp01(1 - per1000 / 5)
}

// ---------------------------------------------------------------------------------------------
// Pojas iz artefakata (port `katedra-lite/scripts/rubrika.py`)

export type BandStatus = 'ispunjeno' | 'djelomicno' | 'neispunjeno' | 'nepoznato' | 'ne-primjenjuje-se'
export type BandValue = 'nepoznato' | '3' | '4' | '4–5' | '5'

type Json = Record<string, unknown>

/** Artefakti kakve pisu alati paketa (`arg.json`, `zadatak.json`...). Stanje smije biti emoji iz paketa ili `ok`/`upozorenje`/`greska`. */
export interface RubricArtifacts {
  arg?: Json | null
  zadatak?: Json | null
  predaja?: Json | null
  evidence_gate?: Json | null
  izvori?: Json | unknown[] | null
  dijelovi?: Json | null
  stanje?: Json | null
  pravila?: Json | null
  stil?: Json | null
  sazetak?: Json | null
  engleski?: Json | null
  zamjerke?: Json | unknown[] | null
  razina?: Json | null
  jezik?: Json | null
  izracuni?: Json | null
  fusnote?: Json | null
}

export interface BandCriterion {
  kriterij: string
  naziv: string
  tezina: number
  kljucni: boolean
  status: BandStatus
  dokaz: string
  kakoRucno: string
}

export interface BandResult {
  /** Rad prepoznat kao empirijski (odluka autora u `stanje`, rezerva `dijelovi`). */
  empirijski: boolean
  kriteriji: BandCriterion[]
  pojas: BandValue
  drzi: string[]
  razlog: string
  /** Uvijek SIGNAL: pojas nije ocjena i ne blokira predaju (`prioriteti.md`). */
  level: 'SIGNAL'
}

type Reading = [BandStatus, string]

const isRec = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x)
const rec = (x: unknown): Json => (isRec(x) ? x : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
/** Python istinitost: prazan niz, objekt, nula i prazan niz znakova su neistiniti. */
const truthy = (x: unknown): boolean => (Array.isArray(x) ? x.length > 0 : isRec(x) ? Object.keys(x).length > 0 : Boolean(x))
const show = (x: unknown): string => (x === undefined || x === null ? 'None' : String(x))
const orElse = (x: unknown, d: unknown): unknown => (truthy(x) ? x : d)

/** Stanje iz paketa (emoji) ili iz ovog koda (`ok`/`upozorenje`/`greska`). */
function normState(x: unknown): 'ok' | 'upozorenje' | 'greska' | null {
  if (x === '✅' || x === 'ok') return 'ok'
  if (x === '⚠️' || x === '⚠' || x === 'upozorenje') return 'upozorenje'
  if (x === '❌' || x === 'greska') return 'greska'
  return null
}

const dimOf = (a: Json, ime: string): Json | null => arr(a.dimenzije).map(rec).find((d) => d.dimenzija === ime) ?? null

function readThesis(a: Json | null | undefined): Reading {
  if (!truthy(a)) return ['nepoznato', 'nema arg.json — pokreni check_argument.py --json']
  const teza = dimOf(a!, 'teza')
  const krug = dimOf(a!, 'zaključak zatvara krug')
  if (!teza) return ['nepoznato', 'arg.json nema dimenziju „teza"']
  const st = normState(teza.stanje)
  const sk = krug ? normState(krug.stanje) : null
  const dokaz = `teza ${show(teza.stanje)} (${show(teza.brojka)}), zaključak ${truthy(krug?.stanje) ? show(krug?.stanje) : '—'}`
  if (st === 'greska') return ['neispunjeno', dokaz]
  if (st === 'ok' && sk === 'ok') return ['ispunjeno', dokaz]
  return ['djelomicno', dokaz]
}

function readContribution(a: Json | null | undefined): Reading {
  if (!truthy(a)) return ['nepoznato', 'nema arg.json']
  const d = rec(orElse(a!.doprinos, {}))
  const desk = rec(orElse(a!.deskriptivnost, {}))
  const vlastiti = d.vlastiti ?? 0
  const signal = desk.signal
  const dokaz = `${show(vlastiti)} vlastitih prikaza od ${show(d.ukupno ?? 0)}; deskriptivnost ${show(desk.udio_bez_analitickog_signala ?? '?')} % (signal: ${show(signal)})`
  if (truthy(vlastiti) && signal !== 'high') return ['ispunjeno', dokaz]
  if (signal === 'high' && !truthy(vlastiti)) return ['neispunjeno', dokaz]
  return ['djelomicno', `${dokaz} — alat doprinos može opovrgnuti, ne potvrditi`]
}

function readAssignment(z: Json | null | undefined, predaja: Json | null | undefined): Reading {
  if (!truthy(z)) return ['nepoznato', 'nema .katedra/zadatak.json — komponente koje uputa traži nisu nigdje zapisane (pravilo 14)']
  const kom = arr(orElse(z!.komponente, [])).map(rec)
  if (!kom.length) return ['nepoznato', 'zadatak.json nema nijednu komponentu']
  const imena = kom.map((k) => show(k.naziv ?? '?'))
  const nalaz = orElse(rec(predaja).zadatak, {})
  if (isRec(nalaz) && truthy(nalaz.provjeren)) {
    const poImenu = new Map(arr(orElse(nalaz.komponente, [])).map(rec).map((n) => [n.naziv, n] as const))
    const strane = imena.filter((n) => !poImenu.has(n))
    if (strane.length) return ['djelomicno', `predaja.json ne poznaje ${strane.length} komponentu iz zadatak.json — nalaz je stariji od zadatka: ${strane.slice(0, 3).join('; ')}`]
    const nema = imena.filter((n) => poImenu.get(n)!.status === 'nema_u_radu')
    if (nema.length) return ['neispunjeno', `provjeri_predaju.py: ${nema.length} komponenti zadatak traži, a u radu ih nema: ${nema.slice(0, 3).join('; ')}`]
    const neprovjerljive = imena.filter((n) => poImenu.get(n)!.status === 'nije_strojno_provjerljivo')
    if (neprovjerljive.length) {
      return ['djelomicno', `${kom.length} komponenti; ${neprovjerljive.length} bez igala i bez zapisanog nalaza provjere: ${neprovjerljive.slice(0, 3).join('; ')}`]
    }
    const alatom = imena.filter((n) => poImenu.get(n)!.status === 'provjereno_alatom').length
    return ['ispunjeno', `${kom.length} komponenti, sve potvrđene nalazom provjeri_predaju.py (${alatom} kroz zapisan nalaz alata)`]
  }
  const bez = kom.filter((k) => !(truthy(k.igle) || truthy(k.provjereno))).map((k) => show(k.naziv ?? '?'))
  if (bez.length) return ['djelomicno', `${kom.length} komponenti zapisano, ${bez.length} bez igala i bez zapisanog nalaza provjere: ${bez.slice(0, 3).join('; ')}`]
  const sProvjerom = kom.filter((k) => truthy(k.provjereno)).length
  if (sProvjerom === kom.length) {
    return ['ispunjeno', `${kom.length} komponenti, sve sa zapisanim nalazom provjere (nema predaja.json — prisutnost u dokumentu nije neovisno provjerena)`]
  }
  return ['djelomicno', `${kom.length} komponenti zapisano, ${kom.length - sProvjerom} pokriveno samo iglama — prisutnost u radu nije provjerena; pokreni provjeri_predaju.py --json .katedra/predaja.json`]
}

function readEvidence(a: Json | null | undefined, eg: Json | null | undefined, izv: Json | unknown[] | null | undefined): Reading {
  if (truthy(eg)) {
    const s = rec(eg!.summary)
    const blok = Number(s.blocked ?? 0)
    const dokaz = `${show(s.claims ?? 0)} tvrdnji, ${show(s.passed ?? 0)} s potporom, ${blok} blokirano (${show(eg!.policy)})`
    if (truthy(eg!.passed) && !blok) return ['ispunjeno', dokaz]
    return [blok ? 'neispunjeno' : 'djelomicno', dokaz]
  }
  if (!truthy(izv)) {
    const pokr = isRec(a) ? rec(a.citati).pokrivenost : null
    if (isRec(pokr) && truthy(pokr.popis_stavki)) {
      const sir = arr(pokr.sirocad)
      const bez = arr(pokr.citat_bez_reference)
      const dokaz = `numerički popis (${show(pokr.stil)}): ${show(pokr.popis_stavki)} stavki, ${sir.length} siročadi, ${bez.length} citata bez reference — bez claim ledgera, slabiji dokaz`
      return [sir.length || bez.length ? 'neispunjeno' : 'djelomicno', dokaz]
    }
    return ['nepoznato', 'nema ni evidence_gate.json ni izvori.json']
  }
  const zapisi = Array.isArray(izv) ? izv : orElse(orElse(rec(izv).izvori, rec(izv).sources), [])
  if (!Array.isArray(zapisi) || !zapisi.length) return ['nepoznato', 'izvori.json ne sadrži popis izvora u očekivanom obliku']
  const lose = zapisi.filter((z) => isRec(z) && (z.status === 'conflict' || z.status === 'invalid'))
  const dokaz = `${zapisi.length} izvora, ${lose.length} conflict/invalid — bez claim ledgera, slabiji dokaz`
  return [lose.length ? 'neispunjeno' : 'djelomicno', dokaz]
}

function readParts(d: Json | null | undefined): Reading {
  if (!truthy(d)) return ['nepoznato', 'nema .katedra/dijelovi.json — pokreni dijelovi.py --sij']
  const trazeni = Object.values(rec(orElse(d!.dijelovi, {}))).map(rec).filter((v) => v.trazi_profil === 'da')
  const gotovi = trazeni.filter((v) => v.status === 'napravljeno' || v.status === 'provjereno')
  const dokaz = `${gotovi.length}/${trazeni.length} obaveznih dijelova gotovo`
  if (!trazeni.length) return ['nepoznato', 'nijedan dio nije označen kao obavezan']
  if (gotovi.length === trazeni.length) return ['ispunjeno', dokaz]
  return [gotovi.length ? 'djelomicno' : 'neispunjeno', dokaz]
}

function readMethodologyPart(d: Json | null | undefined): Reading {
  if (!truthy(d)) return ['nepoznato', 'nema .katedra/dijelovi.json']
  const m = rec(orElse(d!.dijelovi, {})).metodologija
  if (!truthy(m)) return ['nepoznato', 'registar dijelova nema `metodologija`']
  const mm = rec(m)
  if (mm.status === 'ne-primjenjuje-se') return ['ne-primjenjuje-se', String(truthy(mm.napomena) ? mm.napomena : 'označeno kao neprimjenjivo, bez obrazloženja')]
  if (mm.trazi_profil === 'provjeri' && mm.status === 'nije-napravljeno') {
    return ['nepoznato', 'nije odlučeno ima li rad vlastito istraživanje — odluči s Uputama u ruci (references/metodologija.md)']
  }
  if (mm.status === 'provjereno') return ['ispunjeno', `potpunost osam odjeljaka je provjerena${truthy(mm.napomena) ? `; ${show(mm.napomena)}` : ''}`]
  if (mm.status === 'napravljeno') {
    return ['djelomicno', 'poglavlje postoji; potpunost osam odjeljaka provjerava čovjek (references/metodologija.md §9), pa se status nakon toga postavlja na `provjereno`']
  }
  return ['neispunjeno', `status: ${show(mm.status)}`]
}

function readRules(p: Json | null | undefined): Reading {
  if (!truthy(p)) return ['nepoznato', 'nema pravila.json — pokreni check_rules.py --json']
  const redci = arr(orElse(p!.redci, [])).map(rec)
  const krs = redci.filter((r) => r.severity === 'krsenje')
  const prov = redci.filter((r) => r.severity === 'za_provjeru')
  let dokaz = `${krs.length} kršenja, ${prov.length} za provjeru, od ${redci.length} pravila`
  if (truthy(p!.nalazi_su_advisory)) {
    dokaz += ' (profil nije admitiran — nalazi su savjetodavni)'
    return ['djelomicno', dokaz]
  }
  if (krs.length) return ['neispunjeno', dokaz]
  return [prov.length ? 'djelomicno' : 'ispunjeno', dokaz]
}

function readStyle(s: Json | null | undefined): Reading {
  if (!truthy(s)) return ['nepoznato', 'nema stil.json — pokreni check_ai_style.py --json']
  const nalazi = arr(orElse(s!.nalazi, []))
  const dokaz = `${nalazi.length} stilskih nalaza`
  if (!nalazi.length) return ['ispunjeno', dokaz]
  return [nalazi.length >= 3 ? 'neispunjeno' : 'djelomicno', dokaz]
}

function readSummary(s: Json | null | undefined, e: Json | null | undefined): Reading {
  if (!truthy(s)) return ['nepoznato', 'nema sazetak.json — pokreni provjeri_sazetak.py --json']
  const nS = arr(orElse(s!.nalazi, [])).length
  const nE = arr(orElse(rec(e).nalazi, [])).map(rec).filter((x) => normState(x.stanje) === 'greska').length
  const dokaz = `sažetak: ${nS} nalaza${truthy(e) ? `; engleski: ${nE} kršenja` : '; engleski nije provjeren'}`
  if (nS || nE) return [nS + nE >= 3 ? 'neispunjeno' : 'djelomicno', dokaz]
  return ['ispunjeno', dokaz]
}

function readObjections(z: Json | unknown[] | null | undefined): Reading {
  if (!truthy(z)) return ['ne-primjenjuje-se', 'nema zamjerki mentora (prvi krug)']
  const stavke = Array.isArray(z) ? z : orElse(rec(z).zamjerke, [])
  if (!Array.isArray(stavke)) return ['nepoznato', 'zamjerke.json nije u očekivanom obliku']
  const otv = stavke.filter((s) => isRec(s) && s.status === 'otvoreno')
  const djel = stavke.filter((s) => isRec(s) && s.status === 'djelomicno')
  const dokaz = `${stavke.length} zamjerki, ${otv.length} otvorenih, ${djel.length} djelomičnih`
  if (otv.length) return ['neispunjeno', dokaz]
  return [djel.length ? 'djelomicno' : 'ispunjeno', dokaz]
}

function readLevel(z: Json | null | undefined): Reading {
  if (!truthy(z) || !truthy(z!.razina)) return ['nepoznato', 'nema .katedra/razina.json — dubina objašnjavanja se pogađa (references/razina.md)']
  const dijelovi = [`razina ${show(z!.razina)}`]
  if (truthy(z!.citatelj)) dijelovi.push(`čitatelj ${show(z!.citatelj)}`)
  if (z!.tema_poznata_citatelju !== undefined && z!.tema_poznata_citatelju !== null) dijelovi.push(truthy(z!.tema_poznata_citatelju) ? 'temu poznaje' : 'tema izvan uže specijalnosti')
  if (!truthy(z!.citatelj)) return ['djelomicno', `${dijelovi.join('; ')} — čitatelj nije zadan`]
  return ['ispunjeno', dijelovi.join('; ')]
}

function readLanguage(j: Json | null | undefined): Reading {
  if (!truthy(j)) return ['nepoznato', 'nema jezik.json — pokreni provjeri_jezik.py --json']
  const nalazi = arr(orElse(j!.nalazi, [])).map(rec)
  const lose = nalazi.filter((n) => normState(n.stanje) === 'greska').length
  const upoz = nalazi.filter((n) => normState(n.stanje) === 'upozorenje').length
  const dokaz = `${lose} pravopisnih/gramatičkih, ${upoz} stilskih nalaza`
  if (lose === 0) return ['ispunjeno', dokaz]
  return [lose >= 5 ? 'neispunjeno' : 'djelomicno', dokaz]
}

function readCalculations(z: Json | null | undefined): Reading {
  if (!truthy(z)) return ['nepoznato', 'nema izracuni.json — pokreni provjeri_izracune.py --json']
  const n = arr(orElse(z!.nalazi, [])).map(rec)
  const lose = n.filter((x) => normState(x.stanje) === 'greska').length
  const upoz = n.filter((x) => normState(x.stanje) === 'upozorenje').length
  const dokaz = `${lose} kršenja, ${upoz} nedeklariranih izbora`
  if (lose) return ['neispunjeno', dokaz]
  return [upoz ? 'djelomicno' : 'ispunjeno', dokaz]
}

function readFootnotes(z: Json | null | undefined): Reading {
  if (!truthy(z)) return ['nepoznato', 'nema fusnote.json — pokreni provjeri_fusnote.py --json']
  if (truthy(z!.prazno)) return ['ne-primjenjuje-se', 'dokument nema fusnota']
  const lose = arr(orElse(z!.nalazi, [])).map(rec).filter((n) => normState(n.stanje) === 'greska').length
  const dokaz = `${show(z!.fusnota)} fusnota, ${lose} kršenja`
  return [lose ? 'neispunjeno' : 'ispunjeno', dokaz]
}

interface RegistryEntry {
  id: string
  naziv: string
  tezina: number
  kljucni: boolean
  uvjetnoKljucni: boolean
  artefakt: string
  citac: string
  kakoRucno: string
}

/** `references/rubrika.json` paketa: kriteriji, tezine i koji su kljucni (redoslijed je izvorni). */
export const BAND_REGISTRY: readonly RegistryEntry[] = [
  { id: "teza", naziv: "Teza i zatvaranje kruga", tezina: 5, kljucni: true, uvjetnoKljucni: false, artefakt: "arg.json", citac: "arg_teza", kakoRucno: "Test: može li se s tezom ne složiti? „Pandemija je utjecala na turoperatore\" nije teza. Zaključak koji ne odgovara na pitanje iz uvoda je najčešći razlog zašto formalno uredan rad dobije četvorku." },
  { id: "doprinos", naziv: "Vlastiti doprinos i analitičnost", tezina: 5, kljucni: true, uvjetnoKljucni: false, artefakt: "arg.json", citac: "arg_doprinos", kakoRucno: "Rad bez ijedne vlastite tablice čita se kao seminar. Deskriptivnost je od B09 soft signal, ne presuda — teorijski i pravni radovi nemaju uzročne markere po naravi, pa se visok udio opisnih odlomaka ondje čita drukčije." },
  { id: "zadatak", naziv: "Odgovor na zadatak predmeta", tezina: 5, kljucni: true, uvjetnoKljucni: false, artefakt: "zadatak.json", citac: "zadatak_komponente", kakoRucno: "Zapiši komponente u modu 1, dok je uputa pred očima. Rad koji prođe sve formalne provjere a izostavi traženu komponentu pada na sadržaju (željezno pravilo 14)." },
  { id: "izvori", naziv: "Izvori i dokazna potpora", tezina: 4, kljucni: true, uvjetnoKljucni: false, artefakt: "evidence_gate.json", citac: "evidence", kakoRucno: "Bez claim ledgera: svaki izvor citiran barem jednom i svaki citat ima izvor (`verify_sources.py --pokrivenost`). `unverified` nije dokaz nepostojanja i ide u RUČNO PROVJERI." },
  { id: "struktura", naziv: "Struktura i obavezni dijelovi", tezina: 3, kljucni: false, uvjetnoKljucni: false, artefakt: "dijelovi.json", citac: "dijelovi", kakoRucno: "`dijelovi.py --status --opsirno`. Dio razine `nepokriveno` nitko ne provjerava — v. references/dijelovi.md." },
  { id: "metodologija", naziv: "Metodologija", tezina: 4, kljucni: false, uvjetnoKljucni: true, artefakt: "dijelovi.json", citac: "dio_metodologija", kakoRucno: "Osam odjeljaka iz references/metodologija.md §1. Poglavlje koje preskoči operacionalizaciju ili ograničenja izgleda potpuno dok ga ne pročita netko tko poznaje temu." },
  { id: "forma", naziv: "Usklađenost s kućnim stilom", tezina: 2, kljucni: false, uvjetnoKljucni: false, artefakt: "pravila.json", citac: "pravila", kakoRucno: "`check_rules.py --json`. Mehanička kršenja ispravlja `fix_rules.py`, ne student klik po klik." },
  { id: "jezik_stil", naziv: "Jezik i povezanost teksta", tezina: 2, kljucni: false, uvjetnoKljucni: false, artefakt: "stil.json", citac: "stil", kakoRucno: "`check_ai_style.py`. „Zvuči robotski\" nije jedna mana nego četiri neovisne — pipeline je u references/stil_pipeline.md." },
  { id: "sazetak", naziv: "Sažetak i engleski sloj", tezina: 2, kljucni: false, uvjetnoKljucni: false, artefakt: "sazetak.json", citac: "sazetak", kakoRucno: "Mentor sažetak čita prvi, a engleski nakon predaje ostaje javan u repozitoriju. Aritmetička netočnost na prvoj stranici skuplja je od bilo koje u tijelu." },
  { id: "zamjerke", naziv: "Zamjerke mentora", tezina: 4, kljucni: true, uvjetnoKljucni: false, artefakt: "zamjerke.json", citac: "zamjerke", kakoRucno: "`zamjerke.py provjeri`. Zamjerka spomenuta u intakeu pa zaboravljena je najskuplja greška u procesu." },
  { id: "razina", naziv: "Razina i publika", tezina: 3, kljucni: false, uvjetnoKljucni: false, artefakt: "razina.json", citac: "razina", kakoRucno: "references/razina.md. Niža razina nije lošiji rad nego rad koji više objašnjava i manje tvrdi; nedefiniran pojam na prvoj godini i definicija poznatog pojma na diplomskom su ista pogreška u dva smjera." },
  { id: "jezik", naziv: "Pravopis i gramatika", tezina: 3, kljucni: false, uvjetnoKljucni: false, artefakt: "jezik.json", citac: "jezik", kakoRucno: "provjeri_jezik.py. Pravilna jezgra je namjerno uska (visoka preciznost); rječnički prolaz je neobavezan i savjetodavan jer nad akademskim tekstom prijavi svaki stručni termin." },
  { id: "izracuni", naziv: "Izbor formule i brojke", tezina: 4, kljucni: false, uvjetnoKljucni: true, artefakt: "izracuni.json", citac: "izracuni", kakoRucno: "references/izracuni.md — šest pogrešaka i test za svaku. Aritmetiku pokrivaju model.json i replikacija-pspp; ovdje je izbor formule." },
  { id: "fusnote", naziv: "Disciplina fusnota", tezina: 3, kljucni: false, uvjetnoKljucni: true, artefakt: "fusnote.json", citac: "fusnote", kakoRucno: "references/fusnote.md. Rad bez fusnota nije nalaz — je li fusnota TREBALA postojati zna profil, ne alat." },
]

const READERS: Record<string, (x: RubricArtifacts) => Reading> = {
  arg_teza: (x) => readThesis(x.arg),
  arg_doprinos: (x) => readContribution(x.arg),
  zadatak_komponente: (x) => readAssignment(x.zadatak, x.predaja),
  evidence: (x) => readEvidence(x.arg, x.evidence_gate, x.izvori),
  dijelovi: (x) => readParts(x.dijelovi),
  dio_metodologija: (x) => readMethodologyPart(x.dijelovi),
  pravila: (x) => readRules(x.pravila),
  stil: (x) => readStyle(x.stil),
  sazetak: (x) => readSummary(x.sazetak, x.engleski),
  zamjerke: (x) => readObjections(x.zamjerke),
  razina: (x) => readLevel(x.razina),
  jezik: (x) => readLanguage(x.jezik),
  izracuni: (x) => readCalculations(x.izracuni),
  fusnote: (x) => readFootnotes(x.fusnote),
}

/** Ima li rad vlastito istrazivanje: odluka autora u `stanje`, rezerva je registar dijelova (samo preko `analiza`). */
export function isEmpirical(artifacts: RubricArtifacts): boolean {
  const odluka = rec(artifacts.stanje).vlastito_istrazivanje
  if (typeof odluka === 'boolean') return odluka
  if (typeof odluka === 'string' && ['da', 'ne'].includes(odluka.trim().toLowerCase())) return odluka.trim().toLowerCase() === 'da'
  const dijelovi = rec(orElse(rec(artifacts.dijelovi).dijelovi, {}))
  if (rec(dijelovi.metodologija).status === 'ne-primjenjuje-se') return false
  const status = rec(dijelovi.analiza).status
  return status === 'napravljeno' || status === 'provjereno'
}

/** Gornja granica koju rad u ovom stanju moze dosegnuti. Nepoznato na kljucnom kriteriju NE daje pojas. */
export function bandOf(redci: BandCriterion[]): Pick<BandResult, 'pojas' | 'drzi' | 'razlog'> {
  const kljucni = redci.filter((r) => r.kljucni)
  const nepoznati = kljucni.filter((r) => r.status === 'nepoznato')
  if (nepoznati.length) {
    return { pojas: 'nepoznato', drzi: nepoznati.map((r) => r.naziv), razlog: 'ključni kriterij nema artefakt — pojas se ne procjenjuje. Nedostatak dokaza nije dokaz.' }
  }
  const pali = kljucni.filter((r) => r.status === 'neispunjeno')
  if (pali.length) return { pojas: '3', drzi: pali.map((r) => r.naziv), razlog: 'ključni kriterij nije ispunjen' }
  const polovicni = kljucni.filter((r) => r.status === 'djelomicno')
  if (polovicni.length) return { pojas: '4', drzi: polovicni.map((r) => r.naziv), razlog: 'ključni kriterij je na pola' }
  const slabi = redci.filter((r) => !r.kljucni && (r.status === 'neispunjeno' || r.status === 'nepoznato'))
  if (slabi.length) return { pojas: '4–5', drzi: slabi.map((r) => r.naziv), razlog: 'ključno stoji; sporedni kriteriji još odvlače' }
  return { pojas: '5', drzi: [], razlog: 'svi kriteriji za koje postoji artefakt su ispunjeni' }
}

/** `ocijeni`: pojas iz artefakata, ne iz dojma. Bez artefakata svaki kljucni kriterij je "nepoznato". */
export function bandFromArtifacts(artifacts: RubricArtifacts): BandResult {
  const empirijski = isEmpirical(artifacts)
  const redci: BandCriterion[] = BAND_REGISTRY.map((k) => {
    const [status, dokaz] = READERS[k.citac](artifacts)
    return {
      kriterij: k.id,
      naziv: k.naziv,
      tezina: k.tezina,
      kljucni: k.kljucni || (k.uvjetnoKljucni && empirijski),
      status,
      dokaz,
      kakoRucno: k.kakoRucno,
    }
  })
  redci.sort((a, b) => Number(b.kljucni) - Number(a.kljucni) || b.tezina - a.tezina || cmp(a.naziv, b.naziv))
  return { empirijski, kriteriji: redci, ...bandOf(redci), level: 'SIGNAL' }
}

const ISSUE_STATE = { greska: 'greska', upozorenje: 'upozorenje', ok: 'ok' } as const

/** Artefakti koje rubrika moze izvesti iz samog rukopisa (deterministicke provjere RP6); ostale zadaje pozivatelj. */
export function deriveArtifacts(manuscript: QualityManuscript): RubricArtifacts {
  const out: RubricArtifacts = {}
  const markdown = manuscript.sections.map((s) => `# ${s.title.trim()}\n\n${s.text}`).join('\n\n')
  const body = manuscript.sections.filter((s) => s.text.trim()).length
  if (body) {
    try {
      out.arg = checkArgument(markdown) as unknown as Json
    } catch {
      // Nema proznog teksta: artefakt ne postoji, kriterij ostaje "nepoznato".
    }
    const sazetak = checkSummary(rowsFromSections(manuscript.sections))
    if (!sazetak.greska) {
      out.sazetak = sazetak as unknown as Json
      out.engleski = checkEnglish(rowsFromSections(manuscript.sections)) as unknown as Json
    }
    const calc = checkCalculations({ text: markdown })
    out.izracuni = { nalazi: calc.nalazi.map((n) => ({ stanje: ISSUE_STATE[n.stanje], pravilo: n.pravilo })) }
  }
  return out
}

// ---------------------------------------------------------------------------------------------

export function runRubric(manuscript: QualityManuscript, options: RubricOptions = {}): RubricResult {
  const findings: RubricFinding[] = []
  const body = bodySections(manuscript)
  const bodyText = body.map((section) => section.text).join('\n\n')
  // Opseg je proza: fusnote, naslovi i tablice ne ulaze (isti brojač kao tvrde provjere benchmarka).
  const totalBody = countWords(proseOnly(bodyText))
  const sentences = sentencesOf(bodyText)
  const paragraphs = paragraphsOf(bodyText)
  const scan = scanCitations(bodyText)

  const prose: QualityManuscript = { ...manuscript, sections: manuscript.sections.map((section) => ({ ...section, text: withoutFootnoteBodies(section.text) })) }

  const markers = checkMarkers(manuscript, totalBody, findings)
  const scores: Record<RubricDimension, number | null> = {
    thesis: checkThesis(manuscript, findings),
    introElements: checkIntroElements(manuscript, findings),
    conclusionAnswers: checkConclusion(manuscript, findings),
    markers: markers.score,
    citationDensity: checkCitationDensity(manuscript, totalBody, scan, findings),
    sourceConsistency: checkSourceConsistency(manuscript, scan, bodyText, findings),
    sectionWords: checkSectionWords(prose, options.spec, totalBody, findings),
    repetition: checkRepetition(body, findings),
    sentenceVariance: checkSentenceVariance(sentences, findings),
    paragraphLength: checkParagraphs(paragraphs, findings),
    fillers: checkFillers(manuscript, totalBody, findings),
  }
  for (const dimension of RUBRIC_DIMENSIONS) {
    const value = scores[dimension]
    if (value !== null) scores[dimension] = round3(clamp01(value))
  }
  const present = RUBRIC_DIMENSIONS.map((dimension) => scores[dimension]).filter((value): value is number => value !== null)
  const overall = present.length ? round3(present.reduce((sum, value) => sum + value, 0) / present.length) : 0
  return {
    scores,
    overall,
    findings,
    stats: { words: totalBody, sentences: sentences.length, paragraphs: paragraphs.length, citations: scan.total, markers: markers.count, pageChecks: markers.pageChecks },
    band: bandFromArtifacts({ ...deriveArtifacts(manuscript), ...options.artifacts }),
  }
}
