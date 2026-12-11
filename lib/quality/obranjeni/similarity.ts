// Slicnost rukopisa s izvornikom: pokrivenost n-gramima rijeci (shingling). Dokaz da Katedra nije prepisala original.
const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
export const words = (text: string): string[] => fold(text).split(/[^a-z0-9]+/).filter(Boolean)

export const SHINGLE_SIZE = 5
export const SIMILARITY_FLAG_COVERAGE = 0.08
export const SIMILARITY_FLAG_RUN = 25

export interface SimilarityReport {
  shingleSize: number
  /** Udio rijeci Katedrina rada koje pokriva neki zajednicki n-gram s izvornikom (0 do 1). */
  coverage: number
  /** Jaccard nad skupovima n-grama. */
  jaccard: number
  /** Najdulji neprekinuti zajednicki niz rijeci. */
  longestRun: number
  flagged: boolean
  reasons: string[]
}

export function compareToOriginal(candidate: string, original: string, options: { size?: number; coverageThreshold?: number; runThreshold?: number } = {}): SimilarityReport {
  const n = options.size ?? SHINGLE_SIZE
  const a = words(candidate)
  const b = words(original)
  const grams = (w: string[]) => { const out: string[] = []; for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(' ')); return out }
  const ga = grams(a)
  const gb = new Set(grams(b))
  const covered = new Array<boolean>(a.length).fill(false)
  let longest = 0
  let run = 0
  const shared = new Set<string>()
  ga.forEach((g, i) => {
    if (gb.has(g)) {
      shared.add(g)
      for (let k = i; k < i + n; k++) covered[k] = true
    }
  })
  for (const c of covered) { run = c ? run + 1 : 0; if (run > longest) longest = run }
  const coverage = a.length ? covered.filter(Boolean).length / a.length : 0
  const union = new Set([...ga, ...gb]).size
  const jaccard = union ? shared.size / union : 0
  const reasons: string[] = []
  const ct = options.coverageThreshold ?? SIMILARITY_FLAG_COVERAGE
  const rt = options.runThreshold ?? SIMILARITY_FLAG_RUN
  if (coverage >= ct) reasons.push(`pokrivenost ${(coverage * 100).toFixed(1)}% >= ${(ct * 100).toFixed(1)}%`)
  if (longest >= rt) reasons.push(`zajednicki niz od ${longest} rijeci >= ${rt}`)
  return { shingleSize: n, coverage: round(coverage), jaccard: round(jaccard), longestRun: longest, flagged: reasons.length > 0, reasons }
}

const round = (x: number) => Math.round(x * 10000) / 10000
