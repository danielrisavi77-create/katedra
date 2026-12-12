// Port katedra-lite/scripts/verify_rewrite.py (usporedi) za tekst rada u appu: dokazuje da prepisivanje nije
// izgubilo sadržaj. Bez modela, bez mreže, bez stanja. Ovo je ono što čini sigurnim jedan ciljani mehanički
// popravak u autopilotu (RP7): popravak koji ne prođe ovdje se NE primjenjuje.
//
// Uspoređuju se MULTISKUPOVI (dvostruko navođenje iste brojke mora ostati dvostruko):
//   brojke     svaki brojčani token (bez pratećih . i ,)
//   citati     ključ autor-godina (citation_dialects.parse_author_year, port u lib/quality/argument/citations)
//   markeri    naslovi i natpisi prikaza, doslovno i istim redoslijedom (pod `stil` uz normaliziranu bjelinu)
//   oznake     [TREBA IZVOR], [PROVJERI STR.] i ostale fiksne oznake (intake.md §0.7b); nijedna ne smije nestati
//   rečenice   nijedna ne smije nestati (pod `stil` i `lomljenje` je to informacija, pod `geometrija` blokira)
//   odlomci    broj se smije smanjiti samo pod `geometrija` (spajanje je svrha zahvata)
//
// Prilagodbe appu (paket radi nad .md i .docx datotekama):
// - ulaz je čisti tekst (odlomci odvojeni retkom); .docx dijelovi (tablice, fusnote, ugrađeni prikazi) i snapshot
//   ili evidence gate ne postoje, jer autopilot popravlja samo tekst koji je sam napisao, prije prihvata;
// - "markeri" su strukturni retci iz `hr_text._iz_markdowna` (#, *, ---, |, >), retci natpisa prikaza (Tablica 1.)
//   i naslovi potpoglavlja koje pozivatelj navede (autopilot ih upisuje kao obične retke);
// - "oznake" su dodatak portu: paket ih čuva kroz `check_placeholders.py`, a ovdje je izričito traženo da
//   popravak ne izgubi nijednu (RP7 done-kriterij);
// - citati u numeričkom i pravnom dijalektu nisu preneseni: njihovi brojevi ulaze u multiskup brojki, a nalaz to
//   kaže otvoreno (preskočeno nije prošlo);
// - bliska rečenica traži se Ratcliff-Obershelp omjerom (difflib.SequenceMatcher.ratio bez autojunka) uz isti
//   prag 0,75 i isti predizbor po zajedničkim riječima.
import { MARKERS } from '../academic/markers'
import { parseAuthorYear, resolveDialect } from './argument/citations'
import { isStructuralLine, NATPIS, normalizeNewlines, sentences } from './style/text'

export type RewriteMode = 'stil' | 'lomljenje' | 'geometrija'
/** Razina kao u izvorniku: ok ✓, ! ⚠, x ✗ (blokira), info ·. */
export type RewriteLevel = 'ok' | '!' | 'x' | 'info'

export interface RewriteFinding {
  level: RewriteLevel
  /** Stabilna oznaka provjere (markeri, vezna, brojke, citati, oznake, rijeci, recenice, odlomci, navodnici). */
  check: string
  message: string
  details: string[]
}

export interface RewriteReport {
  /** Prepisano se smije primijeniti samo kad je true (nijedan nalaz razine x). */
  safe: boolean
  blocking: number
  findings: RewriteFinding[]
}

export interface RewriteOptions {
  mode?: RewriteMode
  /** Citatni stil (autor-godina, apa, apa-hr, harvard, ieee, vancouver, legal-footnote). */
  citationStyle?: string
  /** --namjerno TOKEN=RAZLOG: brojka ili citatni ključ čija je promjena namjerna; razlog je obavezan. */
  intended?: Readonly<Record<string, string>>
  /** Retci koji su naslovi iako nisu strukturni (naslovi potpoglavlja u autopilotu). */
  headings?: readonly string[]
}

type Multiset = Map<string, number>

const nfc = (value: string) => (value ?? '').normalize('NFC')
const normSentence = (value: string) => value.replace(/\s+/g, ' ').trim()

function count(values: Iterable<string>): Multiset {
  const out: Multiset = new Map()
  for (const value of values) out.set(value, (out.get(value) ?? 0) + 1)
  return out
}

