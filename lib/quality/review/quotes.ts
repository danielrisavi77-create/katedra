// Doslovni navodi prema tekstu izvora koji je već na uređaju. Navod se najprije traži riječ po riječ; tek kad ga nema, najbliži odlomak
// daje lib/evidence/verify. Izvor bez teksta ili na drugom jeziku ne može se provjeriti i to se kaže, nikad kao nalaz.
import { withPrintedPages } from '../../evidence/page-labels'
import { foldDiacritics, normalizeText, tokenize } from '../../evidence/text'
import type { EvidencePassage, EvidenceSourceRecord } from '../../evidence/types'
import { verifyQuoteAgainstEvidence } from '../../evidence/verify'
import { ATOM, citationSpots, usesAuthorYear, type CitationSpot } from '../../manuscript/citation-lens'
import { pageText } from '../../manuscript/citation-lens-passages'
import { footnoteText, isFootnote } from '../../manuscript/footnotes'
import type { ManuscriptSourceV1, TiptapNode } from '../../manuscript/types'
import { QUOTED } from '../overlap/overlap'
import { sentences } from '../style/text'
import { placeOf, type TextBlock } from './blocks'
import { clip } from './text'
import type { TextIssue } from './text-checks'

/** Kraći izraz pod navodnicima je pojam ili naslov, ne navod. */
const MIN_WORDS = 5
const MIN_FRAGMENT_WORDS = 4
const MIN_LETTERS = 15
/** Odlomci koji idu u leksičku usporedbu, po broju zajedničkih riječi. */
const CANDIDATES = 8
const OMISSION = /\[[^\]]*\]|\(\s*(?:\.{3}|…)\s*\)|\.{3}|…/g
const TITLE_BEFORE = /(?:članku|knjizi|radu|studiji|poglavlju|priručniku|zborniku|naslov\p{L}*|naziv\p{L}*|zakon\p{L}*|pravilnik\p{L}*)\s*$/iu
const NEW_SENTENCE = /[.!?]["”“»«]?\s+[\p{Lu}„"“»]/u

const letters = (text: string): string => foldDiacritics(normalizeText(text)).replace(/[^a-z0-9]/g, '')
const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? []

const CROATIAN = new Set(['je', 'su', 'se', 'koji', 'koja', 'koje', 'kao', 'ili', 'nije', 'sto', 'takoder', 'iz', 'od', 'kako', 'bi', 'u', 'na', 'za'])
const CROATIAN_ONLY = new Set(['koji', 'koja', 'koje', 'kao', 'ili', 'nije', 'takoder', 'iz', 'prema', 'kako', 'izmedu', 'samo'])
const croatianQuote = (text: string): boolean => /[čćšžđ]/i.test(text) || wordsOf(text).some((word) => CROATIAN.has(foldDiacritics(word)))
function croatianSource(passages: readonly EvidencePassage[]): boolean {
  const sample = wordsOf(passages.map((passage) => passage.text).join(' ').slice(0, 40_000))
  return sample.filter((word) => CROATIAN_ONLY.has(foldDiacritics(word))).length > sample.length * 0.01
}

interface SourceText { passages: EvidencePassage[]; text: string; starts: number[]; croatian: boolean; tokens?: Array<Set<string>> }

function readSource(record: EvidenceSourceRecord): SourceText | null {
  const passages = withPrintedPages(record).passages.filter((passage) => passage.text.trim())
  if (!passages.length) return null
  const starts: number[] = []
  let text = ''
  for (const passage of passages) { starts.push(text.length); text += letters(passage.text) }
  return { passages, text, starts, croatian: croatianSource(passages) }
}

/** Prijelom stranice: zaglavlje i broj stranice stoje između dva dijela istog navoda. */
const BREAK_PASSAGES = 4

function stands(fragment: string, source: SourceText): boolean {
  if (source.text.includes(letters(fragment))) return true
  const parts = wordsOf(fragment).map(letters)
  for (let cut = 1; cut < parts.length; cut += 1) {
    const [head, tail] = [parts.slice(0, cut).join(''), parts.slice(cut).join('')]
    for (let at = 1; at < source.starts.length; at += 1) {
      if (!source.text.endsWith(head, source.starts[at])) continue
      if (source.starts.slice(at, at + BREAK_PASSAGES).some((start) => source.text.startsWith(tail, start))) return true
    }
  }
  return false
}

