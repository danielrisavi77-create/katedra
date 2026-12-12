// Deskriptivna statistika, tablice frekvencija, udjeli s intervalima pouzdanosti, stope i indeksi s DEKLARIRANOM osnovicom.
// Stope i indeksi su port ideje `katedra-lite/scripts/provjeri_izracune.py` (izbor formule): svaka funkcija trazi
// osnovicu i jedinicu, pa postotak ne moze biti zamijenjen postotnim bodom, a CAGR prosjekom stopa.
// Nema mreze ni modela; isti ulaz daje isti izlaz. Tipove drzimo lokalno (zajednicki `lib/empirical/types.ts` pise drugi paket).

import { betaQuantile, normalQuantile, tQuantile } from './distributions'

export type Num = number | null | undefined

/** Samo konacni brojevi su valjani; sve ostalo je nedostajuca vrijednost. */
export function validNumbers(xs: readonly Num[]): number[] {
  return xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
}

export function sum(xs: readonly number[]): number {
  // Kahan: stabilan zbroj, isti rezultat neovisno o duljini niza.
  let s = 0
  let c = 0
  for (const x of xs) {
    const y = x - c
    const t = s + y
    c = t - s - y
    s = t
  }
  return s
}

export function mean(xs: readonly number[]): number {
  return xs.length ? sum(xs) / xs.length : NaN
}

/** Uzoracka varijanca (nazivnik n-1), dvoprolazno. */
export function variance(xs: readonly number[]): number {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  return sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1)
}

export function sd(xs: readonly number[]): number {
  return Math.sqrt(variance(xs))
}

/** Kvantil po definiciji tipa 7 (linearna interpolacija; zadano u R-u i numpyju). PSPP koristi drugu definiciju (HAVERAGE). */
export function quantile(sortedAsc: readonly number[], p: number): number {
  const n = sortedAsc.length
  if (!n) return NaN
  const h = (n - 1) * p
  const lo = Math.floor(h)
  const hi = Math.ceil(h)
  return sortedAsc[lo] + (h - lo) * (sortedAsc[hi] - sortedAsc[lo])
}

export interface DescriptiveResult {
  n: number
  missing: number
  mean: number | null
  sd: number | null
  variance: number | null
  se: number | null
  min: number | null
  max: number | null
  median: number | null
  q1: number | null
  q3: number | null
  /** Korigirana asimetrija (G1, kao SPSS/PSPP i scipy bias=False); null za n < 3. */
  skewness: number | null
  /** Korigirana prekomjerna spljostenost (G2); null za n < 4. */
  kurtosis: number | null
  /** Interval pouzdanosti aritmeticke sredine (t-razdioba); null za n < 2. */
  meanCi: [number, number] | null
  confidence: number
  decisions: string[]
}

const fin = (x: number): number | null => (Number.isFinite(x) ? x : null)

export function describe(values: readonly Num[], opts: { confidence?: number } = {}): DescriptiveResult {
  const confidence = opts.confidence ?? 0.95
  const xs = validNumbers(values)
  const n = xs.length
  const decisions = [
    `nedostajuce vrijednosti izostavljene (${values.length - n})`,
    'standardna devijacija s nazivnikom n-1',
    'kvartili po definiciji tipa 7 (linearna interpolacija)',
  ]
  const base = { n, missing: values.length - n, confidence, decisions }
  if (!n) {
    return { ...base, mean: null, sd: null, variance: null, se: null, min: null, max: null, median: null, q1: null, q3: null, skewness: null, kurtosis: null, meanCi: null }
  }
  const sorted = [...xs].sort((a, b) => a - b)
  const m = mean(xs)
  const v = variance(xs)
  const s = Math.sqrt(v)
  const se = s / Math.sqrt(n)
  let skewness: number | null = null
  let kurtosis: number | null = null
  if (n >= 3 && s > 0) {
    const m2 = sum(xs.map((x) => (x - m) ** 2)) / n
    const m3 = sum(xs.map((x) => (x - m) ** 3)) / n
    const g1 = m3 / m2 ** 1.5
    skewness = (Math.sqrt(n * (n - 1)) / (n - 2)) * g1
    if (n >= 4) {
      const m4 = sum(xs.map((x) => (x - m) ** 4)) / n
      const g2 = m4 / m2 ** 2 - 3
      kurtosis = ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * g2 + 6)
    }
  }
  let meanCi: [number, number] | null = null
  if (n >= 2) {
    const t = tQuantile(1 - (1 - confidence) / 2, n - 1)
    meanCi = [m - t * se, m + t * se]
  }
  return {
    ...base,
    mean: m,
    sd: fin(s),
    variance: fin(v),
    se: fin(se),
    min: sorted[0],
    max: sorted[n - 1],
    median: quantile(sorted, 0.5),
    q1: quantile(sorted, 0.25),
    q3: quantile(sorted, 0.75),
    skewness,
    kurtosis,
    meanCi,
  }
}

