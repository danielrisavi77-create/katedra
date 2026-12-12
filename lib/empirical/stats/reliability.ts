// Pouzdanost kodiranja (NOVA metoda u Katedri, nema je u katedra-pkg): Krippendorffova alfa i Cohenova kapa.
// Krippendorffova alfa: Krippendorff (2004), Hayes i Krippendorff (2007), doi:10.1080/19312450709336664.
//   alfa = 1 - Do/De preko matrice koincidencija; jedinice s manje od dvije vrijednosti nisu parljive i ne ulaze.
// Cohenova kapa: Cohen (1960), doi:10.1177/001316446002000104 (ponderirana: Cohen 1968, linearni i kvadratni ponderi).
// Cista, deterministicka aritmetika; paritet prema Python paketima `krippendorff` i scikit-learn u `stats-parity.test.ts`.

import { sum } from './descriptive'

export type Code = string | number | null | undefined
export type AlphaMetric = 'nominal' | 'ordinal' | 'interval'

/** Pragovi iz odjeljka E5 dizajna (Krippendorffovi pragovi; tocan navod potvrditi u izdanju koje se citira). */
export const ALPHA_THRESHOLDS = { conclusion: 0.8, tentative: 0.667 } as const
export type AlphaVerdict = 'zakljucak' | 'oprezni_zakljucak' | 'ne_koristiti' | 'nije_definirano'

export function alphaVerdict(alpha: number | null): AlphaVerdict {
  if (alpha === null || !Number.isFinite(alpha)) return 'nije_definirano'
  if (alpha >= ALPHA_THRESHOLDS.conclusion) return 'zakljucak'
  if (alpha >= ALPHA_THRESHOLDS.tentative) return 'oprezni_zakljucak'
  return 'ne_koristiti'
}

const isMissing = (v: Code): v is null | undefined => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) || v === ''

function orderedLevels(values: readonly (string | number)[], explicit?: readonly (string | number)[]): (string | number)[] {
  if (explicit) {
    const missing = values.filter((v) => !explicit.includes(v))
    if (missing.length) throw new RangeError(`reliability: vrijednost izvan zadanih razina: ${String(missing[0])}`)
    return [...explicit]
  }
  const uniq = [...new Set(values)]
  if (uniq.every((v) => typeof v === 'number')) return (uniq as number[]).sort((a, b) => a - b)
  return uniq.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
}

export interface KrippendorffResult {
  /** null kad je alfa nedefinirana (nema varijabilnosti u kodovima, De = 0, ili nema parljivih jedinica). */
  alpha: number | null
  metric: AlphaMetric
  levels: (string | number)[]
  /** Broj jedinica koje ulaze (barem dvije vrijednosti) i ukupan broj parljivih vrijednosti n. */
  unitsUsed: number
  unitsDropped: number
  pairableValues: number
  /** Opazena i ocekivana nesuglasnost. */
  observedDisagreement: number | null
  expectedDisagreement: number | null
  /** Postotak slaganja: udio koincidirajucih parova s istom vrijednoscu. */
  percentAgreement: number | null
  coincidence: number[][]
  verdict: AlphaVerdict
  decisions: string[]
}

/**
 * `ratings[coder][unit]`: kod ili null za nedostajucu vrijednost. Jedinica s manje od dvije vrijednosti se izostavlja
 * (i izvjestava u `unitsDropped`), nikad tiho ne mijenja rezultat.
 */
