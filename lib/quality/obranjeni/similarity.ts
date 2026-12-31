// Slicnost rukopisa s izvornikom: pokrivenost n-gramima rijeci (shingling). Leksički signal za pregled, bez presude o autorstvu.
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

// Svaki n-gram može se pojaviti na drugom mjestu u izvorniku. Za stvarni
// neprekinuti niz treba pratiti i položaj u izvorniku (sufiksni automat).
function longestMatch(candidate: string[], original: string[]): number {
  const states = [{ len: 0, link: -1, next: new Map<string, number>() }]
  let last = 0
  for (const word of original) {
    const current = states.length
    states.push({ len: states[last].len + 1, link: 0, next: new Map() })
    let p = last
    while (p >= 0 && !states[p].next.has(word)) {
      states[p].next.set(word, current)
      p = states[p].link
    }
    if (p >= 0) {
      const q = states[p].next.get(word)!
      if (states[p].len + 1 === states[q].len) states[current].link = q
      else {
        const clone = states.length
        states.push({ len: states[p].len + 1, link: states[q].link, next: new Map(states[q].next) })
        while (p >= 0 && states[p].next.get(word) === q) {
          states[p].next.set(word, clone)
          p = states[p].link
        }
        states[current].link = states[q].link = clone
      }
    }
    last = current
  }
  let at = 0, length = 0, best = 0
  for (const word of candidate) {
    while (at && !states[at].next.has(word)) {
      at = states[at].link
      length = states[at].len
    }
    at = states[at].next.get(word) ?? 0
    length = at ? length + 1 : 0
    best = Math.max(best, length)
  }
  return best
}

export function compareToOriginal(candidate: string, original: string, options: { size?: number; coverageThreshold?: number; runThreshold?: number } = {}): SimilarityReport {
  const n = options.size ?? SHINGLE_SIZE
  const a = words(candidate)
  const b = words(original)
  const grams = (w: string[]) => { const out: string[] = []; for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(' ')); return out }
  const ga = grams(a)
  const gb = new Set(grams(b))
  const covered = new Array<boolean>(a.length).fill(false)
  const longest = longestMatch(a, b)
  const shared = new Set<string>()
  ga.forEach((g, i) => {
    if (gb.has(g)) {
      shared.add(g)
      for (let k = i; k < i + n; k++) covered[k] = true
    }
  })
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

/** Ne utječe na presudu ni na status usporedbe cijelog rada. */
export function compareAbstract(sections: readonly { title: string; role?: string; text: string }[], urn: string | undefined, record: unknown) {
  if (!urn || !record || typeof record !== 'object' || !('urn' in record) || record.urn !== urn ||
      !('abstract' in record) || typeof record.abstract !== 'string') return
  const prose = (value: string) => value.split(/^\s*ključne riječi\b/imu, 1)[0]
  const section = sections.find(s => /^sa[žz]etak$/iu.test(s.title.trim()) || s.role === 'sazetak')?.text
  if (!section) return
  const draft = prose(section)
  const reference = prose(record.abstract)
  const draftWords = words(draft).length
  const referenceWords = words(reference).length
  if (!draftWords || !referenceWords) return
  const { coverage, longestRun } = compareToOriginal(draft, reference)
  return { draftWords, referenceWords, coverage, longestRun }
}