// ---------- Tablica frekvencija ----------

export interface FrequencyRow<T extends string | number> {
  value: T
  count: number
  /** Postotak od svih zapisa (ukljucujuci nedostajuce). */
  percent: number
  /** Postotak od valjanih zapisa. */
  validPercent: number
  cumulativePercent: number
}

export interface FrequencyTable<T extends string | number> {
  rows: FrequencyRow<T>[]
  total: number
  valid: number
  missing: number
  decisions: string[]
}

/** Frekvencije; redoslijed kategorija je zadani `order` (ili uzlazno po vrijednosti). Nedostajuce su null/undefined/NaN/''. */
export function frequencyTable<T extends string | number>(values: readonly (T | null | undefined)[], opts: { order?: readonly T[] } = {}): FrequencyTable<T> {
  const counts = new Map<T, number>()
  let missing = 0
  for (const v of values) {
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) {
      missing++
      continue
    }
    counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  const keys = opts.order ? [...opts.order] : [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const unlisted = [...counts.keys()].filter((k) => !keys.includes(k))
  const all = [...keys, ...unlisted]
  const total = values.length
  const valid = total - missing
  let cum = 0
  const rows = all.map((value) => {
    const count = counts.get(value) ?? 0
    cum += count
    return {
      value,
      count,
      percent: total ? (100 * count) / total : NaN,
      validPercent: valid ? (100 * count) / valid : NaN,
      cumulativePercent: valid ? (100 * cum) / valid : NaN,
    }
  })
  const decisions = [`nedostajuce vrijednosti prikazane odvojeno (${missing}), valjani postotak racunat bez njih`]
  if (unlisted.length) decisions.push(`kategorije izvan zadanog redoslijeda dodane na kraj: ${unlisted.join(', ')}`)
  return { rows, total, valid, missing, decisions }
}

// ---------- Udjeli s intervalima pouzdanosti ----------

export type ProportionCiMethod = 'wilson' | 'clopper-pearson' | 'wald'

export interface ProportionResult {
  successes: number
  n: number
  proportion: number
  ci: [number, number]
  method: ProportionCiMethod
  confidence: number
  decisions: string[]
}

export function proportionCi(successes: number, n: number, opts: { method?: ProportionCiMethod; confidence?: number } = {}): ProportionResult {
  if (!Number.isInteger(successes) || !Number.isInteger(n) || n <= 0 || successes < 0 || successes > n) {
    throw new RangeError('proportionCi: uspjesi i n moraju biti cijeli brojevi, 0 <= uspjesi <= n, n > 0')
  }
  const method = opts.method ?? 'wilson'
  const confidence = opts.confidence ?? 0.95
  const alpha = 1 - confidence
  const p = successes / n
  let ci: [number, number]
  if (method === 'wald') {
    const z = normalQuantile(1 - alpha / 2)
    const h = z * Math.sqrt((p * (1 - p)) / n)
    ci = [Math.max(0, p - h), Math.min(1, p + h)]
  } else if (method === 'wilson') {
    const z = normalQuantile(1 - alpha / 2)
    const z2 = z * z
    const centre = (p + z2 / (2 * n)) / (1 + z2 / n)
    const h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n)
    ci = [Math.max(0, centre - h), Math.min(1, centre + h)]
  } else {
    const lo = successes === 0 ? 0 : betaQuantile(alpha / 2, successes, n - successes + 1)
    const hi = successes === n ? 1 : betaQuantile(1 - alpha / 2, successes + 1, n - successes)
    ci = [lo, hi]
  }
  const decisions = [`interval pouzdanosti: ${method} (${Math.round(confidence * 100)} %)`]
  if (method === 'wald' && (n * p < 10 || n * (1 - p) < 10)) decisions.push('Waldov interval je nepouzdan za male ocekivane brojeve; razmotriti Wilson ili Clopper-Pearson')
  return { successes, n, proportion: p, ci, method, confidence, decisions }
}

