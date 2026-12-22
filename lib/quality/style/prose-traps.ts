// Port `provjeri_zamke_proze.py` (katedra-lite): sest tihih zamki proze koje mjere kohezije i ritma ne vide.
//   a) zarez + veliko slovo   b) interpunkcijski tik (dvotocka, spojna crtica)   c) kostur odlomka
//   d) jedinice               e) jednokratna brojka uz citat (info)               f) doseg uz citat
// Pragovi su iz `references/glas_fpzg.md` §7 (dvotocka najvise 3 na 1.000 rijeci, spojna crtica najvise 2 u cijelom radu).
// Odluka vlasnika (2026-12-12): en crtica u rasponima je ispravna, umetnuta crtica najvise 1 do 2 u cijelom radu;
// brojanje je programsko, za cijeli rad. Razina: SIGNAL (skripta izricito nije blokirajuca).

import { citationsIn, CITED_MARK, withoutCitations, withoutLocator, withoutPagePlaceholder } from './citation-refs'
import { pyRound, firstChar, isLowerChar, isUpperChar, py, sentences, stripChars, words } from './text'
import type { Chapter, StyleFinding, StyleSeverity } from './types'

export const TRAP_THRESHOLDS = {
  colonPer1000: 3.0,
  colonMinCount: 4,
  asideDashesPerPaper: 2,
  skeletonInRow: 3,
  paragraphSkeletonMin: 3,
  schemeInRow: 3,
} as const

