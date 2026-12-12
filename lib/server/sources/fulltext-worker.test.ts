import { describe, expect, it, vi } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import nextConfig from '../../../next.config.mjs'

const worker = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../materials/isolated-worker', () => ({ runInTerminableWorker: worker.run }))

import { ingestOpenFullText, PDF_EXTRACT_TIMEOUT_MS, SERVER_MAX_TEXT_CHARS } from './fulltext'
import { testClient } from './testing'

// pdfjs unutar Next bundlea rute pada u produkciji (DOMMatrix bez @napi-rs/canvas, "fake worker" trazi
// pdf.worker.mjs pored chunka). Zato se PDF parsira u samostalnom bundleu niti, kao /api/materials.
describe('dohvat punog teksta parsira PDF u izoliranoj niti', () => {
  it('zadana ekstrakcija ide kroz runInTerminableWorker s granicama stranica, teksta i vremena', async () => {
    worker.run.mockResolvedValue({
      // Prvi redak je prepoznatljiv; ostatak stranice dovodi tekst iznad praga naslovnice (MIN_FULLTEXT_CHARS).
      pages: [[
        { str: 'Euroskepticizam u Hrvatskoj', transform: [1, 0, 0, 1, 72, 720], width: 200, height: 12, hasEOL: true },
        ...Array.from({ length: 50 }, (_, i) => ({ str: `Redak ${i} teksta rada o euroskepticizmu u Hrvatskoj kroz stranke i javno mnijenje.`, transform: [1, 0, 0, 1, 72, 700 - i * 12], width: 400, height: 12, hasEOL: true })),
      ]],
      labels: null,
      meta: {},
    })
    const env = { KATEDRA_CONTACT_EMAIL: 'kontakt@example.org' }
    const http = testClient([
      { match: 'api.unpaywall.org', body: { is_oa: true, oa_status: 'gold', best_oa_location: { url_for_pdf: 'https://repo.example.org/a.pdf', license: 'cc-by' } } },
      { match: 'api.openalex.org', body: { best_oa_location: null } },
      { match: 'europepmc/webservices', body: { resultList: { result: [] } } },
      { match: 'repo.example.org/robots.txt', status: 404, body: 'no' },
      { match: 'repo.example.org/a.pdf', body: buildPdf([{ paragraphs: [['x']] }]) },
    ], env)
    const res = await ingestOpenFullText({ doi: '10.1000/a', oaPdfUrl: null, title: 't' }, { http, env })
    expect(res).toMatchObject({ ok: true, record: { pageCount: 1 } })
    expect(res.ok && res.record.passages[0].text).toContain('Euroskepticizam u Hrvatskoj')
    expect(worker.run).toHaveBeenCalledTimes(1)
    const [task, opts] = worker.run.mock.calls[0]
    expect(task).toMatchObject({ kind: 'pdf-items', maxPdfPages: 300, maxTextChars: SERVER_MAX_TEXT_CHARS })
    expect(opts).toEqual({ timeoutMs: PDF_EXTRACT_TIMEOUT_MS })
  })

  it('samostalni bundle niti je ukljucen u funkciju rute /api/sources/fetch', () => {
    const includes = (nextConfig as { outputFileTracingIncludes?: Record<string, string[]> }).outputFileTracingIncludes ?? {}
    expect(includes['/api/sources/fetch']).toContain('./lib/materials/extraction-worker.bundle.mjs')
  })
})
