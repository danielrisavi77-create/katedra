// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../lib/evidence/store'
import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { PaperReviewPanel } from './paper-review-panel'

afterEach(cleanup)

const section = (id: string, title: string, order: number, text: string, kind: ManuscriptV1['sections'][number]['kind'] = 'chapter') =>
  ({ id, title, kind, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc' as const, content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Podnaslov bez točke' }] }, { type: 'paragraph', content: [{ type: 'text', text }] }] } })
const paper: ManuscriptV1 = {
  ...createManuscript({ projectId: 'p', workType: 'd' }),
  sections: [
    section('r', 'Rezultati', 0, 'Hipoteza H1 nije potvrđena. Na lokalne izbore redovito izlazi 61 % ispitanika.'),
    section('z', 'Zaključak', 1, 'Hipoteza H1 je potvrđena. Na lokalne izbore redovito izlazi 68 % ispitanika.', 'conclusion'),
  ],
}

describe('PaperReviewPanel', () => {
  it('ne računa dok student ne zatraži; zatim pokazuje pitanja s mjestima i što nije pregledano', async () => {
    const { container } = render(<PaperReviewPanel manuscript={paper} mentorTasks={[{ id: 'm', text: 'Suzi tezu.', done: false }]} />)
    expect(container.querySelector('[data-lens]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pregledaj rad' }))
    expect(await screen.findByText(/Hipoteza H1 ima dvije presude/, {}, { timeout: 10_000 })).toBeTruthy()
    expect(screen.getByText('Koja je brojka točna: 61 % ili 68 %?')).toBeTruthy()
    expect(screen.getByText(/„Suzi tezu.”/)).toBeTruthy()
    expect(container.querySelector('[data-lens="sazetak"]')?.getAttribute('data-status')).toBe('nije_provjereno')
    // Bez zbroja, postotka i ocjene.
    expect(container.textContent).not.toMatch(/Pitanja: \d|od toga/)
  })

  it('nalaz ima poglavlje, odlomak i prijelaz na mjesto; navod se uspoređuje s tekstom izvora na uređaju, bez mreže', async () => {
    const network = vi.fn(() => { throw new Error('mreža') })
    vi.stubGlobal('fetch', network); vi.stubGlobal('XMLHttpRequest', network)
    const text = 'Mladi u Hrvatskoj ne vjeruju političkim strankama, zato što one ne ispunjavaju obećanja koja daju prije izbora.'
    const store = createMemoryEvidenceStore()
    await store.put('p', { sourceId: 'a', fileName: 'a.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: text.length, ingestedAt: '', passages: [{ id: '1', sourceId: 'a', pageLabel: '1', pageKind: 'printed', passage: 1, text, charStart: 0, charEnd: text.length }] })
    const quoted: ManuscriptV1 = { ...paper, sources: [{ id: 'a', title: 'Povjerenje', authors: 'Horvat, Ana', year: '2020', verified: true }], sections: [section('t', 'Teorija', 0, 'Autorica piše: „Mladi u Hrvatskoj vjeruju političkim strankama” (Horvat, 2020).')] }
    const onOpenPlace = vi.fn()
    render(<PaperReviewPanel manuscript={quoted} store={store} onOpenPlace={onOpenPlace} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pregledaj rad' }))
    expect(await screen.findByText('Je li navod prepisan riječ po riječ?', {}, { timeout: 10_000 })).toBeTruthy()
    expect(screen.getByText('Teorija, odlomak 1: „Mladi u Hrvatskoj vjeruju političkim strankama”')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Otvori mjesto: Teorija, odlomak 1' }))
    expect(onOpenPlace).toHaveBeenCalledWith({ sectionId: 't', block: 1, find: 'Mladi u Hrvatskoj vjeruju političkim strankama' })
    expect(network).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('nakon izmjene rada javlja da je pregled star; u obrani pokazuje samo slabe točke', () => {
    const { rerender, container } = render(<PaperReviewPanel manuscript={paper} weakPoints />)
    fireEvent.click(screen.getByRole('button', { name: 'Pronađi slabe točke' }))
    expect(container.querySelector('[data-lens]')).toBeNull()
    expect(screen.queryByText('Rad se od pregleda promijenio.')).toBeNull()
    rerender(<PaperReviewPanel manuscript={{ ...paper, sections: [...paper.sections] }} weakPoints />)
    expect(screen.getByText('Rad se od pregleda promijenio.')).toBeTruthy()
  })
})
