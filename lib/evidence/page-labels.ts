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

/** Zaglavlje koje se ponavlja: isti tekst bez brojeva na toliko mjesta. */
const HEADER_MIN = 4
const HEADER_CHARS = 200
/** Rukopis autora broji stranice od 1; brojevi izdanja počinju dalje od početka časopisa ili zbornika. */
const EDITION_FROM = 5
const headerKey = (text: string): string => text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Brojevi stranica iz zaglavlja kad je zapis ostao bez oznaka stranica (kopija kojoj izdanje nije potvrđeno). Vrijede samo kad
 * se zaglavlje ponavlja, a jedini promjenjivi broj u njemu raste za jedan kroz barem četiri petine ponavljanja; niz od 1 je
 * vlastita numeracija rukopisa, pa se ne uzima. Vraća oznaku po rednom broju odlomka ili null.
 */
export function headerPages(texts: readonly string[], pageCount: number): Array<string | null> | null {
  const groups = new Map<string, number[]>()
  texts.forEach((text, index) => {
    if (text.length > HEADER_CHARS || !/\d/.test(text) || !/\p{L}{4}/u.test(text)) return
    // Broj stoji lijevo na parnoj, a desno na neparnoj stranici: ključ zaglavlja su njegove riječi, bez mjesta broja.
    const key = headerKey(text).replace(/#/g, '').split(/[^\p{L}]+/u).filter((word) => word.length > 2).sort().join(' ')
    if (key.length >= 12) groups.set(key, [...(groups.get(key) ?? []), index])
  })
  // Zaglavlje se na jednoj stranici može prelomiti drukčije, pa se skupine s istim promjenjivim nizom spajaju redom dokumenta.
  const found = new Map<number, number>()
  for (const rows of groups.values()) {
    if (rows.length < 2) continue
    const numbers = rows.map((index) => new Set((texts[index].match(/\d{1,4}/g) ?? []).map(Number)))
    const constant = new Set([...numbers[0]].filter((n) => numbers.every((set) => set.has(n))))
    rows.forEach((index, at) => {
      const left = [...numbers[at]].filter((n) => !constant.has(n))
      // Raspon članka u zaglavlju ("63-89") je stalan, pa prva ili zadnja stranica ostaje bez promjenjivog broja: preskače se.
      if (left.length === 1) found.set(index, left[0])
    })
  }
  const marks = [...found].sort((a, b) => a[0] - b[0])
  if (marks.length < HEADER_MIN) return null
  const steps = marks.slice(1).map(([, n], at) => n - marks[at][1])
  const first = marks[0][1]
  const last = marks[marks.length - 1][1]
  if (steps.some((step) => step < 1) || steps.filter((step) => step === 1).length < steps.length * 0.6) return null
  if (first < EDITION_FROM || last - first + 1 > pageCount || first <= pageCount * 0.2) return null
  // Zaglavlje je na vrhu stranice kad ispred prvog nema više teksta nego što ga stane do njega; inače je podnožje i niz se ne tumači.
  const before = texts.slice(0, marks[0][0]).reduce((sum, text) => sum + text.length, 0)
  const total = texts.reduce((sum, text) => sum + text.length, 0)
  const after = texts.slice(marks[marks.length - 1][0] + 1).reduce((sum, text) => sum + text.length, 0)
  if (after < (total / pageCount) * 0.2 || before > (total / pageCount) * (pageCount - (last - first) + 1)) return null
  const labels: Array<string | null> = texts.map(() => null)
  marks.forEach(([index, n], at) => {
    const next = marks[at + 1]
    const end = next ? next[0] : texts.length
    // Preskočen broj znači stranicu bez zaglavlja: tekst između ne zna se kojoj stranici pripada.
    if (next && next[1] - n !== 1) { labels[index] = String(n); return }
    for (let i = index; i < end; i += 1) labels[i] = String(n)
  })
  return labels
}

const cache = new WeakMap<EvidenceSourceRecord, EvidenceSourceRecord>()

/** Zapis s tiskanim oznakama kad ih zaglavlja nose; inače isti zapis. Vrijedi i za ranije pročitane i spremljene izvore. */
export function withPrintedPages(record: EvidenceSourceRecord, firstPage?: string | null): EvidenceSourceRecord {
  if (record.pageKind !== 'physical' && !(record.pageKind === 'none' && record.pageCount >= HEADER_MIN)) return record
  const known = cache.get(record)
  if (known) return known
  if (record.pageKind === 'none') {
    const labels = headerPages(record.passages.map((passage) => passage.text), record.pageCount)
    const labelled: EvidenceSourceRecord = labels
      ? { ...record, passages: record.passages.map((passage, index) => (labels[index] === null || passage.pageLabel !== null ? passage : { ...passage, pageKind: 'printed', pageLabel: labels[index] })) }
      : record
    cache.set(record, labelled)
    return labelled
  }
  const pages: string[][] = Array.from({ length: record.pageCount }, () => [])
  for (const passage of record.passages) pages[Number(passage.pageLabel) - 1]?.push(passage.text)
  const offset = pageOffset(pages, firstPage)
  const out: EvidenceSourceRecord = offset === null ? record
    : { ...record, pageKind: 'printed', passages: record.passages.map((passage) => ({ ...passage, pageKind: 'printed', pageLabel: passage.pageLabel === null ? null : String(Number(passage.pageLabel) + offset) })) }
  cache.set(record, out)
  return out
}
