// Regresija (WP-S3): OLS i WLS s robusnim pogreškama (HC0 do HC3, zadano HC1), logistička regresija (IRLS/Newton) i panel s
// fiksnim efektima (unutarnji estimator, zaseban korak). Čista aritmetika bez mreže i modela; isti ulaz daje isti izlaz.
// Paritet: statsmodels (`fixtures/gen-regression-reference.py`). Model nikad ne računa; svaka zadana postavka koja bi inače
// bila skrivena (robusni oblik, izbačeni retci, težine, df) upisuje se u `decisions`.
// Linearna algebra ide kroz Householderov QR, ne kroz normalne jednadžbe, pa je rješenje stabilno i kad su stupci velikih
// razmjera (npr. godine). Savršena kolinearnost je pogreška, ne tiha procjena.

import type { StatMethodId } from '../types'
import { betaI, chi2Sf, normalSf, tQuantile, tSf, tTwoSidedP, normalQuantile } from './distributions'
import { sum } from './descriptive'

type Num = number | null | undefined
type Matrix = number[][]

export type CovType = 'nonrobust' | 'HC0' | 'HC1' | 'HC2' | 'HC3'
export type LogitCovType = 'nonrobust' | 'HC0' | 'HC1'

export interface Predictor {
  name: string
  values: readonly Num[]
}

export interface Coefficient {
  term: string
  estimate: number
  se: number
  /** t (OLS, panel) ili z (logistička). */
  statistic: number
  p: number
  ci: [number, number]
}

export interface LogitCoefficient extends Coefficient {
  oddsRatio: number
  oddsRatioCi: [number, number]
}

// ---------- linearna algebra ----------

interface Qr {
  Q: Matrix
  R: Matrix
}

/** Tanki Householderov QR (X je n x k, n >= k). Savršeno kolinearan stupac baca RangeError s imenom stupca. */
function qrThin(X: Matrix, names: readonly string[]): Qr {
  const n = X.length
  const k = X[0]?.length ?? 0
  if (n < k) throw new RangeError(`regresija: premalo opažanja (${n}) za ${k} parametara`)
  const A = X.map((r) => [...r])
  const colNorm = Array.from({ length: k }, (_, j) => Math.sqrt(sum(X.map((r) => r[j] * r[j]))))
  const vs: number[][] = []
  for (let j = 0; j < k; j++) {
    const m = n - j
    const x = new Array<number>(m)
    for (let i = 0; i < m; i++) x[i] = A[j + i][j]
    const nx = Math.sqrt(sum(x.map((v) => v * v)))
    if (!(nx > 1e-9 * (colNorm[j] || 1))) throw new RangeError(`regresija: savršena kolinearnost, stupac "${names[j]}" je linearna kombinacija prethodnih ili je konstantan`)
    const alpha = x[0] > 0 ? -nx : nx
    const v = x.slice()
    v[0] -= alpha
    const nv = Math.sqrt(sum(v.map((e) => e * e)))
    for (let i = 0; i < m; i++) v[i] /= nv
    for (let c = j; c < k; c++) {
      let dot = 0
      for (let i = 0; i < m; i++) dot += v[i] * A[j + i][c]
      for (let i = 0; i < m; i++) A[j + i][c] -= 2 * v[i] * dot
    }
    vs.push(v)
  }
  const R: Matrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (j >= i ? A[i][j] : 0)))
  const Q: Matrix = Array.from({ length: n }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)))
  for (let j = k - 1; j >= 0; j--) {
    const v = vs[j]
    const m = n - j
    for (let c = 0; c < k; c++) {
      let dot = 0
      for (let i = 0; i < m; i++) dot += v[i] * Q[j + i][c]
      for (let i = 0; i < m; i++) Q[j + i][c] -= 2 * v[i] * dot
    }
  }
  for (let j = 0; j < k; j++) if (!(Math.abs(R[j][j]) > 1e-9 * (colNorm[j] || 1))) throw new RangeError(`regresija: savršena kolinearnost, stupac "${names[j]}"`)
  return { Q, R }
}

function backSolve(R: Matrix, b: readonly number[]): number[] {
  const k = R.length
  const x = new Array<number>(k).fill(0)
  for (let i = k - 1; i >= 0; i--) {
    let s = b[i]
    for (let j = i + 1; j < k; j++) s -= R[i][j] * x[j]
    x[i] = s / R[i][i]
  }
  return x
}

