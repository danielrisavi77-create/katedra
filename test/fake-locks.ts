import type { LockManagerLike } from '../lib/manuscript/tab-lock'

/** navigator.locks za testove: jedna isključiva brava po imenu, zajednička svim "karticama" koje dobiju isti objekt. */
export function fakeLocks(): LockManagerLike {
  const queues = new Map<string, Array<() => void>>()
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const run = () => {
          Promise.resolve(callback({ name })).then(resolve, reject).finally(() => {
            const queue = queues.get(name)
            const next = queue?.shift()
            if (next) next()
            else queues.delete(name)
          })
        }
        const queue = queues.get(name)
        if (!queue) { queues.set(name, []); run(); return }
        if (options.ifAvailable) { Promise.resolve(callback(null)).then(resolve, reject); return }
        queue.push(run)
        options.signal?.addEventListener('abort', () => {
          const at = queue.indexOf(run)
          if (at >= 0) { queue.splice(at, 1); reject(new DOMException('Istek', 'AbortError')) }
        })
      })
    },
  }
}