const shorten = (t: string, n = 100): string => {
  const s = t.split(CITED_MARK).join('').trim().replace(/\s+/g, ' ')
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`
}

// ---------- pomocnici ----------

const BRACKETS = /\([^()]{0,200}\)/gu
const withoutBrackets = (t: string) => t.replace(BRACKETS, ' ')

// ---------- a) zarez + veliko slovo ----------

const SPOJNICE = new Set([
  'međutim', 'stoga', 'ipak', 'naime', 'također', 'nadalje', 'dakle', 'osim', 'zbog', 'primjerice', 'isto', 'nasuprot', 'prema',
  'time', 'ovo', 'to', 'ono', 'štoviše', 'doduše', 'ujedno', 'pritom', 'zato', 'unatoč', 'usprkos', 'kako', 'iako', 'premda',
  'budući', 'tako', 'tada', 'potom', 'zatim', 'konačno', 'naposljetku', 'uz', 's', 'sa', 'u', 'na', 'ovaj', 'ova', 'ovi', 'ove',
  'taj', 'ta', 'ti', 'te', 'riječ', 'cilj', 'rezultati', 'rezultat', 'ispitanici',
])
const ZAREZ_VELIKO = py(',\\s+([A-ZČĆŽŠĐ][a-zčćžšđ]+)\\b', 'g')
const WORD_EDGE = '„“"\'()[]{}.,;:!?»«'

function wordProfile(allSentences: string[]): { small: Set<string>; capitalMid: Set<string> } {
  const small = new Set<string>()
  const capitalMid = new Set<string>()
  for (const r of allSentences) {
    const tok = words(withoutBrackets(r))
    tok.forEach((w, i) => {
      const c = stripChars(w, WORD_EDGE)
      if (!c) return
      const f = firstChar(c)
      if (isLowerChar(f)) small.add(c.toLowerCase())
      else if (i > 0 && isUpperChar(f) && !tok[i - 1].endsWith(',') && !/[.!?:]$/.test(tok[i - 1])) capitalMid.add(c.toLowerCase())
    })
  }
  return { small, capitalMid }
}

export interface CommaCapitalHit { chapter: string; word: string; sentence: string }

export function checkCommaCapital(chapters: Chapter[], allSentences: string[]): CommaCapitalHit[] {
  const { small, capitalMid } = wordProfile(allSentences)
  const out: CommaCapitalHit[] = []
  for (const ch of chapters) {
    for (const p of ch.paragraphs) {
      for (const r of sentences(p)) {
        const clean = withoutBrackets(r)
        for (const m of clean.matchAll(ZAREZ_VELIKO)) {
          const w = m[1]
          const lw = w.toLowerCase()
          const start = m.index ?? 0
          const before = clean.slice(Math.max(0, start - 2), start)
          if (SPOJNICE.has(lw)) { out.push({ chapter: ch.title, word: w, sentence: shorten(r) }); continue }
          if (capitalMid.has(lw) || !small.has(lw)) continue
          const left = words(clean.slice(0, start))
          if (left.length && isUpperChar(firstChar(left[left.length - 1]))) continue
          const right = clean.slice(start + m[0].length).trimStart()
          // Python `"" in "…"` je True: prazan ostatak recenice takoder preskace nalaz (naziv na kraju)
          if (right === '' || isUpperChar(firstChar(right)) || '„“"»'.includes(firstChar(right))) continue
          if (/\d$/.test(before)) continue
          out.push({ chapter: ch.title, word: w, sentence: shorten(r) })
        }
      }
    }
  }
  return out
}

// ---------- b) interpunkcijski tik ----------

const COLON_PROSE = /(?<!\d):(?!\d)(?!\/)/gu
const ASIDE = /\s[—–]\s|—/gu
const LABEL_DASH = /^\s*\S{1,12}(?:\s\d{1,3})?\s[–—]\s/u
const RANGE_SPACED = /\d\s[–—]\s\d/gu

// "(dalje: Opća uredba)", "(u nastavku: ZR)": uvođenje kratice je konvencija, ne dvotočka kao tik. [PODATAK: opis] je oznaka, ne proza.
const ABBREVIATION_INTRO = /\b(?:dalje|u nastavku(?:\s+teksta)?)\s*:/giu
const DATA_MARKER = /\[PODATAK:[^\]\n]*\]/gu

function colonsIn(sentence: string): number {
  const s = withoutPagePlaceholder(sentence).replace(DATA_MARKER, ' ').replace(ABBREVIATION_INTRO, ' ')
  let t = withoutLocator(s)
  for (const r of citationsIn(sentence)) if (r.raw) t = t.split(r.raw).join(' ')
  return (t.match(COLON_PROSE) ?? []).length
}

/** Spojne crtice kao umetak: duga i en crtica s razmacima, bez oznaka na pocetku ("H1 – …") i raspona s razmacima. */
export function asideDashesIn(sentence: string): number {
  const t = sentence.replace(RANGE_SPACED, '0-0')
  return t.split(';').map((d) => d.replace(LABEL_DASH, ' ')).reduce((acc, d) => acc + (d.match(ASIDE) ?? []).length, 0)
}

export interface PunctuationChapter {
  chapter: string
  words: number
  colons: number
  colonsPer1000: number
  asideDashes: number
  overColonThreshold: boolean
}
export interface PunctuationTic {
  words: number
  colons: number
  colonsPer1000: number
  asideDashes: number
  overColonThreshold: boolean
  overDashThreshold: boolean
  byChapter: PunctuationChapter[]
  skeletons: Array<{ chapter: string; kind: 'dvotočka' | 'spojna crtica'; sentence: string }>
}

export function checkPunctuationTic(chapters: Chapter[]): PunctuationTic {
  const T = TRAP_THRESHOLDS
  const byChapter: PunctuationChapter[] = []
  const skeletons: PunctuationTic['skeletons'] = []
  let totalWords = 0
  let totalColons = 0
  let totalDashes = 0
  for (const ch of chapters) {
    const w = ch.paragraphs.reduce((acc, o) => acc + words(o).length, 0)
    let d = 0
    let c = 0
    let runD = 0
    let runC = 0
    let firstD: string | null = null
    let firstC: string | null = null
    for (const o of ch.paragraphs) {
      for (const r of sentences(o)) {
        const nd = colonsIn(r)
        const nc = asideDashesIn(r)
        d += nd
        c += nc
        if (nd) {
          runD++
          firstD = firstD ?? r
          if (runD === T.skeletonInRow) skeletons.push({ chapter: ch.title, kind: 'dvotočka', sentence: shorten(firstD) })
        } else { runD = 0; firstD = null }
        if (nc) {
          runC++
          firstC = firstC ?? r
          if (runC === T.skeletonInRow) skeletons.push({ chapter: ch.title, kind: 'spojna crtica', sentence: shorten(firstC) })
        } else { runC = 0; firstC = null }
      }
    }
    const rate = w ? (d / w) * 1000 : 0.0
    byChapter.push({
      chapter: ch.title, words: w, colons: d, colonsPer1000: pyRound(rate, 1), asideDashes: c,
      overColonThreshold: rate > T.colonPer1000 && d >= T.colonMinCount,
    })
    totalWords += w
    totalColons += d
    totalDashes += c
  }
  return {
    words: totalWords,
    colons: totalColons,
    colonsPer1000: totalWords ? pyRound((totalColons / totalWords) * 1000, 1) : 0.0,
    asideDashes: totalDashes,
    overColonThreshold: totalWords > 0 && (totalColons / totalWords) * 1000 > T.colonPer1000 && totalColons >= T.colonMinCount,
    overDashThreshold: totalDashes > T.asideDashesPerPaper,
    byChapter,
    skeletons,
  }
}

// ---------- c) kostur odlomka ----------

const ENUMERATORS = py(
  '^(?:Prv[oiae]|Drug[oiae]|Treć[eiae]|Četvrt[oiae]|Pet[oiae]|Šest[oiae]|Nadalje|Zatim|Potom|Konačno|Naposljetku|Nakon toga|Osim toga|Također|Isto tako|Uz to|S jedne strane|S druge strane|Prvi|Drugi|Treći)\\b[,:]?\\s',
  'i',
)
const LEAD_EDGE = /^[„“"'(]+|[„“"'),.:;!?]+$/gu

function firstWords(paragraph: string, n: number): string {
  return words(paragraph).slice(0, n).map((w) => w.replace(LEAD_EDGE, '')).filter(Boolean).map((w) => w.toLowerCase()).join(' ')
}
const scheme = (paragraph: string): string => (ENUMERATORS.test(paragraph) ? 'nabrajanje' : `2:${firstWords(paragraph, 2)}`)

/**
 * Procedura i popisi iste vrste (postupak, korpus, ograničenja, kriteriji) po naravi se nabrajaju ("Prvo ... Drugo ... Treće"):
 * redoslijed koraka ili ograničenja je sadržaj, ne kalup. Doktrina zabranjuje mehaničko nabrajanje kroz više poglavlja, ne unutar jednog
 * proceduralnog dijela. Tražena je tek ista oznaka u naslovu poglavlja ili potpoglavlja.
 */
const PROCEDURAL_TITLE = /\b(?:metod\w*|postup\w*|procedur\w*|ogranicenj\w*|limitation\w*|korpus\w*|uzork\w*|kriterij\w*|koraci|faz[ae]|dizajn\w*|protokol\w*)\b/
const isProceduralTitle = (title: string): boolean => PROCEDURAL_TITLE.test(title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase())

export interface SkeletonHit { chapter: string; kind: string; description: string }

export function checkParagraphSkeleton(chapters: Chapter[]): SkeletonHit[] {
  const T = TRAP_THRESHOLDS
  const out: SkeletonHit[] = []
  for (const ch of chapters) {
    const ps = ch.paragraphs
    if (ps.length < T.paragraphSkeletonMin) continue
    const first3 = new Map<string, number>()
    for (const o of ps) if (words(o).length >= 3) { const k = firstWords(o, 3); first3.set(k, (first3.get(k) ?? 0) + 1) }
    for (const [k, n] of first3) {
      if (n >= T.paragraphSkeletonMin) out.push({ chapter: ch.title, kind: 'prve tri riječi', description: `„${k}…" u ${n} odlomka` })
    }
    let run = 0
    let prev: string | null = null
    let firstIdx = 0
    ps.forEach((o, i) => {
      const s = scheme(o)
      if (s === prev) run++
      else { run = 1; prev = s; firstIdx = i }
      if (run === T.schemeInRow) {
        if (s === 'nabrajanje') {
          const run3 = ps.slice(firstIdx, firstIdx + run)
          const heads = ch.headings ? ch.headings.slice(firstIdx, firstIdx + run) : []
          if (isProceduralTitle(ch.title) || (heads.length === run3.length && heads.every((h) => h && isProceduralTitle(h)))) return
        }
        const label = s === 'nabrajanje' ? '„Prvo, … Drugo, … Treće, …"' : `početak „${s.slice(2)}…"`
        out.push({
          chapter: ch.title, kind: 'ista shema zaredom',
          description: `${label} u ${run} uzastopna odlomka (od odlomka ${firstIdx + 1}); prvi: ${shorten(ps[firstIdx], 70)}`,
        })
      }
    })
  }
  return out
}

