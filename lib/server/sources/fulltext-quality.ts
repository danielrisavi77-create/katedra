// Prosudba pronadenog punog teksta: je li stvarno tekst rada i vrijede li njegove oznake stranica za navedeno izdanje.
import { foldDiacritics } from '../../evidence/text'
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

/**
 * Sken s losim OCR slojem: izdvojeni suglasnici usred teksta ("conects", "t he") po tisuci rijeci. Bez s, k, v (prijedlozi),
 * p i n (statistika) i velikih slova (inicijali). Izmjereno na snimljenim punim tekstovima: sken 17 i vise, uredni radovi do 3.
 */
const STRAY_LETTER = /(?<![\p{L}\p{N}’'.\-(])[bdfghjlmqrt](?![\p{L}\p{N}’'.)\-=<>,])/gu
const OCR_STRAY_PER_1000 = 8
const OCR_MIN_WORDS = 300

export function isNoisyOcr(record: Pick<EvidenceSourceRecord, 'passages'>): boolean {
  const text = record.passages.map((passage) => passage.text).join(' ')
  const words = text.split(/\s+/).length
  return words >= OCR_MIN_WORDS && ((text.match(STRAY_LETTER)?.length ?? 0) / words) * 1000 > OCR_STRAY_PER_1000
}

/** Koliko pocetka teksta nosi naslovnu stranicu i potpis autora (naslov, autori, DOI su ondje). */
const IDENTITY_HEAD_CHARS = 15_000
const BYLINE_CHARS = 4_000
const FIRST_PAGE_CHARS = 1_500

const collapse = (s: string) => foldDiacritics(s).replace(/[^a-z0-9]+/g, '')
const titleTokens = (title: string) => [...new Set(foldDiacritics(title).split(/[^a-z0-9]+/).filter((w) => w.length >= 4))]

/** Naslov po kojem se pripadnost teksta djelu moze provjeriti (barem dvije rijeci od cetiri slova). */
export const hasCheckableTitle = (title: string): boolean => titleTokens(title).length >= 2

function headText(record: Pick<EvidenceSourceRecord, 'passages'>, limit: number): string {
  let out = ''
  for (const passage of record.passages) {
    if (out.length >= limit) break
    out += `${passage.text}\n`
  }
  return out.slice(0, limit)
}

/** Ista rijec u drugom padezu ("obrada" i "obradi", "podataka" i "podatke"): zajednicki pocetak i kratak nastavak. */
function sameWordForm(a: string, b: string): boolean {
  if (a === b) return true
  let common = 0
  while (common < a.length && a[common] === b[common]) common += 1
  return common >= 4 && Math.max(a.length, b.length) - common <= 3
}

/**
 * Naslov na naslovnici u drugom padezu ili s drugom interpunkcijom ("Smjernice o obradi osobnih podataka ..." naspram "Smjernice:
 * obrada osobnih podataka ..."): sve rijeci naslova (od cetiri slova) moraju stajati uzastopno i istim redom, najmanje cetiri.
 */
function titleInflected(title: string, byline: string): boolean {
  const long = (text: string) => text.split(/[^a-z0-9]+/).filter((w) => w.length >= 4)
  const wanted = long(foldDiacritics(title))
  if (wanted.length < 4) return false
  const words = long(byline)
  return words.some((_, at) => wanted.every((w, i) => words[at + i] !== undefined && sameWordForm(w, words[at + i])))
}

/**
 * Naslov na početku dokumenta s umetnutom riječi ili dvije: sve riječi naslova (barem tri od četiri slova ili znamenke) istim redom, u nizu
 * najviše tri riječi duljem od naslova. Slabije od belongsToWork, pa vrijedi samo za poveznicu iz naše pretrage ("Izvješće o platformskom
 * radu za 2024" naspram "Izvješće o platformskom radu u Hrvatskoj za 2024. godinu"). Riječi teme raspršene po sažetku nisu naslov.
 */
export function titleOnFirstPage(record: Pick<EvidenceSourceRecord, 'passages'>, title: string): boolean {
  const long = (text: string) => foldDiacritics(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 4)
  const wanted = long(title)
  if (wanted.length < 3) return false
  const words = long(headText(record, FIRST_PAGE_CHARS))
  const same = (a: string, b: string) => (/\d/.test(a) ? a === b : sameWordForm(a, b))
  return words.some((_, at) => {
    let next = 0
    for (const word of words.slice(at, at + wanted.length + 3)) if (next < wanted.length && same(wanted[next], word)) next += 1
    return next === wanted.length
  })
}

/**
 * Pripada li preuzeti PDF upravo trazenom djelu. Registar (OpenAlex) zna dodijeliti DOI-ju lokaciju drugog rada
 * (izmjereno: odlomci Abrahe stigli iz rada Stein i Calacci), pa se tekst provjerava: DOI ili naslov (bez razmaka i interpunkcije,
 * zbog prijeloma redaka) na pocetku teksta, ili prezime autora u potpisu uz barem trecinu rijeci naslova.
 * Bez upotrebljivog naslova (prekratak ili prazan) provjera se ne provodi: nema na cemu temeljiti odbijanje.
 */
export function belongsToWork(record: Pick<EvidenceSourceRecord, 'passages'>, expected: { title?: string | null; families?: readonly string[]; doi?: string | null }): boolean {
  const title = (expected.title ?? '').trim()
  const tokens = titleTokens(title)
  if (tokens.length < 2) return true
  const head = headText(record, IDENTITY_HEAD_CHARS)
  const flat = collapse(head)
  const doi = collapse(expected.doi ?? '')
  if (doi.length >= 8 && flat.includes(doi)) return true
  // Presuda na drugom jeziku nema isti naslov, ali ima isti broj predmeta ("br. 61496/08", "C-131/12").
  const caseNumber = /\b(?:[CT]-\d{1,4}|\d{4,5})\/\d{2}\b/.exec(title)?.[0]
  if (caseNumber && foldDiacritics(head).includes(foldDiacritics(caseNumber))) return true
  const full = collapse(title)
  if (full.length >= 12 && flat.includes(full.slice(0, Math.min(full.length, 40)))) return true
  // Podnaslov ("Naslov: podnaslov") moze biti jedini dio naslova koji PDF ponavlja.
  const sub = title.split(/[:?]/).slice(1).join(' ')
  if (collapse(sub).length >= 16 && flat.includes(collapse(sub).slice(0, 40))) return true
  const foldedHead = foldDiacritics(head)
  const words = new Set(foldedHead.split(/[^a-z0-9]+/))
  const stems = new Set([...words].map((w) => w.slice(0, 6)))
  const coverage = tokens.filter((t) => stems.has(t.slice(0, 6))).length / tokens.length
  const byline = foldDiacritics(headText(record, BYLINE_CHARS))
  if (titleInflected(title, byline)) return true
  const author = (expected.families ?? []).some((f) => f.length >= 3 && new RegExp(`(?:^|[^a-z0-9])${foldDiacritics(f).replace(/[^a-z0-9]/g, '')}(?:[^a-z0-9]|$)`).test(byline))
  return author && coverage >= 0.34
}
