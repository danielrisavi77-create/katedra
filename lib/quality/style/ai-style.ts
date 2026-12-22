// Port `check_ai_style.py` (katedra-lite): cetiri neovisne dimenzije tragova generiranog teksta (kohezija, ritam,
// pocetci, atribucija) uz katalog fraza i gustocu ograda (kvar 169). Pragovi su doslovno iz paketa
// (`references/stil_pipeline.md` §1). Dimenzije se mjere zasebno jer popravak jedne kvari drugu.
// Razina: sve je SIGNAL (`prioriteti.md`: AI-style signali i ritam recenica traze pregled, ne blokiraju predaju).

import { escapeRegex, py, pyRound, sentences, words } from './text'
import type { StyleFinding, StyleSeverity } from './types'

export const AI_STYLE_THRESHOLDS = {
  cohesionPer1000: [15.0, 22.0] as const,
  distinctConnectivesMin: 20,
  singleConnectiveMaxPer1000: 2.5,
  singleConnectiveMinCount: 4,
  sentenceMedian: [20, 24] as const,
  sentenceSdMin: 8.0,
  sentenceMaxWords: 45,
  longShareMax: 0.18,
  shortShareMax: 0.15,
  sameStartMaxPerChapter: 3,
  sameAttributionVerbMaxPerChapter: 4,
  hedgesPer1000Max: 4.0,
  // Sljedeća tri praga vrijede samo za dio rada (`part`); mjere cijelog rada ostaju paritetne s katedra-lite.
  /** Ispod ove duljine dijela stopa veznika na 1.000 riječi ne znači ništa (jedan veznik više je skok od 4/1000): kohezija se ne mjeri. */
  cohesionMinWords: 300,
  /** Do ove duljine prag kohezije je po broju veznika uz dopuštenu slučajnu razliku, ne po stopi. */
  cohesionScaledBelowWords: 1000,
  cohesionCountTolerance: 2,
} as const

const HEDGES = [
  ',\\s+a\\s+ne\\s+',
  '\\bne\\s+dokazuj\\w*',
  '\\bni(?:je|su)\\s+dokaz\\w*',
  '\\bne\\s+jamči\\b',
  '\\bne\\s+omogućuj\\w*\\s+zaključ\\w*',
  '\\bnije\\s+opravdano\\b',
  '\\bne\\s+može\\s+se\\s+zaključiti\\b',
].map((u) => py(u, 'gi'))

export const CONNECTIVES: readonly string[] = [
  'jer', 'budući da', 's obzirom na to da', 'zbog toga', 'zbog čega', 'stoga',
  'tako da', 'pa', 'naime', 'utoliko', 'upravo zato', 'prema tome',
  'međutim', 'no', 'ipak', 'doduše', 'nasuprot tome', 's druge strane',
  'za razliku od toga', 'premda', 'iako', 'dok', 'umjesto toga',
  'pritom', 'ujedno', 'istodobno', 'usto', 'povrh toga', 'zauzvrat',
  'dakle', 'čime', 'time', 'doista', 'štoviše', 'čim', 'otkako',
]

const ATTRIBUTION_VERBS = [
  'navodi', 'navode', 'pokazuje', 'pokazuju', 'utvrđuje', 'utvrđuju',
  'upozorava', 'upozoravaju', 'tvrdi', 'tvrde', 'ističe', 'ističu',
  'zaključuje', 'zaključuju', 'smatra', 'smatraju', 'razlikuje', 'razlikuju',
  'predlaže', 'predlažu', 'prikazuje', 'prikazuju', 'objašnjava', 'objašnjavaju',
]