// ---------- d) jedinice ----------

const PERCENT = /\d+(?:[.,]\d+)?\s*%/gu
const SHARE = /(?<![\d,.])0[.,]\d+(?![\d%])/gu
const STATISTIC = py(
  '(?:\\b(?:p|r|rs|rho|R2|R²|β|b|α|alfa|SD|SE|d|η2|η²|κ|OR|RR|HR|CI)\\s*[=<>≤≥]\\s*|±\\s*|\\bCI\\b[^.;]{0,20}|Cronbach[^.;]{0,20}|interval[^.;]{0,30}|\\bp\\b[^.;]{0,40}|(?:korelacij|koeficijent|pouzdanost|alfa|kapa|kappa|indeks|omjer|vrijednost)[^.;]{0,40})$',
  'i',
)
const SHARE_CONTINUATION = py('^\\s*(?:[,.;:)\\]!?]|$|(?:i|te|odnosno|dok|a|što|koj[aie]|ili)\\b)')
const RANGE_ONE_UNIT = py('\\b(?:od|između)\\s+\\d+(?:[.,]\\d+)?\\s+(?:do|i)\\s+\\d+(?:[.,]\\d+)?\\s*%', 'u')
const RANGE = '\\d+(?:[.,]\\d+)?(?:\\s*[–—-]\\s*\\d+(?:[.,]\\d+)?)?'
const TIME: Array<[string, RegExp]> = [
  ['godina', py(`${RANGE}\\s+god(?:in[aeuo]|\\.)`, 'i')],
  ['mjeseci', py(`${RANGE}\\s+mjesec`, 'i')],
  ['tjedana', py(`${RANGE}\\s+tjed`, 'i')],
  ['dana', py(`${RANGE}\\s+dan[ai]?\\b`, 'i')],
  ['sati', py(`${RANGE}\\s+sat[ia]?\\b`, 'i')],
]
// Dob nije trajanje: "korisnici u dobi od 16 do 64 godine ... 23,5 sati" ima dvije različite veličine, ne jednu u dvjema jedinicama.
const AGE = py(
  '(?:\\b(?:u\\s+dobi|dobi|starosti|starij\\w*\\s+od|mlađ\\w*\\s+od|star\\w*\\s+od)\\s*(?:od\\s+|između\\s+)?\\d+(?:[.,]\\d+)?(?:\\s*(?:do|i|[–—-])\\s*\\d+(?:[.,]\\d+)?)?\\s+godin\\w*|\\d+(?:[.,]\\d+)?\\s+godin\\w*\\s+(?:starosti|života|starij\\w*|mlađ\\w*|dobi))',
  'gi',
)
const CURRENCY: Array<[string, RegExp]> = [
  ['kn', py('\\d\\s*(?:kn|kuna|HRK)\\b')],
  ['eur', py('\\d\\s*(?:€|eur[ao]?|EUR)\\b', 'i')],
]

