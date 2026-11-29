import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'

export const EXTRACTION_TIMEOUT_MESSAGE = 'Ekstrakcija materijala traje predugo.'

// Memory cap for one extraction thread (V8 heap). Exceeding it kills only the worker.
const WORKER_RESOURCE_LIMITS = { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 48, stackSizeMb: 4 } as const

export interface IsolatedRunOptions {
  timeoutMs: number
  signal?: AbortSignal
  /** Overrides the worker script (tests only). Defaults to extraction-worker.mjs. */
  workerFile?: string
  /** Extra worker_threads workerData fields (tests only). */
  extraWorkerData?: Record<string, unknown>
}

function defaultWorkerFile(): string {
  // process.cwd() instead of import.meta.url: the bundler must not rewrite this path.
  return path.join(process.cwd(), 'lib', 'materials', 'extraction-worker.mjs')
}

/**
 * Runs one extraction in a worker thread and terminates the thread on timeout or abort,
 * so the CPU work really stops (a Promise.race alone would leave it running).
 */
export function runInTerminableWorker<T>(
  task: Record<string, unknown>,
  { timeoutMs, signal, workerFile, extraWorkerData }: IsolatedRunOptions,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(EXTRACTION_TIMEOUT_MESSAGE))
      return
    }
    let settled = false
    const worker = new Worker(pathToFileURL(workerFile ?? defaultWorkerFile()), {
      workerData: { ...task, ...extraWorkerData },
      resourceLimits: { ...WORKER_RESOURCE_LIMITS },
    })
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      void worker.terminate()
      action()
    }
    const onAbort = () => finish(() => reject(new Error(EXTRACTION_TIMEOUT_MESSAGE)))
    const timer = setTimeout(onAbort, timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })

    worker.once('message', (message: { ok: boolean; result?: T }) => {
      finish(() => (message.ok ? resolve(message.result as T) : reject(new Error('Ekstrakcija materijala nije uspjela.'))))
    })
    worker.once('error', () => finish(() => reject(new Error('Ekstrakcija materijala nije uspjela.'))))
    worker.once('exit', () => finish(() => reject(new Error('Ekstrakcija materijala nije uspjela.'))))
  })
}
