// Broj točke presude ("121.") iz teksta odlomaka. Redni broj odlomka u Katedri nije lokator: test engina 2026-12-22
// (pravo) imao je "odl. 374" za mjerila koja stoje u točki 121 presude. Točke se čitaju samo iz neprekinutog niza brojeva
// kroz dokument; nabrajanja u citiranim propisima i izdvojena mišljenja (niz ispočetka) nisu točke presude.
// Čisto: bez modela i I/O. Je li izvor sudska odluka odlučuje server (lib/academic/legal-source isJudgment).
import type { EvidencePassage, EvidenceSourceRecord } from './types'

/** Najkraći niz koji se smatra numeracijom točaka: kraći nizovi su popisi i stavci. */
const MIN_CHAIN = 15
/**
 * Broj s točkom na početku retka ili rečenice, ispred velikog slova ("122. Lastly", "134." na kraju odlomka), ili broj bez
 * točke na samom početku odlomka ("89 In the light"), kako točke numerira Sud Europske unije.
 */
const CANDIDATE = /(?:^|\s)(\d{1,4})\.\s+(?=["'“„«‘(]*\p{Lu})|(?:^|\n\n)(\d{1,4})\s+(?=["'“„«‘(]*\p{Lu})/gu

interface Point { number: number; at: number }
interface PointIndex { points: Array<Point & { sure: boolean }>; starts: Map<number, number> }

/** Najdulji niz brojeva koji rastu točno za jedan, redom dokumenta. */
function longestChain(candidates: readonly Point[]): Point[] {
  /** Najbolji niz koji završava brojem N: duljina i zadnji član. */
  const best = new Map<number, { length: number; index: number }>()
  const previous = new Array<number>(candidates.length).fill(-1)
  let top = { length: 0, index: -1 }
  candidates.forEach(({ number }, index) => {
    const before = best.get(number - 1)
    const length = (before?.length ?? 0) + 1
    previous[index] = before?.index ?? -1
    // Isti broj kasnije, a jednako dug niz: ostaje raniji (kasniji je citat ili upućivanje).
    if (length > (best.get(number)?.length ?? 0)) best.set(number, { length, index })
    if (length > top.length) top = { length, index }
  })
  const out: Point[] = []
  for (let index = top.index; index >= 0; index = previous[index]) out.unshift(candidates[index])
  return out
}

const cache = new WeakMap<EvidenceSourceRecord, PointIndex | null>()

function pointsOf(record: EvidenceSourceRecord): PointIndex | null {
  const known = cache.get(record)
  if (known !== undefined) return known
  // Vlastiti pomaci (ne charStart): odlomci se spajaju pa broj na kraju jednog vrijedi za početak sljedećeg.
  const starts = new Map<number, number>()
  let text = ''
  for (const passage of record.passages) {
    starts.set(passage.charStart, text.length)
    text += `${passage.text}\n\n`
  }
  const candidates = [...text.matchAll(CANDIDATE)].map((match) => ({ number: Number(match[1] ?? match[2]), at: (match.index ?? 0) + match[0].search(/\d/) }))
  const chain = longestChain(candidates)
  const index = chain.length < MIN_CHAIN ? null : {
    starts,
    // Dvosmislen broj (isti broj dvaput između susjednih točaka) nije pouzdan.
    points: chain.map((point, at) => {
      const from = chain[at - 1]?.at ?? -1
      const to = chain[at + 1]?.at ?? point.at + 1
      return { ...point, sure: candidates.filter((item) => item.number === point.number && item.at > from && item.at < to).length === 1 }
    }),
  }
  cache.set(record, index)
  return index
}

/**
 * Točke koje pokriva `text` (početak odlomka `passage`, možda skraćen): "121" ili "121-122"; null kad broj nije pouzdan.
 * Iza zadnje točke niza (izreka, izdvojena mišljenja) broja nema, osim kad odlomak sam počinje zadnjom točkom.
 */
export function pointLabel(record: EvidenceSourceRecord, passage: EvidencePassage, text: string): string | null {
  const index = pointsOf(record)
  if (!index) return null
  // Dio dugog odlomka počinje usred zapisanog: vrijedi pomak od početka odlomka koji ga sadrži.
  const own = index.starts.get(passage.charStart)
  const base = own === undefined ? [...index.starts.keys()].filter((at) => at < passage.charStart).pop() : passage.charStart
  if (base === undefined) return null
  const start = own ?? (index.starts.get(base) ?? 0) + passage.charStart - base
  const { points } = index
  const lastAt = (offset: number) => points.reduce((found, point, at) => (point.at <= offset ? at : found), -1)
  const first = lastAt(start)
  const last = lastAt(start + text.replace(/…$/, '').length - 1)
  if (first < 0 || !points[first].sure || !points[last].sure) return null
  if (first === points.length - 1 && points[first].at !== start) return null
  return first === last ? String(points[first].number) : `${points[first].number}-${points[last].number}`
}