/** "95 % IP [-0,50; -0,26]" i "95-postotni interval pouzdanosti od 0,31 do 0,55": razina i granice intervala, ne udio uz postotak. */
const CONFIDENCE_INTERVAL = /\d{2}(?:[.,]\d)?\s?(?:%|posto|-postotn\p{L}*)(?:-?tn\p{L}*)?\s+(?:(?:raspon|interval)\p{L}*(?:\s+pouzdanosti)?|IP|CI)(?:\s+(?:od|iznosi|je))*\s*[:=]?\s*(?:[[(][^\])]*[\])]|[-−]?\d+(?:[.,]\d+)?\s+do\s+[-−]?\d+(?:[.,]\d+)?)?/giu

function sharesWithoutStatistics(t: string): string[] {
  const out: string[] = []
  for (const m of t.matchAll(SHARE)) {
    const at = m.index ?? 0
    if (STATISTIC.test(t.slice(Math.max(0, at - 60), at))) continue
    if (!SHARE_CONTINUATION.test(t.slice(at + m[0].length))) continue
    out.push(m[0])
  }
  return out
}

export interface UnitHit { level: '!' | 'i'; chapter: string; kind: string; description: string }

export function checkUnits(chapters: Chapter[]): UnitHit[] {
  const out: UnitHit[] = []
  for (const ch of chapters) {
    for (const o of ch.paragraphs) {
      const percents = o.replace(CONFIDENCE_INTERVAL, ' ').match(PERCENT) ?? []
      const shares = sharesWithoutStatistics(o.replace(CONFIDENCE_INTERVAL, ' '))
      if (percents.length && shares.length) {
        out.push({ level: '!', chapter: ch.title, kind: 'udio i postotak zajedno',
          description: `${percents.slice(0, 3).join(', ')} uz ${shares.slice(0, 3).join(', ')} — ${shorten(o, 80)}` })
      }
      for (const r of sentences(o)) {
        const m = RANGE_ONE_UNIT.exec(r)
        if (m) out.push({ level: 'i', chapter: ch.title, kind: 'jedinica samo uz drugi član raspona', description: `„${m[0]}" — ${shorten(r, 80)}` })
        const dated = r.replace(AGE, ' ')
        const time = TIME.filter(([, rx]) => rx.test(dated)).map(([k]) => k)
        if (time.length >= 2) out.push({ level: '!', chapter: ch.title, kind: 'ista veličina u dvjema jedinicama', description: `${time.join(' i ')} — ${shorten(r, 90)}` })
        const cur = CURRENCY.filter(([, rx]) => rx.test(r)).map(([k]) => k)
        if (cur.length >= 2) out.push({ level: '!', chapter: ch.title, kind: 'iznos u dvjema valutama', description: shorten(r, 90) })
      }
    }
  }
  return out
}

