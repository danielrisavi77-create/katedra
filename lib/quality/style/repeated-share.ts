// Mijenjanje iznosa u istoj rečenici ne donosi novo obrazloženje.
// Brojimo samo kasnije pojave, bez preklapanja s prvom i bez dvostrukog brojanja riječi.
export function repeatedShare(tokens: readonly string[]): number {
  const size = 10
  const normalized = tokens.map(t => /^\d+$/.test(t) ? '#' : t)
  const first = new Map<string, number>()
  let end = 0, repeated = 0
  for (let i = 0; i + size <= normalized.length; i++) {
    const run = normalized.slice(i, i + size)
    if (run.every(t => t === '#')) continue
    const key = run.join(' ')
    const start = first.get(key)
    if (start === undefined) first.set(key, i)
    else if (i - start >= size) {
      repeated += i + size - Math.max(end, i)
      end = i + size
    }
  }
  return tokens.length ? repeated / tokens.length : 0
}