// ---------- Stope i indeksi s deklariranom osnovicom ----------

/** Relativna promjena u postocima; osnovica (pocetna vrijednost) je dio rezultata. */
export function percentChange(from: number, to: number): { value: number; unit: '%'; base: number } {
  if (!(from !== 0)) throw new RangeError('percentChange: osnovica je 0, relativna promjena nije definirana')
  return { value: ((to - from) / Math.abs(from)) * 100, unit: '%', base: from }
}

/** Razlika dviju stopa ili udjela (vec u postocima) u POSTOTNIM BODOVIMA, ne u postocima. */
export function percentagePointDifference(fromPercent: number, toPercent: number): { value: number; unit: 'postotni bod' } {
  return { value: toPercent - fromPercent, unit: 'postotni bod' }
}

/** Slozena prosjecna godisnja stopa rasta (CAGR) u postocima; `periods` je broj razdoblja (godina) izmedu dviju vrijednosti. */
export function cagr(first: number, last: number, periods: number): { value: number; unit: '% godisnje (CAGR)'; periods: number } {
  if (!(first > 0) || !(last > 0)) throw new RangeError('cagr: obje vrijednosti moraju biti pozitivne')
  if (!(periods > 0)) throw new RangeError('cagr: broj razdoblja mora biti pozitivan')
  return { value: ((last / first) ** (1 / periods) - 1) * 100, unit: '% godisnje (CAGR)', periods }
}

/** Aritmeticki prosjek godisnjih stopa: NIJE CAGR; ostavljen odvojeno da se razlika vidi i u kodu. */
export function meanOfRates(ratesPercent: readonly number[]): { value: number; unit: '% (aritmeticki prosjek stopa)' } {
  return { value: mean(ratesPercent), unit: '% (aritmeticki prosjek stopa)' }
}

/** Bazni indeks: svaka vrijednost naspram jedne zadane osnovne vrijednosti (osnova = 100). */
export function baseIndex(series: readonly number[], baseIndexPosition = 0, baseValue = 100): { kind: 'bazni'; baseIndexPosition: number; values: number[] } {
  const b = series[baseIndexPosition]
  if (!(b !== 0) || b === undefined) throw new RangeError('baseIndex: osnovna vrijednost je 0 ili ne postoji')
  return { kind: 'bazni', baseIndexPosition, values: series.map((v) => (v / b) * baseValue) }
}

/** Lancani indeks: svaka vrijednost naspram prethodne (prvi clan je null). */
export function chainIndex(series: readonly number[], baseValue = 100): { kind: 'lancani'; values: (number | null)[] } {
  return { kind: 'lancani', values: series.map((v, i) => (i === 0 ? null : series[i - 1] === 0 ? null : (v / series[i - 1]) * baseValue)) }
}

/** Realna vrijednost: nominalna podijeljena deflatorom (indeks cijena, osnova = `deflatorBase`). */
export function realValue(nominal: number, deflator: number, deflatorBase = 100): { value: number; basis: string } {
  if (!(deflator > 0)) throw new RangeError('realValue: deflator mora biti pozitivan')
  return { value: (nominal / deflator) * deflatorBase, basis: `stalne cijene, deflator s osnovom ${deflatorBase}` }
}

/** Stopa na `per` jedinica (npr. 100 000 stanovnika); nazivnik se zapisuje u rezultatu. */
export function ratePer(events: number, population: number, per: number): { value: number; per: number; denominator: number } {
  if (!(population > 0)) throw new RangeError('ratePer: nazivnik mora biti pozitivan')
  return { value: (events / population) * per, per, denominator: population }
}

/** Udjeli iz brojeva: zbroj je tocno 100 prije zaokruzivanja. */
export function shares(counts: readonly number[]): number[] {
  const total = sum(counts)
  if (!(total > 0)) throw new RangeError('shares: zbroj mora biti pozitivan')
  return counts.map((c) => (100 * c) / total)
}

/** Zbroj PRIKAZANIH (zaokruzenih) udjela; provjerava daje li 100 (greska `udjeli_zbroj` iz izvornika). */
export function displayedSharesSum(sharesPercent: readonly number[], decimals: number): { displayedSum: number; ok: boolean } {
  const f = 10 ** decimals
  const displayedSum = sum(sharesPercent.map((s) => Math.round(s * f) / f))
  return { displayedSum, ok: Math.abs(displayedSum - 100) < 1e-9 }
}
