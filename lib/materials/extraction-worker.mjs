// Runs inside a worker_thread started by isolated-worker.ts. Kept as plain ESM so
// Node can load it without the bundler; the parent terminates the thread on timeout.
import { parentPort, workerData } from 'node:worker_threads'

async function run({ kind, buffer, maxPdfPages }) {
  const data = Buffer.from(buffer)
  if (kind === 'docx') {
    const mammoth = (await import('mammoth')).default
    const result = await mammoth.extractRawText({ buffer: data })
    return { text: result.value, messages: result.messages.map((message) => message.message) }
  }
  if (kind === 'pdf') {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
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
  .catch(() => parentPort.postMessage({ ok: false }))