/** Inverz gornje trokutaste matrice. */
function invUpper(R: Matrix): Matrix {
  const k = R.length
  const cols = Array.from({ length: k }, (_, c) => backSolve(R, Array.from({ length: k }, (_, i) => (i === c ? 1 : 0))))
  return Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => cols[j][i]))
}

const matT = (A: Matrix): Matrix => (A.length ? A[0].map((_, j) => A.map((r) => r[j])) : [])
function matMul(A: Matrix, B: Matrix): Matrix {
  const Bt = matT(B)
  return A.map((r) => Bt.map((c) => sum(r.map((v, i) => v * c[i]))))
}
const matVec = (A: Matrix, v: readonly number[]): number[] => A.map((r) => sum(r.map((x, i) => x * v[i])))

/** (X'X)^-1 = R^-1 R^-T. */
function xtxInverse(R: Matrix): Matrix {
  const Ri = invUpper(R)
  return matMul(Ri, matT(Ri))
}

/** Inverz male simetrične matrice (Gauss-Jordan s djelomičnim pivotiranjem). */
function invertSmall(M: Matrix): Matrix {
  const k = M.length
  const A = M.map((r, i) => [...r, ...Array.from({ length: k }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < k; c++) {
    let p = c
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-300) throw new RangeError('regresija: singularna kovarijacijska matrica')
    ;[A[c], A[p]] = [A[p], A[c]]
    const d = A[c][c]
    for (let j = 0; j < 2 * k; j++) A[c][j] /= d
    for (let r = 0; r < k; r++) {
      if (r === c) continue
      const f = A[r][c]
      if (f !== 0) for (let j = 0; j < 2 * k; j++) A[r][j] -= f * A[c][j]
    }
  }
  return A.map((r) => r.slice(k))
}

function fSf(f: number, df1: number, df2: number): number {
  if (!(f > 0)) return 1
  return betaI(df2 / (df2 + df1 * f), df2 / 2, df1 / 2)
}

// ---------- priprema ulaza (listwise brisanje) ----------

interface Prepared {
  rows: number[] // izvorni indeksi zadržanih redaka
  y: number[]
  cols: number[][] // po predikoru
  w: number[] | null
  dropped: { missing: number; zeroWeight: number }
}

function prepare(y: readonly Num[], predictors: readonly Predictor[], weights: readonly Num[] | null | undefined, fn: string): Prepared {
  if (!predictors.length) throw new RangeError(`${fn}: potreban je barem jedan prediktor`)
  const n = y.length
  for (const p of predictors) if (p.values.length !== n) throw new RangeError(`${fn}: prediktor "${p.name}" ima ${p.values.length} vrijednosti, ishod ${n}`)
  if (weights && weights.length !== n) throw new RangeError(`${fn}: težine imaju ${weights.length} vrijednosti, ishod ${n}`)
  const names = predictors.map((p) => p.name)
  if (new Set(names).size !== names.length) throw new RangeError(`${fn}: imena prediktora moraju biti jedinstvena`)
  const rows: number[] = []
  let missing = 0
  let zeroWeight = 0
  for (let i = 0; i < n; i++) {
    const vals = [y[i], ...predictors.map((p) => p.values[i]), ...(weights ? [weights[i]] : [])]
    if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      missing++
      continue
    }
    if (weights) {
      const w = weights[i] as number
      if (w < 0) throw new RangeError(`${fn}: težine ne smiju biti negativne`)
      if (w === 0) {
        zeroWeight++
        continue
      }
    }
    rows.push(i)
  }
  return {
    rows,
    y: rows.map((i) => y[i] as number),
    cols: predictors.map((p) => rows.map((i) => p.values[i] as number)),
    w: weights ? rows.map((i) => weights[i] as number) : null,
    dropped: { missing, zeroWeight },
  }
}

function dropDecisions(d: Prepared['dropped'], used: number, total: number): string[] {
  const out: string[] = []
  if (d.missing) out.push(`izbrisano listwise ${d.missing} od ${total} redaka zbog nedostajućih vrijednosti (analizirano ${used})`)
  if (d.zeroWeight) out.push(`izbačeno ${d.zeroWeight} redaka s težinom 0`)
  return out
}

// ---------- OLS / WLS ----------

export interface OlsInput {
  y: readonly Num[]
  predictors: readonly Predictor[]
  /** Analitičke težine (WLS), npr. težina ankete. Retci bez težine ili s težinom 0 ne ulaze. */
  weights?: readonly Num[] | null
  intercept?: boolean
  /** Zadano HC1 (metoda `ols_hc1`). */
  cov?: CovType
  alpha?: number
}

