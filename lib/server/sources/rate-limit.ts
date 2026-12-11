// Ogranicenje po korisniku u memoriji instance (nema LLM poziva ni naplate). Za vise instanci ovo je
// najbolja procjena, ne tvrda granica; vanjske registre stite i vlastiti razmaci po konektoru.
export interface SourceLimit { windowMs: number; max: number; maxActive: number }

export const SOURCE_LIMITS = {
  discover: { windowMs: 60_000, max: 6, maxActive: 1 },
  fetch: { windowMs: 60_000, max: 4, maxActive: 1 },
} as const satisfies Record<string, SourceLimit>

interface Bucket { start: number; count: number; active: number }
const buckets = new Map<string, Bucket>()

export type Reservation = { allowed: true; release(): void } | { allowed: false; reason: 'rate' | 'concurrency' }

export function reserveSourceRequest(kind: keyof typeof SOURCE_LIMITS, userId: string, now = Date.now()): Reservation {
  const limit: SourceLimit = SOURCE_LIMITS[kind]
  const key = `${kind}:${userId}`
  const cur = buckets.get(key)
  const bucket = !cur || now - cur.start >= limit.windowMs ? { start: now, count: 0, active: cur?.active ?? 0 } : cur
  buckets.set(key, bucket)
  if (bucket.count >= limit.max) return { allowed: false, reason: 'rate' }
  if (bucket.active >= limit.maxActive) return { allowed: false, reason: 'concurrency' }
  bucket.count += 1
  bucket.active += 1
  let released = false
  return { allowed: true, release() { if (!released) { released = true; bucket.active = Math.max(0, bucket.active - 1) } } }
}

export function resetSourceLimitsForTests(): void { buckets.clear() }