function nearest(fragment: string, source: SourceText) {
  const wanted = new Set(tokenize(fragment))
  source.tokens ??= source.passages.map((passage) => new Set(tokenize(passage.text)))
  const tokens = source.tokens
  const close = source.passages
    .map((passage, at) => ({ passage, shared: [...wanted].filter((token) => tokens[at].has(token)).length }))
    .sort((a, b) => b.shared - a.shared).slice(0, CANDIDATES).map(({ passage }) => passage)
  const result = verifyQuoteAgainstEvidence(`„${fragment.replace(/[„“”"»«]/g, '')}”`, source.passages[0].sourceId, close)
  if (result.verdict !== 'supports' || !result.passage) return null
  const shared = (text: string) => new Set(tokenize(text).filter((token) => wanted.has(token))).size
  const text = sentences(result.passage.text).sort((a, b) => shared(b) - shared(a))[0] ?? result.passage.text
  return { score: result.score, page: pageText(result.passage), text: clip(text, 260) }
}

interface Paragraph { text: string; notes: Map<number, string>; quote: boolean }

/** Odlomci bloka kao tekst s jednim znakom na mjestu fusnote (isti oblik kao ploča citata). */
function paragraphs(node: TiptapNode, quote = false): Paragraph[] {
  const children = node.content ?? []
  if (!children.some((child) => typeof child.text === 'string' || isFootnote(child))) return children.flatMap((child) => paragraphs(child, quote || node.type === 'blockquote'))
  const notes = new Map<number, string>()
  let text = ''
  for (const child of children) {
    if (typeof child.text === 'string') { text += child.text; continue }
    if (isFootnote(child)) notes.set(text.length, footnoteText(child))
    text += ATOM
  }
  return [{ text, notes, quote }]
}

interface Quote { text: string; start: number; end: number }

function quotesIn(paragraph: Paragraph, spots: readonly CitationSpot[]): Quote[] {
  if (paragraph.quote) {
    const end = spots.length ? spots[0].start : paragraph.text.length
    return end > 0 ? [{ text: paragraph.text.slice(0, end), start: 0, end }] : []
  }
  return [...paragraph.text.matchAll(QUOTED)].map((match) => ({ text: match.slice(1).find((value) => value !== undefined) ?? '', start: match.index, end: match.index + match[0].length }))
}

/** Citat uz navod: prvi iza njega ili, u istoj rečenici, ime ispred njega ("Horvat (2020) piše: „...”"). */
function citationOf(quote: Quote, paragraph: Paragraph, spots: readonly CitationSpot[]): CitationSpot[] {
  const after = spots.find((spot) => spot.start >= quote.end)
  const before = spots.filter((spot) => spot.end <= quote.start).at(-1)
  return [
    ...(after && !NEW_SENTENCE.test(paragraph.text.slice(quote.end, after.start)) ? [after] : []),
    ...(before && before.kind !== 'fusnota' && !NEW_SENTENCE.test(paragraph.text.slice(before.end, quote.start)) ? [before] : []),
  ]
}

export interface QuoteReport {
  issues: TextIssue[]
  /** Barem jedan navod uspoređen je s tekstom izvora. */
  checked: boolean
  /** Navodi koje nije bilo moguće usporediti i zašto; prazno kad ih nema. */
  notes: string[]
}

