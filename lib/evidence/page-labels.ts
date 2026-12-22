// Tiskani broj stranice iz zaglavlja i podnožja. PDF bez oznaka stranica davao je samo redni broj u datoteci, pa je svaki
// citat iz njega nosio [PROVJERI STR.], iako "186 Masaryk University Journal" ili "4 of 10" stoji na samoj stranici.
// Broj vrijedi samo kad se na dovoljno stranica od rednog broja razlikuje za isti iznos. Čisto.
import type { EvidenceSourceRecord } from './types'

/** Zaglavlje i podnožje: prva i zadnja dva odlomka stranice, kratki. */
const EDGE_PASSAGES = 2
const EDGE_CHARS = 140
const MIN_PAGES = 3
/** Broj često stoji samo na neparnim stranicama, pa je dovoljno 40 posto, uz dvostruku prednost pred sljedećim. */
const MIN_SHARE = 0.4
/** Uz poznatu prvu stranicu članka dovoljno je manje potvrda. */
const MIN_SHARE_KNOWN = 0.3

const edgeNumbers = (paragraphs: readonly string[]): number[] => {
  const edges = [...paragraphs.slice(0, EDGE_PASSAGES), ...paragraphs.slice(-EDGE_PASSAGES)].filter((text) => text.length <= EDGE_CHARS)
  return [...new Set(edges.flatMap((text) => (text.match(/(?<![\d./])\d{1,4}(?![\d/]|\.\d)/g) ?? []).map(Number)))]
}

/** Razlika tiskanog i rednog broja stranice, ili null kad zaglavlja ne daju jednoznačan odgovor. `pages` je redom datoteke. */
export function pageOffset(pages: ReadonlyArray<readonly string[]>, firstPage?: string | null): number | null {
  const filled = pages.filter((page) => page.length > 0).length
  if (filled < MIN_PAGES) return null
  const votes = new Map<number, number>()
  pages.forEach((page, index) => { for (const offset of new Set(edgeNumbers(page).map((number) => number - index - 1))) if (offset >= 0) votes.set(offset, (votes.get(offset) ?? 0) + 1) })
  const ranked = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  // "ISSUE 7" slijepljen s brojem 444 daje 7444 na parnim, a 445 na neparnim stranicama: isti niz, vrijedi manji broj.
  const glued = ranked.length > 1 && (ranked[1][0] - ranked[0][0]) % 1000 === 0 && ranked[1][1] >= MIN_PAGES
  const [best, second] = glued ? [[Math.min(ranked[0][0], ranked[1][0]), ranked[0][1] + ranked[1][1]], ranked[2]] : ranked
  if (!best || best[1] < MIN_PAGES || best[1] < 2 * (second?.[1] ?? 0)) return null
  const known = firstPage && /^\d{1,5}$/.test(firstPage.trim()) ? Number(firstPage.trim()) - 1 : null
  return best[1] >= filled * (known === best[0] ? MIN_SHARE_KNOWN : MIN_SHARE) ? best[0] : null
}

const cache = new WeakMap<EvidenceSourceRecord, EvidenceSourceRecord>()

/** Zapis s tiskanim oznakama kad ih zaglavlja nose; inače isti zapis. Vrijedi i za ranije pročitane i spremljene izvore. */
export function withPrintedPages(record: EvidenceSourceRecord, firstPage?: string | null): EvidenceSourceRecord {
  if (record.pageKind !== 'physical') return record
  const known = cache.get(record)
  if (known) return known
  const pages: string[][] = Array.from({ length: record.pageCount }, () => [])
  for (const passage of record.passages) pages[Number(passage.pageLabel) - 1]?.push(passage.text)
  const offset = pageOffset(pages, firstPage)
  const out: EvidenceSourceRecord = offset === null ? record
    : { ...record, pageKind: 'printed', passages: record.passages.map((passage) => ({ ...passage, pageKind: 'printed', pageLabel: passage.pageLabel === null ? null : String(Number(passage.pageLabel) + offset) })) }
  cache.set(record, out)
  return out
}
