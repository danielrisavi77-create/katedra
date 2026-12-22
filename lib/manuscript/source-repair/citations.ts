// Citati jedne rečenice kao dijelovi s položajem: na koji izvor upućuju, gdje im stoji stranica i kako se zamjenjuju.
// Izvor razrješava isti parser kao provjera citata (citationUsage, citationSpots, keyGroups). Oblik citata se ne ocjenjuje.
import { legalFootnoteExample } from '../../academic/legal-source'
import { familyNames } from '../../academic/source-names'
import { knownCitationKey } from '../../academic/citation-style'
import { MARKERS } from '../../academic/markers'
import { citationUsage, citedSourceOrder } from '../citation-check'
import { citationKeyTag, keyGroups, renderCitationKeys } from '../citation-keys'
import { citationSpots } from '../citation-lens'
import { MAX_FOOTNOTE_CHARS } from '../footnotes'
import type { ManuscriptSourceV1 } from '../types'
import { FOOTNOTE, maskNotes } from './sentences'
import type { RepairStyle } from './types'

export interface CitationPiece { start: number; end: number; /** Izvor s popisa; null kad ga nema ili nije jednoznačan. */ sourceId: string | null }
export interface CitationGroup { start: number; end: number; kind: 'zagrada' | 'narativni' | 'kljuc' | 'broj' | 'fusnota'; pieces: CitationPiece[] }

const TREBA = MARKERS.needsSource
const STR = MARKERS.checkPage
const TRAILING = /^\s*\[PROVJERI STR\.\]/

/** Dijelovi zagrade odvojeni točkom sa zarezom, s položajem u rečenici. */
function parts(text: string, from: number): Array<{ start: number; end: number; text: string }> {
  let at = from
  return text.split(';').map((raw) => {
    const start = at + (raw.length - raw.trimStart().length)
    at += raw.length + 1
    return { start, end: start + raw.trim().length, text: raw.trim() }
  }).filter((part) => part.text)
}

function noteSource(note: string, sources: readonly ManuscriptSourceV1[]): string | null {
  const usage = citationUsage(`Tvrdnja.^[${note.replace(/\s*\[PROVJERI STR\.\]/g, '')}]`, sources)
  return usage.cited.length === 1 && !usage.ambiguous.length && !usage.wrongYear.length ? sources[usage.cited[0]].id : null
}

export function citationGroups(sentence: string, sources: readonly ManuscriptSourceV1[]): CitationGroup[] {
  const out: CitationGroup[] = []
  for (const match of sentence.matchAll(FOOTNOTE)) {
    const start = match.index ?? 0
    // "Eszteri; Sziládi, Naslov, 2026.": točka sa zarezom dijeli i autore jednog djela, pa se prvo čita cijela bilješka.
    const whole = noteSource(match[1], sources)
    const pieces = whole ? [{ start: start + 2, end: start + 2 + match[1].length, sourceId: whole }] : parts(match[1], start + 2).map((part) => ({ start: part.start, end: part.end, sourceId: noteSource(part.text, sources) }))
    out.push({ start, end: start + match[0].length, kind: 'fusnota', pieces })
  }
  let plain = maskNotes(sentence)
  for (const group of keyGroups(plain, sources)) {
    let at = group.at + 1
    const pieces = group.raw.slice(1, -1).split(/(?<=[;,]\s*)(?=@)/).map((raw, index) => {
      const start = at + raw.search(/\S/)
      at += raw.length
      const item = group.items[index]
      return { start, end: start + raw.trim().replace(/[;,]$/, '').length, sourceId: item && item.index !== null ? sources[item.index].id : null }
    })
    out.push({ start: group.at, end: group.at + group.raw.length, kind: 'kljuc', pieces })
    plain = plain.slice(0, group.at) + '\u0001'.repeat(group.raw.length) + plain.slice(group.at + group.raw.length)
  }
  // "Klassen i sur. (2007, str. [PROVJERI STR.])": oznaka u zagradi za parser je broj iste duljine, pa citat ostaje prepoznat.
  const located = plain.replace(/(\([^()]*?)\[PROVJERI STR\.\](?=[^()]*\))/g, (raw, head: string) => `${head}${'0'.repeat(raw.length - head.length)}`)
  for (const spot of citationSpots({ text: located, notes: new Map() }, sources, { parenNumbers: true })) {
    if (spot.kind === 'fusnota' || (spot.kind === 'narativni' && spot.uncertain)) continue
    const sure = (index: number): string | null => { const ref = spot.refs[index]; return ref?.sourceId && !ref.listYear && !ref.alsoMatches.length ? ref.sourceId : null }
    if (spot.kind !== 'zagrada') { out.push({ start: spot.start, end: spot.end, kind: spot.kind, pieces: [{ start: spot.start, end: spot.end, sourceId: spot.refs.length === 1 ? sure(0) : null }] }); continue }
    const pieces = parts(located.slice(spot.start + 1, spot.end - 1), spot.start + 1).map((part) => {
      const own = spot.refs.flatMap((ref, index) => (ref.raw === part.text ? [index] : []))
      return { start: part.start, end: part.end, sourceId: own.length === 1 && spot.refs.length <= plain.slice(spot.start, spot.end).split(';').length ? sure(own[0]) : null }
    })
    out.push({ start: spot.start, end: spot.end, kind: 'zagrada', pieces })
  }
  return out.sort((a, b) => a.start - b.start)
}

