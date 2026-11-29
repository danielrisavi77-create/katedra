import { describe, expect, it } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'

import { extractMaterial } from './extractors'
import { runInTerminableWorker } from './isolated-worker'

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
    await sleep(200)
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

describe('extractMaterial through the worker', () => {
  it('still extracts a DOCX', async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph('Tekst iz DOCX-a')] }] })
    const buffer = await Packer.toBuffer(doc)
    const result = await extractMaterial({ name: 'rad.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer })
    expect(result).toMatchObject({ status: 'extracted', text: 'Tekst iz DOCX-a' })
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