export interface OlsResult {
  method: StatMethodId
  n: number
  k: number
  dfResid: number
  coefficients: Coefficient[]
  cov: CovType
  r2: number
  r2Adj: number
  /** F prema odabranoj kovarijaciji: klasični F uz `nonrobust`, inače Waldov F (kao statsmodels `fvalue`). */
  fTest: { value: number; df1: number; df2: number; p: number; robust: boolean }
  fClassic: { value: number; df1: number; df2: number; p: number }
  sigma: number
  ssr: number
  logLik: number
  aic: number
  bic: number
  vif: { term: string; vif: number }[]
  residuals: {
    durbinWatson: number
    skewness: number
    kurtosis: number
    jarqueBera: { stat: number; p: number }
    /** Breusch-Pagan (studentizirani, Koenker); null uz težine. */
    breuschPagan: { lm: number; p: number } | null
    maxLeverage: number | null
    maxCooksD: number | null
  }
  decisions: string[]
  warnings: string[]
}

function sandwichFactor(cov: CovType, n: number, k: number, h: number): number {
  switch (cov) {
    case 'HC0':
      return 1
    case 'HC1':
      return n / (n - k)
    case 'HC2':
      return 1 / (1 - h)
    case 'HC3':
      return 1 / (1 - h) ** 2
    default:
      return 1
  }
}

