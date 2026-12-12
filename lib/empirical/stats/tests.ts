// Inferencijalni testovi: hi-kvadrat (nezavisnost i slaganje) s provjerom ocekivanih brojeva i Cramerovim V, Studentov i
// Welchov t-test, Mann-Whitney, Pearsonova i Spearmanova korelacija. Cista aritmetika, bez mreze i modela.
// Zadane postavke koje inace lazu su JAVNE odluke (`decisions`): Welch (ne Student), izostavljanje praznih redaka i stupaca,
// asimptotski Mann-Whitney s korekcijom za vezane rangove i korekcijom kontinuiteta.

import { chi2Sf, normalQuantile, normalSf, tQuantile, tSf, tTwoSidedP } from './distributions'
import { mean, sd, sum, validNumbers, variance, type Num } from './descriptive'

export type Alternative = 'two-sided' | 'less' | 'greater'

// ---------- Hi-kvadrat ----------

export interface ChiSquareResult {
  chi2: number
  df: number
  p: number
  n: number
  rows: number
  cols: number
  observed: number[][]
  expected: number[][]
  /** Prilagodeni standardizirani reziduali (Haberman), po celiji. */
  adjustedResiduals: number[][]
  minExpected: number
  /** Udio celija s ocekivanim brojem < 5. */
  shareExpectedBelow5: number
  /** Cochranovo pravilo: nijedna celija < 1 i najvise 20 % celija < 5. */
  expectedCountsOk: boolean
  cramersV: number
  /** Samo za 2x2: Yatesova korekcija kontinuiteta. */
  yates: { chi2: number; p: number } | null
  decisions: string[]
  warnings: string[]
}

export function chiSquareIndependence(table: readonly (readonly number[])[]): ChiSquareResult {
  if (!table.length || table.some((r) => r.length !== table[0].length)) throw new RangeError('chiSquareIndependence: tablica mora biti pravokutna')
  if (table.some((r) => r.some((c) => !Number.isFinite(c) || c < 0))) throw new RangeError('chiSquareIndependence: brojevi moraju biti nenegativni')
  const decisions: string[] = []
  const warnings: string[] = []
  const rowKeep = table.map((r) => sum(r) > 0)
  const colKeep = table[0].map((_, j) => sum(table.map((r) => r[j])) > 0)
  const dropR = rowKeep.filter((k) => !k).length
  const dropC = colKeep.filter((k) => !k).length
  if (dropR || dropC) decisions.push(`izostavljeni prazni reci (${dropR}) i stupci (${dropC}) s nultim ukupnim brojem`)
  const observed = table.filter((_, i) => rowKeep[i]).map((r) => r.filter((_, j) => colKeep[j]))
  const R = observed.length
  const C = observed[0]?.length ?? 0
  if (R < 2 || C < 2) throw new RangeError('chiSquareIndependence: potrebna su najmanje dva neprazna retka i stupca')
  const rowSum = observed.map((r) => sum(r))
  const colSum = observed[0].map((_, j) => sum(observed.map((r) => r[j])))
  const n = sum(rowSum)
  const expected = observed.map((_, i) => colSum.map((cs) => (rowSum[i] * cs) / n))
  let chi2 = 0
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) chi2 += (observed[i][j] - expected[i][j]) ** 2 / expected[i][j]
  const df = (R - 1) * (C - 1)
  const adjustedResiduals = observed.map((r, i) =>
    r.map((o, j) => (o - expected[i][j]) / Math.sqrt(expected[i][j] * (1 - rowSum[i] / n) * (1 - colSum[j] / n))),
  )
  const flat = expected.flat()
  const minExpected = Math.min(...flat)
  const below5 = flat.filter((e) => e < 5).length / flat.length
  const expectedCountsOk = minExpected >= 1 && below5 <= 0.2
  if (!expectedCountsOk) warnings.push(`ocekivani brojevi premali (najmanji ${minExpected.toFixed(2)}, ${(below5 * 100).toFixed(0)} % celija < 5): hi-kvadrat nije pouzdan; spojiti kategorije ili koristiti egzaktni test`)
  const cramersV = Math.sqrt(chi2 / (n * Math.min(R - 1, C - 1)))
  let yates: ChiSquareResult['yates'] = null
  if (R === 2 && C === 2) {
    let y = 0
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) y += (Math.max(0, Math.abs(observed[i][j] - expected[i][j]) - 0.5)) ** 2 / expected[i][j]
    yates = { chi2: y, p: chi2Sf(y, 1) }
    decisions.push('tablica 2x2: uz Pearsonov hi-kvadrat izracunata je i Yatesova korekcija kontinuiteta')
  }
  decisions.push('Cramerov V bez korekcije pristranosti: sqrt(chi2 / (n * min(r-1, c-1)))')
  return { chi2, df, p: chi2Sf(chi2, df), n, rows: R, cols: C, observed, expected, adjustedResiduals, minExpected, shareExpectedBelow5: below5, expectedCountsOk, cramersV, yates, decisions, warnings }
}

