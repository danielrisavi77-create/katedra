// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { FULL_TEXT_LABEL, PROVENANCE_LABEL } from '../../../../lib/manuscript/source-provenance'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { signedScreen } from '../../../../lib/server/sources/__fixtures__/signed-screen'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { screeningState } from '../../../../lib/manuscript/source-verdict'
import { ADD_COST_NOTE, FoundSourcesPanel, provenanceLabels } from './found-sources-panel'

/** Probir jednog kandidata: zadana ocjena po id-u (zadano "da" s razlogom), potpisano kao na serveru. */
const screenWith = (verdicts: Record<string, { ocjena: string; razlog: string }> = {}) => {
  const raw = vi.fn(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ...(verdicts[item.id] ?? { ocjena: 'da', razlog: 'populistička komunikacija u kampanji' }) })) }))
  const signed = signedScreen(raw)
  return { raw, call: vi.fn((_manuscript: ManuscriptV1, snapshot: SourceScreenSnapshot) => signed(snapshot)) }
}

const c = (n: number, extra: Partial<SourceCandidate> = {}): SourceCandidate => ({
  id: `doi:10.1000/p${n}`, title: `Populizam ${n}`, authors: [{ family: 'de Vreese', given: 'Claes H.' }], year: 2018, venue: 'IJPP', type: 'article',
  doi: `10.1000/p${n}`, url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: 1, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00.000Z', ...extra,
})

const fetchMock = vi.fn()
beforeEach(() => { fetchMock.mockReset(); foundSources.resetForTests() })
afterEach(() => cleanup())

