// Zapis izdavača (Crossref) istog DOI-ja prema zapisu koji je pretraga već našla. OpenAlex autore i godinu izvodi iz više izvora pa zna
// urednike zbornika navesti kao autore, prezime pogoditi iz prikazanog imena ili zadržati stariju godinu; izdavač ih navodi izrijekom.
// Kad se registri ne slažu, a zapis izdavača nije dokaz, student dobiva napomenu umjesto nagađanja.
import { foldName } from '../../academic/name-fold'
import { EDITORS_NOTE } from './connectors/crossref'
import { alignAuthors, isInitials, reconcileAuthors, suspectAuthor } from './normalize'
import type { SourceAuthor, SourceCandidate } from './types'

/** Toliko godina ranija godina drugog registra znači da je Crossref zapisao dan kad je stari broj postavljen na mrežu. */
const BACKFILE_YEARS = 5

const nameWords = (author: SourceAuthor): string[] => foldName(`${author.family} ${author.given}`).split(/[^\p{L}]+/u).filter((word) => word.length > 1)
const sameSplit = (a: SourceAuthor, b: SourceAuthor): boolean => foldName(a.family) === foldName(b.family)
const bareInitials = (given: string): boolean => isInitials(given) || /^(?:\p{Lu}{1,3}|\p{Lu}(?:\s\p{Lu})*)$/u.test(given)

const firstHand = (c: SourceCandidate): boolean => c.provider.includes('web-landing') || c.provider.includes('hrcak')

/** Autori prema izdavaču; naš zapis ostaje gdje nosi više (puno ime umjesto inicijala, dijakritici) ili dolazi sa stranice rada. */
function authorsBy(c: SourceCandidate, record: SourceCandidate): SourceAuthor[] {
  if (!record.authors.length) return c.authors
  if (!c.authors.length) return record.authors
  // Izdavač zna navesti samo prvog autora: kraći popis nije ispravak.
  if (firstHand(c) || record.authors.length < c.authors.length) return alignAuthors(c.authors, record.authors)
  return reconcileAuthors(record.authors, c.authors).map((author) => {
    const own = c.authors.find((other) => sameSplit(other, author) && foldName(other.given)[0] === foldName(author.given)[0])
    if (own) return bareInitials(own.given) && !bareInitials(author.given) ? author : own
    const swapped = suspectAuthor(author) ? c.authors.find((other) => nameWords(other).sort().join(' ') === nameWords(author).sort().join(' ') && !suspectAuthor(other)) : undefined
    return swapped ?? author
  })
}

const yearsDiffer = (own: number, record: number) => `Registri navode različitu godinu objave (${own}. i ${record}.): provjeri je na samom članku.`

/** Godina prema izdavaču. Samo mrežni datum vrijedi tek kad ga potvrđuje svezak koji je i sam godina (Cochrane). */
function yearBy(c: SourceCandidate, record: SourceCandidate): { year: number | null; note?: string } {
  if (record.year === null || c.year === record.year) return { year: c.year }
  if (c.year === null || !record.onlineYear || record.volume === String(record.year)) return { year: record.year }
  // Mrežni datum mnogo kasniji od godine drugog registra je dan postavljanja starog broja na mrežu.
  if (Math.abs(record.year - c.year) >= BACKFILE_YEARS) return { year: Math.min(c.year, record.year), note: yearsDiffer(c.year, record.year) }
  return { year: c.year }
}

const named = (author: SourceAuthor): string => [author.given, author.family].filter(Boolean).join(' ')

/** Upisuje autore i godinu iz zapisa izdavača u kandidata istog DOI-ja. Svezak, stranice i mjesto objave rješava discover.ts. */
export function applyCrossrefRecord(c: SourceCandidate, record: SourceCandidate): void {
  const notes = new Set<string>(c.registryNote ? [c.registryNote] : [])
  if (record.registryNote === EDITORS_NOTE) {
    // Zbornik: OpenAlex kao autore navodi pisce poglavlja; izdavač navodi urednike.
    c.authors = record.authors
    delete c.registryNote
    notes.clear()
    notes.add(EDITORS_NOTE)
  } else {
    c.authors = authorsBy(c, record)
    const year = yearBy(c, record)
    c.year = year.year
    if (year.note) notes.add(year.note)
    if (year.year === record.year && !record.onlineYear) delete c.onlineYear
    // Urednik smije biti i autor poglavlja: dvojba postoji samo kad zapis autora uopće ne navodi.
    const editors = record.editorsOnly ? record.bookEditors ?? [] : []
    const words = new Set(editors.flatMap(nameWords))
    if (editors.length && c.authors.every((author) => nameWords(author).every((word) => words.has(word)))) {
      notes.add(`Crossref uz ovo poglavlje navodi samo urednike knjige (${editors.map(named).join(', ')}), a ne autora: provjeri tko je autor poglavlja.`)
    }
  }
  if (notes.size) c.registryNote = [...notes].join(' ')
}

/** Koliko drugih zapisa mora isto ime navesti obrnuto da bi se zapis ispravio. */
const SWAP_VOTES = 2
const swapKey = (family: string, given: string): string => `${foldName(family)}|${foldName(given)}`
const singleWord = (author: SourceAuthor): boolean => /^\p{Lu}[\p{L}'’-]{2,}$/u.test(author.family) && /^\p{Lu}[\p{L}'’-]{2,}$/u.test(author.given)

/**
 * Ime i prezime koje je sam izdavač zamijenio ("Joachim, Stoeber"): ispravlja se samo kad ostali izvori iste pretrage istu osobu
 * barem dvaput navode obrnuto, a nijedan ovako.
 */
export function settleSwappedNames(list: ReadonlyArray<Pick<SourceCandidate, 'authors'>>): void {
  const seen = new Map<string, number>()
  // Srednje ime ne smeta glasu: "Stoeber, Joachim K." i dalje je Stoeber.
  for (const c of list) for (const key of new Set(c.authors.map((a) => swapKey(a.family, a.given.split(' ')[0])))) seen.set(key, (seen.get(key) ?? 0) + 1)
  for (const c of list) {
    c.authors = c.authors.map((a) => (singleWord(a) && seen.get(swapKey(a.family, a.given)) === 1 && (seen.get(swapKey(a.given, a.family)) ?? 0) >= SWAP_VOTES ? { family: a.given, given: a.family } : a))
  }
}
