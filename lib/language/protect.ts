// Zaštićena područja: tekst koji linter nikad ne smije mijenjati ni ocjenjivati.
// Tvrda područja: URL, DOI, ISBN, kod, citati, popis literature, engleski dijelovi.
// Meka područja: navodnici (citirani tekst izvora); samo pravila o samim navodnicima smiju u njih.

export interface Span { start: number; end: number }

const LET = 'A-Za-z\\u00C0-\\u024F'
const YEAR = '(?:1[5-9]|20)\\d{2}'

function collect(text: string, re: RegExp, out: Span[], trim?: RegExp): void {
  re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m[0].length === 0) { re.lastIndex++; continue }
    let end = m.index + m[0].length
    if (trim) while (end > m.index + 1 && trim.test(text[end - 1])) end--
    out.push({ start: m.index, end })
  }
}

export function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start || a.end - b.end)
  const out: Span[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end)
    else out.push({ start: s.start, end: s.end })
  }
  return out
}

export function overlaps(spans: readonly Span[], start: number, end: number): boolean {
  for (const s of spans) {
    if (s.start >= end) break
    if (s.end > start && s.start < end) return true
  }
  return false
}

const ENGLISH_WORDS = new Set(['the', 'of', 'and', 'is', 'are', 'that', 'this', 'with', 'for', 'in', 'to', 'was', 'were', 'by', 'on', 'as', 'from', 'which', 'between', 'their', 'has', 'have', 'be', 'it', 'an'])
const SUMMARY_HEADING = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\d+\.?[ \t]+)?(?:Summary|Abstract|English summary)[ \t]*:?[ \t]*$/i
const BIBLIO_HEADING = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\d+\.?[ \t]+)?(?:Literatura|Popis (?:citirane )?literature|Bibliografija|Reference|References|Literatura i izvori|Izvori i literatura)[ \t]*:?[ \t]*$/i
const MD_HEADING = /^#{1,6}[ \t]+\S/

function lines(text: string): Array<{ start: number; end: number; text: string }> {
  const out: Array<{ start: number; end: number; text: string }> = []
  let pos = 0
  for (const line of text.split('\n')) {
    out.push({ start: pos, end: pos + line.length, text: line })
    pos += line.length + 1
  }
  return out
}

/** Funkcijske riječi stranih jezika studija (bez hrvatskih homografa): odlomak koji ih nosi nije hrvatski tekst. */
const FOREIGN_WORDS: ReadonlyArray<ReadonlySet<string>> = [
  ENGLISH_WORDS,
  new Set(['le', 'la', 'les', 'des', 'du', 'de', 'et', 'est', 'sont', 'que', 'qui', 'pour', 'dans', 'par', 'sur', 'au', 'aux', 'une', 'un', 'ce', 'ces', 'avec', 'plus', 'cette', 'leur', 'ses']),
  new Set(['der', 'die', 'das', 'und', 'ist', 'sind', 'nicht', 'mit', 'von', 'den', 'dem', 'ein', 'eine', 'für', 'auf', 'zu', 'im', 'es', 'sich', 'auch', 'wird']),
  new Set(['il', 'lo', 'gli', 'che', 'di', 'del', 'della', 'dei', 'delle', 'per', 'con', 'una', 'sono', 'nel', 'nella', 'questo', 'questa', 'come', 'anche']),
  new Set(['el', 'los', 'las', 'del', 'que', 'por', 'con', 'una', 'para', 'es', 'son', 'este', 'esta', 'como', 'más', 'pero', 'sus']),
]

/** Odlomak je na stranom jeziku (engleski, francuski, njemački, talijanski, španjolski) ako ima dovoljno riječi, nema hrvatskih dijakritika i velik udio funkcijskih riječi tog jezika. */
function isForeignParagraph(par: string): boolean {
  if (/[čćžšđČĆŽŠĐ]/.test(par)) return false
  const words = par.toLowerCase().match(new RegExp(`[${LET}']+`, 'g')) ?? []
  if (words.length < 8) return false
  return FOREIGN_WORDS.some((set) => words.filter((w) => set.has(w)).length / words.length >= 0.25)
}

