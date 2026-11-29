// Runs inside a worker_thread started by isolated-worker.ts. At build time this file is
// bundled (scripts/build-extraction-worker.mjs) into one self-contained file, because the
// serverless function cannot rely on traced node_modules for a path-loaded worker.
import { parentPort, workerData } from 'node:worker_threads'
import mammoth from 'mammoth'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
// pdfjs runs its "fake worker" in-thread and would import pdf.worker.mjs by path at runtime.
// Registering the handler here lets the bundle inline it instead.
import { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.mjs'

globalThis.pdfjsWorker = { WorkerMessageHandler }

async function run({ kind, buffer, maxPdfPages }) {
  const data = Buffer.from(buffer)
  if (kind === 'docx') {
    const result = await mammoth.extractRawText({ buffer: data })
    return { text: result.value, messages: result.messages.map((message) => message.message) }
  }
  if (kind === 'pdf') {
    const document = await pdfjs.getDocument({ data: new Uint8Array(data), useWorkerFetch: false, isEvalSupported: false }).promise
    try {
      if (document.numPages > maxPdfPages) return { tooManyPages: true }
      const pages = []
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber)
        const content = await page.getTextContent()
        pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
      }
      return { text: pages.join('\n\n'), pageCount: document.numPages }
    } finally {
      await document.destroy()
    }
  }
  throw new Error('Unsupported extraction kind')
}

run(workerData)
  .then((result) => parentPort.postMessage({ ok: true, result }))
  .catch((error) => parentPort.postMessage({ ok: false, errorName: String(error?.name ?? 'Error'), errorMessage: String(error?.message ?? '') }))
