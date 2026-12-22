// Runs inside a worker_thread started by isolated-worker.ts. At build time this file is
// bundled (scripts/build-extraction-worker.mjs) into one self-contained file, because the
// serverless function cannot rely on traced node_modules for a path-loaded worker.
import { parentPort, workerData } from 'node:worker_threads'
import mammoth from 'mammoth'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
// pdfjs runs its "fake worker" in-thread and would import pdf.worker.mjs by path at runtime.
// Registering the handler here lets the bundle inline it instead.
import { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import { acceptTrackedMoves, trackedChangesNote } from '../docx/tracked-changes.mjs'

globalThis.pdfjsWorker = { WorkerMessageHandler }

async function run({ kind, buffer, maxPdfPages }) {
  const data = Buffer.from(buffer)
  if (kind === 'docx') {
    const read = await acceptTrackedMoves(data)
    const result = await mammoth.extractRawText({ buffer: Buffer.from(read.data) })
    const note = trackedChangesNote(read.marks)
    return { text: result.value, messages: [...(note ? [note] : []), ...result.messages.map((message) => message.message)] }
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
  if (kind === 'pdf-items') return pdfItems(data, workerData)
  throw new Error('Unsupported extraction kind')
}

// Stavke teksta po stranici za dokaze s oznakama stranica (lib/server/sources/fulltext.ts).
// Granice se provjeravaju ovdje, prije slanja natrag, da prevelik PDF ne puni memoriju glavne niti.
async function pdfItems(data, { maxPdfPages, maxTextChars }) {
  const document = await pdfjs.getDocument({ data: new Uint8Array(data), useWorkerFetch: false, isEvalSupported: false, disableFontFace: true }).promise
  try {
    if (document.numPages > maxPdfPages) return { tooManyPages: true }
    let labels = null
    try { labels = await document.getPageLabels() } catch { labels = null }
    const pages = []
    let chars = 0
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const items = []
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue
        chars += item.str.length
        items.push({ str: item.str, transform: item.transform, width: item.width, height: item.height, hasEOL: item.hasEOL })
      }
      if (chars > maxTextChars) return { tooMuchText: true }
      pages.push(items)
      page.cleanup()
    }
    let meta = {}
    try {
      const info = (await document.getMetadata()).info
      meta = { title: typeof info?.Title === 'string' ? info.Title : undefined, author: typeof info?.Author === 'string' ? info.Author : undefined }
    } catch { /* metapodaci nisu obvezni */ }
    return { pages, labels: Array.isArray(labels) ? labels : null, meta }
  } finally {
    await document.destroy()
  }
}

run(workerData)
  .then((result) => parentPort.postMessage({ ok: true, result }))
  .catch((error) => parentPort.postMessage({ ok: false, errorName: String(error?.name ?? 'Error'), errorMessage: String(error?.message ?? '') }))
