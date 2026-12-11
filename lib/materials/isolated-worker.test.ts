import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'

import { extractMaterial } from './extractors'
import { runInTerminableWorker } from './isolated-worker'
import { buildExtractionWorker } from '../../scripts/build-extraction-worker.mjs'

function minimalPdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(body.length)
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body, 'latin1')
}


const hangWorker = new URL('./__fixtures__/hang-worker.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function expectStopped(counter: Int32Array) {
  await sleep(100)
  const before = Atomics.load(counter, 0)
  expect(before).toBeGreaterThan(0)
  await sleep(300)
  expect(Atomics.load(counter, 0)).toBe(before)
}

describe('terminable extraction worker', () => {
  it('kills a hanging worker on timeout', async () => {
    const heartbeat = new SharedArrayBuffer(4)
    await expect(runInTerminableWorker({}, { timeoutMs: 2000, workerFile: hangWorker, extraWorkerData: { heartbeat } }))
      .rejects.toThrow('Ekstrakcija materijala traje predugo.')
    await expectStopped(new Int32Array(heartbeat))
  })

  it('kills a hanging worker on abort', async () => {
    const heartbeat = new SharedArrayBuffer(4)
    const controller = new AbortController()
    const run = runInTerminableWorker({}, { timeoutMs: 30_000, signal: controller.signal, workerFile: hangWorker, extraWorkerData: { heartbeat } })
    for (let i = 0; i < 100 && Atomics.load(new Int32Array(heartbeat), 0) === 0; i += 1) await sleep(50)
    controller.abort()
    await expect(run).rejects.toThrow('Ekstrakcija materijala traje predugo.')
    await expectStopped(new Int32Array(heartbeat))
  })

  it('does not start when already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(runInTerminableWorker({}, { timeoutMs: 1000, signal: controller.signal, workerFile: hangWorker })).rejects.toThrow()
  })
})

describe('extractMaterial through the worker', { timeout: 30_000 }, () => {
  it('still extracts a DOCX', async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph('Tekst iz DOCX-a')] }] })
    const buffer = await Packer.toBuffer(doc)
    const result = await extractMaterial({ name: 'rad.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer })
    expect(result).toMatchObject({ status: 'extracted', text: 'Tekst iz DOCX-a' })
  })

  it('still extracts a valid PDF', async () => {
    const result = await extractMaterial({ name: 'rad.pdf', mimeType: 'application/pdf', buffer: minimalPdf('Tekst iz PDF-a') })
    expect(result).toMatchObject({ status: 'extracted', text: 'Tekst iz PDF-a', pageCount: 1 })
  })

  it('logs the failure cause (name and message only) server-side for a corrupt PDF', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await extractMaterial({ name: 'rad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 broken') })
    const logged = spy.mock.calls.map((call) => call.join(' ')).join('\n')
    spy.mockRestore()
    expect(logged).toContain('[materials] extraction worker failed')
    expect(logged).toMatch(/"name":"\w+"/)
  })

  it('fails a corrupt PDF with the generic error shape', async () => {
    const result = await extractMaterial({ name: 'rad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 broken') })
    expect(result).toMatchObject({ status: 'failed', warnings: ['Ekstrakcija materijala nije uspjela.'] })
  })

  it('aborts the OCR signal on timeout', async () => {
    let signal: AbortSignal | undefined
    const { vi } = await import('vitest')
    vi.useFakeTimers()
    const pending = extractMaterial({ name: 's.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }, {
      ocr: (input) => { signal = input.signal; return new Promise(() => {}) },
    })
    await vi.advanceTimersByTimeAsync(20_001)
    expect(await pending).toMatchObject({ status: 'failed', warnings: ['Ekstrakcija materijala traje predugo.'] })
    expect(signal?.aborted).toBe(true)
    vi.useRealTimers()
  })
})

describe('self-contained worker bundle (what ships to production)', () => {
  it('extracts DOCX and PDF from a bundle that has no node_modules next to it', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'katedra-worker-'))
    try {
      const bundle = await buildExtractionWorker({ outfile: path.join(dir, 'extraction-worker.bundle.mjs') })
      const docx = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Tekst iz DOCX-a')] }] }))
      const docxResult = await runInTerminableWorker<{ text: string }>({ kind: 'docx', buffer: docx }, { timeoutMs: 20_000, workerFile: bundle })
      expect(docxResult.text.trim()).toBe('Tekst iz DOCX-a')
      const pdfResult = await runInTerminableWorker<{ text: string; pageCount: number }>(
        { kind: 'pdf', buffer: minimalPdf('Tekst iz PDF-a'), maxPdfPages: 200 },
        { timeoutMs: 20_000, workerFile: bundle },
      )
      expect(pdfResult.text.trim()).toBe('Tekst iz PDF-a')
      expect(pdfResult.pageCount).toBe(1)
      // /api/sources/fetch: stavke po stranici za dokaze (pdfjs se ne smije pokretati u bundleu rute).
      const items = await runInTerminableWorker<{ pages: Array<Array<{ str: string; transform: number[] }>>; labels: string[] | null }>(
        { kind: 'pdf-items', buffer: minimalPdf('Tekst iz PDF-a'), maxPdfPages: 200, maxTextChars: 1000 },
        { timeoutMs: 20_000, workerFile: bundle },
      )
      expect(items.pages).toHaveLength(1)
      expect(items.pages[0].map((i) => i.str).join('')).toBe('Tekst iz PDF-a')
      expect(items.pages[0][0].transform).toHaveLength(6)
      const capped = await runInTerminableWorker<{ tooMuchText?: boolean }>(
        { kind: 'pdf-items', buffer: minimalPdf('Tekst iz PDF-a'), maxPdfPages: 200, maxTextChars: 5 },
        { timeoutMs: 20_000, workerFile: bundle },
      )
      expect(capped).toEqual({ tooMuchText: true })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