// ---------- e) jednokratna brojka uz citat ----------

const NUMBER = /(?<![\d,.A-Za-z])(?:\d{1,3}(?:[   ]\d{3})+|\d+(?:[.,]\d+)?)(?![\d,.]*\d|[A-Za-z])/gu
const YEAR_ONLY = /^(?:1[89]|20)\d{2}$/u

function numbersIn(t: string): string[] {
  const out: string[] = []
  for (const m of t.matchAll(NUMBER)) {
    let s = m[0]
    if (YEAR_ONLY.test(s)) continue
    const at = (m.index ?? 0) + s.length
    const rest = t.slice(at)
    if (rest.startsWith('.') && !/^\.\s*$/u.test(rest)) continue // redni broj: "5. stavak", "2. godine"
    if (/^\d$/u.test(s)) continue
    s = s.replace(/[   ]/gu, '')
    s = s.replace(/^(\d{1,3})\.(\d{3})$/u, '$1$2')
    out.push(s.split('.').join(','))
  }
  return out
}

// Brojevi Narodnih novina, službenog lista i lokatori nisu podaci: "NN 42/18", "SL L 119", "čl. 88.", "str. 346", "odl. 24".
const REFERENCE_NUMBERS = /\b(?:NN|SL\s+[LC])\s*\d+(?:\/\d+)?(?:\s*,\s*\d+\/\d+)*|\b(?:str|čl|st|toč|odl|br|bilj|t)\.\s*\d+(?:\s*[–-]\s*\d+)?/gu

export interface OneOffNumberHit { chapter: string; numbers: string[]; sentence: string }

export function checkOneOffNumbers(chapters: Chapter[], cells: string[]): OneOffNumberHit[] {
  const withCitation: Array<{ chapter: string; sentence: string; numbers: string[] }> = []
  const total = new Map<string, number>()
  const bump = (xs: Iterable<string>) => { for (const x of xs) total.set(x, (total.get(x) ?? 0) + 1) }
  for (const ch of chapters) {
    for (const o of ch.paragraphs) {
      for (const r of sentences(o)) {
        const refs = citationsIn(r)
        const b = numbersIn((refs.length ? withoutCitations(r, refs) : r).replace(REFERENCE_NUMBERS, ' '))
        bump(new Set(b))
        if (refs.length && b.length) withCitation.push({ chapter: ch.title, sentence: r, numbers: [...new Set(b)].sort() })
      }
    }
  }
  for (const c of cells) bump(new Set(numbersIn(c)))
  const out: OneOffNumberHit[] = []
  for (const x of withCitation) {
    const once = x.numbers.filter((n) => total.get(n) === 1)
    if (once.length) out.push({ chapter: x.chapter, numbers: once, sentence: shorten(x.sentence) })
  }
  return out
}

