// Popis literature rada sadrži točno citirana djela (FPZG i hrvatski fakulteti): izvor koji tekst ne citira ostaje u
// Literaturi projekta (knjižnici izvora), ali ne ulazi u popis literature rada, a citat bez izvora na popisu se prijavljuje.
// Veza citata s izvorom je isti parser kao u provjeri citata (citationUsage), uključujući pravne izvore (UEU, 2016: čl. 24).
// Čisto: ne mijenja tekst, ne zove model i ne tvrdi ništa o obliku zapisa (to je posao Lekte).

import { legalReference } from '../academic/legal-source'
import { assembleBody } from './autopilot'
import { citationUsage } from './citation-check'
import { countDocumentWords, plainTextDocument } from './model'
import { sectionRole } from '../academic/section-roles'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export interface CitedReferenceList {
  /** Izvori koje tekst citira, u redoslijedu knjižnice. */
  entries: ManuscriptSourceV1[]
  /** Izvori iz knjižnice koje tekst nikad ne citira: ne idu u popis literature rada. */
  omitted: ManuscriptSourceV1[]
  /** Citati u tekstu bez izvora na popisu (npr. "(Laursen, 2016)"). */
  missing: string[]
  /** Popis je prorijeđen. Lažno kad tekst citira brojevima: redoslijed popisa tada nosi značenje, pa ostaje cijeli. */
  filtered: boolean
}

/** Jedinica popisa literature: pravni izvor bez autora punim nazivom i glasilom, ostalo autor (godina) naslov poveznica. */
export function referenceEntryText(source: ManuscriptSourceV1): string {
  return legalReference({ title: source.title, authors: source.authors, year: source.year, type: source.type, venue: source.venue, urlOrDoi: source.urlOrDoi })
    ?? [source.authors, source.year ? `(${source.year})` : '', source.title, source.urlOrDoi ?? ''].filter(Boolean).join(' ')
}

export function citedReferenceList(bodyText: string, sources: readonly ManuscriptSourceV1[]): CitedReferenceList {
  const usage = citationUsage(bodyText, sources)
  if (usage.numeric) return { entries: [...sources], omitted: [], missing: usage.unmatched, filtered: false }
  const cited = new Set(usage.cited)
  return {
    // Autor-godina: popis abecedno po prvom autoru (naslov kad autora nema), hrvatskom abecedom. Prije je isao redom
    // knjiznice, pa je Lekta javljala "Redoslijed prepoznatih autora nije potpuno abecedan" (test engina 2026-12-20).
    entries: sources.filter((_, index) => cited.has(index)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'hr', { sensitivity: 'base' })),
    omitted: sources.filter((_, index) => !cited.has(index)),
    missing: usage.unmatched,
    filtered: true,
  }
}

function sortKey(source: ManuscriptSourceV1): string {
  const author = source.authors?.split(/[;,]/)[0]?.trim()
  return `${author || source.title || ''} ${source.year ?? ''}`.trim()
}

/** Tekst rada bez sažetka, literature i priloga: ono što citira izvore. */
export function manuscriptBodyText(manuscript: Pick<ManuscriptV1, 'sections'>, proposed: Record<string, string> = {}): string {
  return assembleBody(manuscript, proposed).map((part) => part.text).join('\n\n')
}

function sourceName(source: ManuscriptSourceV1): string {
  const author = source.authors?.split(/[;,]/)[0]?.trim()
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
  return notes
}

/**
 * Rukopis za izvoz: ako je dio Literatura prazan, puni se citiranim izvorima (abecedno). Studentov popis ostaje
 * kakav jest (njegov tekst se ne prepisuje); napomene o necitiranim izvorima i citatima bez izvora daje referenceNotes.
 */
export function withCitedReferences(manuscript: ManuscriptV1): ManuscriptV1 {
  const target = manuscript.sections.find((section) => sectionRole(section.title, section.kind) === 'literatura')
  if (!target || countDocumentWords(target.content) > 0) return manuscript
  const { entries } = citedReferenceList(manuscriptBodyText(manuscript), manuscript.sources)
  if (!entries.length) return manuscript
  const lines = entries.map(referenceEntryText).sort((a, b) => a.localeCompare(b, 'hr'))
  return { ...manuscript, sections: manuscript.sections.map((section) => (section === target ? { ...section, content: plainTextDocument(lines.join('\n\n')) } : section)) }
}