export function ols(input: OlsInput): OlsResult {
  const cov = input.cov ?? 'HC1'
  const alpha = input.alpha ?? 0.05
  const intercept = input.intercept ?? true
  const total = input.y.length
  const prep = prepare(input.y, input.predictors, input.weights, 'ols')
  const n = prep.rows.length
  const names = [...(intercept ? ['(konstanta)'] : []), ...input.predictors.map((p) => p.name)]
  const k = names.length
  const rawX: Matrix = prep.rows.map((_, i) => [...(intercept ? [1] : []), ...prep.cols.map((c) => c[i])])
  const w = prep.w
  const sw = w ? w.map(Math.sqrt) : null
  const Xw = sw ? rawX.map((r, i) => r.map((v) => v * sw[i])) : rawX
  const yw = sw ? prep.y.map((v, i) => v * sw[i]) : prep.y
  const dfResid = n - k
  if (dfResid < 1) throw new RangeError(`ols: premalo opažanja (${n}) za ${k} parametara`)
  const { Q, R } = qrThin(Xw, names)
  const beta = backSolve(R, matVec(matT(Q), yw))
  const fitted = matVec(Xw, beta)
  const ew = yw.map((v, i) => v - fitted[i])
  const ssr = sum(ew.map((e) => e * e))
  const hat = Q.map((r) => sum(r.map((v) => v * v)))
  const XtXi = xtxInverse(R)
  const sigma2 = ssr / dfResid

  let V: Matrix
  if (cov === 'nonrobust') V = XtXi.map((r) => r.map((v) => v * sigma2))
  else {
    const meat: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0))
    for (let i = 0; i < n; i++) {
      const f = ew[i] * ew[i] * sandwichFactor(cov, n, k, hat[i])
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) meat[a][b] += f * Xw[i][a] * Xw[i][b]
    }
    V = matMul(matMul(XtXi, meat), XtXi)
  }
  const tCrit = tQuantile(1 - alpha / 2, dfResid)
  const coefficients: Coefficient[] = beta.map((b, j) => {
    const se = Math.sqrt(V[j][j])
    const t = b / se
    return { term: names[j], estimate: b, se, statistic: t, p: tTwoSidedP(t, dfResid), ci: [b - tCrit * se, b + tCrit * se] }
  })

  // R2 i F (kao statsmodels: za WLS ponderirani centrirani zbroj kvadrata)
  const wy = w ?? prep.y.map(() => 1)
  const sw1 = sum(wy)
  const ybar = intercept ? sum(prep.y.map((v, i) => v * wy[i])) / sw1 : 0
  const tss = sum(prep.y.map((v, i) => wy[i] * (v - ybar) ** 2))
  const dfModel = k - (intercept ? 1 : 0)
  const r2 = 1 - ssr / tss
  const r2Adj = 1 - ((n - (intercept ? 1 : 0)) / dfResid) * (1 - r2)
  const fClassicValue = dfModel > 0 ? (tss - ssr) / dfModel / (ssr / dfResid) : NaN
  const fClassic = { value: fClassicValue, df1: dfModel, df2: dfResid, p: fSf(fClassicValue, dfModel, dfResid) }
  let fTest: OlsResult['fTest'] = { ...fClassic, robust: false }
  if (cov !== 'nonrobust' && dfModel > 0) {
    const idx = Array.from({ length: k }, (_, j) => j).filter((j) => !(intercept && j === 0))
    const bS = idx.map((j) => beta[j])
    const Vs = idx.map((a) => idx.map((b) => V[a][b]))
    const Vi = invertSmall(Vs)
    const wald = sum(bS.map((bv, a) => bv * sum(bS.map((bw, b) => Vi[a][b] * bw))))
    const fv = wald / dfModel
    fTest = { value: fv, df1: dfModel, df2: dfResid, p: fSf(fv, dfModel, dfResid), robust: true }
  }

  const logLik = -(n / 2) * (Math.log(2 * Math.PI) + Math.log(ssr / n) + 1) + (w ? 0.5 * sum(w.map(Math.log)) : 0)
  const aic = -2 * logLik + 2 * k
  const bic = -2 * logLik + k * Math.log(n)

  // VIF (na nepoteženoj matrici dizajna; konstanta je u pomoćnoj regresiji ako je u modelu)
  const vif: OlsResult['vif'] = input.predictors.map((p, j) => {
    if (input.predictors.length === 1) return { term: p.name, vif: 1 }
    const others = prep.cols.filter((_, c) => c !== j)
    const Xa: Matrix = prep.rows.map((_, i) => [...(intercept ? [1] : []), ...others.map((c) => c[i])])
    const an = [...(intercept ? ['(konstanta)'] : []), ...input.predictors.filter((_, c) => c !== j).map((q) => q.name)]
    const { Q: Qa, R: Ra } = qrThin(Xa, an)
    const ba = backSolve(Ra, matVec(matT(Qa), prep.cols[j]))
    const fit = matVec(Xa, ba)
    const ssrA = sum(prep.cols[j].map((v, i) => (v - fit[i]) ** 2))
    const mj = intercept ? sum(prep.cols[j]) / n : 0
    const tssA = sum(prep.cols[j].map((v) => (v - mj) ** 2))
    return { term: p.name, vif: tssA / ssrA }
  })

  // reziduali (na ponderiranim ostacima, kao statsmodels `wresid`)
  const e = ew
  const dw = sum(e.slice(1).map((v, i) => (v - e[i]) ** 2)) / sum(e.map((v) => v * v))
  const eMean = sum(e) / n // centrirano (kao statsmodels); uz konstantu i bez težina je 0
  const ec = e.map((v) => v - eMean)
  const m2 = sum(ec.map((v) => v * v)) / n
  const skew = sum(ec.map((v) => v ** 3)) / n / m2 ** 1.5
  const kurt = sum(ec.map((v) => v ** 4)) / n / m2 ** 2
  const jb = (n / 6) * (skew * skew + ((kurt - 3) * (kurt - 3)) / 4)
  let bp: OlsResult['residuals']['breuschPagan'] = null
  if (!w && dfModel > 0 && intercept) {
    const e2 = e.map((v) => v * v)
    const { Q: Qb, R: Rb } = qrThin(Xw, names)
    const bb = backSolve(Rb, matVec(matT(Qb), e2))
    const fit = matVec(Xw, bb)
    const m = sum(e2) / n
    const r2b = 1 - sum(e2.map((v, i) => (v - fit[i]) ** 2)) / sum(e2.map((v) => (v - m) ** 2))
    bp = { lm: n * r2b, p: chi2Sf(n * r2b, dfModel) }
  }
  const maxLeverage = w ? null : Math.max(...hat)
  const maxCooksD = w ? null : Math.max(...e.map((ei, i) => ((ei * ei) / (k * sigma2)) * (hat[i] / (1 - hat[i]) ** 2)))

  const decisions: string[] = [...dropDecisions(prep.dropped, n, total)]
  decisions.push(
    cov === 'nonrobust'
      ? 'standardne pogreške: klasične (pretpostavka homoskedastičnosti)'
      : `standardne pogreške: heteroskedastično robusne ${cov}${cov === 'HC1' ? ' (korekcija n/(n-k), zadano)' : ''}; t-razdioba s ${dfResid} stupnjeva slobode`,
  )
  decisions.push(intercept ? 'model s konstantom; R² je centriran' : 'model bez konstante; R² je necentriran')
  if (w) {
    decisions.push('ponderirani najmanji kvadrati (analitičke težine): sve veličine na ponderiranim ostacima; težine ankete nisu procjena dizajna uzorka (bez slojeva i klastera)')
    decisions.push('VIF je na nepoteženoj matrici dizajna; Breusch-Pagan, poluga i Cookova udaljenost se uz težine ne računaju')
  }
  decisions.push('prediktori se uzimaju kakvi jesu: kategorije moraju biti unaprijed pretvorene u 0/1 pokazatelje, bez automatskog odabira modela')
  decisions.push(fTest.robust ? 'F-test cijelog modela je Waldov F s odabranom robusnom kovarijancom' : 'F-test cijelog modela je klasični F iz zbrojeva kvadrata')

  const warnings: string[] = []
  if (dfResid < 10) warnings.push(`malo stupnjeva slobode (${dfResid}): procjene su nestabilne`)
  for (const v of vif) if (v.vif > 10) warnings.push(`VIF za "${v.term}" iznosi ${v.vif.toFixed(1)} (> 10): jaka multikolinearnost`)
  if (bp && bp.p < 0.05 && cov === 'nonrobust') warnings.push('Breusch-Pagan upućuje na heteroskedastičnost, a odabrane su klasične standardne pogreške; koristiti robusne (HC1 ili HC3)')
  if (jb < Infinity && chi2Sf(jb, 2) < 0.05) warnings.push('Jarque-Bera odbacuje normalnost reziduala; t i F vrijede asimptotski')
  if (!w && (dw < 1.5 || dw > 2.5)) warnings.push(`Durbin-Watson ${dw.toFixed(2)} izvan 1,5 do 2,5: moguća autokorelacija (smisleno samo ako je redoslijed redaka vremenski)`)
  if (maxCooksD !== null && maxCooksD > 1) warnings.push(`najveća Cookova udaljenost ${maxCooksD.toFixed(2)} > 1: utjecajno opažanje`)

  return {
    method: 'ols_hc1',
    n,
    k,
    dfResid,
    coefficients,
    cov,
    r2,
    r2Adj,
    fTest,
    fClassic,
    sigma: Math.sqrt(sigma2),
    ssr,
    logLik,
    aic,
    bic,
    vif,
    residuals: { durbinWatson: dw, skewness: skew, kurtosis: kurt, jarqueBera: { stat: jb, p: chi2Sf(jb, 2) }, breuschPagan: bp, maxLeverage, maxCooksD },
    decisions,
    warnings,
  }
}