// ---------- f) doseg uz citat ----------

const QUANTIFIERS = py(
  '\\b(?:jedin[iaoe]|jedin[ao]m|jedinih|jedinim|sv[ie]|sva|svih|svim[a]?|svaki|svak[aou]|svakom|prv[iao]|nikad[a]?|uvijek|nitko|nikog[a]?|nikome|ni[jt]ko|najveć[iaeu]|najveće[gm]|najviš[ei]|najbolj[iae]|nijedan|nijedn[aoue])\\b',
  'gi',
)
const FIRST_NOT_SCOPE = py(
  '\\bprv[iao]\\s+(?:put[a]?|korak|red[u]?|dio|dijel|faz[aie]|skupin[aie]|hipotez[aie]|poglavlj|pitanj|kategorij|čimbenik|godin|stupanj|razin|mjesec|dan|objašnjenj|razlog|pretpostavk|tablic|slik|graf|odlom|cjelin|domen|dimenzij|mjer|polovic|polovin|krug|istraživačk|generacij|val|ciklus)|^\\s*(?:Prvo|Drugo|Treće)\\s*[,:]',
  'gi',
)

// Pravni izraz za gornju granicu nije tvrdnja o dosegu izvora: "najviše upravne novčane kazne", "najviše 30 dana", "najviši sud".
const LEGAL_LIMIT = /\bnajviš\p{L}*\s+(?:(?:\p{L}+\s+){0,2}(?:kazn|iznos|sankcij|globa|naknad|rok|trajanj)\p{L}*|\d|sud\p{L}*|sudben\p{L}*)/giu

/** Učestalost, stalni izraz i nabrojena cjelina nisu doseg: "svaka četiri sata", "svaki put", "sve više", "sve tri skupine". */
const NOT_SCOPE = /(?<!\p{L})(?:svak\p{L}*\s+(?:put|dan|sat|tjedan|mjesec|\d+|dv(?:a|ije)|tri|četiri|pet|šest|sedam|osam|deset|nekoliko)|sv(?:e|a|i|ih|im|ima)\s+(?:više|manje|češće|bolje|već\p{L}*|\d+|dv(?:a|ije)|tri|triju|četiri|pet|šest)|prije\s+svega|unatoč\s+svem\p{L}*)(?!\p{L})/giu

export interface ScopeHit { chapter: string; quantifiers: string[]; sentence: string }

export function checkScopeWithCitation(chapters: Chapter[]): ScopeHit[] {
  const out: ScopeHit[] = []
  for (const ch of chapters) {
    for (const o of ch.paragraphs) {
      for (const r of sentences(o)) {
        const refs = citationsIn(r)
        if (!refs.length) continue
        const t = withoutCitations(r, refs).replace(FIRST_NOT_SCOPE, ' ').replace(LEGAL_LIMIT, ' ').replace(NOT_SCOPE, ' ')
        const kv = [...new Set([...t.matchAll(QUANTIFIERS)].map((m) => m[0].toLowerCase()))].sort()
        if (kv.length) out.push({ chapter: ch.title, quantifiers: kv, sentence: shorten(r) })
      }
    }
  }
  return out
}

// ---------- cjelina ----------

export interface ProseTrapsResult {
  words: number
  sentences: number
  paragraphs: number
  commaCapital: CommaCapitalHit[]
  punctuation: PunctuationTic
  skeleton: SkeletonHit[]
  units: UnitHit[]
  oneOffNumbers: OneOffNumberHit[]
  scope: ScopeHit[]
}