const PHRASES: Array<[string, string]> = [
  ['Riječ je o', '\\bRiječ je o\\b'],
  ['Time se', '(?:^|\\.\\s+)Time se\\b'],
  ['Iz toga proizlazi/slijedi', '\\bIz toga (?:proizlazi|slijedi)\\b'],
  ['pokazna zamjenica + je + imenica', '(?:^|\\.\\s+)(?:Taj|Ta|To) je [a-zčćžšđ]+\\b'],
  ['što upućuje na to da', '\\bšto upućuje na to da\\b'],
  ['čime se objašnjava', '\\bčime se objašnjava\\b'],
  ['X se očituje u', '\\bse očituje u\\b'],
  ['Nadalje / Osim toga / Također (prazni šav)', '(?:^|\\.\\s+)(?:Nadalje|Osim toga|Također)\\b'],
  ['U današnje vrijeme / U suvremenom svijetu', '\\bU (?:današnje vrijeme|suvremenom svijetu)\\b'],
  ['igra ključnu ulogu', '\\bigra ključnu ulogu\\b'],
  ['od iznimne je važnosti', '\\bod iznimne je važnosti\\b'],
  ['ne samo da ... nego i (>2×)', '\\bne samo da\\b'],
]
const PHRASE_RES: Array<[string, RegExp]> = PHRASES.map(([label, u]) => [label, py(u, 'gim')])
const CONNECTIVE_RES: Array<[string, RegExp]> = CONNECTIVES.map((v) => [v, py(`\\b${escapeRegex(v)}\\b`, 'gim')])
const VERB_RES: Array<[string, RegExp]> = ATTRIBUTION_VERBS.map((g) => [g, py(`\\b${g}\\b`, 'gim')])

function count(re: RegExp, text: string): number {
  re.lastIndex = 0
  let n = 0
  while (re.exec(text)) {
    n++
    if (re.lastIndex === 0) re.lastIndex++
  }
  return n
}

/** Python `Counter.most_common(n)`: po broju padajuce, uz stabilan redoslijed prvog pojavljivanja. */
export function mostCommon(counter: Map<string, number>, n: number): Array<[string, number]> {
  return [...counter.entries()]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e[1] - a.e[1] || a.i - b.i)
    .slice(0, n)
    .map((x) => x.e)
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** `statistics.pstdev` s tocnom cjelobrojnom aritmetikom (brojevi riječi su cijeli). */
export function pstdev(values: number[]): number {
  const n = values.length
  if (n === 0) return 0
  let sum = 0
  let sumSq = 0
  for (const v of values) { sum += v; sumSq += v * v }
  return Math.sqrt(n * sumSq - sum * sum) / n
}

export interface AiStyleMeasures {
  name: string
  words: number
  paragraphs: number
  sentences: number
  cohesionPer1000: number
  connectivesTotal: number
  distinctConnectives: number
  connectives: Record<string, number>
  median: number
  mean: number
  sd: number
  longest: number
  longShare: number
  shortShare: number
  longestSentences: string[]
  starts: Record<string, number>
  verbs: Record<string, number>
  phrases: Record<string, number>
  hedges: number
  hedgesPer1000: number
}