describe('Pronađeni izvori (Literatura)', () => {
  it('searches with the work title, shows provenance and adds a source with its full text', async () => {
    const manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Populizam u kampanji', workType: 'd' }), sources: [] }
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { topic?: string; dois?: string[] }
      if (url === '/api/sources/discover') return new Response(JSON.stringify({ candidates: [c(1), c(2)], queries: [], warnings: [], minSources: 30 }), { status: 200 })
      return new Response(JSON.stringify({ results: (body.dois ?? []).map((doi) => ({ doi, ok: true, record: { sourceId: 'src', fileName: 'x.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 1, ingestedAt: 'x', passages: [{ id: 'a', sourceId: 'src', pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Tekst.', charStart: 0, charEnd: 6 }] } })) }), { status: 200 })
    })
    const onAddSource = vi.fn()
    const evidenceStore = createMemoryEvidenceStore()
    const screening = screenWith()
    render(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onAddSource={onAddSource} fetchImpl={fetchMock as unknown as typeof fetch} evidenceStore={evidenceStore} screenCall={screening.call} />)
    // Cijena klika vidljiva prije klika.
    expect(screen.getByText(ADD_COST_NOTE)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pronađi izvore' }))
    await screen.findByText('Populizam 1')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ topic: 'Populizam u kampanji', workType: 'd' })
    expect(screen.getAllByText(PROVENANCE_LABEL.registry)).toHaveLength(2)
    expect(screen.getAllByText(/de Vreese · \(2018\)/)).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Dodaj u rad Populizam 1' }))
    await waitFor(() => expect(onAddSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'doi:10.1000/p1', origin: 'registry', verified: false })))
    // Jedan naplaćen probir za taj kandidat i temu rada; dodani izvor nosi potpisanu presudu "da".
    expect(screening.raw).toHaveBeenCalledTimes(1)
    expect(screening.raw.mock.calls[0][0]).toMatchObject({ topic: 'Populizam u kampanji', candidates: [{ id: 'doi:10.1000/p1', title: 'Populizam 1' }] })
    expect(screeningState(onAddSource.mock.calls[0][0], manuscript.title)).toBe('admitted')
    await waitFor(() => expect(foundSources.get('p1').fullText['doi:10.1000/p1']).toBe('read'))
    expect((await evidenceStore.list('p1')).map((r) => r.sourceId)).toEqual(['doi:10.1000/p1'])
  })

  it('"Dodaj u rad" ne dodaje izvor kojem probir ne da "da" s razlogom, ni kad presude nema; razlog je vidljiv', async () => {
    const manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Populizam u kampanji', workType: 'd' }), sources: [] }
    foundSources.set('p1', { candidates: [c(1), c(2), c(3)], phase: 'done' })
    const onAddSource = vi.fn()
    const screening = screenWith({ 'doi:10.1000/p1': { ocjena: 'ne', razlog: 'rad o monetarnoj politici' }, 'doi:10.1000/p2': { ocjena: 'da', razlog: 'ok' } })
    const failing = vi.fn(async () => ({ raw: '', frame: null }))
    const { rerender } = render(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onAddSource={onAddSource} evidenceStore={createMemoryEvidenceStore()} screenCall={screening.call} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj u rad Populizam 1' }))
    await screen.findByText(/Nije dodano: nije relevantan za temu \(rad o monetarnoj politici\)/)
    // Isti kandidat za istu temu se ne naplaćuje ponovno.
    expect((screen.getByRole('button', { name: 'Nije relevantan za temu Populizam 1' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screening.raw).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj u rad Populizam 2' }))
    await screen.findByText(/Nije dodano: relevantnost nije potvrđena/)
    rerender(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onAddSource={onAddSource} evidenceStore={createMemoryEvidenceStore()} screenCall={failing} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj u rad Populizam 3' }))
    await screen.findByText(/Provjera nije dala presudu/)
    expect(onAddSource).not.toHaveBeenCalled()
    // Negativna kontrola: "da" s razlogom dodaje.
    rerender(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onAddSource={onAddSource} evidenceStore={createMemoryEvidenceStore()} screenCall={screenWith().call} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj u rad Populizam 3' }))
    await waitFor(() => expect(onAddSource).toHaveBeenCalledTimes(1))
  })

  it('bez mreže javlja hrvatsku poruku, ne engleski tekst preglednika', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<FoundSourcesPanel manuscript={createManuscript({ projectId: 'p1', title: 'Populizam u kampanji', workType: 'd' })} variant="drawer" fetchImpl={fetchMock as unknown as typeof fetch} evidenceStore={createMemoryEvidenceStore()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pronađi izvore' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Nema veze s poslužiteljem. Provjeri internet i pokušaj ponovno.'))
  })

  it('stil panela nadjačava opće naslove i gumbe ladice (tamna tema: gumb ostaje čitljiv)', () => {
    const css = readFileSync(resolve(__dirname, 'found-sources-panel.css'), 'utf8')
    expect(css).toContain('.pis-found .pis-found-head h3 {')
    expect(css).toContain('.pis-found button.pis-found-search {')
    expect(css).not.toContain('#101820')
  })

  it('a source already in the work can be removed; the studio variant hides when nothing was found', () => {
    foundSources.set('p1', { candidates: [c(1)], phase: 'done' })
    const manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'T', workType: 'd' }), sources: [{ id: 'doi:10.1000/p1', title: 'Populizam 1', origin: 'registry', verified: false }] }
    const onRemoveSource = vi.fn()
    render(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onRemoveSource={onRemoveSource} evidenceStore={createMemoryEvidenceStore()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ukloni iz rada Populizam 1' }))
    expect(onRemoveSource).toHaveBeenCalledWith('doi:10.1000/p1')
    cleanup()
    foundSources.resetForTests()
    const { container } = render(<FoundSourcesPanel manuscript={manuscript} variant="studio" />)
    expect(container.innerHTML).toBe('')
  })

  it('a publication the student already entered with the same DOI counts as in the work (no duplicate add)', () => {
    foundSources.set('p1', { candidates: [c(1)], phase: 'done' })
    const manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'T', workType: 'd' }), sources: [{ id: 'source-moj', title: 'Ručno', urlOrDoi: 'https://doi.org/10.1000/P1', origin: 'student', verified: false }] }
    const onRemoveSource = vi.fn()
    render(<FoundSourcesPanel manuscript={manuscript} variant="drawer" onRemoveSource={onRemoveSource} evidenceStore={createMemoryEvidenceStore()} />)
    expect(screen.queryByRole('button', { name: 'Dodaj u rad Populizam 1' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ukloni iz rada Populizam 1' }))
    expect(onRemoveSource).toHaveBeenCalledWith('source-moj')
  })

  it('labels never claim more than is known', () => {
    expect(provenanceLabels(c(1), 'read')).toEqual([PROVENANCE_LABEL.registry, FULL_TEXT_LABEL])
    expect(provenanceLabels(c(1), undefined)[1]).toContain('puni tekst nije pročitan')
    expect(provenanceLabels(c(1, { abstract: 'S.' }), 'none')[1]).toContain('sažetak iz registra')
  })
})

describe('oznaka ocjenskog rada', () => {
  it('ocjenski rad je vidljivo označen, članak nije', () => {
    const base = { id: 'x', title: 'T', authors: [], year: 2024, venue: null, doi: null, url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed: false, retrievedAt: '2026-12-12T00:00:00Z' }
    expect(provenanceLabels({ ...base, type: 'thesis' } as SourceCandidate, undefined)[0]).toBe('ocjenski rad')
    expect(provenanceLabels({ ...base, type: 'article' } as SourceCandidate, undefined)).not.toContain('ocjenski rad')
  })
})