export interface ChiSquareGofResult {
  chi2: number
  df: number
  p: number
  n: number
  expected: number[]
  minExpected: number
  decisions: string[]
  warnings: string[]
}

/** Hi-kvadrat slaganja; zadano ocekuje jednake udjele, inace `expectedShares` (zbroj 1). */
export function chiSquareGoodnessOfFit(observed: readonly number[], expectedShares?: readonly number[]): ChiSquareGofResult {
  if (observed.length < 2) throw new RangeError('chiSquareGoodnessOfFit: potrebne su najmanje dvije kategorije')
  const n = sum(observed)
  const shares = expectedShares ?? observed.map(() => 1 / observed.length)
  if (shares.length !== observed.length || Math.abs(sum(shares) - 1) > 1e-9) throw new RangeError('chiSquareGoodnessOfFit: ocekivani udjeli moraju imati zbroj 1')
  const expected = shares.map((s) => s * n)
  const chi2 = sum(observed.map((o, i) => (o - expected[i]) ** 2 / expected[i]))
  const df = observed.length - 1
  const minExpected = Math.min(...expected)
  const warnings = minExpected < 5 ? [`najmanji ocekivani broj je ${minExpected.toFixed(2)} (< 5): test nije pouzdan`] : []
  return { chi2, df, p: chi2Sf(chi2, df), n, expected, minExpected, decisions: [expectedShares ? 'ocekivani udjeli zadani izvana' : 'ocekivani udjeli jednaki'], warnings }
}

// ---------- t-testovi ----------

export interface TTestResult {
  variant: 'welch' | 'student'
  alternative: Alternative
  t: number
  df: number
  p: number
  n1: number
  n2: number
  mean1: number
  mean2: number
  sd1: number
  sd2: number
  meanDifference: number
  se: number
  ci: [number, number]
  confidence: number
  /** Cohenov d s udruzenom standardnom devijacijom (Hedgesov g nije racunat). */
  cohensD: number | null
  decisions: string[]
}

export function tTest(x: readonly Num[], y: readonly Num[], opts: { variant?: 'welch' | 'student'; alternative?: Alternative; confidence?: number } = {}): TTestResult {
  const variant = opts.variant ?? 'welch'
  const alternative = opts.alternative ?? 'two-sided'
  const confidence = opts.confidence ?? 0.95
  const a = validNumbers(x)
  const b = validNumbers(y)
  if (a.length < 2 || b.length < 2) throw new RangeError('tTest: svaka skupina treba najmanje 2 valjana opazanja')
  const n1 = a.length
  const n2 = b.length
  const m1 = mean(a)
  const m2 = mean(b)
  const v1 = variance(a)
  const v2 = variance(b)
  const diff = m1 - m2
  let se: number
  let df: number
  if (variant === 'welch') {
    const q1 = v1 / n1
    const q2 = v2 / n2
    se = Math.sqrt(q1 + q2)
    df = (q1 + q2) ** 2 / (q1 ** 2 / (n1 - 1) + q2 ** 2 / (n2 - 1))
  } else {
    df = n1 + n2 - 2
    const pooled = ((n1 - 1) * v1 + (n2 - 1) * v2) / df
    se = Math.sqrt(pooled * (1 / n1 + 1 / n2))
  }
  const t = diff / se
  const p = alternative === 'two-sided' ? tTwoSidedP(t, df) : alternative === 'greater' ? tSf(t, df) : tSf(-t, df)
  // Interval je uvijek dvostran; jednostrani test mijenja samo p.
  const crit = tQuantile(1 - (1 - confidence) / 2, df)
  const pooledSd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2))
  const decisions = [
    variant === 'welch' ? 'Welchov t-test (ne pretpostavlja jednake varijance; df po Welch-Satterthwaiteu)' : 'Studentov t-test (pretpostavlja jednake varijance)',
    `${alternative === 'two-sided' ? 'dvostrani' : 'jednostrani (' + alternative + ')'} test; interval pouzdanosti razlike je dvostran`,
    'nedostajuce vrijednosti izostavljene po skupini',
  ]
  return {
    variant, alternative, t, df, p, n1, n2, mean1: m1, mean2: m2, sd1: Math.sqrt(v1), sd2: Math.sqrt(v2),
    meanDifference: diff, se, ci: [diff - crit * se, diff + crit * se], confidence,
    cohensD: pooledSd > 0 ? diff / pooledSd : null, decisions,
  }
}

