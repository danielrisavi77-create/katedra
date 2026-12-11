// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { EvidencePanel } from './evidence-panel'

afterEach(cleanup)

const manuscript = { projectId: 'p1', sources: [] as Array<{ id: string; title: string; verified: boolean }> }

describe('EvidencePanel', () => {
  it('ucitava txt, nudi uredljive podatke i dodaje izvor te ga uklanja', async () => {
    const user = userEvent.setup()
    const store = createMemoryEvidenceStore()
    const onAdd = vi.fn()
    const onRemove = vi.fn()
    const { container, rerender } = render(<EvidencePanel manuscript={manuscript} onAddSource={onAdd} onRemoveSource={onRemove} store={store} />)
    expect(screen.getByText('Jos nema dodanih izvora.')).toBeTruthy()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['Naslov rada 2020\n\nIvo Ivic\n\nTekst odlomka.'], 'rad.txt', { type: 'text/plain' }))
    const title = await screen.findByLabelText('Naslov')
    expect((title as HTMLInputElement).value).toBe('Naslov rada 2020')
    expect(screen.getByText(/bez paginacije/)).toBeTruthy()
    await user.clear(title)
    await user.type(title, 'Moj naslov')
    await user.click(screen.getByRole('button', { name: 'Dodaj u popis izvora' }))
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd.mock.calls[0][0]).toMatchObject({ title: 'Moj naslov', year: '2020', verified: false })
    const id = onAdd.mock.calls[0][0].id as string
    rerender(<EvidencePanel manuscript={{ projectId: 'p1', sources: [{ id, title: 'Moj naslov', verified: false }] }} onAddSource={onAdd} onRemoveSource={onRemove} store={store} />)
    await user.click(screen.getByRole('button', { name: /Ukloni izvor rad.txt/ }))
    expect(onRemove).toHaveBeenCalledWith(id)
    await waitFor(() => expect(screen.getByText('Jos nema dodanih izvora.')).toBeTruthy())
    expect(await store.list('p1')).toEqual([])
  })

  it('prikazuje gresku za nepodrzani format', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<EvidencePanel manuscript={manuscript} onAddSource={vi.fn()} onRemoveSource={vi.fn()} store={createMemoryEvidenceStore()} />)
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'slika.png', { type: 'image/png' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Podrzani su PDF')
  })
})