export interface PageSlot { group: CitationGroup; piece: CitationPiece; /** Raspon zapisa stranice s uvodnim znakom. */ start: number; end: number; /** Upisana stranica; null za oznaku [PROVJERI STR.]. */ page: string | null; /** Oznaka stoji iza citata, ne u njemu. */ trailing: boolean }

const IN_PIECE_MARKER = /\s*[,:]?\s*(?:str\.\s*)?\[PROVJERI STR\.\]/
const IN_PIECE_PAGE = /(?:,\s*(?:str|s|pp?)\.\s*|(?<=\d{4}[a-z]?)\s*:\s*)(\d{1,5}(?:\s*[–-]\s*\d{1,5})?)/

export function pageSlots(sentence: string, sources: readonly ManuscriptSourceV1[]): PageSlot[] {
  const out: PageSlot[] = []
  for (const group of citationGroups(sentence, sources)) {
    for (const piece of group.pieces) {
      const text = sentence.slice(piece.start, piece.end)
      const marker = IN_PIECE_MARKER.exec(text)
      const page = marker ? null : IN_PIECE_PAGE.exec(text)
      const found = marker ?? page
      if (found) out.push({ group, piece, start: piece.start + found.index, end: piece.start + found.index + found[0].length, page: page ? page[1] : null, trailing: false })
    }
    const after = TRAILING.exec(sentence.slice(group.end))
    if (after && group.pieces.length === 1) out.push({ group, piece: group.pieces[0], start: group.end, end: group.end + after[0].length, page: null, trailing: true })
  }
  return out
}

/** Rečenica bez zapisa stranice na tom mjestu (oznaka ili broj). */
export const withoutPage = (sentence: string, slot: PageSlot): string => sentence.slice(0, slot.start) + sentence.slice(slot.end)

const colonStyle = (style: string): boolean => /^(?:fpzg|autor-godina|pravo-social-author)$/.test(knownCitationKey(style) ?? '')

