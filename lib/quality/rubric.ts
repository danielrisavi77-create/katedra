// Deterministička rubrika kvalitete rukopisa. Čista funkcija: bez I/O, bez modela, bez slučajnosti.
// Mjeri samo ono što se može izbrojati u tekstu (struktura, oznake, citati, opseg, ponavljanje,
// ritam). Ne ocjenjuje argumentaciju ni sadržaj; to je posao suca (judge.ts) uz obvezne citate.
// Informativno: formu dokumenta (margine, fontovi, polja) provjerava samo Lekta.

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
  stats: { words: number; sentences: number; paragraphs: number; citations: number; markers: number }
}

export interface RubricOptions {
  spec?: QualitySpec | null
}

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
const round3 = (value: number): number => Math.round(value * 1000) / 1000

function fold(text: string): string {
  return text.replace(/[’‘]/g, "'").normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
export function wordsOf(text: string): string[] {
  return text.match(WORD) ?? []
}
export function countWords(text: string): number {
  return wordsOf(text).length
}

type Role = 'uvod' | 'zakljucak' | 'sazetak' | 'literatura' | 'tijelo'

function roleOf(section: QualitySection): Role {
  const role = fold(section.role ?? '')
  if (role === 'uvod' || role === 'zakljucak' || role === 'sazetak' || role === 'literatura') return role
  const title = fold(section.title).replace(/^[\d.\s]+/, '')
  if (/^(uvod|introduction)\b/.test(title)) return 'uvod'
  if (/^(zakljucak|zakljucna|zakljucci|conclusion|conclusions)\b/.test(title)) return 'zakljucak'
  if (/^(sazetak|summary|abstract)\b/.test(title)) return 'sazetak'
  if (/^(literatura|popis literature|bibliografija|reference|references|izvori|popis izvora)\b/.test(title)) return 'literatura'
  return 'tijelo'
}

function bodySections(manuscript: QualityManuscript): QualitySection[] {
  return manuscript.sections.filter((section) => {
    const role = roleOf(section)
    return role !== 'literatura' && role !== 'sazetak'
  })
}

function sentencesOf(text: string): string[] {
  return text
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
  { key: 'cilj', label: 'cilj rada', cue: /\b(cilj (rada|istrazivanja|ovog)|svrha (rada|istrazivanja)|ciljem|the (aim|goal|purpose) of)\b/ },
  { key: 'metoda', label: 'metoda i izvori', cue: /\b(metod[aeiu]|metodolog\w+|analiz\w+ (se )?(temelji|provodi)|koristi se|koristen[ao]?|izvori|gradu|uzorak|method|sources|data)\b/ },
  { key: 'struktura', label: 'struktura rada', cue: /\b(rad (je )?(strukturiran|podijeljen|organiziran)|struktura rada|u (prvom|drugom|trecem|cetvrtom) (poglavlju|dijelu)|poglavlj\w+ (slijede|obraduje)|slijedi|the (paper|thesis) is (structured|organi[sz]ed)|section \d)\b/ },
]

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
    if (element.cue.test(folded)) found += 1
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

function checkMarkers(manuscript: QualityManuscript, words: number, findings: RubricFinding[]): { score: number; count: number } {
  let count = 0
  for (const section of manuscript.sections) count += (section.text.match(MARKER_RE) ?? []).length
  if (!count) return { score: 1, count }
  const per1000 = words ? (count * 1000) / words : count
  // Oznake su pošteno označene praznine; do 2 na 1000 riječi je uredno, od 10 nadalje rad nije predaje spreman.
  const score = clamp01(1 - (per1000 - 2) / 8)
  findings.push({ dimension: 'markers', severity: per1000 > 6 ? 'fail' : 'info', message: `${count} oznaka koje student mora razriješiti (${per1000.toFixed(1)} na 1000 riječi).` })
  return { score, count }
}

// ---------------------------------------------------------------------------------------------
// 5 i 6. Citati: gustoća i usklađenost s popisom

const AUTHOR_YEAR = /\(([^()]*?\d{4}[a-z]?[^()]*?)\)/g
const NUMERIC = /\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g
const FOOTNOTE = /\[\^(\d+)\]|\^(\d+)\b|[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g

interface CitationScan {
  total: number
  pairs: Array<{ surname: string; year: string; raw: string }>
  numbers: Set<number>
  footnotes: number
}

function scanCitations(text: string): CitationScan {
  const pairs: CitationScan['pairs'] = []
  let total = 0
  for (const match of text.matchAll(AUTHOR_YEAR)) {
    for (const part of match[1].split(';')) {
      const found = /(\p{Lu}[\p{L}'’-]+)(?:\s+(?:i|and|&)\s+\p{Lu}[\p{L}'’-]+|\s+et al\.?|\s+i sur\.?)?[,\s]+(\d{4})[a-z]?/u.exec(part.trim())
      if (found) {
        pairs.push({ surname: fold(found[1]), year: found[2], raw: part.trim() })
        total += 1
      }
    }
  }
  const numbers = new Set<number>()
  for (const match of text.matchAll(NUMERIC)) {
    for (const piece of match[1].split(',')) {
      const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(piece.trim())
      if (range) {
        const from = Number(range[1])
        const to = Math.min(Number(range[2]), from + 50)
        for (let n = from; n <= to; n += 1) numbers.add(n)
      } else if (/^\d+$/.test(piece.trim())) numbers.add(Number(piece.trim()))
    }
    total += 1
  }
  const footnotes = (text.match(FOOTNOTE) ?? []).length
  total += footnotes
  return { total, pairs, numbers, footnotes }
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
  const first = (authors ?? '').split(/;|\s+i\s+|\s+and\s+|&/)[0] ?? ''
  const beforeComma = first.split(',')[0]?.trim() ?? ''
  const tokens = beforeComma.split(/\s+/).filter(Boolean)
  // "Horvat, Ana" daje Horvat; "Ana Horvat" daje Horvat.
  const surname = first.includes(',') ? beforeComma : tokens[tokens.length - 1] ?? ''
  return fold(surname)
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
  sources.forEach((source, index) => {
    const surname = firstAuthorSurname(source.authors)
    const year = (source.year ?? '').trim()
    if (scan.numbers.has(index + 1)) cited.add(index)
    if (surname && scan.pairs.some((pair) => pair.surname === surname && (!year || pair.year === year))) cited.add(index)
    else if (surname.length >= 4 && scan.pairs.length === 0 && scan.numbers.size === 0 && new RegExp(`\\b${surname}\\b`).test(folded)) cited.add(index)
  })
  for (const pair of scan.pairs) {
    const known = sources.some((source) => firstAuthorSurname(source.authors) === pair.surname && (!source.year || source.year.trim() === pair.year))
    if (!known) orphanCitations.push(pair.raw)
  }
  for (const number of scan.numbers) if (number < 1 || number > sources.length) orphanCitations.push(`[${number}]`)
  const unusedSources = sources.filter((_, index) => !cited.has(index))
  if (orphanCitations.length) {
    findings.push({ dimension: 'sourceConsistency', severity: 'fail', message: `${orphanCitations.length} citata bez izvora u popisu.`, evidence: orphanCitations.slice(0, 3).join(' | ') })
  }
  if (unusedSources.length) {
    findings.push({ dimension: 'sourceConsistency', severity: 'warn', message: `${unusedSources.length} izvora u popisu nije citirano u tekstu.`, evidence: unusedSources.slice(0, 3).map((s) => s.title ?? s.authors ?? '?').join(' | ') })
  }
  const universe = Math.max(1, sources.length + scan.pairs.length + scan.numbers.size)
  return clamp01(1 - (orphanCitations.length + unusedSources.length) / universe)
}

// ---------------------------------------------------------------------------------------------
// 7. Opseg dijelova prema specifikaciji

function matchSpecSection(spec: QualitySpec, section: QualitySection): QualitySpec['sections'][number] | undefined {
  const title = fold(section.title).replace(/^[\d.\s]+/, '')
  const exact = spec.sections.find((item) => fold(item.title).replace(/^[\d.\s]+/, '') === title)
  if (exact) return exact
  const role = roleOf(section)
  if (role !== 'tijelo') return spec.sections.find((item) => fold(item.role) === role)
  return undefined
}

function checkSectionWords(manuscript: QualityManuscript, spec: QualitySpec | null | undefined, totalBody: number, findings: RubricFinding[]): number | null {
  if (!spec) return null
  const scores: number[] = []
  const used = new Set<QualitySpec['sections'][number]>()
  for (const section of manuscript.sections) {
    const match = matchSpecSection(spec, section)
    if (!match || !match.wordTarget) continue
    used.add(match)
    const words = countWords(section.text)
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
    const tokens = wordsOf(fold(section.text))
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

export function runRubric(manuscript: QualityManuscript, options: RubricOptions = {}): RubricResult {
  const findings: RubricFinding[] = []
  const body = bodySections(manuscript)
  const bodyText = body.map((section) => section.text).join('\n\n')
  const totalBody = countWords(bodyText)
  const sentences = sentencesOf(bodyText)
  const paragraphs = paragraphsOf(bodyText)
  const scan = scanCitations(bodyText)

  const markers = checkMarkers(manuscript, totalBody, findings)
  const scores: Record<RubricDimension, number | null> = {
    thesis: checkThesis(manuscript, findings),
    introElements: checkIntroElements(manuscript, findings),
    conclusionAnswers: checkConclusion(manuscript, findings),
    markers: markers.score,
    citationDensity: checkCitationDensity(manuscript, totalBody, scan, findings),
    sourceConsistency: checkSourceConsistency(manuscript, scan, bodyText, findings),
    sectionWords: checkSectionWords(manuscript, options.spec, totalBody, findings),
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
    stats: { words: totalBody, sentences: sentences.length, paragraphs: paragraphs.length, citations: scan.total, markers: markers.count },
  }
}