// ---------- logistička regresija ----------

export interface LogisticInput {
  /** Ishod 0 ili 1. */
  y: readonly Num[]
  predictors: readonly Predictor[]
  /** Frekvencijske težine (opažanje se računa `w` puta). */
  weights?: readonly Num[] | null
  intercept?: boolean
  /** Zadano nonrobust. HC1 je HC0 s korekcijom n/(n-k) (statsmodels GLM HC1 je bez nje: usporedba samo uz HC0). */
  cov?: LogitCovType
  alpha?: number
  maxIter?: number
}

export interface LogisticResult {
  method: StatMethodId
  n: number
  /** Zbroj težina (jednak n bez težina). */
  nWeighted: number
  k: number
  events: number
  coefficients: LogitCoefficient[]
  cov: LogitCovType
  logLik: number
  logLikNull: number | null
  mcFaddenR2: number | null
  lrTest: { chi2: number; df: number; p: number } | null
  aic: number
  bic: number
  /** Udio ispravno razvrstanih pri pragu 0,5. */
  accuracy: number
  iterations: number
  converged: boolean
  decisions: string[]
  warnings: string[]
}

const sigmoid = (z: number): number => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)))

function logLikelihood(y: readonly number[], eta: readonly number[], w: readonly number[]): number {
  let s = 0
  for (let i = 0; i < y.length; i++) {
    // y*eta - log(1+exp(eta)), numerički stabilno
    const l = y[i] * eta[i] - (eta[i] > 0 ? eta[i] + Math.log1p(Math.exp(-eta[i])) : Math.log1p(Math.exp(eta[i])))
    s += w[i] * l
  }
  return s
}

