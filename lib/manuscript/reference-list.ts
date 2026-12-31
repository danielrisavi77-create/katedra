// Popis literature rada sadrži točno citirana djela (FPZG i hrvatski fakulteti): izvor koji tekst ne citira ostaje u
// Literaturi projekta (knjižnici izvora), ali ne ulazi u popis literature rada, a citat bez izvora na popisu se prijavljuje.
// Veza citata s izvorom je isti parser kao u provjeri citata (citationUsage), uključujući pravne izvore (UEU, 2016: čl. 24).
// Čisto: ne mijenja tekst, ne zove model i ne tvrdi ništa o obliku zapisa (to je posao Lekte).

import { assembleBody } from './autopilot'
import { citationUsage } from './citation-check'
import { keyOrder, numbersFrom, numericFamily, parenthesizedNumbers, renderCitationKeys, squareNumbers } from './citation-keys'
import { countDocumentWords, documentText } from './model'
import { referenceSegments, referenceText, type ReferenceFormatOptions } from './reference-format'
import { authorsToCheck, firstAuthorLabel, normalizeAuthorList } from '../academic/author-names'
import { sectionRole } from '../academic/section-roles'
import type { ManuscriptSourceV1, ManuscriptV1, TiptapNode } from './types'

export interface CitedReferenceList {
  /** Izvori koje tekst citira, u redoslijedu knjižnice. */
  entries: ManuscriptSourceV1[]
  /** Izvori iz knjižnice koje tekst nikad ne citira: ne idu u popis literature rada. */
  omitted: ManuscriptSourceV1[]
  /** Citati u tekstu bez izvora na popisu (npr. "(Laursen, 2016)"). */
  missing: string[]
  /** Djela istih autora i iste godine koja tekst ne razlikuje: u popisu su sva. */
  ambiguous: ManuscriptSourceV1[][]
  /** Popis je prorijeđen. Lažno kad tekst citira brojevima: redoslijed popisa tada nosi značenje, pa ostaje cijeli. */
  filtered: boolean
  /** Popis je numeriran: redni broj stavke je broj koji čitatelj vidi u tekstu. */
  numbered: boolean
  /** Rukopis pisan golim brojevima: poredak je knjižnice i nije potvrđen, brojevi se ne mijenjaju. */
  legacyNumbers: boolean
}

/** Jedinica popisa literature po citatnom stilu (zadano autor-godina po FPZG-u): pravni izvor punim nazivom i glasilom. */
export function referenceEntryText(source: ManuscriptSourceV1, options: ReferenceFormatOptions = {}): string {
  return referenceText(source, options)
}

/** Redni broj ispred stavke numeriranog popisa: "[3] " u IEEE-u, inače "3. ". */
export const referenceNumber = (position: number, style: string | null | undefined): string => (numericFamily(style) === 'ieee' ? `[${position}] ` : `${position}. `)

/** Popis literature za tekst rada; `style` je stil rada (manuscriptCitationStyle, format.citation), o njemu ovisi poredak. */
export function citedReferenceList(text: string, sources: readonly ManuscriptSourceV1[], style?: string | null): CitedReferenceList {
  let usage = citationUsage(text, sources)
  // Stil autor-godina: broj u uglatoj zagradi nije citat ni kad ga je parser tako pročitao. Prije je jedan interval pouzdanosti cijeli
  // popis po APA-i pretvorio u numeriran, neabecedan i s necitiranim djelima (test engina 2026-12-22, psihologija).
  // Tekst s ključevima: goli broj je stari citat samo u obliku stila rada. U IEEE radu "(3)" je nabrajanje, jednadžba ili vrijednost,
  // u Vancouveru "[3]" nije citat. Prije je jedna takva zagrada vratila cijelu knjižnicu, s necitiranim djelima (strojarstvo, out13).
  if (usage.numeric && usage.keyed && numericFamily(style)) {
    const foreign = numericFamily(style) === 'ieee' ? parenthesizedNumbers(text) : squareNumbers(text)
    if (foreign.length) usage = citationUsage(foreign.reduceRight((out, item) => out.slice(0, item.at) + ' '.repeat(item.raw.length) + out.slice(item.at + item.raw.length), text), sources)
  }
  if (usage.numeric && style && !numericFamily(style) && usage.recognized.length > 0) usage = citationUsage(text.replace(/\[[\d\s,.;–-]+\]/g, ' '), sources)
  // Goli brojevi: [3] je treći izvor knjižnice (tako ga čita i provjera). Popis zadržava taj poredak i ne prorjeđuje se.
  if (usage.numeric) return { entries: [...sources], omitted: [], missing: usage.unmatched, ambiguous: [], filtered: false, numbered: true, legacyNumbers: true }
  const cited = new Set(usage.cited)
  if (usage.keyed && numericFamily(style)) {
    // Redom prvog pojavljivanja; citat bez ključa (autor i godina u rečenici) ide iza numeriranih.
    const order = keyOrder(text, sources)
    const rest = usage.cited.filter((index) => !order.includes(index))
    return {
      entries: [...order, ...rest].map((index) => sources[index]),
      omitted: sources.filter((_, index) => !cited.has(index)),
      missing: usage.unmatched, ambiguous: [], filtered: true, numbered: true, legacyNumbers: false,
    }
  }
  return {
    // Autor-godina: popis abecedno po prvom autoru (naslov kad autora nema), hrvatskom abecedom. Prije je isao redom
    // knjiznice, pa je Lekta javljala "Redoslijed prepoznatih autora nije potpuno abecedan" (test engina 2026-12-20).
    entries: sources.filter((_, index) => cited.has(index)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'hr', { sensitivity: 'base' })),
    omitted: sources.filter((_, index) => !cited.has(index)),
    missing: usage.unmatched,
    ambiguous: usage.ambiguous.map((group) => group.map((index) => sources[index])),
    filtered: true,
    numbered: false,
    legacyNumbers: false,
  }
}