/** Rečenica sa stranicom na mjestu oznake ili krive stranice; null kad se u taj oblik citata stranica ne može upisati. */
export function withPage(sentence: string, slot: PageSlot, page: string, style: string, sources: readonly ManuscriptSourceV1[]): string | null {
  if (!/^[\dxivlc]{1,8}$/i.test(page)) return null
  if (!slot.trailing) {
    const raw = sentence.slice(slot.start, slot.end)
    const lead = slot.page === null ? raw.slice(0, raw.length - STR.length) : raw.slice(0, raw.length - slot.page.length)
    const prefix = /str\.|(?:^|[\s,])(?:s|pp?)\.|:/.test(lead) ? lead : ', str. '
    return sentence.slice(0, slot.start) + prefix + page + sentence.slice(slot.end)
  }
  if (slot.group.kind === 'broj') return null
  const bare = withoutPage(sentence, slot)
  const existing = pageSlots(bare, sources).find((item) => !item.trailing && item.piece.start === slot.piece.start)
  if (existing) return withPage(bare, existing, page, style, sources)
  // Bez stranice u citatu: upisuje se na kraj zapisa, u bilješci ispred završne točke, u narativnom ispred zagrade.
  const tail = /[.)\s]*$/.exec(bare.slice(slot.piece.start, slot.piece.end))?.[0].length ?? 0
  const at = slot.piece.end - (slot.group.kind === 'fusnota' || slot.group.kind === 'narativni' ? tail : 0)
  return bare.slice(0, at) + (colonStyle(style) && slot.group.kind !== 'fusnota' && slot.group.kind !== 'kljuc' ? `: ${page}` : `, str. ${page}`) + bare.slice(at)
}

/** Fusnota kakvu traži uputa za pisanje: "Prezime, Prezime, Naslov, Časopis, godina" (ne zapis iz popisa literature); propis svojim oblikom. */
function noteText(source: ManuscriptSourceV1): string {
  const legal = legalFootnoteExample(source)
  if (legal) return legal.slice(2, -1).replace(/,\s*(?:čl|t)\. N$/, '')
  return [familyNames(source.authors).join(', '), source.title.trim().replace(/\.$/, ''), source.venue?.trim(), source.year?.trim()].filter(Boolean).join(', ')
}

/** Zapis citata novog izvora u stilu rada; null kad ga parser ne bi prepoznao kao taj izvor (npr. izvor bez godine). */
export function composeCitation(source: ManuscriptSourceV1, page: string | null, style: RepairStyle, sources: readonly ManuscriptSourceV1[]): string | null {
  const locator = page ? `, str. ${page}` : ''
  const tag = `${citationKeyTag(source).slice(0, -1)}${locator}]`
  const text = style.footnotes
    ? `^[${noteText(source).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim()}${locator}]`
    : style.numeric ? tag : renderCitationKeys(tag, [source], new Map(), style.key)
  if (text.length > MAX_FOOTNOTE_CHARS) return null
  const cited = citedSourceOrder(style.footnotes ? `Tvrdnja.${text}` : `Tvrdnja ${text}.`, sources)
  return cited.length === 1 && sources[cited[0]].id === source.id ? text : null
}

export interface MaskedSentence { text: string; /** Izvorni zapis pod oznakom ⟦n⟧. */ marks: string[]; groups: CitationGroup[] }
const mark = (index: number): string => `⟦${index + 1}⟧`
export const MARK = /⟦(\d{1,2})⟧/g

/** Citati (s oznakom stranice iza njih) postaju ⟦n⟧, a samostalna [TREBA IZVOR] nestaje: model ne vidi i ne dira zapis citata. */
export function maskCitations(sentence: string, sources: readonly ManuscriptSourceV1[]): MaskedSentence {
  const groups = citationGroups(sentence, sources)
  const marks: string[] = []
  let text = ''
  let last = 0
  for (const group of groups) {
    const end = group.end + (TRAILING.exec(sentence.slice(group.end))?.[0].length ?? 0)
    text += sentence.slice(last, group.start) + mark(marks.length)
    marks.push(sentence.slice(group.start, end))
    last = end
  }
  text += sentence.slice(last)
  return { text: text.split(TREBA).join('').replace(/\s+([.,;:!?])/g, '$1').replace(/ {2,}/g, ' ').trim(), marks, groups }
}

export const unmask = (text: string, marks: readonly string[]): string => text.replace(MARK, (_raw, index: string) => marks[Number(index) - 1] ?? '')

/** Citat na kraj rečenice: u tekstu ispred završne točke, fusnota iza nje. */
export function appendCitation(sentence: string, citation: string): string {
  if (citation.startsWith('^[')) return sentence + citation
  const end = /[.!?…]+[”"]?$/.exec(sentence)
  return end ? `${sentence.slice(0, end.index)} ${citation}${end[0]}` : `${sentence} ${citation}`
}
