// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { createMemoryFigureStore, setFigureStoreForTests, type FigureStore } from '../../../lib/manuscript/figure-store'
import { FigureDialog } from './figure-dialog'

let store: FigureStore
beforeEach(() => { store = createMemoryFigureStore(); setFigureStoreForTests(store) })
afterEach(() => { cleanup(); setFigureStoreForTests(null) })

describe('FigureDialog', () => {
  it('bez licencije nema slike; s licencijom sprema bajtove na uređaj, a u rukopis ide samo referenca', async () => {
    const onSave = vi.fn()
    const prepare = vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' as const, width: 800, height: 600 }))
    render(<FigureDialog onSave={onSave} onClose={vi.fn()} prepare={prepare} />)
    fireEvent.change(screen.getByLabelText(/Datoteka/), { target: { files: [new File(['x'], 'shema.png', { type: 'image/png' })] } })
    fireEvent.change(screen.getByLabelText('Natpis'), { target: { value: 'Shema procesa' } })
    fireEvent.change(screen.getByLabelText('Izvor'), { target: { value: 'izradio autor' } })
    const insert = screen.getByRole('button', { name: 'Umetni sliku' }) as HTMLButtonElement
    expect(insert.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toMatch(/licenciju/)
    fireEvent.change(screen.getByLabelText(/Licencija/), { target: { value: 'vlastito' } })
    fireEvent.click(insert)
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    const saved = onSave.mock.calls[0][0]
    expect(saved).toMatchObject({ caption: 'Shema procesa', source: 'izradio autor', license: 'vlastito', mime: 'image/png', width: 800, height: 600 })
    expect(saved.imageId).toMatch(/^img-/)
    expect(await store.get(saved.imageId)).toEqual({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' })
  })
})
