// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { createManuscript } from '../../../../lib/manuscript/model'
import { applyScreeningUpdate, OVERRIDE_MIN_CHARS, screeningState, type SourceScreeningUpdate } from '../../../../lib/manuscript/source-verdict'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { screenedSource, signedScreen } from '../../../../lib/server/sources/__fixtures__/signed-screen'
import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { foundSources } from '../../../../lib/manuscript/source-discovery'
import { ownCandidate, SCREEN_COST_NOTE, WorkSources } from './work-sources'

afterEach(() => cleanup())

const TITLE = 'Populizam u izbornoj kampanji'
const base = (sources: ManuscriptSourceV1[]): ManuscriptV1 => ({ ...createManuscript({ projectId: 'p1', title: TITLE, workType: 'd' }), sources })
const verdictFor = (map: Record<string, 'da' | 'ne' | 'mozda'>) => {
  const raw = vi.fn(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: map[item.id] ?? 'da', razlog: map[item.id] === 'ne' ? 'tema nije populizam' : 'populistička retorika u kampanji' })) }))
  const signed = signedScreen(raw)
  return { raw, call: vi.fn((_m: ManuscriptV1, snapshot: SourceScreenSnapshot) => signed(snapshot)) }
}

describe('Literatura: probir izvora u radu', () => {
  it('neprovjereni izvori su vidljivo označeni i ne koriste se; provjera uklanja izvor iz registra s "ne" uz imenovano objašnjenje', async () => {
    const registryNo = { id: 'doi:10.1000/x', title: 'Monetarna politika', origin: 'registry' as const, verified: false }
    const mine = { id: 'source-moj', title: 'Moj intervju', origin: 'student' as const, verified: false }
    const manuscript = base([registryNo, mine])
    const updates: SourceScreeningUpdate[] = []
    const screening = verdictFor({ 'doi:10.1000/x': 'ne', 'source-moj': 'ne' })
    render(<WorkSources manuscript={manuscript} onAddSource={vi.fn()} onRemoveSource={vi.fn()} onUpdateSources={(update) => updates.push(update)} screenCall={screening.call} />)
    expect(screen.getAllByText(/Nije provjeren za ovu temu/)).toHaveLength(2)
    expect(screen.getByText(SCREEN_COST_NOTE, { exact: false })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Provjeri relevantnost izvora (2)' }))
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0].remove).toEqual(['doi:10.1000/x'])
    expect(Object.keys(updates[0].screenings)).toEqual(['source-moj'])
    expect(await screen.findByText(/Uklonjeno iz rada 1 izvor iz registra.*„Monetarna politika" \(tema nije populizam\)/)).toBeTruthy()
    expect(screen.getByText(/Tvoji izvori bez potvrđene relevantnosti.*„Moj intervju"/)).toBeTruthy()
    expect(screening.raw).toHaveBeenCalledTimes(1)
  })

  it('ručno dodan izvor se odmah provjerava (naplaćeno) i nikad ne briše', async () => {
    const onAddSource = vi.fn()
    const updates: SourceScreeningUpdate[] = []
    const screening = verdictFor({})
    render(<WorkSources manuscript={base([])} onAddSource={onAddSource} onRemoveSource={vi.fn()} onUpdateSources={(update) => updates.push(update)} screenCall={screening.call} />)
    fireEvent.change(screen.getByPlaceholderText('Naslov izvora'), { target: { value: 'Populizam i mediji' } })
    fireEvent.click(screen.getByRole('button', { name: 'Dodaj' }))
    expect(onAddSource).toHaveBeenCalledWith(expect.objectContaining({ title: 'Populizam i mediji', origin: 'student' }))
    await waitFor(() => expect(updates).toHaveLength(1))
    const added = onAddSource.mock.calls[0][0] as ManuscriptSourceV1
    expect(updates[0].remove).toEqual([])
    const [next] = applyScreeningUpdate([added], updates[0])
    expect(screeningState(next, TITLE)).toBe('admitted')
  })

  it('studentov blokiran izvor koristi se tek uz pisano obrazloženje dovoljne duljine', () => {
    const blocked = screenedSource({ id: 'source-moj', title: 'Moj intervju', origin: 'student', verified: false }, TITLE, 'no')
    const onReplaceSource = vi.fn()
    render(<WorkSources manuscript={base([blocked])} onAddSource={vi.fn()} onRemoveSource={vi.fn()} onUpdateSources={vi.fn()} onReplaceSource={onReplaceSource} />)
    expect(screen.getByText(/nije relevantan za temu.*Ne koristi se u radu/)).toBeTruthy()
    const keep = screen.getByRole('button', { name: 'Zadrži uz obrazloženje' }) as HTMLButtonElement
    fireEvent.change(screen.getByRole('textbox', { name: /Zašto je ovaj izvor potreban/ }), { target: { value: 'Prekratko.' } })
    expect(keep.disabled).toBe(true)
    const justification = 'Intervju je primarni izvor o retorici kandidata koju rad analizira.'
    expect(justification.length).toBeGreaterThanOrEqual(OVERRIDE_MIN_CHARS)
    fireEvent.change(screen.getByRole('textbox', { name: /Zašto je ovaj izvor potreban/ }), { target: { value: justification } })
    fireEvent.click(keep)
    const next = onReplaceSource.mock.calls[0][0] as ManuscriptSourceV1
    expect(next.screening?.override?.justification).toBe(justification)
    expect(screeningState(next, TITLE)).toBe('override')
  })

  it('kad nijedan izvor nije označen kao neprovjeren, student i dalje može izričito ponovno provjeriti sve (npr. nakon promjene ključa)', async () => {
    const admitted = screenedSource({ id: 'doi:10.1000/x', title: 'Populizam i mediji', origin: 'registry', verified: false }, TITLE)
    const updates: SourceScreeningUpdate[] = []
    const screening = verdictFor({})
    render(<WorkSources manuscript={base([admitted])} onAddSource={vi.fn()} onRemoveSource={vi.fn()} onUpdateSources={(update) => updates.push(update)} screenCall={screening.call} />)
    expect(screen.queryByRole('button', { name: /^Provjeri relevantnost izvora/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ponovno provjeri sve izvore (1)' }))
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(screening.raw).toHaveBeenCalledTimes(1)
    expect(Object.keys(updates[0].screenings)).toEqual(['doi:10.1000/x'])
  })

  it('izvor iz registra s "ne" ne nudi obrazloženje (ne može se zadržati)', () => {
    const blocked = screenedSource({ id: 'doi:10.1000/x', title: 'Monetarna politika', origin: 'registry', verified: false }, TITLE, 'no')
    render(<WorkSources manuscript={base([blocked])} onAddSource={vi.fn()} onRemoveSource={vi.fn()} onUpdateSources={vi.fn()} onReplaceSource={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Zadrži uz obrazloženje' })).toBeNull()
  })
})

describe('Literatura: vlastiti PDF i poveznica', () => {
  const mine = { id: 'source-moj', title: 'Turizam i zaposlenost u Slavoniji', authors: 'Horvat, Ana; Kos, Iva', year: '2021', urlOrDoi: 'https://doi.org/10.1000/abc', origin: 'student' as const, verified: false }
  const view = (sources: ManuscriptSourceV1[], store = createMemoryEvidenceStore(), onAddSource = vi.fn()) => {
    render(<WorkSources manuscript={base(sources)} onAddSource={onAddSource} onRemoveSource={vi.fn()} evidenceStore={store} screenCall={verdictFor({}).call} />)
    return { onAddSource }
  }

  it('ručno dodan izvor ima "Dodaj PDF"; izvor iz registra ga dobiva uz pronađene izvore, ne ovdje', () => {
    foundSources.resetForTests()
    view([mine, { id: 'doi:10.1000/x', title: 'Iz registra', origin: 'registry', verified: false }])
    expect(screen.getByRole('button', { name: `Dodaj PDF ${mine.title}` })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Dodaj PDF Iz registra' })).toBeNull()
  })

  it('PDF priložen u ranijoj sjednici prikazuje se kao pročitan i može se ukloniti', async () => {
    foundSources.resetForTests()
    const store = createMemoryEvidenceStore()
    await store.put('p1', { sourceId: mine.id, fileName: 'x.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 6, ingestedAt: '2026-12-11T00:00:00.000Z', passages: [{ id: 'a', sourceId: mine.id, pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Tekst.', charStart: 0, charEnd: 6 }] })
    view([mine], store)
    fireEvent.click(await screen.findByRole('button', { name: `Ukloni PDF ${mine.title}` }))
    await waitFor(async () => expect(await store.get('p1', mine.id)).toBeNull())
  })

  it('podaci izvora prelaze u provjeru pripada li mu PDF', () => {
    expect(ownCandidate(mine)).toMatchObject({ id: 'source-moj', doi: '10.1000/abc', year: 2021, authors: [{ family: 'Horvat' }, { family: 'Kos' }] })
  })

  it('tekst koji nije DOI ni poveznica ne ulazi u rad; DOI, adresa i prazno polje ulaze', () => {
    const { onAddSource } = view([])
    const add = (link: string) => {
      fireEvent.change(screen.getByPlaceholderText('Naslov izvora'), { target: { value: 'Naslov' } })
      fireEvent.change(screen.getByPlaceholderText('DOI ili poveznica'), { target: { value: link } })
      fireEvent.click(screen.getByRole('button', { name: 'Dodaj' }))
    }
    add('nije poveznica')
    expect(onAddSource).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/nije DOI ni poveznica/)
    for (const link of ['10.1234/abc', 'https://hrcak.srce.hr/1', 'hrcak.srce.hr/1', '']) add(link)
    expect(onAddSource).toHaveBeenCalledTimes(4)
  })
})
