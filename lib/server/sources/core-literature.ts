// Temeljna literatura po naslovu: najcitiranije knjige, udžbenici i pregledni radovi s pojmom teme u naslovu (OpenAlex `title.search`,
// poredano po citiranosti). Opća pretraga po relevantnosti vraća svježe uske članke, pa udžbenik (Mobley, Schunk i Zimmerman) i
// metaanaliza (Kim i Seo) nisu dolazili ni do probira (test engina 2026-12-22). Hrvatske knjige OpenAlex vodi preko CROSBI-ja.
// Upiti nastaju samo iz pojmova teme; o tome je li djelo o temi odlučuje probir.
import { DISCIPLINE_DOMAINS } from './classics'
import { foldText, type ConceptGroup, type TopicConcepts } from './concepts'
import { openalexSearch } from './connectors/openalex'
import type { SearchContext, SourceCandidate } from './types'

export interface CoreHit { candidate: SourceCandidate; reason: string }
export interface CoreRow { database: string; query: string; hits: CoreHit[]; error?: string }

export const CORE_BOOKS_DATABASE = 'OpenAlex (temeljne knjige, po naslovu)'
export const CORE_REVIEWS_DATABASE = 'OpenAlex (pregledni radovi, po naslovu)'
/** Najviše pojmova po vrsti i djela po upitu: do osam zahtjeva OpenAlexu. */
const CONCEPTS_MAX = 3
const PER_QUERY = 6
/** Sporedni pojam teme ("nursing care") vraća i djela izvan teme, pa ima manje mjesta. */
const PER_SIDE_QUERY = 3

const sameForm = (a: string, b: string) => foldText(a) === foldText(b)

/** Engleski oblici jakih pojmova teme, glavni prvi; pojam bez engleskog oblika se preskače, zemlja nije pojam. */
export function coreEnglishTerms(concepts: Pick<TopicConcepts, 'groups' | 'head'>): string[] {
  const strong = concepts.groups.filter((c) => c.strong && !c.geo && !c.part)
  const ordered = concepts.head ? [concepts.head, ...strong.filter((c) => c !== concepts.head)] : strong
  const english = (c: ConceptGroup) => c.searchEn?.en ?? (sameForm(c.en, c.hr) && !/^[A-Z]{2,}$/.test(c.en) ? '' : c.en)
  // Slab pojam s prijevodom modela (glavni pojam je potvrđen rječnikom) i dalje je pojam rada.
  return [...new Set([...ordered, ...concepts.groups.filter((c) => !c.strong && c.searchEn)].map(english).filter(Boolean))].slice(0, CONCEPTS_MAX)
}

/** Hrvatski oblici za knjige; pravni rad traži i udžbenik ili komentar područja, čiji naslov ne nosi pojam teme. */
export function coreCroatianTerms(concepts: Pick<TopicConcepts, 'groups' | 'head'>, discipline: string, topic: string): string[] {
  const text = foldText(topic)
  const areas = discipline !== 'pravo' ? [] : [
    ...(/ (?:zaposlen|radnik|radni|poslodav)\w*/.test(text) ? ['radni odnosi'] : []),
    ...(/ (?:gdpr|osobn\w* podat|privatnost)\w*/.test(text) ? ['zaštita osobnih podataka'] : []),
  ]
  const own = concepts.groups.filter((c) => c.strong && !c.geo && !c.part && c.hr.includes(' ')).map((c) => c.hr)
  return [...new Set([...areas, ...own])].slice(0, 2)
}

const reasonOf = (c: SourceCandidate, term: string) => `${c.type === 'book' ? 'Knjiga' : 'Pregledni rad'} s pojmom "${term}" u naslovu${c.citedBy ? `, ${c.citedBy} citata (OpenAlex)` : ''}.`

/** Kvar jednog upita ne prekida ostale; bez pojmova nema upita. */
export async function findCoreLiterature(input: { ctx: SearchContext; concepts: TopicConcepts; discipline: string; topic: string; books: boolean; late?: () => boolean }): Promise<CoreRow[]> {
  const domains = DISCIPLINE_DOMAINS[input.discipline] ?? []
  const english = coreEnglishTerms(input.concepts)
  const runs: Array<{ database: string; query: string; types: string[]; domains: readonly number[] }> = [
    ...(input.books ? english.map((query) => ({ database: CORE_BOOKS_DATABASE, query, types: ['book'], domains })) : []),
    ...english.map((query) => ({ database: CORE_REVIEWS_DATABASE, query, types: ['review'], domains })),
    // Hrvatski zapisi rijetko imaju područje, pa se po njemu ne filtriraju.
    ...(input.books ? coreCroatianTerms(input.concepts, input.discipline, input.topic).map((query) => ({ database: CORE_BOOKS_DATABASE, query, types: ['book'], domains: [] })) : []),
  ]
  const rows: CoreRow[] = []
  for (const run of runs) {
    if (input.late?.()) break
    try {
      const { candidates } = await openalexSearch(run.query, { ...input.ctx, limit: run.query === english[0] || run.domains.length === 0 ? PER_QUERY : PER_SIDE_QUERY, yearFrom: undefined }, { byTitle: true, types: run.types, domains: run.domains })
      // Knjiga bez autora (zbornik skupa bez urednika) ne može u popis literature.
      rows.push({ database: run.database, query: run.query, hits: candidates.filter((c) => c.authors.length > 0).map((candidate) => ({ candidate, reason: reasonOf(candidate, run.query) })) })
    } catch (error) {
      rows.push({ database: run.database, query: run.query, hits: [], error: (error as { code?: string }).code ?? 'unknown' })
    }
  }
  return rows
}
