// Ogranicenje po korisniku u memoriji instance (nema LLM poziva ni naplate). Za vise instanci ovo je
// najbolja procjena, ne tvrda granica; vanjske registre stite i vlastiti razmaci po konektoru.
export interface SourceLimit { windowMs: number; max: number; maxActive: number; /** Istodobno po instanci, svi korisnici zajedno. */ globalMaxActive: number }

export const SOURCE_LIMITS = {
  discover: { windowMs: 60_000, max: 6, maxActive: 1, globalMaxActive: 8 },
  // Dohvat drzi do 20 MB PDF-a u memoriji i nit s pdfjs-om (do ~430 MB): mali globalni strop po instanci.
  // 8 poziva u minuti: autopilot cita do 15 DOI-ja po 2 u pozivu (FULLTEXT_MAX_DOIS u lib/manuscript/source-discovery.ts); istodobnost i memorija ostaju ogranicene.
  fetch: { windowMs: 60_000, max: 8, maxActive: 1, globalMaxActive: 3 },
} as const satisfies Record<string, SourceLimit>

interface Bucket { start: number; count: number; active: number }
const buckets = new Map<string, Bucket>()
const globalActive = new Map<string, number>()
const MAX_BUCKETS = 10_000

export type Reservation = { allowed: true; release(): void } | { allowed: false; reason: 'rate' | 'concurrency' | 'busy' }

/** Brise istekle neaktivne kante da mapa ne raste bez granice (svaki korisnik ostavlja kljuc). */
function prune(now: number): void {
  if (buckets.size < MAX_BUCKETS) return
  for (const [key, b] of buckets) {
    const kind = key.slice(0, key.indexOf(':')) as keyof typeof SOURCE_LIMITS
    if (b.active === 0 && now - b.start >= (SOURCE_LIMITS[kind]?.windowMs ?? 0)) buckets.delete(key)
  }
}

export function reserveSourceRequest(kind: keyof typeof SOURCE_LIMITS, userId: string, now = Date.now()): Reservation {
  const limit: SourceLimit = SOURCE_LIMITS[kind]
  const key = `${kind}:${userId}`
  prune(now)
  // Novi prozor resetira samo brojac na ISTOJ kanti: release() zatvara kantu, pa zamjena objekta
  // ostavila bi `active` zauvijek zauzet (korisnik trajno blokiran do restarta instance).
  let bucket = buckets.get(key)
  if (!bucket) { bucket = { start: now, count: 0, active: 0 }; buckets.set(key, bucket) }
  else if (now - bucket.start >= limit.windowMs) { bucket.start = now; bucket.count = 0 }
  if (bucket.count >= limit.max) return { allowed: false, reason: 'rate' }
  if (bucket.active >= limit.maxActive) return { allowed: false, reason: 'concurrency' }
  if ((globalActive.get(kind) ?? 0) >= limit.globalMaxActive) return { allowed: false, reason: 'busy' }
  bucket.count += 1
  bucket.active += 1
  globalActive.set(kind, (globalActive.get(kind) ?? 0) + 1)
  let released = false
  return {
    allowed: true,
    release() {
      if (released) return
      released = true
      bucket.active = Math.max(0, bucket.active - 1)
      globalActive.set(kind, Math.max(0, (globalActive.get(kind) ?? 0) - 1))
    },
  }
}

export function resetSourceLimitsForTests(): void { buckets.clear(); globalActive.clear() }
export function sourceBucketCountForTests(): number { return buckets.size }
