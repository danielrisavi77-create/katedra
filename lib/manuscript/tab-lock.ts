/**
 * Jedan rad piše jedna kartica. Web Locks brava pripada kartici: preglednik je otpušta i kad se kartica sruši ili
 * osvježi, pa nema zaostalih zapisa. Preglednik bez Web Locks (stariji Safari) radi kao dosad, bez brave.
 */
export interface LockManagerLike {
  request(name: string, options: { mode?: 'exclusive'; ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => unknown): Promise<unknown>
}

function browserLocks(): LockManagerLike | null {
  if (typeof navigator === 'undefined') return null
  const locks = (navigator as { locks?: LockManagerLike }).locks
  return locks && typeof locks.request === 'function' ? locks : null
}

export function createTabLock(prefix: string, locks: LockManagerLike | null = browserLocks()) {
  let held: { key: string; release: () => void } | null = null
  let pending: { key: string; result: Promise<boolean> } | null = null

  /** Raste sa svakim otpuštanjem: brava koju preglednik dodijeli nakon odustajanja odmah se vraća. */
  let generation = 0

  const release = () => { generation += 1; pending = null; held?.release(); held = null }

  const take = (key: string, waitMs: number) => new Promise<boolean>((resolve) => {
    if (!locks) { held = { key, release: () => {} }; resolve(true); return }
    const mine = generation
    const controller = waitMs > 0 ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), waitMs) : null
    locks.request(prefix + key, controller ? { mode: 'exclusive', signal: controller.signal } : { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (timer) clearTimeout(timer)
      if (!lock || mine !== generation) { resolve(false); return undefined }
      // Brava traje dok kartica drži rad: obećanje se ispunjava tek otpuštanjem.
      return new Promise<void>((done) => { held = { key, release: done }; resolve(true) })
    }).catch(() => { if (timer) clearTimeout(timer); resolve(false) })
  })

  return {
    holds: (key: string) => held?.key === key,
    release,
    async acquire(key: string, waitMs = 0): Promise<boolean> {
      if (held?.key === key) return true
      if (pending?.key === key) return pending.result
      release()
      const result = take(key, waitMs)
      pending = { key, result }
      try { return await result } finally { if (pending?.result === result) pending = null }
    },
  }
}

export type TabLock = ReturnType<typeof createTabLock>