/** `analiza(odlomci, naziv)`. */
export function measureAiStyle(paragraphs: string[], name = 'cijeli rad', options: { hedgeParagraphs?: string[] } = {}): AiStyleMeasures {
  const text = paragraphs.join(' ')
  const totalWords = words(text).length
  const sents = paragraphs.flatMap((p) => sentences(p))
  const lengths = sents.map((r) => words(r).length)
  const L = lengths.length ? lengths : [0]

  const conn = new Map<string, number>()
  for (const [v, re] of CONNECTIVE_RES) {
    const n = count(re, text)
    if (n) conn.set(v, n)
  }
  const connSorted = [...conn.entries()].map((e, i) => ({ e, i })).sort((a, b) => b.e[1] - a.e[1] || a.i - b.i).map((x) => x.e)
  const connTotal = [...conn.values()].reduce((a, b) => a + b, 0)
  const per1000 = totalWords ? (connTotal / totalWords) * 1000 : 0

  const startCounter = new Map<string, number>()
  for (const r of sents) {
    const w = words(r)
    if (w.length >= 2) {
      const k = w.slice(0, 2).join(' ').toLowerCase()
      startCounter.set(k, (startCounter.get(k) ?? 0) + 1)
    }
  }
  const verbs = new Map<string, number>()
  for (const [g, re] of VERB_RES) {
    const n = count(re, text)
    if (n) verbs.set(g, n)
  }
  const verbsSorted = [...verbs.entries()].map((e, i) => ({ e, i })).sort((a, b) => b.e[1] - a.e[1] || a.i - b.i).map((x) => x.e)
  // Ograde se broje u tekstu bez dijela "Ograničenja": ondje odricanje ("ne dokazuje", ", a ne") nosi sadržaj, ne tik.
  const hedgeText = options.hedgeParagraphs ? options.hedgeParagraphs.join(' ') : text
  const hedgeWords = options.hedgeParagraphs ? words(hedgeText).length : totalWords
  const hedges = HEDGES.reduce((acc, re) => acc + count(re, hedgeText), 0)
  const phrases: Record<string, number> = {}
  for (const [label, re] of PHRASE_RES) {
    const n = count(re, text)
    if (n) phrases[label] = n
  }
  const longest = sents
    .map((r, i) => ({ r, i, n: words(r).length }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.r)

  return {
    name,
    words: totalWords,
    paragraphs: paragraphs.length,
    sentences: sents.length,
    cohesionPer1000: pyRound(per1000, 1),
    connectivesTotal: connTotal,
    distinctConnectives: conn.size,
    connectives: Object.fromEntries(connSorted),
    median: median(L),
    mean: pyRound(L.reduce((a, b) => a + b, 0) / L.length, 1),
    sd: pyRound(pstdev(L), 1),
    longest: Math.max(...L),
    longShare: pyRound(L.filter((x) => x >= 35).length / L.length, 3),
    shortShare: pyRound(L.filter((x) => x <= 10).length / L.length, 3),
    longestSentences: longest,
    starts: Object.fromEntries(mostCommon(startCounter, 8)),
    verbs: Object.fromEntries(verbsSorted),
    phrases,
    hedges,
    hedgesPer1000: hedgeWords ? pyRound((hedges / hedgeWords) * 1000, 1) : 0,
  }
}

function signal(
  id: string,
  dimension: StyleFinding['dimension'],
  severity: StyleSeverity,
  message: string,
  advice: string,
  extra: Partial<StyleFinding> = {},
): StyleFinding {
  return { id, dimension, level: 'SIGNAL', severity, message, advice, ...extra }
}

/** Najmanji broj različitih veznih sredstava: 20 za 3000 riječi i više, razmjerno manje za kraći tekst (ne ispod 4). */
export function distinctConnectivesMinFor(wordCount: number): number {
  const full = AI_STYLE_THRESHOLDS.distinctConnectivesMin
  if (wordCount >= 3000) return full
  return Math.max(4, Math.round((full * wordCount) / 3000))
}

/** `nalazi(a)`: nalazi po dimenzijama s razinom SIGNAL. `chapter` se upisuje kad mjere nisu za cijeli rad. */
export function aiStyleFindings(a: AiStyleMeasures, chapter?: string, options: { part?: boolean } = {}): StyleFinding[] {
  const T = AI_STYLE_THRESHOLDS
  const out: StyleFinding[] = []
  const add = (f: StyleFinding) => out.push(chapter ? { ...f, chapter } : f)
  const [lo, hi] = T.cohesionPer1000
  const tooShortPart = options.part === true && a.words < T.cohesionMinWords
  if (!tooShortPart) {
    // Dio do 1.000 riječi: prag po broju veznika razmjerno duljini (kao u doktrini pisanja) uz slučajnu razliku, jer na 300 do 600
    // riječi jedan veznik više ili manje pomiče stopu za 2 do 3 na 1.000 i daje "nisku" i "visoku" kohezija za isti tekst.
    const scaled = options.part === true && a.words < T.cohesionScaledBelowWords
    const loCount = Math.max(2, Math.ceil((a.words * lo) / 1000)) - T.cohesionCountTolerance
    const hiCount = Math.max(Math.max(2, Math.ceil((a.words * lo) / 1000)) + 1, Math.round((a.words * hi) / 1000)) + T.cohesionCountTolerance
    const tooLow = scaled ? a.connectivesTotal < Math.max(1, loCount) : a.cohesionPer1000 < lo
    const tooHigh = scaled ? a.connectivesTotal > hiCount : a.cohesionPer1000 > hi
    if (tooLow) {
      add(signal('kohezija-niska', 'kohezija', 'greska', scaled ? `kohezija ${a.cohesionPer1000}/1000 (${a.connectivesTotal} veznih sredstava u ${a.words} riječi; za ovu duljinu najmanje ${Math.max(1, loCount)})` : `kohezija ${a.cohesionPer1000}/1000 (prag ${lo})`,
        'Rečenice stoje kao nepovezane tvrdnje. Korak 2 pipelinea: poveži uzročno i suprotno, ne dodavanjem "Nadalje" nego stvarnim vezama. ' +
          'Ne gurati prag ubacivanjem "doduše", "utoliko", "nasuprot tome" ondje gdje odnos nije dopusni ni suprotni: recenzent to čita kao strojni šav.',
        { measured: a.cohesionPer1000, threshold: lo }))
    } else if (tooHigh) {
      add(signal('kohezija-visoka', 'kohezija', 'upozorenje', scaled ? `kohezija ${a.cohesionPer1000}/1000 (${a.connectivesTotal} veznih sredstava u ${a.words} riječi; za ovu duljinu najviše ${hiCount})` : `kohezija ${a.cohesionPer1000}/1000 (gornji prag ${hi})`,
        'Previše veznika zna značiti i predugačke rečenice: provjeri medijan.', { measured: a.cohesionPer1000, threshold: hi }))
    }
  }
  if (a.hedgesPer1000 > T.hedgesPer1000Max) {
    add(signal('ograde-gustoca', 'ograde', 'upozorenje',
      `ograde ${a.hedges}× (${a.hedgesPer1000}/1000, prag ${T.hedgesPer1000Max})`,
      'Gotovo svaki odlomak završava odricanjem (…, a ne …; ne dokazuje). Ogradu reci jednom gdje nosi (metodologija, prikaz, zaključak); ostale briši ili pretvori u tvrdnju o nacrtu. Ne briši ograde koje traži mentor.',
      { measured: a.hedgesPer1000, threshold: T.hedgesPer1000Max }))
  }
  // Prag od 20 vrijedi za poglavlje od oko 3000 riječi; kratko potpoglavlje ne može imati toliko različitih veznika.
  const distinctMin = distinctConnectivesMinFor(a.words)
  if (!tooShortPart && a.distinctConnectives < distinctMin) {
    add(signal('veznici-malo-razlicitih', 'kohezija', 'upozorenje', `samo ${a.distinctConnectives} različitih veznih sredstava (na ${a.words} riječi)`,
      `Malo različitih znači mehaničke šavove. Cilj za ovu duljinu: najmanje ${distinctMin}.`,
      { measured: a.distinctConnectives, threshold: distinctMin }))
  }
  for (const [v, n] of Object.entries(a.connectives)) {
    const share = (n / a.words) * 1000
    if (share > T.singleConnectiveMaxPer1000 && n >= T.singleConnectiveMinCount) {
      add(signal('veznik-dominira', 'kohezija', 'upozorenje', `vezno sredstvo „${v}" ${n}× (${share.toFixed(1)}/1000)`,
        'Jedan veznik dominira: zamijeni dio istoznačnicama.', { key: v, measured: n, threshold: T.singleConnectiveMaxPer1000 }))
    }
  }
  const [mlo, mhi] = T.sentenceMedian
  if (a.median < mlo) {
    add(signal('medijan-prekratak', 'ritam', 'greska', `medijan rečenice ${a.median} riječi (prag ${mlo}–${mhi})`,
      'Staccato. Spoji susjedne rečenice koje izvode isti potez.', { measured: a.median, threshold: mlo }))
  } else if (a.median > mhi) {
    add(signal('medijan-predug', 'ritam', 'greska', `medijan rečenice ${a.median} riječi (prag ${mlo}–${mhi})`,
      'Zadihana proza. Korak 3 pipelinea: prelomi rečenice preko 40 riječi.', { measured: a.median, threshold: mhi }))
  }
  if (a.sd < T.sentenceSdMin) {
    add(signal('sd-malen', 'ritam', 'upozorenje', `sd duljine rečenice ${a.sd} (prag ≥${T.sentenceSdMin})`,
      'Sve rečenice slične duljine = pisano po kalupu. Traži namjernu varijaciju.', { measured: a.sd, threshold: T.sentenceSdMin }))
  }
  if (a.longest > T.sentenceMaxWords) {
    add(signal('najdulja-recenica', 'ritam', 'upozorenje', `najdulja rečenica ${a.longest} riječi (prag ${T.sentenceMaxWords})`,
      'Prelomi je na mjestu prelaska s jedne tvrdnje na drugu.', { measured: a.longest, threshold: T.sentenceMaxWords }))
  }
  if (a.longShare > T.longShareMax) {
    add(signal('udio-dugih', 'ritam', 'upozorenje', `rečenica ≥35 riječi: ${(a.longShare * 100).toFixed(0)} % (prag ${(T.longShareMax * 100).toFixed(0)} %)`, '',
      { measured: a.longShare, threshold: T.longShareMax }))
  }
  if (a.shortShare > T.shortShareMax) {
    add(signal('udio-kratkih', 'ritam', 'upozorenje', `rečenica ≤10 riječi: ${(a.shortShare * 100).toFixed(0)} % (prag ${(T.shortShareMax * 100).toFixed(0)} %)`, '',
      { measured: a.shortShare, threshold: T.shortShareMax }))
  }
  // pragovi za pocetke i glagole vrijede po poglavlju (~3000 rijeci)
  const scale = Math.max(1, Math.round(a.words / 3000))
  for (const [p, n] of Object.entries(a.starts)) {
    if (n > T.sameStartMaxPerChapter * scale) {
      add(signal('pocetak-ponovljen', 'pocetci', 'upozorenje', `početak rečenice „${p}…" ${n}×`,
        'Variraj: priložna oznaka, zavisna rečenica ili objekt na početku.', { key: p, measured: n, threshold: T.sameStartMaxPerChapter * scale }))
    }
  }
  for (const [g, n] of Object.entries(a.verbs)) {
    if (n > T.sameAttributionVerbMaxPerChapter * scale) {
      add(signal('glagol-atribucije', 'atribucija', 'upozorenje', `glagol uvođenja izvora „${g}" ${n}×`,
        'Variraj: prema…, u analizi dolazi do zaključka, nalaz glasi, ili premjesti citat u zagradu na kraj rečenice.',
        { key: g, measured: n, threshold: T.sameAttributionVerbMaxPerChapter * scale }))
    }
  }
  for (const [f, n] of Object.entries(a.phrases)) {
    const limit = (f.includes('pokazna') || f.includes('upućuje') ? 2 : 1) * scale
    if (n > limit) {
      add(signal('fraza-tik', 'fraze', n > limit + 2 ? 'greska' : 'upozorenje', `fraza „${f}" ${n}×`, 'Tik generiranog teksta. Preoblikuj.',
        { key: f, measured: n, threshold: limit }))
    }
  }
  return out
}