export function logistic(input: LogisticInput): LogisticResult {
  const cov = input.cov ?? 'nonrobust'
  const alpha = input.alpha ?? 0.05
  const intercept = input.intercept ?? true
  const maxIter = input.maxIter ?? 100
  const total = input.y.length
  const prep = prepare(input.y, input.predictors, input.weights, 'logistic')
  const n = prep.rows.length
  if (prep.y.some((v) => v !== 0 && v !== 1)) throw new RangeError('logistic: ishod mora biti 0 ili 1')
  const names = [...(intercept ? ['(konstanta)'] : []), ...input.predictors.map((p) => p.name)]
  const k = names.length
  const w = prep.w ?? prep.y.map(() => 1)
  const nW = sum(w)
  const events = sum(prep.y.map((v, i) => v * w[i]))
  if (events === 0 || events === nW) throw new RangeError('logistic: ishod nema varijacije (sve 0 ili sve 1)')
  const X: Matrix = prep.rows.map((_, i) => [...(intercept ? [1] : []), ...prep.cols.map((c) => c[i])])
  if (n - k < 1) throw new RangeError(`logistic: premalo opažanja (${n}) za ${k} parametara`)

  let beta = new Array<number>(k).fill(0)
  let eta = new Array<number>(n).fill(0)
  let ll = logLikelihood(prep.y, eta, w)
  let converged = false
  let iterations = 0
  for (; iterations < maxIter; ) {
    iterations++
    const p = eta.map(sigmoid)
    const wt = p.map((pi, i) => w[i] * pi * (1 - pi))
    if (wt.some((v) => !(v > 0))) throw new RangeError('logistic: model ne konvergira (savršena ili kvazi-savršena separacija)')
    // Newtonov korak: rješenje težinskog LS za radnu varijablu z = eta + (y-p)/(p(1-p))
    const sq = wt.map(Math.sqrt)
    const Xs = X.map((r, i) => r.map((v) => v * sq[i]))
    const z = eta.map((e, i) => e + (prep.y[i] - p[i]) / (p[i] * (1 - p[i])))
    const zs = z.map((v, i) => v * sq[i])
    const { Q, R } = qrThin(Xs, names)
    const target = backSolve(R, matVec(matT(Q), zs))
    // poluskakanje koraka radi stabilnosti
    let step = 1
    let nb = target
    let nEta = matVec(X, nb)
    let nLl = logLikelihood(prep.y, nEta, w)
    while (!(nLl >= ll - 1e-12) && step > 1e-4) {
      step /= 2
      nb = beta.map((b, j) => b + step * (target[j] - b))
      nEta = matVec(X, nb)
      nLl = logLikelihood(prep.y, nEta, w)
    }
    const dev = Math.abs(nLl - ll)
    beta = nb
    eta = nEta
    ll = nLl
    if (dev < 1e-12 * (1 + Math.abs(ll)) && iterations > 1) {
      converged = true
      break
    }
    if (beta.some((b) => Math.abs(b) > 30)) throw new RangeError('logistic: koeficijenti divergiraju (savršena ili kvazi-savršena separacija)')
  }
  if (!converged) throw new RangeError(`logistic: nema konvergencije u ${maxIter} iteracija`)

  const p = eta.map(sigmoid)
  const wt = p.map((pi, i) => w[i] * pi * (1 - pi))
  const sq = wt.map(Math.sqrt)
  const { R } = qrThin(X.map((r, i) => r.map((v) => v * sq[i])), names)
  const A = xtxInverse(R) // inverz informacijske matrice
  let V = A
  if (cov !== 'nonrobust') {
    const meat: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0))
    for (let i = 0; i < n; i++) {
      const s = (prep.y[i] - p[i]) ** 2 * w[i]
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) meat[a][b] += s * X[i][a] * X[i][b]
    }
    V = matMul(matMul(A, meat), A)
    if (cov === 'HC1') V = V.map((r) => r.map((v) => (v * n) / (n - k)))
  }
  const zCrit = normalQuantile(1 - alpha / 2)
  const coefficients: LogitCoefficient[] = beta.map((b, j) => {
    const se = Math.sqrt(V[j][j])
    const zv = b / se
    const ci: [number, number] = [b - zCrit * se, b + zCrit * se]
    return { term: names[j], estimate: b, se, statistic: zv, p: 2 * normalSf(Math.abs(zv)), ci, oddsRatio: Math.exp(b), oddsRatioCi: [Math.exp(ci[0]), Math.exp(ci[1])] }
  })

  let llNull: number | null = null
  let lr: LogisticResult['lrTest'] = null
  if (intercept) {
    const p0 = events / nW
    llNull = events * Math.log(p0) + (nW - events) * Math.log(1 - p0)
    const chi2 = 2 * (ll - llNull)
    lr = { chi2, df: k - 1, p: k - 1 > 0 ? chi2Sf(chi2, k - 1) : NaN }
  }
  const accuracy = sum(prep.y.map((v, i) => w[i] * ((p[i] >= 0.5 ? 1 : 0) === v ? 1 : 0))) / nW

  const decisions: string[] = [...dropDecisions(prep.dropped, n, total)]
  decisions.push('procjena najvećom vjerojatnošću, Newton-Raphson (IRLS) s poluskakanjem koraka; kriterij konvergencije na log-vjerojatnosti 1e-12')
  decisions.push(
    cov === 'nonrobust'
      ? 'standardne pogreške iz inverza informacijske matrice; Waldov z-test (normalna razdioba)'
      : `standardne pogreške: robusne sandwich ${cov}${cov === 'HC1' ? ' (HC0 s korekcijom n/(n-k))' : ''}; Waldov z-test`,
  )
  decisions.push('omjeri izgleda su exp(koeficijent); interval pouzdanosti iz Waldova intervala koeficijenta')
  decisions.push('razvrstavanje (točnost) pri pragu vjerojatnosti 0,5; McFaddenov pseudo-R² nije R² linearnog modela')
  if (prep.w) decisions.push('težine su frekvencijske (opažanje se ponavlja w puta); to nije procjena dizajna uzorka ankete (bez slojeva i klastera)')

  const warnings: string[] = []
  const minClass = Math.min(events, nW - events)
  if (minClass / Math.max(1, k - (intercept ? 1 : 0)) < 10) warnings.push(`manje od 10 događaja po prediktoru (${minClass} u rjeđoj kategoriji, ${k - (intercept ? 1 : 0)} prediktora): procjene su nepouzdane`)
  if (p.some((pi) => pi < 1e-8 || pi > 1 - 1e-8)) warnings.push('neka predviđena vjerojatnost je praktički 0 ili 1: moguća kvazi-separacija')

  return {
    method: 'logistic',
    n,
    nWeighted: nW,
    k,
    events,
    coefficients,
    cov,
    logLik: ll,
    logLikNull: llNull,
    mcFaddenR2: llNull === null ? null : 1 - ll / llNull,
    lrTest: lr,
    aic: -2 * ll + 2 * k,
    bic: -2 * ll + k * Math.log(n),
    accuracy,
    iterations,
    converged,
    decisions,
    warnings,
  }
}

