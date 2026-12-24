// Rečenice poglavlja s položajem u izvornom tekstu: popravak mijenja točno jednu rečenicu, a sve ostalo ostaje znak po znak.
import { isStructuralLine, NATPIS } from '../../quality/style/text'
import { foldName } from '../../academic/name-fold'
import { splitSentences } from '../citation-check'

export interface SentenceSpan { start: number; end: number; text: string }

/** Fusnota ^[...] u tekstu; u masci zauzima isti broj znakova, pa pomaci ostaju isti. */
export const FOOTNOTE = /\^\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]/g
const NOTE = '\u0001'
export const maskNotes = (text: string): string => text.replace(FOOTNOTE, (raw) => NOTE.repeat(raw.length))

/** Kraj rečenice iza fusnote ili oznake: "tvrdnja.^[bilješka] [PROVJERI STR.] Sljedeća". */
const AFTER_NOTE = /(?<=[.!?…]["”)]?\u0001+(?:\s*\[(?:TREBA IZVOR|PROVJERI [^\]]*)\])*)\s+(?=[\p{Lu}„"“(])/u
const LEADING_MARKER = /^(?:\[(?:TREBA IZVOR|PROVJERI [^\]]*)\]\s*)+/

/** Redak koji nije rečenica proznog odlomka: naslov, natpis prikaza, tablica, popis. */
const notProse = (line: string): boolean => isStructuralLine(line.trim()) || NATPIS.test(line) || /^\s*(?:Izvor|Napomena)\s*:/.test(line) || !/[.!?…][”"')\]\u0001\s]*$/u.test(line) || (/^\s*\d+(?:\.\d+)*\.?\s+\p{Lu}/u.test(line) && line.trim().length < 80)

export function sentenceSpans(text: string): SentenceSpan[] {
  const masked = maskNotes(text)
  const out: SentenceSpan[] = []
  let lineStart = 0
  for (const line of masked.split('\n')) {
    const own: SentenceSpan[] = []
    if (line.trim() && !notProse(line)) {
      let at = 0
      for (const piece of splitSentences(line).flatMap((sentence) => sentence.split(AFTER_NOTE))) {
        const start = line.indexOf(piece, at)
        // Dvostruki razmaci: položaj nije pouzdan, pa se ostatak retka ne popravlja.
        if (start < 0) break
        at = start + piece.length
        // Oznaka iza točke ("tvrdnja. [TREBA IZVOR] Sljedeća") pripada rečenici ispred nje.
        const lead = own.length ? LEADING_MARKER.exec(piece)?.[0] ?? '' : ''
        if (lead) own[own.length - 1].end = start + lead.trimEnd().length
        if (piece.length > lead.length) own.push({ start: start + lead.length, end: at, text: '' })
      }
    }
    for (const span of own) out.push({ start: lineStart + span.start, end: lineStart + span.end, text: text.slice(lineStart + span.start, lineStart + span.end) })
    lineStart += line.length + 1
  }
  return out
}

export const normalized = (text: string): string => foldName(text).replace(/\s+/g, ' ').replace(/…$/, '').trim()

/** Rečenica na koju se nalaz odnosi; null kad je nema ili kad citat nalaza odgovara više njih. */
export function spanForQuote(spans: readonly SentenceSpan[], quote: string): SentenceSpan | null {
  const wanted = normalized(quote)
  if (wanted.length < 8) return null
  const exact = spans.filter((span) => normalized(span.text) === wanted)
  const hits = exact.length ? exact : spans.filter((span) => normalized(span.text).includes(wanted))
  return hits.length === 1 ? hits[0] : null
}

/** Zamjena jedne rečenice koja u tekstu stoji točno jednom; null kad to nije slučaj. */
export function replaceSentence(text: string, before: string, after: string): string | null {
  const hits = sentenceSpans(text).filter((span) => span.text === before)
  if (hits.length !== 1) return null
  const [{ start, end }] = hits
  if (after) return text.slice(0, start) + after + text.slice(end)
  // Uklanjanje: s jednim razmakom prema susjedu; jedina rečenica odlomka se ne uklanja (nestao bi odlomak).
  if (text[end] === ' ') return text.slice(0, start) + text.slice(end + 1)
  if (text[start - 1] === ' ') return text.slice(0, start - 1) + text.slice(end)
  return null
}

/** Sljedeća rečenica istog odlomka; upućuje li ona na uklonjenu ("Takav nalaz ..."), uklanjanje bi je ostavilo bez smisla. */
export const REFERS_BACK = /^(?:t(?:o|a|aj|i|e|akv|ak|im|ime|og|oj|u)\p{L}{0,3}|ov(?:o|a|aj|e|i|im|ime|og|akv)\p{L}{0,3}|on[aeoi]?|njihov|njegov|njezin|međutim|stoga|zato|zbog toga|osim toga|pritom|pri tome|pri tom|no|ali|ipak|naime|dakle|isto|slično|suprotno|nasuprot|drugim)(?!\p{L})|^(?:takv|njihov|njegov|njezin)\p{L}+/iu
export function nextRefersBack(text: string, sentence: string): boolean {
  const spans = sentenceSpans(text)
  const index = spans.findIndex((span) => span.text === sentence)
  const next = spans[index + 1]
  return index >= 0 && Boolean(next) && !text.slice(spans[index].end, next.start).includes('\n') && REFERS_BACK.test(next.text)
}
