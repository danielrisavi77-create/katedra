// Popis literature rada sadrži točno citirana djela (FPZG i hrvatski fakulteti): izvor koji tekst ne citira ostaje u
// Literaturi projekta (knjižnici izvora), ali ne ulazi u popis literature rada, a citat bez izvora na popisu se prijavljuje.
// Veza citata s izvorom je isti parser kao u provjeri citata (citationUsage), uključujući pravne izvore (UEU, 2016: čl. 24).
// Čisto: ne mijenja tekst, ne zove model i ne tvrdi ništa o obliku zapisa (to je posao Lekte).

import { assembleBody } from './autopilot'
import { citationUsage } from './citation-check'
import { countDocumentWords } from './model'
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
}

/** Jedinica popisa literature po citatnom stilu (zadano autor-godina po FPZG-u): pravni izvor punim nazivom i glasilom. */
export function referenceEntryText(source: ManuscriptSourceV1): string {
  return referenceText(source)
}

export function citedReferenceList(bodyText: string, sources: readonly ManuscriptSourceV1[]): CitedReferenceList {
  const usage = citationUsage(bodyText, sources)
  if (usage.numeric) return { entries: [...sources], omitted: [], missing: usage.unmatched, ambiguous: [], filtered: false }
  const cited = new Set(usage.cited)
  return {
    // Autor-godina: popis abecedno po prvom autoru (naslov kad autora nema), hrvatskom abecedom. Prije je isao redom
    // knjiznice, pa je Lekta javljala "Redoslijed prepoznatih autora nije potpuno abecedan" (test engina 2026-12-20).
    entries: sources.filter((_, index) => cited.has(index)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'hr', { sensitivity: 'base' })),
    omitted: sources.filter((_, index) => !cited.has(index)),
    missing: usage.unmatched,
    ambiguous: usage.ambiguous.map((group) => group.map((index) => sources[index])),
    filtered: true,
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

/** Kratka napomena studentu: što je ostalo izvan popisa literature rada i koji citati nemaju izvor. Prazno kad nema što reći. */
export function referenceNotes(list: CitedReferenceList): string[] {
  const notes: string[] = []
  if (list.omitted.length) {
    const names = list.omitted.map(sourceName).join('; ')
    notes.push(`Izvan popisa literature rada ostalo je ${list.omitted.length} ${list.omitted.length === 1 ? 'izvor koji tekst ne citira' : 'izvora koje tekst ne citira'} (${names}). Ostaju u Literaturi projekta. Citiraj ih u tekstu ako ih rad koristi.`)
  }
  if (list.missing.length) {
    notes.push(`Citat bez izvora na popisu: ${list.missing.join('; ')}. Dodaj izvor u Literaturu ili ukloni citat.`)
  }
  for (const group of list.ambiguous) {
    notes.push(`Tekst citira ${sourceName(group[0])}, a popis ima ${group.length} djela istih autora iz te godine (${group.map((source) => source.title).join('; ')}). U tekstu i popisu razlikuj ih slovom uz godinu (${group[0].year}a, ${group[0].year}b) i makni ono koje ne citiraš.`)
  }
  const authors = list.entries.flatMap((source) => authorsToCheck(source.authors))
  if (authors.length) notes.push(`Provjeri zapis autora u samom izvoru: ${authors.join('; ')}.`)
  return notes
}

/**
 * Rukopis za izvoz: ako je dio Literatura prazan, puni se citiranim izvorima (abecedno). Studentov popis ostaje
 * kakav jest (njegov tekst se ne prepisuje); napomene o necitiranim izvorima i citatima bez izvora daje referenceNotes.
 */
export function withCitedReferences(manuscript: ManuscriptV1, options: ReferenceFormatOptions = {}): ManuscriptV1 {
  const target = manuscript.sections.find((section) => sectionRole(section.title, section.kind) === 'literatura')
  if (!target || countDocumentWords(target.content) > 0) return manuscript
  const { entries } = citedReferenceList(manuscriptBodyText(manuscript), manuscript.sources)
  if (!entries.length) return manuscript
  const style = { ...options, style: options.style ?? manuscript.meta.citationStyle }
  const paragraphs: TiptapNode[] = entries
    .map((source) => ({ text: referenceText(source, style), segments: referenceSegments(source, style) }))
    .sort((a, b) => a.text.localeCompare(b.text, 'hr'))
    .map(({ segments }) => ({
      type: 'paragraph',
      content: segments.map((segment) => ({ type: 'text', text: segment.text, ...(segment.italic ? { marks: [{ type: 'italic' }] } : {}) })),
    }))
  const content: TiptapNode = { type: 'doc', content: paragraphs }
  return { ...manuscript, sections: manuscript.sections.map((section) => (section === target ? { ...section, content } : section)) }
}