/** Counter a - b (samo pozitivni ostaci), kao u Pythonu. */
function minus(a: Multiset, b: Multiset): Multiset {
  const out: Multiset = new Map()
  for (const [key, value] of a) {
    const rest = value - (b.get(key) ?? 0)
    if (rest > 0) out.set(key, rest)
  }
  return out
}

const total = (m: Multiset) => [...m.values()].reduce((sum, value) => sum + value, 0)
const show = (m: Multiset, limit = 12) => `{${[...m.entries()].slice(0, limit).map(([key, value]) => `'${key}': ${value}`).join(', ')}}`

/** hr_text._iz_markdowna: odlomci su neprazni nestrukturni retci; strukturni retci, natpisi i zadani naslovi su markeri. */
function load(text: string, headings: ReadonlySet<string>): { paragraphs: string[]; markers: string[] } {
  const paragraphs: string[] = []
  const markers: string[] = []
  for (const line of normalizeNewlines(nfc(text)).split('\n')) {
    const value = line.trim()
    if (!value) continue
    if (isStructuralLine(value) || NATPIS.test(value) || headings.has(normSentence(value))) markers.push(value)
    else paragraphs.push(value)
  }
  return { paragraphs, markers }
}

/** verify_rewrite.brojke: svi brojčani tokeni, bez pratećih . i , (redni broj naspram decimale). */
export function numberTokens(text: string): Multiset {
  return count([...text.matchAll(/\d[\d.,]*/gu)].map((match) => match[0].replace(/[.,]+$/u, '')))
}

/** Ključevi citata autor-godina; null kad dijalekt nije prenesen. */
export function citationKeys(text: string, style = 'autor-godina'): Multiset | null {
  let dialect: string
  try { dialect = resolveDialect(style) } catch { return null }
  if (dialect !== 'author-year') return null
  return count(parseAuthorYear(text).map((ref) => ref.key))
}

const MARKER_RE = /\[(?:TREBA IZVOR|PROVJERI[^\]\n]{0,40})\]/gu

/** Fiksne oznake (intake.md §0.7b) i svaka [PROVJERI ...] oznaka, kao multiskup. */
export function placeholderMarkers(text: string): Multiset {
  return count([...text.matchAll(MARKER_RE)].map((match) => match[0]))
}

const LINKING = /(?<![\p{L}\p{N}_])(naime|dakle|stoga|prema tome|osim toga|nadalje|štoviše|stovise|uostalom|zapravo|ukratko|drugim riječima|drugim rijecima|s druge strane)(?=[\s,])/giu

function linkingDensity(text: string): number {
  const words = Math.max(1, (text.match(/[\p{L}\p{N}_]+/gu) ?? []).length)
  return ((text.match(LINKING) ?? []).length / words) * 1000
}

/** difflib.SequenceMatcher(None, a, b).ratio() bez autojunka: 2M/T nad najduljim zajedničkim blokovima. */
export function similarityRatio(a: string, b: string): number {
  const length = a.length + b.length
  if (!length) return 1
  const matched = (aLo: number, aHi: number, bLo: number, bHi: number): number => {
    let bestI = aLo
    let bestJ = bLo
    let bestSize = 0
    // Isti prolaz i isti izbor bloka kao prije (prvi najdulji po i pa j), retci kao tipizirana polja umjesto mapa.
    const width = bHi - bLo + 1
    let previous = new Int32Array(width)
    let next = new Int32Array(width)
    for (let i = aLo; i < aHi; i += 1) {
      next.fill(0)
      for (let j = bLo; j < bHi; j += 1) {
        if (a[i] !== b[j]) continue
        const size = previous[j - bLo] + 1
        next[j - bLo + 1] = size
        if (size > bestSize) { bestI = i - size + 1; bestJ = j - size + 1; bestSize = size }
      }
      const swap = previous
      previous = next
      next = swap
    }
    if (!bestSize) return 0
    return bestSize + matched(aLo, bestI, bLo, bestJ) + matched(bestI + bestSize, aHi, bestJ + bestSize, bHi)
  }
  return (2 * matched(0, a.length, 0, b.length)) / length
}

const longWords = (value: string) => new Set((value.toLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) ?? []))