// ---------- Rangovi i Mann-Whitney ----------

/** Prosjecni rangovi (vezani dobivaju prosjek), ujedno zbroj (t^3 - t) po skupinama vezanih. */
export function rankAverage(xs: readonly number[]): { ranks: number[]; tieTerm: number } {
  const idx = xs.map((_, i) => i).sort((i, j) => xs[i] - xs[j] || i - j)
  const ranks = new Array<number>(xs.length)
  let tieTerm = 0
  for (let s = 0; s < idx.length; ) {
    let e = s
    while (e + 1 < idx.length && xs[idx[e + 1]] === xs[idx[s]]) e++
    const r = (s + e) / 2 + 1
    for (let k = s; k <= e; k++) ranks[idx[k]] = r
    const t = e - s + 1
    tieTerm += t ** 3 - t
    s = e + 1
  }
  return { ranks, tieTerm }
}

export interface MannWhitneyResult {
  /** U za prvu skupinu (kao scipy). */
  u1: number
  u2: number
  n1: number
  n2: number
  z: number | null
  p: number
  method: 'exact' | 'asymptotic'
  alternative: Alternative
  /** Rang-biserijalna korelacija 2*U1/(n1*n2) - 1 (velicina ucinka; pozitivna kad prva skupina ima vece rangove). */
  rankBiserial: number
  hasTies: boolean
  decisions: string[]
}

/** Egzaktna raspodjela U (bez vezanih), brojanje DP-om; vraca vjerojatnosti P(U = k). */
function mannWhitneyExactPmf(n1: number, n2: number): number[] {
  // f[i][j][k] preko rekurzije; koristimo jednodimenzionalni DP po brojanju kombinacija: broj nacina za U = k.
  const max = n1 * n2
  // dp[m][k] za (m, n2) s rekurzijom c(m, n, k) = c(m-1, n, k-n) + c(m, n-1, k)
  const memo = new Map<string, number[]>()
  const rec = (m: number, n: number): number[] => {
    const key = `${m},${n}`
    const hit = memo.get(key)
    if (hit) return hit
    let out: number[]
    if (m === 0 || n === 0) out = [1]
    else {
      const a = rec(m - 1, n)
      const b = rec(m, n - 1)
      out = new Array(m * n + 1).fill(0)
      for (let k = 0; k < a.length; k++) out[k + n] += a[k]
      for (let k = 0; k < b.length; k++) out[k] += b[k]
    }
    memo.set(key, out)
    return out
  }
  const counts = rec(n1, n2)
  let total = 0
  for (const c of counts) total += c
  const pmf = new Array<number>(max + 1).fill(0)
  counts.forEach((c, k) => (pmf[k] = c / total))
  return pmf
}

export function mannWhitney(
  x: readonly Num[],
  y: readonly Num[],
  opts: { alternative?: Alternative; method?: 'auto' | 'exact' | 'asymptotic'; continuity?: boolean } = {},
): MannWhitneyResult {
  const alternative = opts.alternative ?? 'two-sided'
  const continuity = opts.continuity ?? true
  const a = validNumbers(x)
  const b = validNumbers(y)
  const n1 = a.length
  const n2 = b.length
  if (!n1 || !n2) throw new RangeError('mannWhitney: svaka skupina treba najmanje 1 valjano opazanje')
  const n = n1 + n2
  const { ranks, tieTerm } = rankAverage([...a, ...b])
  const r1 = sum(ranks.slice(0, n1))
  const u1 = r1 - (n1 * (n1 + 1)) / 2
  const u2 = n1 * n2 - u1
  const hasTies = tieTerm > 0
  const requested = opts.method ?? 'auto'
  const method: 'exact' | 'asymptotic' = requested === 'auto' ? (!hasTies && n1 <= 8 && n2 <= 8 ? 'exact' : 'asymptotic') : requested
  if (method === 'exact' && hasTies) throw new RangeError('mannWhitney: egzaktni test nije valjan uz vezane rangove')
  const decisions: string[] = []
  let p: number
  let z: number | null = null
  if (method === 'exact') {
    const pmf = mannWhitneyExactPmf(n1, n2)
    let cdf = 0
    let sf = 0
    for (let k = 0; k < pmf.length; k++) {
      if (k <= u1 + 1e-9) cdf += pmf[k]
      if (k >= u1 - 1e-9) sf += pmf[k]
    }
    p = alternative === 'two-sided' ? Math.min(1, 2 * Math.min(cdf, sf)) : alternative === 'greater' ? sf : cdf
    decisions.push('egzaktna raspodjela U (bez vezanih rangova)')
  } else {
    const mu = (n1 * n2) / 2
    const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - tieTerm / (n * (n - 1))))
    const cc = continuity ? 0.5 : 0
    if (alternative === 'two-sided') {
      const uMax = Math.max(u1, u2)
      z = (uMax - mu - cc) / sigma
      p = Math.min(1, 2 * normalSf(z))
    } else if (alternative === 'greater') {
      z = (u1 - mu - cc) / sigma
      p = normalSf(z)
    } else {
      z = (u2 - mu - cc) / sigma
      p = normalSf(z)
      z = -z
    }
    decisions.push(`asimptotska aproksimacija normalnom razdiobom${hasTies ? ', korekcija varijance za vezane rangove' : ''}${continuity ? ', korekcija kontinuiteta 0,5' : ''}`)
  }
  decisions.push('nedostajuce vrijednosti izostavljene po skupini')
  return { u1, u2, n1, n2, z, p, method, alternative, rankBiserial: (2 * u1) / (n1 * n2) - 1, hasTies, decisions }
}