export function findHardSpans(text: string): Span[] {
  const spans: Span[] = []
  // kod: ograđeni blokovi (i nezatvoreni do kraja), pa jednoredni
  const fence = /```[\s\S]*?(?:```|$)/g
  collect(text, fence, spans)
  collect(text, /`[^`\n]+`/g, spans)
  collect(text, /\bhttps?:\/\/[^\s<>"„“”]+/gi, spans, /[.,;:!?)\]]/)
  collect(text, /\bwww\.[^\s<>"„“”]+/gi, spans, /[.,;:!?)\]]/)
  collect(text, /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, spans, /[.,;:]/)
  collect(text, /\b(?:doi:\s*)?10\.\d{4,9}\/[^\s<>"„“”]+/gi, spans, /[.,;:!?)\]]/)
  collect(text, /\bIS[BS]N(?:-1[03])?:?\s*[\dX][\dX -]{6,16}/gi, spans)

  // citati u obliku (Autor, 2019), (Autor 2019: 45), (2019: 12), (Autor i Autor, 2019a; Drugi, 2020)
  const authorYear = new RegExp(`\\([^()\\n]*?[${LET}.,]\\s*${YEAR}[a-z]?(?![\\d.]|\\s+godin)[^()\\n]*\\)`, 'g')
  collect(text, authorYear, spans)
  collect(text, new RegExp(`\\(${YEAR}[a-z]?(?![\\d.]|\\s+godin)[^()\\n]*\\)`, 'g'), spans)
  // ključ izvora u brojčanom stilu: [@horvat2020-a1b2c; @kovac2021-d3e4f] (lib/manuscript/citation-keys)
  collect(text, /\[@[a-z0-9-](?:[^[\]\n]|\[PROVJERI STR\.\])*\]/gi, spans)
  // vancouver (12), (12, 15), (12–15) i [1], [1, 2], [1–3]
  collect(text, /\(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\)/g, spans)
  collect(text, /\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g, spans)
  collect(text, new RegExp(`\\[[^\\[\\]\\n]*[${LET}.,]\\s*${YEAR}[a-z]?(?![\\d.])[^\\[\\]\\n]*\\]`, 'g'), spans)

  // popis literature i engleski sažetak
  const ls = lines(text)
  let biblioFrom = -1
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]
    if (biblioFrom < 0 && BIBLIO_HEADING.test(l.text)) { biblioFrom = l.start; continue }
    if (SUMMARY_HEADING.test(l.text)) {
      let endPos = text.length
      for (let j = i + 1; j < ls.length; j++) {
        if (MD_HEADING.test(ls[j].text)) { endPos = ls[j].start; break }
      }
      spans.push({ start: l.start, end: endPos })
    }
  }
  if (biblioFrom >= 0) spans.push({ start: biblioFrom, end: text.length })
  // engleski odlomci
  let parStart = 0
  const parRe = /\n[ \t]*\n/g
  let pm: RegExpExecArray | null
  const bounds: Array<[number, number]> = []
  while ((pm = parRe.exec(text))) { bounds.push([parStart, pm.index]); parStart = pm.index + pm[0].length }
  bounds.push([parStart, text.length])
  for (const [s, e] of bounds) if (isForeignParagraph(text.slice(s, e))) spans.push({ start: s, end: e })
  return mergeSpans(spans)
}

export interface QuoteAnalysis {
  /** Svi citirani odlomci (s graničnicima); tekst unutar njih se ne dira. */
  soft: Span[]
  /** Pojedinačni parovi koje treba prepisati ili označiti. */
  pairs: QuotePair[]
}

export interface QuotePair {
  kind: 'ravni' | 'engleski' | 'ugnijezden' | 'neparan'
  start: number
  end: number
  /** Sadržaj bez graničnika (nepromijenjen u popravku). */
  inner: string
}

/** Jedan prolaz kroz odlomke: niski „…“, engleski “…”, francuski »…« i ravni "…". Graničnici u tvrdim područjima se ignoriraju. */
export function analyzeQuotes(text: string, hard: readonly Span[]): QuoteAnalysis {
  const soft: Span[] = []
  const pairs: QuotePair[] = []
  const parRe = /\n[ \t]*\n/g
  const bounds: Array<[number, number]> = []
  let from = 0
  let pm: RegExpExecArray | null
  while ((pm = parRe.exec(text))) { bounds.push([from, pm.index]); from = pm.index + pm[0].length }
  bounds.push([from, text.length])

  for (const [ps, pe] of bounds) {
    const stack: Array<{ kind: 'low' | 'en' | 'fr'; at: number }> = []
    const straight: number[] = []
    let sawCurly = false
    for (let i = ps; i < pe; i++) {
      const ch = text[i]
      if ((ch === '"' || ch === '„' || ch === '“' || ch === '”' || ch === '»' || ch === '«') && overlaps(hard, i, i + 1)) continue
      if (ch === '„') { stack.push({ kind: 'low', at: i }); sawCurly = true }
      else if (ch === '»') { stack.push({ kind: 'fr', at: i }); sawCurly = true }
      else if (ch === '«') {
        const top = stack[stack.length - 1]
        if (top?.kind === 'fr') { stack.pop(); if (stack.length === 0) soft.push({ start: top.at, end: i + 1 }) }
      } else if (ch === '“') {
        const top = stack[stack.length - 1]
        if (top?.kind === 'low') { stack.pop(); if (stack.length === 0) soft.push({ start: top.at, end: i + 1 }) }
        else { stack.push({ kind: 'en', at: i }); sawCurly = true }
      } else if (ch === '”') {
        const top = stack[stack.length - 1]
        if (top?.kind === 'low') { stack.pop(); if (stack.length === 0) soft.push({ start: top.at, end: i + 1 }) }
        else if (top?.kind === 'en') {
          stack.pop()
          pairs.push({ kind: 'engleski', start: top.at, end: i + 1, inner: text.slice(top.at + 1, i) })
          if (stack.length === 0) soft.push({ start: top.at, end: i + 1 })
        }
      } else if (ch === '"') straight.push(i)
    }
    // ravni navodnici: kad odlomak već ima zakrivljene, par je unutarnji i samo se označava
    const nestedMode = sawCurly
    for (let k = 0; k + 1 < straight.length; k += 2) {
      const a = straight[k]
      const b = straight[k + 1]
      const inner = text.slice(a + 1, b)
      soft.push({ start: a, end: b + 1 })
      if (!inner.trim()) continue
      pairs.push({ kind: nestedMode ? 'ugnijezden' : /^\s|\s$/.test(inner) ? 'neparan' : 'ravni', start: a, end: b + 1, inner })
    }
    if (straight.length % 2 === 1) {
      const last = straight[straight.length - 1]
      pairs.push({ kind: 'neparan', start: last, end: last + 1, inner: '' })
    }
  }
  // unutarnji jednostruki navodnici '…' unutar bilo kojeg citata
  for (const s of mergeSpans(soft)) {
    const body = text.slice(s.start + 1, s.end - 1)
    const re = new RegExp(`(?<![${LET}\\d])'[^'\\n]+'(?![${LET}\\d])`, 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(body))) {
      const st = s.start + 1 + m.index
      pairs.push({ kind: 'ugnijezden', start: st, end: st + m[0].length, inner: m[0].slice(1, -1) })
    }
  }
  return { soft: mergeSpans(soft), pairs }
}