/** difflib.SequenceMatcher.real_quick_ratio: gornja granica omjera samo iz duljina (2 * min / zbroj). */
export function realQuickRatio(a: string, b: string): number {
  const length = a.length + b.length
  return length ? (2 * Math.min(a.length, b.length)) / length : 1
}

function charCounts(value: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (let i = 0; i < value.length; i += 1) counts.set(value[i], (counts.get(value[i]) ?? 0) + 1)
  return counts
}

/**
 * difflib.SequenceMatcher.quick_ratio: gornja granica omjera iz presjeka multiskupova znakova (redoslijed se ne
 * gleda). Obje granice su >= ratio(), pa kandidat ispod praga ne može proći ni pravi omjer: predizbor ne mijenja
 * ishod, samo preskače skupi izračun (get_close_matches redom zove real_quick_ratio, quick_ratio pa ratio).
 */
export function quickRatio(a: string, b: string, countsOfB: Map<string, number> = charCounts(b)): number {
  const length = a.length + b.length
  if (!length) return 1
  const available = new Map<string, number>()
  let matches = 0
  for (let i = 0; i < a.length; i += 1) {
    const char = a[i]
    const left = available.has(char) ? available.get(char) as number : countsOfB.get(char) ?? 0
    available.set(char, left - 1)
    if (left > 0) matches += 1
  }
  return (2 * matches) / length
}

/** verify_rewrite._najbliza: predizbor po zajedničkim duljim riječima (rjeđa nosi više), zatim omjer >= 0,75. */
function closest(sentence: string, candidates: readonly string[], index: Map<string, number[]>, lengths: number[], counts: Map<string, Map<string, number>>): string | null {
  const tokens = longWords(sentence)
  let shortlist: string[] = [...candidates]
  if (tokens.size) {
    const scores = new Map<number, number>()
    for (const token of tokens) {
      const postings = index.get(token) ?? []
      const weight = 1 / Math.log(2 + postings.length)
      for (const position of postings) scores.set(position, (scores.get(position) ?? 0) + weight)
    }
    shortlist = [...scores.entries()]
      .sort((x, y) => y[1] / (tokens.size + lengths[y[0]]) - x[1] / (tokens.size + lengths[x[0]]))
      .slice(0, 20)
      .map(([position]) => candidates[position])
  }
  let best: string | null = null
  let bestRatio = 0.75
  for (const candidate of shortlist) {
    // Predizbor kao difflib.get_close_matches: granice nikad nisu ispod pravog omjera, pa preskočeni kandidat ne bi
    // ni prošao (ni s istim omjerom, jer je granica tada jednaka pragu i ratio se ipak računa).
    if (realQuickRatio(sentence, candidate) < bestRatio) continue
    let candidateCounts = counts.get(candidate)
    if (!candidateCounts) { candidateCounts = charCounts(candidate); counts.set(candidate, candidateCounts) }
    if (quickRatio(sentence, candidate, candidateCounts) < bestRatio) continue
    const ratio = similarityRatio(sentence, candidate)
    if (ratio >= bestRatio) { best = candidate; bestRatio = ratio }
  }
  return best
}

