// Studentov stil iz njegova ranijeg teksta (stil_autora.md: glas se mjeri na autorovu tekstu, ne pogađa; kućni stil
// fakulteta je jači od glasa). Čuvaju se samo brojke i popis čestih veznika, nikad tekst ni njegov isječak.
// Služi tome da nacrt zvuči kao autor kojem pomaže; ne mjeri tko je tekst napisao i ne govori ništa o tome.
import { CONNECTIVES, measureAiStyle } from './ai-style'
import { PARAGRAPH_THRESHOLDS } from './rhythm'
import { loadMarkdown, sentences, withoutFixedMarkers, withoutFootnoteBodies, words } from './text'

export interface AuthorStyle {
  words: number
  /** Medijan i udio duljih (35 i više) i kratkih (do 10) rečenica, u riječima odnosno postocima. */
  median: number
  longPercent: number
  shortPercent: number
  /** Medijan broja rečenica u odlomku. */
  paragraphSentences: number
  /** Do pet najčešćih veznih sredstava koja student sam rabi (najmanje dvaput), najčešće prvo. */
  connectives: string[]
  /** Bez prvog lica (false) ili s prvim licem (true) u ranijem tekstu. */
  firstPerson: boolean
}

/** Kraći uzorak ne pokazuje navike (oko 30 rečenica). */
export const AUTHOR_STYLE_MIN_WORDS = 600
/** Raspon u kojem se navika slijedi; izvan njega vrijede pragovi ritma, da se mana ranijeg teksta ne prenosi. */
const MEDIAN_RANGE = [16, 28] as const
// Glagolski pridjev i pomoćni glagol: "smo proveli", "analizirao sam"; "sam" kao zamjenica (sam po sebi) ne prolazi.
const FIRST_PERSON = /(?<!\p{L})(?:smatram|mislim|zaključujem|analiziram|istražujem|smo|ćemo|ću|\p{L}+(?:[aeiu]o|la|li|le) sam|sam \p{L}+(?:[aeiu]o|la|li|le))(?!\p{L})/iu
/** Ograde i prazni šavovi iz doktrine ne vraćaju se kao navika. */
const NOT_A_HABIT = new Set(['doduše', 'time', 'povrh toga'])

const middle = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }

/** Mjere ranijeg teksta ili null kad je proze premalo. */
export function measureAuthorStyle(text: string): AuthorStyle | null {
  const prose = loadMarkdown(withoutFixedMarkers(withoutFootnoteBodies(text))).paragraphs.filter((p) => words(p).length >= 8 && /[.!?]["”)\]]?$/u.test(p))
  const m = measureAiStyle(prose)
  if (m.words < AUTHOR_STYLE_MIN_WORDS) return null
  return {
    words: m.words,
    median: Math.round(m.median),
    longPercent: Math.round(m.longShare * 100),
    shortPercent: Math.round(m.shortShare * 100),
    paragraphSentences: middle(prose.map((p) => sentences(p).length)),
    connectives: Object.entries(m.connectives).filter(([word, n]) => n >= 2 && !NOT_A_HABIT.has(word)).slice(0, 5).map(([word]) => word),
    firstPerson: FIRST_PERSON.test(prose.join(' ')),
  }
}

/** Zapis iz pohrane ili zahtjeva: neispravan oblik ispada u cijelosti. Veznici se primaju samo s popisa, pa polje ne može nositi tekst. */
export function normalizeAuthorStyle(value: unknown): AuthorStyle | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const int = (key: string, max: number, min = 0): number | null => { const n = raw[key]; return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null }
  const w = int('words', 2_000_000, AUTHOR_STYLE_MIN_WORDS), median = int('median', 200, 1), long = int('longPercent', 100), short = int('shortPercent', 100), sentencesPer = int('paragraphSentences', 200, 1)
  if (w === null || median === null || long === null || short === null || sentencesPer === null || typeof raw.firstPerson !== 'boolean' || !Array.isArray(raw.connectives)) return undefined
  const connectives = raw.connectives.filter((item): item is string => typeof item === 'string' && CONNECTIVES.includes(item) && !NOT_A_HABIT.has(item)).slice(0, 5)
  return { words: w, median, longPercent: long, shortPercent: short, paragraphSentences: sentencesPer, connectives, firstPerson: raw.firstPerson }
}

/** Medijan koji pisac slijedi: studentov kad je u razumnom rasponu, inače null (vrijedi ritam vrste rada). */
export function authorMedian(style: AuthorStyle | null | undefined): number | null {
  return style && style.median >= MEDIAN_RANGE[0] && style.median <= MEDIAN_RANGE[1] ? style.median : null
}

/** Jedan redak upute. Pravilo ustanove i zabrane doktrine ostaju jače od navike (stil_autora.md, pravilo 3). */
export function authorStyleLine(style: AuthorStyle | null | undefined): string {
  if (!style) return ''
  const habits = [
    style.paragraphSentences > PARAGRAPH_THRESHOLDS.shortSentences ? `odlomak oko ${style.paragraphSentences} rečenica` : '',
    `dugih rečenica (35 i više riječi) oko ${Math.min(style.longPercent, 18)} %`,
    style.connectives.length ? `veznici koje sam rabi: ${style.connectives.join(', ')}` : '',
    style.firstPerson ? 'piše i u prvom licu, ali treće lice ostaje dok ustanova ne kaže drukčije' : '',
  ].filter(Boolean)
  return `STUDENTOV STIL (izmjeren na njegovu ranijem tekstu; pravila ustanove i ograničenja iznad su jača): ${habits.join('; ')}.`
}