// ---------- Korelacija ----------

export interface CorrelationResult {
  method: 'pearson' | 'spearman'
  r: number
  n: number
  df: number
  t: number
  /** Dvostrani p preko t-razdiobe s n-2 stupnjeva slobode (isto kao scipy). */
  p: number
  /** Fisherov z-interval (samo Pearson, n > 3). */
  ci: [number, number] | null
  confidence: number
  decisions: string[]
}

function pairedValid(x: readonly Num[], y: readonly Num[]): [number[], number[]] {
  if (x.length !== y.length) throw new RangeError('korelacija: nizovi moraju biti jednake duljine')
  const a: number[] = []
  const b: number[] = []
  for (let i = 0; i < x.length; i++) {
    const u = x[i]
    const v = y[i]
    if (typeof u === 'number' && Number.isFinite(u) && typeof v === 'number' && Number.isFinite(v)) {
      a.push(u)
      b.push(v)
    }
  }
  return [a, b]
}

function pearsonR(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a)
  const mb = mean(b)
  const sab = sum(a.map((u, i) => (u - ma) * (b[i] - mb)))
  const saa = sum(a.map((u) => (u - ma) ** 2))
  const sbb = sum(b.map((v) => (v - mb) ** 2))
  return sab / Math.sqrt(saa * sbb)
}

function correlationResult(method: 'pearson' | 'spearman', r: number, n: number, confidence: number, extra: string[]): CorrelationResult {
  const df = n - 2
  const rc = Math.max(-1, Math.min(1, r))
  const t = Math.abs(rc) === 1 ? (rc > 0 ? Infinity : -Infinity) : (rc * Math.sqrt(df)) / Math.sqrt(1 - rc * rc)
  const p = Math.abs(rc) === 1 ? 0 : tTwoSidedP(t, df)
  let ci: [number, number] | null = null
  if (method === 'pearson' && n > 3 && Math.abs(rc) < 1) {
    const z = Math.atanh(rc)
    const h = normalQuantile(1 - (1 - confidence) / 2) / Math.sqrt(n - 3)
    ci = [Math.tanh(z - h), Math.tanh(z + h)]
  }
  return { method, r: rc, n, df, t, p, ci, confidence, decisions: ['parovi s nedostajucom vrijednoscu izostavljeni u cijelosti (listwise po paru)', ...extra] }
}

export function pearson(x: readonly Num[], y: readonly Num[], opts: { confidence?: number } = {}): CorrelationResult {
  const [a, b] = pairedValid(x, y)
  if (a.length < 3) throw new RangeError('pearson: potrebna su najmanje 3 valjana para')
  if (sd(a) === 0 || sd(b) === 0) throw new RangeError('pearson: jedna varijabla je konstantna, korelacija nije definirana')
  return correlationResult('pearson', pearsonR(a, b), a.length, opts.confidence ?? 0.95, ['dvostrani p iz t-razdiobe s n-2 stupnjeva slobode; interval Fisherovom z-transformacijom'])
}

export function spearman(x: readonly Num[], y: readonly Num[], opts: { confidence?: number } = {}): CorrelationResult {
  const [a, b] = pairedValid(x, y)
  if (a.length < 3) throw new RangeError('spearman: potrebna su najmanje 3 valjana para')
  if (sd(a) === 0 || sd(b) === 0) throw new RangeError('spearman: jedna varijabla je konstantna, korelacija nije definirana')
  const r = pearsonR(rankAverage(a).ranks, rankAverage(b).ranks)
  return correlationResult('spearman', r, a.length, opts.confidence ?? 0.95, ['Pearsonov r nad prosjecnim rangovima (vezani dobivaju prosjek); p iz t-razdiobe s n-2 stupnjeva slobode'])
}