/** verify_rewrite.usporedi nad čistim tekstom. Popravak se smije primijeniti samo kad je `safe`. */
export function verifyRewrite(before: string, after: string, options: RewriteOptions = {}): RewriteReport {
  const mode = options.mode ?? 'geometrija'
  const intended = options.intended ?? {}
  const headings = new Set((options.headings ?? []).map((heading) => normSentence(nfc(heading))))
  const a = load(before, headings)
  const b = load(after, headings)
  const textA = a.paragraphs.join(' ')
  const textB = b.paragraphs.join(' ')
  const findings: RewriteFinding[] = []
  const push = (level: RewriteLevel, check: string, message: string, details: string[] = []) => findings.push({ level, check, message, details })

  // markeri: doslovno i istim redoslijedom; pod `stil` se bjelina i nedjeljivi razmak normaliziraju (kvar 99)
  const markersA = mode === 'stil' ? a.markers.map((item) => normSentence(item.replace(/ /g, ' '))) : a.markers
  const markersB = mode === 'stil' ? b.markers.map((item) => normSentence(item.replace(/ /g, ' '))) : b.markers
  const changedMarkers = markersA.map((item, index) => [item, markersB[index]] as const).filter(([x, y]) => x !== y)
  if (markersA.length !== markersB.length || changedMarkers.length) {
    push('x', 'markeri', `markeri (naslovi/natpisi) se razlikuju: ${markersA.length} → ${markersB.length}, ${changedMarkers.length} izmijenjenih`,
      changedMarkers.slice(0, 5).map(([x, y]) => `- ${x.slice(0, 80)} / + ${(y ?? '').slice(0, 80)}`))
  } else push('ok', 'markeri', `markeri: ${markersA.length} doslovno identičnih`)

  // vezna sredstva: metrika kohezije mjeri prisutnost, pa je umetanje prazno poboljšanje (audit Znahor, C3)
  const densityA = linkingDensity(textA)
  const densityB = linkingDensity(textB)
  if (densityB > densityA + 1.5 && densityB > 4.0) {
    push('x', 'vezna', `gustoća veznih sredstava skočila je s ${densityA.toFixed(1)} na ${densityB.toFixed(1)} na 1000 riječi; provjeri jesu li "Naime," i "Dakle," umetnuti radi metrike, a ne radi smisla`)
  } else push('ok', 'vezna', `vezna sredstva: ${densityA.toFixed(1)} → ${densityB.toFixed(1)} na 1000 riječi`)

  // brojke: namjerna izmjena se navodi uz razlog i tek tada ne blokira
  const numbersA = numberTokens(textA)
  const numbersB = numberTokens(textB)
  const lostNumbers = minus(numbersA, numbersB)
  const addedNumbers = minus(numbersB, numbersA)
  const forgivenNumbers = [...new Set([...lostNumbers.keys(), ...addedNumbers.keys()])].filter((key) => key in intended).sort()
  for (const key of forgivenNumbers) { lostNumbers.delete(key); addedNumbers.delete(key) }
  if (forgivenNumbers.length) push('info', 'brojke', `namjerne izmjene brojki: ${forgivenNumbers.length}`, forgivenNumbers.slice(0, 12).map((key) => `${key}: ${intended[key]}`))
  if (lostNumbers.size || addedNumbers.size) {
    push('x', 'brojke', `brojke odstupaju (${total(numbersA)} → ${total(numbersB)})`, [
      ...(lostNumbers.size ? [`izgubljeno: ${show(lostNumbers)}`] : []),
      ...(addedNumbers.size ? [`dodano: ${show(addedNumbers)}`] : []),
    ])
  } else push('ok', 'brojke', `brojke: ${total(numbersA)} tokena, multiskup identičan`)

  // citati: ključ autor-godina
  const style = options.citationStyle || 'autor-godina'
  const citationsA = citationKeys(textA, style)
  const citationsB = citationKeys(textB, style)
  if (!citationsA || !citationsB) {
    push('info', 'citati', `citati: dijalekt "${style}" nije prenesen; brojevi citata provjereni su u multiskupu brojki`)
  } else {
    const lost = minus(citationsA, citationsB)
    const added = minus(citationsB, citationsA)
    const forgiven = [...new Set([...lost.keys(), ...added.keys()])].filter((key) => key in intended).sort()
    for (const key of forgiven) { lost.delete(key); added.delete(key) }
    if (forgiven.length) push('info', 'citati', `namjerne izmjene citata: ${forgiven.length}`, forgiven.map((key) => `${key}: ${intended[key]}`))
    if (lost.size || added.size) {
      push('x', 'citati', `citati odstupaju (${total(citationsA)} → ${total(citationsB)})`, [
        ...(lost.size ? [`izgubljeno: ${show(lost, 50)}`] : []),
        ...(added.size ? [`dodano: ${show(added, 50)}`] : []),
      ])
    } else push('ok', 'citati', `citati: ${total(citationsA)} referenci, identično [${style}]`)
  }

  // oznake: nijedna [TREBA IZVOR] ni [PROVJERI ...] ne smije nestati ni nastati
  const markerTextA = [...a.paragraphs, ...a.markers].join('\n')
  const markerTextB = [...b.paragraphs, ...b.markers].join('\n')
  const flagsA = placeholderMarkers(markerTextA)
  const flagsB = placeholderMarkers(markerTextB)
  const lostFlags = minus(flagsA, flagsB)
  const addedFlags = minus(flagsB, flagsA)
  if (lostFlags.size || addedFlags.size) {
    push('x', 'oznake', `oznake ${Object.values(MARKERS).join(', ')} odstupaju (${total(flagsA)} → ${total(flagsB)})`, [
      ...(lostFlags.size ? [`izgubljeno: ${show(lostFlags)}`] : []),
      ...(addedFlags.size ? [`dodano: ${show(addedFlags)}`] : []),
    ])
  } else push('ok', 'oznake', `oznake: ${total(flagsA)}, multiskup identičan`)

  // riječi: blokirajuće samo pri lomljenju rečenica
  if (mode === 'lomljenje') {
    const wordsOf = (text: string) => count(text.trim().split(/\s+/).filter(Boolean).map((word) => word.toLowerCase().replace(/^[.,;:()„”]+|[.,;:()„”]+$/gu, '')))
    const lostWords = [...minus(wordsOf(textA), wordsOf(textB)).keys()].filter((word) => word.length > 3)
    if (lostWords.length) push('x', 'rijeci', `izgubljene riječi pri lomljenju: ${lostWords.length}`, [lostWords.slice(0, 15).join(', ')])
    else push('ok', 'rijeci', 'riječi: ništa sadržajno nije izgubljeno')
  }

  // rečenice
  const sentencesA = count(a.paragraphs.flatMap((paragraph) => sentences(paragraph)).map(normSentence))
  const sentencesB = count(b.paragraphs.flatMap((paragraph) => sentences(paragraph)).map(normSentence))
  const gone = minus(sentencesA, sentencesB)
  if (gone.size) {
    const candidates = [...sentencesB.keys()]
    const index = new Map<string, number[]>()
    const lengths: number[] = []
    candidates.forEach((candidate, position) => {
      const tokens = longWords(candidate)
      lengths.push(tokens.size || 1)
      for (const token of tokens) {
        const postings = index.get(token)
        if (postings) postings.push(position)
        else index.set(token, [position])
      }
    })
    const changed: Array<[string, string]> = []
    const lost: string[] = []
    const counts = new Map<string, Map<string, number>>()
    for (const [sentence, times] of gone) {
      const near = closest(sentence, candidates, index, lengths, counts)
      for (let n = 0; n < times; n += 1) {
        if (near) changed.push([sentence, near])
        else lost.push(sentence)
      }
    }
    const details = [
      ...lost.slice(0, 5).map((sentence) => `IZGUBLJENA: ${sentence.slice(0, 110)}`),
      ...(lost.length > 5 ? [`još ${lost.length - 5} izgubljenih (ispis je skraćen)`] : []),
      ...changed.slice(0, 5).map(([x, y]) => `IZMIJENJENA: - ${x.slice(0, 95)} / + ${y.slice(0, 95)}`),
    ]
    const level: RewriteLevel = mode === 'geometrija' ? (lost.length ? 'x' : '!') : 'info'
    push(level, 'recenice', `${total(gone)} rečenica nije doslovno preneseno (${total(sentencesA)} → ${total(sentencesB)}): ${changed.length} izmijenjenih, ${lost.length} izgubljenih`,
      level === 'info' ? details.slice(0, 2) : details)
  } else push('ok', 'recenice', `rečenice: svih ${total(sentencesA)} doslovno preneseno`)

  // odlomci
  if (a.paragraphs.length !== b.paragraphs.length) {
    const merging = mode === 'geometrija' && b.paragraphs.length < a.paragraphs.length
    push(merging ? 'ok' : 'x', 'odlomci', `odlomaka ${a.paragraphs.length} → ${b.paragraphs.length}${merging ? ' (spajanje je svrha zahvata)' : ': broj se promijenio'}`)
  } else push('ok', 'odlomci', `odlomaka: ${a.paragraphs.length}, nepromijenjeno`)

  // higijena: hrvatski navodnici su „ i ”
  const straight = (textB.match(/"/g) ?? []).length
  if (straight) push('!', 'navodnici', `ravni navodnici u novoj verziji: ${straight}`, ['Hrvatski su „ (U+201E) i ” (U+201D).'])

  const blocking = findings.filter((finding) => finding.level === 'x').length
  return { safe: blocking === 0, blocking, findings }
}