// ---------- panel s fiksnim efektima ----------

export interface PanelFeInput {
  entity: readonly (string | number | null | undefined)[]
  y: readonly Num[]
  predictors: readonly Predictor[]
  /** `cluster` = klaster po entitetu (CR1, kao statsmodels LSDV s grupama). */
  cov?: 'nonrobust' | 'cluster'
  alpha?: number
}

export interface PanelFeResult {
  method: StatMethodId
  n: number
  entities: number
  k: number
  dfResid: number
  coefficients: Coefficient[]
  cov: 'nonrobust' | 'cluster'
  r2Within: number
  sigma: number
  ssr: number
  decisions: string[]
  warnings: string[]
}

export function panelFixedEffects(input: PanelFeInput): PanelFeResult {
  const cov = input.cov ?? 'cluster'
  const alpha = input.alpha ?? 0.05
  const total = input.y.length
  if (input.entity.length !== total) throw new RangeError('panelFixedEffects: entitet mora imati jednako vrijednosti kao ishod')
  const entityOk = input.entity.map((e) => e !== null && e !== undefined && e !== '')
  const prep = prepare(input.y, input.predictors, null, 'panelFixedEffects')
  const keptRows = prep.rows.filter((i) => entityOk[i])
  const entityMissing = prep.rows.length - keptRows.length
  // singletoni: entiteti s jednim opažanjem ne nose informaciju unutarnjeg estimatora
  const countBy = new Map<string, number>()
  for (const i of keptRows) countBy.set(String(input.entity[i]), (countBy.get(String(input.entity[i])) ?? 0) + 1)
  const rows = keptRows.filter((i) => (countBy.get(String(input.entity[i])) ?? 0) >= 2)
  const singletons = [...countBy.values()].filter((c) => c < 2).length
  const idxOf = new Map(prep.rows.map((r, j) => [r, j]))
  const y = rows.map((i) => prep.y[idxOf.get(i) as number])
  const cols = prep.cols.map((c) => rows.map((i) => c[idxOf.get(i) as number]))
  const ent = rows.map((i) => String(input.entity[i]))
  const groups = [...new Set(ent)]
  const G = groups.length
  const n = rows.length
  const k = input.predictors.length
  const dfResid = n - G - k
  if (dfResid < 1) throw new RangeError(`panelFixedEffects: premalo opažanja (${n}) za ${G} entiteta i ${k} prediktora`)
  const demean = (v: readonly number[]): number[] => {
    const s = new Map<string, number>()
    for (let i = 0; i < n; i++) s.set(ent[i], (s.get(ent[i]) ?? 0) + v[i])
    return v.map((x, i) => x - (s.get(ent[i]) as number) / (countBy.get(ent[i]) as number))
  }
  const yd = demean(y)
  const Xd: Matrix = Array.from({ length: n }, (_, i) => cols.map((c) => demean(c)[i]))
  const names = input.predictors.map((p) => p.name)
  const { Q, R } = qrThin(Xd, names)
  const beta = backSolve(R, matVec(matT(Q), yd))
  const fitted = matVec(Xd, beta)
  const e = yd.map((v, i) => v - fitted[i])
  const ssr = sum(e.map((v) => v * v))
  const tssWithin = sum(yd.map((v) => v * v))
  const XtXi = xtxInverse(R)
  const sigma2 = ssr / dfResid
  let V: Matrix
  if (cov === 'nonrobust') V = XtXi.map((r) => r.map((v) => v * sigma2))
  else {
    if (G < 2) throw new RangeError('panelFixedEffects: klasterske pogreške traže najmanje 2 entiteta')
    const meat: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0))
    for (const g of groups) {
      const s = new Array<number>(k).fill(0)
      for (let i = 0; i < n; i++) if (ent[i] === g) for (let a = 0; a < k; a++) s[a] += Xd[i][a] * e[i]
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) meat[a][b] += s[a] * s[b]
    }
    const corr = (G / (G - 1)) * ((n - 1) / (n - k - G))
    V = matMul(matMul(XtXi, meat), XtXi).map((r) => r.map((v) => v * corr))
  }
  const tCritP = tQuantile(1 - alpha / 2, cov === 'cluster' ? G - 1 : dfResid)
  const coefficients: Coefficient[] = beta.map((b, j) => {
    const se = Math.sqrt(V[j][j])
    const t = b / se
    return { term: names[j], estimate: b, se, statistic: t, p: 2 * tSf(Math.abs(t), cov === 'cluster' ? G - 1 : dfResid), ci: [b - tCritP * se, b + tCritP * se] }
  })
  const decisions: string[] = [...dropDecisions(prep.dropped, prep.rows.length, total)]
  if (entityMissing) decisions.push(`izbačeno ${entityMissing} redaka bez oznake entiteta`)
  if (singletons) decisions.push(`izbačeno ${singletons} entiteta s jednim opažanjem (unutarnji estimator ih ne može iskoristiti)`)
  decisions.push(`fiksni efekti entiteta (unutarnja transformacija, ${G} entiteta); pojedinačni efekti i konstanta se ne prikazuju; vremenski fiksni efekti nisu uključeni`)
  decisions.push(`stupnjevi slobode ${dfResid} = n - entiteti - prediktori (kao procjena s pokazateljima entiteta, LSDV)`)
  decisions.push(
    cov === 'cluster'
      ? 'standardne pogreške: klasterirane po entitetu (CR1 s korekcijom G/(G-1) i (n-1)/(n-k-G)); t-razdioba s G-1 stupnjeva slobode (Stata), ne normalna kao statsmodels'
      : 'standardne pogreške: klasične iz unutarnjih ostataka (ne uzimaju u obzir autokorelaciju unutar entiteta)',
  )
  decisions.push('R² je unutarnji (within): udio varijance ishoda oko prosjeka entiteta')
  const warnings: string[] = []
  if (cov === 'cluster' && G < 30) warnings.push(`samo ${G} klastera: klasterirane pogreške su nepouzdane ispod otprilike 30 klastera`)
  if (cov === 'nonrobust') warnings.push('klasične standardne pogreške u panelu obično podcjenjuju nesigurnost; uobičajeno su klasterirane po entitetu')
  return { method: 'panel_fe', n, entities: G, k, dfResid, coefficients, cov, r2Within: 1 - ssr / tssWithin, sigma: Math.sqrt(sigma2), ssr, decisions, warnings }
}
