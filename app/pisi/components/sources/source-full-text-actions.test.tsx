// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { buildPdf } from '../../../../lib/evidence/test-pdf'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources, noteFullText, sourcePageUrl, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { FoundSourcesPanel } from './found-sources-panel'

const candidate: SourceCandidate = {
  id: 'openalex:W1', title: 'Politicka participacija mladih u Hrvatskoj', authors: [{ family: 'Horvat', given: 'Ana' }], year: 2020, venue: 'Zbornik', type: 'article',
  doi: null, url: 'https://repozitorij.fpzg.unizg.hr/object/fpzg:1', oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-22T00:00:00.000Z',
}
const manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Participacija mladih', workType: 'd' }), sources: [] }

const lines = (title: string) => [title, 'Ana Horvat', ...Array.from({ length: 45 }, (_, i) => `Redak ${i} opisuje uzorak, metodu i nalaze istrazivanja provedenog medu studentima tijekom zime.`)]
function pdfFile(title: string, pages = 3): File {
  const bytes = buildPdf(Array.from({ length: pages }, () => ({ paragraphs: [lines(title)] })), { labels: Array.from({ length: pages }, (_, i) => String(41 + i)) })
  return new File([bytes as BlobPart], 'rad.pdf', { type: 'application/pdf' })
}

const mount = () => {
  const store = createMemoryEvidenceStore()
  foundSources.set('p1', { candidates: [candidate], phase: 'done' })
  render(<FoundSourcesPanel manuscript={manuscript} variant="drawer" evidenceStore={store} />)
  return store
}
const upload = (file: File) => fireEvent.change(screen.getByTestId('pdf-openalex:W1'), { target: { files: [file] } })

beforeEach(() => foundSources.resetForTests())
afterEach(() => cleanup())

describe('Otvori izvor i Dodaj PDF', () => {
  it('opens the source page in a new tab and says why it was not read', () => {
    mount()
    const link = screen.getByRole('link', { name: /Otvori izvor/ })
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([candidate.url, '_blank', 'noopener noreferrer'])
    expect(screen.getByText(/Nisam pročitala sama: nema otvorene kopije/)).toBeTruthy()
  })

  it('shows the recorded failure reason', () => {
    mount()
    noteFullText('p1', [], [{ id: candidate.id, code: 'robots_disallowed' }])
    return screen.findByText(/robots\.txt/)
  })

  it('links only http and https addresses', () => {
    const none = { doi: null, webPdfUrl: undefined, oaPdfUrl: null }
    expect(sourcePageUrl({ ...none, url: 'javascript:alert(1)' })).toBeNull()
    expect(sourcePageUrl({ ...none, url: 'data:text/html,x' })).toBeNull()
    expect(sourcePageUrl({ ...none, url: 'javascript:alert(1)', doi: '10.1000/a' })).toBe('https://doi.org/10.1000/a')
  })

  it('binds the chosen PDF to that source with its real page numbers', async () => {
    const store = mount()
    upload(pdfFile(candidate.title))
    await screen.findByText(/Puni tekst pročitan iz tvog PDF-a/)
    const record = await store.get('p1', candidate.id)
    expect(record?.passages.map((p) => p.pageLabel)).toContain('43')
    expect(foundSources.get('p1').fullText[candidate.id]).toBe('read')
    expect(screen.queryByRole('link', { name: /Otvori izvor/ })).toBeNull()
  })

  it('does not bind a PDF of another work without an explicit confirmation', async () => {
    const store = mount()
    upload(pdfFile('Kemijska kinetika enzima u kvascima'))
    await screen.findByText(/izgleda kao drugo djelo/)
    expect(await store.list('p1')).toEqual([])
    expect(foundSources.get('p1').fullText[candidate.id]).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Odustani' }))
    expect(await store.list('p1')).toEqual([])
    upload(pdfFile('Kemijska kinetika enzima u kvascima'))
    fireEvent.click(await screen.findByRole('button', { name: 'Provjerio sam, ipak veži' }))
    await waitFor(async () => expect(await store.get('p1', candidate.id)).not.toBeNull())
  })

  it('keeps the own PDF read when a later fetch fails', () => {
    foundSources.set('p1', { ownPdf: [candidate.id] })
    noteFullText('p1', [], [{ id: candidate.id, code: 'fetch_failed' }, { id: 'other', code: 'fetch_failed' }])
    expect(foundSources.get('p1').fullText).toEqual({ [candidate.id]: 'read', other: 'none' })
  })
})