export function checkQuotes(blocks: readonly TextBlock[], sources: readonly ManuscriptSourceV1[], records: readonly EvidenceSourceRecord[]): QuoteReport {
  const byId = new Map(records.map((record) => [record.sourceId, record]))
  const cache = new Map<string, SourceText | null>()
  const textOf = (id: string): SourceText | null => {
    if (!cache.has(id)) { const record = byId.get(id); cache.set(id, record ? readSource(record) : null) }
    return cache.get(id) ?? null
  }
  const title = (id: string) => sources.find((source) => source.id === id)?.title ?? id
  const titles = sources.map((source) => letters(source.title)).filter(Boolean)
  const missing = new Set<string>()
  const foreign = new Set<string>()
  let unlisted = false
  let checked = false
  const issues: TextIssue[] = []
  const body = blocks.filter((block) => block.role !== 'literatura' && block.role !== 'prilozi')
  const parenNumbers = !usesAuthorYear(body.map((block) => block.text))
  for (const block of body) {
    if (block.node.type !== 'blockquote' && !/[„“”"»«]/.test(block.text)) continue
    for (const paragraph of paragraphs(block.node)) {
      // Citati se traže tek kad u odlomku ima što usporediti: razrješavanje fusnota je najskuplji dio pregleda.
      if (!paragraph.quote && !quotesIn(paragraph, []).some((quote) => wordsOf(quote.text).length >= MIN_WORDS)) continue
      const spots = citationSpots(paragraph, sources, { parenNumbers }).filter((spot) => !spot.uncertain)
      if (!spots.length) continue
      for (const quote of quotesIn(paragraph, spots)) {
        const fragments = quote.text.split(OMISSION).map((part) => part.replaceAll(ATOM, ' ').trim()).filter((part) => wordsOf(part).length >= MIN_FRAGMENT_WORDS && letters(part).length >= MIN_LETTERS)
        if (wordsOf(quote.text).length < MIN_WORDS || !fragments.length || TITLE_BEFORE.test(paragraph.text.slice(0, quote.start))) continue
        const whole = letters(quote.text)
        if (titles.some((item) => item.includes(whole))) continue
        const refs = citationOf(quote, paragraph, spots).flatMap((spot) => spot.refs)
        if (!refs.length) continue
        const ids = [...new Set(refs.flatMap((ref) => (ref.sourceId ? [ref.sourceId, ...ref.alsoMatches] : [])))]
        const texts = ids.flatMap((id) => textOf(id) ?? [])
        const absent = fragments.filter((fragment) => !texts.some((source) => stands(fragment, source)))
        if (texts.length && !absent.length) { checked = true; continue }
        if (refs.some((ref) => !ref.sourceId)) { unlisted = true; continue }
        const without = ids.filter((id) => !textOf(id))
        if (without.length) { without.forEach((id) => missing.add(id)); continue }
        const other = croatianQuote(quote.text) ? ids.filter((id) => !textOf(id)?.croatian) : []
        if (other.length) { other.forEach((id) => foreign.add(id)); continue }
        checked = true
        const close = texts.flatMap((source) => nearest(absent[0], source) ?? []).sort((a, b) => b.score - a.score)[0]
        const shown = paragraph.text.slice(quote.start, quote.end).replaceAll(ATOM, '').replace(/\s+/g, ' ').replace(/^[„“”"»«]|[„“”"»«]$/g, '').trim()
        const place = [placeOf(block, clip(shown), shown)]
        issues.push(close
          ? { priority: 'srednji', code: 'navod:razlika', question: 'Je li navod prepisan riječ po riječ?', advice: `U izvoru „${clip(title(ids[0]), 90)}” najbliže mjesto glasi drukčije (${close.page.toLocaleLowerCase('hr')}): „${close.text}”. Usporedi ih; ako si prepričao, makni navodnike.`, places: place }
          : { priority: 'srednji', code: 'navod:nije-naden', question: 'Stoji li ovaj navod u izvoru?', advice: `Taj niz riječi nije nađen u tekstu izvora „${clip(title(ids[0]), 90)}” na ovom uređaju. Otvori izvor i provjeri navod.`, places: place })
      }
    }
  }
  const list = (ids: ReadonlySet<string>) => [...ids].map((id) => `„${clip(title(id), 90)}”`).join(', ')
  const notes = [
    ...(missing.size ? [`Navodi iz ovih izvora ne mogu se provjeriti jer njihova teksta nema na ovom uređaju: ${list(missing)}.`] : []),
    ...(foreign.size ? [`Navodi iz ovih izvora ne mogu se provjeriti jer je izvor na drugom jeziku, a navod na hrvatskom: ${list(foreign)}.`] : []),
    ...(unlisted ? ['Dio navoda upućuje na izvor kojeg nema među izvorima uz rad, pa nije uspoređen.'] : []),
  ]
  return { issues, checked, notes }
}
