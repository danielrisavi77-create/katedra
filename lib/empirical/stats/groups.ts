// Dopuna jezgre za podatke studenta: jednosmjerna ANOVA, Kruskal-Wallisov test, t-test za zavisne uzorke i Cronbachova
// alfa. Čiste funkcije nad razdiobama jezgre; paritet prema scipy i statsmodels je u student-data-parity.test.ts.
import { mean, quantile, sd, sum, validNumbers, variance, type Num } from './descriptive'
import { betaI, chi2Sf, tQuantile, tTwoSidedP } from './distributions'
import { rankAverage } from './tests'

/** Gornji rep F-razdiobe. */
export function fSf(f: number, df1: number, df2: number): number {
  if (!(f > 0)) return 1
  return betaI(df2 / (df2 + df1 * f), df2 / 2, df1 / 2)
}

export interface AnovaResult { f: number; dfBetween: number; dfWithin: number; p: number; n: number; etaSquared: number }

export function oneWayAnova(groups: readonly (readonly Num[])[]): AnovaResult {
  const clean = groups.map(validNumbers)
  if (clean.length < 2 || clean.some((g) => g.length < 2)) throw new RangeError('oneWayAnova: svaka skupina treba najmanje 2 valjana opažanja')
  const all = clean.flat()
  const grand = mean(all)
  const between = sum(clean.map((g) => g.length * (mean(g) - grand) ** 2))
  const within = sum(clean.map((g) => variance(g) * (g.length - 1)))
  if (!(within > 0)) throw new RangeError('oneWayAnova: unutar skupina nema raspršenja')
  const dfBetween = clean.length - 1
  const dfWithin = all.length - clean.length
  const f = between / dfBetween / (within / dfWithin)
  return { f, dfBetween, dfWithin, p: fSf(f, dfBetween, dfWithin), n: all.length, etaSquared: between / (between + within) }
}

/** Jednakost varijanci: ANOVA nad apsolutnim odstupanjima od medijana skupine (Brown-Forsythe, scipy `levene(center='median')`). */
export function levene(groups: readonly (readonly Num[])[]): AnovaResult {
  return oneWayAnova(groups.map((group) => {
    const clean = validNumbers(group)
    const middle = quantile([...clean].sort((a, b) => a - b), 0.5)
    return clean.map((value) => Math.abs(value - middle))
  }))
}

export interface KruskalResult { h: number; df: number; p: number; n: number; epsilonSquared: number }

export function kruskalWallis(groups: readonly (readonly Num[])[]): KruskalResult {
  const clean = groups.map(validNumbers)
  if (clean.length < 2 || clean.some((g) => !g.length)) throw new RangeError('kruskalWallis: svaka skupina treba barem jedno valjano opažanje')
  const all = clean.flat()
  const n = all.length
  const { ranks, tieTerm } = rankAverage(all)
  const correction = 1 - tieTerm / (n ** 3 - n)
  if (!(correction > 0)) throw new RangeError('kruskalWallis: sve su vrijednosti jednake')
  let at = 0
  const rankTerm = sum(clean.map((g) => {
    const total = sum(ranks.slice(at, at + g.length))
    at += g.length
    return total ** 2 / g.length
  }))
  const h = ((12 / (n * (n + 1))) * rankTerm - 3 * (n + 1)) / correction
  return { h, df: clean.length - 1, p: chi2Sf(h, clean.length - 1), n, epsilonSquared: h / (n - 1) }
}

export interface PairedTResult { t: number; df: number; p: number; n: number; meanDifference: number; sdDifference: number; ci: [number, number]; dz: number }

/** Razlika je druga mjera minus prva (poslije minus prije), samo nad ispitanicima s objema vrijednostima. */
export function pairedT(before: readonly Num[], after: readonly Num[]): PairedTResult {
  if (before.length !== after.length) throw new RangeError('pairedT: nizovi moraju biti jednake duljine')
  const diffs = before.flatMap((b, i) => {
    const a = after[i]
    return typeof b === 'number' && typeof a === 'number' && Number.isFinite(b) && Number.isFinite(a) ? [a - b] : []
  })
  if (diffs.length < 2) throw new RangeError('pairedT: potrebna su najmanje 2 potpuna para')
  const spread = sd(diffs)
  if (!(spread > 0)) throw new RangeError('pairedT: sve su razlike jednake')
  const n = diffs.length
  const md = mean(diffs)
  const se = spread / Math.sqrt(n)
  const q = tQuantile(0.975, n - 1)
  return { t: md / se, df: n - 1, p: tTwoSidedP(md / se, n - 1), n, meanDifference: md, sdDifference: spread, ci: [md - q * se, md + q * se], dz: md / spread }
}

/** Cronbachova alfa nad ispitanicima s odgovorom na sve čestice (redak = ispitanik). */
export function cronbachAlpha(rows: readonly (readonly Num[])[]): { alpha: number; n: number; items: number } {
  const items = rows[0]?.length ?? 0
  if (items < 2) throw new RangeError('cronbachAlpha: potrebne su najmanje 2 čestice')
  const complete = rows.map(validNumbers).filter((row) => row.length === items)
  if (complete.length < 3) throw new RangeError('cronbachAlpha: potrebna su najmanje 3 potpuna ispitanika')
  const totalVariance = variance(complete.map((row) => sum(row)))
  if (!(totalVariance > 0)) throw new RangeError('cronbachAlpha: ukupni rezultat nema raspršenja')
  const itemVariance = sum(Array.from({ length: items }, (_, j) => variance(complete.map((row) => row[j]))))
  return { alpha: (items / (items - 1)) * (1 - itemVariance / totalVariance), n: complete.length, items }
}