export function krippendorffAlpha(ratings: readonly (readonly Code[])[], opts: { metric?: AlphaMetric; levels?: readonly (string | number)[] } = {}): KrippendorffResult {
  const metric = opts.metric ?? 'nominal'
  if (!ratings.length) throw new RangeError('krippendorffAlpha: nema kodera')
  const units = ratings[0].length
  if (ratings.some((r) => r.length !== units)) throw new RangeError('krippendorffAlpha: svi koderi moraju imati isti broj jedinica')
  const present: (string | number)[] = []
  for (const r of ratings) for (const v of r) if (!isMissing(v)) present.push(v as string | number)
  const levels = orderedLevels(present, opts.levels)
  if (metric === 'interval' && levels.some((l) => typeof l !== 'number')) throw new RangeError('krippendorffAlpha: intervalna metrika trazi numericke kodove')
  if (metric === 'ordinal' && !opts.levels && levels.some((l) => typeof l !== 'number')) throw new RangeError('krippendorffAlpha: ordinalna metrika s tekstualnim kodovima trazi izricit redoslijed (`levels`)')
  const idx = new Map(levels.map((l, i) => [l, i]))
  const K = levels.length
  const o: number[][] = Array.from({ length: K }, () => new Array<number>(K).fill(0))
  let unitsUsed = 0
  for (let u = 0; u < units; u++) {
    const vals: number[] = []
    for (const r of ratings) {
      const v = r[u]
      if (!isMissing(v)) vals.push(idx.get(v as string | number) as number)
    }
    const m = vals.length
    if (m < 2) continue
    unitsUsed++
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) if (i !== j) o[vals[i]][vals[j]] += 1 / (m - 1)
  }
  const nc = o.map((row) => sum(row))
  const n = sum(nc)
  const decisions = [`metrika: ${metric}`, `jedinice s manje od dvije vrijednosti izostavljene (${units - unitsUsed} od ${units})`]
  const result = (alpha: number | null, Do: number | null, De: number | null, pa: number | null): KrippendorffResult => ({
    alpha, metric, levels, unitsUsed, unitsDropped: units - unitsUsed, pairableValues: n,
    observedDisagreement: Do, expectedDisagreement: De, percentAgreement: pa, coincidence: o, verdict: alphaVerdict(alpha), decisions,
  })
  if (n < 2) return result(null, null, null, null)
  const delta2 = (c: number, k: number): number => {
    if (c === k) return 0
    if (metric === 'nominal') return 1
    if (metric === 'interval') return ((levels[c] as number) - (levels[k] as number)) ** 2
    const [a, b] = c < k ? [c, k] : [k, c]
    let s = 0
    for (let g = a; g <= b; g++) s += nc[g]
    return (s - (nc[a] + nc[b]) / 2) ** 2
  }
  let dObs = 0
  let dExp = 0
  let agree = 0
  for (let c = 0; c < K; c++) {
    agree += o[c][c]
    for (let k = 0; k < K; k++) {
      const d = delta2(c, k)
      dObs += o[c][k] * d
      dExp += nc[c] * nc[k] * d
    }
  }
  const Do = dObs / n
  const De = dExp / (n * (n - 1))
  const pa = agree / n
  if (!(De > 0)) {
    decisions.push('alfa nije definirana: svi kodovi su jednaki (nema ocekivane nesuglasnosti)')
    return result(null, Do, De, pa)
  }
  return result(1 - Do / De, Do, De, pa)
}

export type KappaWeights = 'none' | 'linear' | 'quadratic'

export interface CohenKappaResult {
  kappa: number | null
  weights: KappaWeights
  n: number
  levels: (string | number)[]
  /** Opazeno i ocekivano slaganje (za ponderiranu kapu: 1 - ponderirana nesuglasnost). */
  observedAgreement: number
  expectedAgreement: number
  /** Postotak slaganja (nepondereni udio parova s istim kodom). */
  percentAgreement: number
  table: number[][]
  decisions: string[]
}

/** Cohenova kapa za dva kodera; parovi s nedostajucom vrijednoscu izostavljeni. */
export function cohenKappa(a: readonly Code[], b: readonly Code[], opts: { weights?: KappaWeights; levels?: readonly (string | number)[] } = {}): CohenKappaResult {
  if (a.length !== b.length) throw new RangeError('cohenKappa: koderi moraju imati isti broj jedinica')
  const weights = opts.weights ?? 'none'
  const pairs: [string | number, string | number][] = []
  for (let i = 0; i < a.length; i++) if (!isMissing(a[i]) && !isMissing(b[i])) pairs.push([a[i] as string | number, b[i] as string | number])
  const levels = orderedLevels(pairs.flat(), opts.levels)
  if (weights !== 'none' && !opts.levels && levels.some((l) => typeof l !== 'number')) throw new RangeError('cohenKappa: ponderirana kapa s tekstualnim kodovima trazi izricit redoslijed (`levels`)')
  const idx = new Map(levels.map((l, i) => [l, i]))
  const K = levels.length
  const table: number[][] = Array.from({ length: K }, () => new Array<number>(K).fill(0))
  for (const [x, y] of pairs) table[idx.get(x) as number][idx.get(y) as number]++
  const n = pairs.length
  const decisions = [`ponderi: ${weights}`, `parovi s nedostajucom vrijednoscu izostavljeni (${a.length - n})`]
  const rows = table.map((r) => sum(r))
  const cols = table[0] ? table[0].map((_, j) => sum(table.map((r) => r[j]))) : []
  const w = (i: number, j: number): number => (weights === 'none' ? (i === j ? 0 : 1) : weights === 'linear' ? Math.abs(i - j) / Math.max(1, K - 1) : ((i - j) / Math.max(1, K - 1)) ** 2)
  let dObs = 0
  let dExp = 0
  let diag = 0
  for (let i = 0; i < K; i++) {
    diag += table[i][i]
    for (let j = 0; j < K; j++) {
      dObs += w(i, j) * table[i][j]
      dExp += w(i, j) * ((rows[i] * cols[j]) / n)
    }
  }
  const percentAgreement = n ? diag / n : NaN
  if (!n || !(dExp > 0)) {
    decisions.push('kapa nije definirana: ocekivano slaganje je potpuno (jedna kategorija) ili nema parova')
    return { kappa: null, weights, n, levels, observedAgreement: n ? 1 - dObs / n : NaN, expectedAgreement: n ? 1 - dExp / n : NaN, percentAgreement, table, decisions }
  }
  return { kappa: 1 - dObs / dExp, weights, n, levels, observedAgreement: 1 - dObs / n, expectedAgreement: 1 - dExp / n, percentAgreement, table, decisions }
}