function sortKey(source: ManuscriptSourceV1): string {
  const author = firstAuthorLabel(normalizeAuthorList(source.authors))
  return `${author || source.title || ''} ${source.year ?? ''}`.trim()
}

/** Tekst rada bez sažetka, literature i priloga: ono što citira izvore. */
export function manuscriptBodyText(manuscript: Pick<ManuscriptV1, 'sections'>, proposed: Record<string, string> = {}): string {
  return assembleBody(manuscript, proposed).map((part) => part.text).join('\n\n')
}

function sourceName(source: ManuscriptSourceV1): string {
  const author = firstAuthorLabel(source.authors)
  return [author, source.year].filter(Boolean).join(' ') || source.title
}

/** Rečenice napomene iz registra koje traže provjeru; atribucija registra i poveznica ne idu u napomenu. */
const registryDoubt = (notes: string | undefined): string => (notes ?? '').replace(/^Izvor metapodataka:.*?https?:\S+\s*/, '').split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter((part) => /provjeri/i.test(part)).join(' ')

/** Kratka napomena studentu: što je ostalo izvan popisa literature rada i koji citati nemaju izvor. Prazno kad nema što reći. */
/** Opisuju otvoreno mjesto i ne daju nalog: izvore popravlja Katedra (finding-note.ts), a student vidi što je ostalo. */
export function referenceNotes(list: CitedReferenceList): string[] {
  const notes: string[] = []
  if (list.legacyNumbers) {
    notes.push('Tekst citira brojevima koje je upisao pisac ili student. Katedra ih ne mijenja: popis ide redom Literature projekta, a nije potvrđeno da svaki broj u tekstu odgovara svojem mjestu na popisu. Poglavlja napisana ponovno dobivaju ključ izvora, pa se brojevi tada dodjeljuju sami.')
    const count = list.entries.length
    notes.push(`Popis zadržava sve izvore (${count}), i necitirane, jer bi brisanje pomaknulo brojeve.`)
  }
  if (list.omitted.length) {
    const names = list.omitted.map(sourceName).join('; ')
    notes.push(`Izvan popisa literature rada ostalo je ${list.omitted.length} ${list.omitted.length === 1 ? 'izvor koji tekst ne citira' : 'izvora koje tekst ne citira'} (${names}). Ostaju u Literaturi projekta.`)
  }
  if (list.missing.length) {
    notes.push(`Citat bez izvora na popisu: ${list.missing.join('; ')}. Mjesto je otvoreno: citat ostaje u tekstu, a među izvorima rada nema zapisa na koji upućuje.`)
  }
  for (const group of list.ambiguous) {
    notes.push(`Tekst citira ${sourceName(group[0])}, a popis ima ${group.length} djela istih autora iz te godine (${group.map((source) => source.title).join('; ')}). Iz teksta se ne vidi na koje se djelo citat odnosi; u popisu su zato sva, bez slova uz godinu (${group[0].year}a, ${group[0].year}b).`)
  }
  const authors = list.entries.flatMap((source) => authorsToCheck(source.authors))
  const incomplete = list.entries.filter((source) => /^(?:article|chapter|conference)$/.test(source.type ?? '') && !source.venue?.trim())
  if (incomplete.length) notes.push(`Zapis bez časopisa ili knjige u kojoj je rad objavljen: ${incomplete.map((source) => `${sourceName(source)} (${source.title})`).join('; ')}. Podatak nije nađen u registru; stoji na prvoj stranici rada.`)
  // Napomene registra (urednici umjesto autora, različite godine) dosad je student vidio samo u Literaturi projekta.
  const doubtful = list.entries.flatMap((source) => { const note = registryDoubt(source.notes); return note ? [`${sourceName(source)}: ${note}`] : [] })
  if (doubtful.length) notes.push(`Zapis u popisu literature treba provjeriti. ${doubtful.join(' ')}`)
  if (authors.length) notes.push(`Zapis autora možda nije točan, pa ime u popisu može odstupati od izvora: ${authors.join('; ')}.`)
  return notes
}

