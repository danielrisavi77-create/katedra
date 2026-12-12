// Prosudba pronadenog punog teksta: je li stvarno tekst rada i vrijede li njegove oznake stranica za navedeno izdanje.
import type { EvidenceSourceRecord } from '../../evidence/types'

/** Ispod ovoga PDF je naslovnica, stranica s uvjetima ili izvadak (npr. 1 stranica, <1000 znakova), ne tekst rada. */
export const MIN_FULLTEXT_CHARS = 4000

export function isUsableFullText(record: Pick<EvidenceSourceRecord, 'textChars' | 'passages'>): boolean {
  return record.textChars >= MIN_FULLTEXT_CHARS && record.passages.length > 0
}

/** Najmanji prvi broj stranice iz oznaka prvih odlomaka (tiskane oznake), ili null. */
function leadingLabels(record: Pick<EvidenceSourceRecord, 'passages'>): number[] {
  const out: number[] = []
  for (const passage of record.passages) {
    const label = passage.pageLabel
    if (label === null) continue
    const n = /^\d{1,5}$/.test(label) ? Number(label) : NaN
    if (!out.includes(n)) out.push(n)
    if (out.length >= 3) break
  }
  return out
}

export type Pagination = 'listed' | 'dropped'

/**
 * Oznake stranica vrijede za navedeno (casopisno) izdanje samo kad je kopija izdavacka verzija, ili kad tiskane oznake
 * pokazuju da je to isti slog (prva stranica rada iz metapodataka je medu prvim oznakama; bez nje: prva oznaka nije 1).
 * Radna verzija (working paper), preprint i prihvaceni rukopis imaju vlastitu paginaciju (1, 2, ...): stranica iz njih
 * ne smije postati stranica casopisa, pa se oznake odbacuju i odlomci ostaju bez paginacije.
 */
export function paginationOf(version: string | null, record: Pick<EvidenceSourceRecord, 'pageKind' | 'passages'>, firstPage: string | null | undefined): Pagination {
  if (version === 'publishedVersion') return 'listed'
  if (record.pageKind !== 'printed') return 'dropped'
  const labels = leadingLabels(record)
  const first = firstPage && /^\d{1,5}$/.test(firstPage.trim()) ? Number(firstPage.trim()) : null
  if (first !== null) return labels.includes(first) ? 'listed' : 'dropped'
  return labels.length > 0 && Number.isFinite(labels[0]) && labels[0] > 1 ? 'listed' : 'dropped'
}

/**
 * Odlomci bez paginacije (pageKind none, pageLabel null): pisac ih citira bez stranice, uz oznaku za provjeru.
 * Redni broj odlomka se mijenja u slijed kroz cijeli izvor (broj je inace po stranici), da lokator "odl. N" ostane jedinstven.
 */
export function withoutPagination<T extends Pick<EvidenceSourceRecord, 'passages' | 'pageKind'>>(record: T): T {
  return { ...record, pageKind: 'none', passages: record.passages.map((passage, index) => ({ ...passage, pageLabel: null, pageKind: 'none' as const, passage: index + 1 })) }
}