export function analyzeProseTraps(chapters: Chapter[], cells: string[], opts: { citations: boolean; /** Ista poglavlja s citatima svedenima na oznaku (brojčani i pravni dijalekt). */ cited?: Chapter[] } = { citations: true }): ProseTrapsResult {
  const allSentences = chapters.flatMap((c) => c.paragraphs.flatMap((o) => sentences(o)))
  return {
    words: chapters.reduce((a, c) => a + c.paragraphs.reduce((b, o) => b + words(o).length, 0), 0),
    sentences: allSentences.length,
    paragraphs: chapters.reduce((a, c) => a + c.paragraphs.length, 0),
    commaCapital: checkCommaCapital(chapters, allSentences),
    punctuation: checkPunctuationTic(chapters),
    skeleton: checkParagraphSkeleton(chapters),
    units: checkUnits(chapters),
    oneOffNumbers: opts.citations ? checkOneOffNumbers(opts.cited ?? chapters, cells) : [],
    scope: opts.citations ? checkScopeWithCitation(opts.cited ?? chapters) : [],
  }
}

function sig(
  id: string,
  dimension: StyleFinding['dimension'],
  severity: StyleSeverity,
  message: string,
  advice: string,
  extra: Partial<StyleFinding> = {},
): StyleFinding {
  return { id, dimension, level: 'SIGNAL', severity, message, advice, ...extra }
}

/** Nalazi zamki proze. Sve je SIGNAL: ni jedna zamka ne blokira predaju (`prioriteti.md`). */
export function proseTrapFindings(r: ProseTrapsResult): StyleFinding[] {
  const T = TRAP_THRESHOLDS
  const out: StyleFinding[] = []
  for (const h of r.commaCapital) {
    out.push(sig('zarez-veliko', 'zarez-veliko', 'upozorenje', `rečenice spojene zarezom uz veliko slovo „, ${h.word}"`,
      'Rastavi rečenice točkom ili poveži veznikom.', { chapter: h.chapter, key: h.word, excerpt: h.sentence }))
  }
  for (const c of r.punctuation.byChapter) {
    if (c.overColonThreshold) {
      out.push(sig('dvotocka-gustoca', 'interpunkcija', 'upozorenje',
        `dvotočka ${c.colonsPer1000}/1000 riječi (prag ${T.colonPer1000}), ${c.colons}× u poglavlju`,
        'Svaku konstrukciju „rečenica: objašnjenje" prepiši kao dvije rečenice, zavisnu surečenicu ili veznik.',
        { chapter: c.chapter, measured: c.colonsPer1000, threshold: T.colonPer1000 }))
    }
  }
  if (r.punctuation.overDashThreshold) {
    out.push(sig('spojna-crtica-rad', 'interpunkcija', 'upozorenje',
      `spojna crtica kao umetak ${r.punctuation.asideDashes}× u radu (najviše ${T.asideDashesPerPaper})`,
      'Umetke piši u zagrade ili zareze; spojna crtica samo na retorički ključnom mjestu. En crtica u rasponima nije tik.',
      { measured: r.punctuation.asideDashes, threshold: T.asideDashesPerPaper }))
  }
  for (const s of r.punctuation.skeletons) {
    out.push(sig('kostur-interpunkcije', 'kostur', 'upozorenje', `isti kostur triput zaredom (${s.kind})`, 'Variraj konstrukciju.',
      { chapter: s.chapter, key: s.kind, excerpt: s.sentence }))
  }
  for (const s of r.skeleton) {
    out.push(sig('kostur-odlomka', 'kostur', 'upozorenje', `${s.kind}: ${s.description}`, 'Variraj početke i shemu odlomaka.', { chapter: s.chapter, key: s.kind }))
  }
  for (const u of r.units) {
    out.push(sig('jedinice', 'jedinice', u.level === '!' ? 'upozorenje' : 'info', `${u.kind}: ${u.description}`,
      'Drži jednu jedinicu i jedan oblik (udio ili postotak) po veličini.', { chapter: u.chapter, key: u.kind }))
  }
  for (const n of r.oneOffNumbers) {
    out.push(sig('brojka-jednokratna', 'brojke', 'info', `jednokratna brojka uz citat ${n.numbers.join(', ')}`,
      'Informativno: provjeri da brojka stoji u izvoru.', { chapter: n.chapter, excerpt: n.sentence }))
  }
  for (const s of r.scope) {
    out.push(sig('doseg-uz-citat', 'doseg', 'upozorenje', `doseg uz citat [${s.quantifiers.join(', ')}]`,
      'Doseg tvrdnje mora stati unutar uzorka izvora.', { chapter: s.chapter, excerpt: s.sentence }))
  }
  return out
}