/** Tekst svih dijelova koji nose citate, redom čitanja: tijelo rada, pa sažeci i prilozi (oni ne određuju prvi broj). */
function citingText(manuscript: Pick<ManuscriptV1, 'sections'>): string {
  const outside = manuscript.sections.filter((section) => !assembleBody({ sections: [section] }).length && sectionRole(section.title, section.kind) !== 'literatura')
  return [manuscriptBodyText(manuscript), ...outside.map((section) => documentText(section.content))].join('\n\n')
}

/** Atributi nose tekst fusnote, natpis i izvor prikaza, a tablica i grafikon i ćelije (`rows`, polje u polju). */
const mapValue = (value: unknown, render: (text: string) => string): unknown =>
  typeof value === 'string' ? render(value) : Array.isArray(value) ? value.map((item) => mapValue(item, render)) : value

const mapText = (node: TiptapNode, render: (text: string) => string): TiptapNode => ({
  ...node,
  ...(typeof node.text === 'string' ? { text: render(node.text) } : {}),
  ...(node.attrs ? { attrs: Object.fromEntries(Object.entries(node.attrs).map(([key, value]) => [key, mapValue(value, render)])) } : {}),
  ...(node.content ? { content: node.content.map((child) => mapText(child, render)) } : {}),
})

/**
 * Rukopis za izvoz: ključevi izvora postaju citati stila rada, a prazan dio Literatura puni se citiranim izvorima (abecedno, a
 * u brojčanom stilu redom prvog citiranja, s brojevima). Studentov popis ostaje kakav jest (njegov tekst se ne prepisuje);
 * napomene o necitiranim izvorima i citatima bez izvora daje referenceNotes.
 */
export function withCitedReferences(input: ManuscriptV1, options: ReferenceFormatOptions = {}): ManuscriptV1 {
  const style = { ...options, style: options.style ?? input.meta.citationStyle }
  // Poredak čitanja je `order`, isti koji vidi Word dokument, a ne redoslijed zapisa u polju.
  const manuscript: ManuscriptV1 = { ...input, sections: [...input.sections].sort((a, b) => a.order - b.order) }
  const list = citedReferenceList(citingText(manuscript), manuscript.sources, style.style)
  const position = numbersFrom(list.entries.map((source) => manuscript.sources.indexOf(source)))
  const render = (text: string): string => (text.includes('[@') ? renderCitationKeys(text, manuscript.sources, list.numbered ? position : new Map(), style.style, style.language) : text)
  const sections = manuscript.sections.map((section) => ({ ...section, content: mapText(section.content, render) }))
  const target = manuscript.sections.findIndex((section) => sectionRole(section.title, section.kind) === 'literatura')
  if (target < 0 || countDocumentWords(manuscript.sections[target].content) > 0 || !list.entries.length) return { ...manuscript, sections }
  const rows = list.entries.map((source) => ({ text: referenceText(source, style), segments: referenceSegments(source, style) }))
  if (!list.numbered) rows.sort((a, b) => a.text.localeCompare(b.text, style.language ?? 'hr'))
  const paragraphs: TiptapNode[] = rows.map(({ segments }, index) => ({
    type: 'paragraph',
    content: [
      ...(list.numbered ? [{ type: 'text', text: referenceNumber(index + 1, style.style) }] : []),
      ...segments.map((segment) => ({ type: 'text', text: segment.text, ...(segment.italic ? { marks: [{ type: 'italic' }] } : {}) })),
    ],
  }))
  return { ...manuscript, sections: sections.map((section, index) => (index === target ? { ...section, content: { type: 'doc', content: paragraphs } } : section)) }
}
