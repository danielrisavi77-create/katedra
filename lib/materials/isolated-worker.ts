import { existsSync } from 'node:fs'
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

const USER_FAILURE_MESSAGE = 'Ekstrakcija materijala nije uspjela.'

function defaultWorkerFile(): string {
  // process.cwd() instead of import.meta.url: the bundler must not rewrite this path.
  // The self-contained bundle (npm run build) is what ships; the source file is the dev/test fallback.
  const dir = path.join(process.cwd(), 'lib', 'materials')
  const bundle = path.join(dir, 'extraction-worker.bundle.mjs')
  return existsSync(bundle) ? bundle : path.join(dir, 'extraction-worker.mjs')
}

// Server-side diagnosis only: error name/code and a bounded message, never document content.
function logWorkerFailure(cause: { name?: unknown; code?: unknown; message?: unknown }) {
  console.error('[materials] extraction worker failed', JSON.stringify({
    name: String(cause.name ?? 'Error').slice(0, 80),
    ...(cause.code ? { code: String(cause.code).slice(0, 80) } : {}),
    message: String(cause.message ?? '').slice(0, 200),
  }))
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

    worker.once('message', (message: { ok: boolean; result?: T; errorName?: string; errorMessage?: string }) => {
      if (!message.ok) logWorkerFailure({ name: message.errorName, message: message.errorMessage })
      finish(() => (message.ok ? resolve(message.result as T) : reject(new Error(USER_FAILURE_MESSAGE))))
    })
    worker.once('error', (error: Error & { code?: string }) => {
      if (!settled) logWorkerFailure(error)
      finish(() => reject(new Error(USER_FAILURE_MESSAGE)))
    })
    worker.once('exit', (code) => {
      if (!settled) logWorkerFailure({ name: 'WorkerExit', message: `exit code ${code}` })
      finish(() => reject(new Error(USER_FAILURE_MESSAGE)))
    })
  })
}
