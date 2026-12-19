// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { TableDialog } from './table-dialog'

afterEach(cleanup)

describe('TableDialog', () => {
  it('ne umeće tablicu bez retka, natpisa i izvora, a zalijepljene brojke predaje nepromijenjene', () => {
    const onSave = vi.fn()
    render(<TableDialog onSave={onSave} onClose={vi.fn()} />)
    const insert = screen.getByRole('button', { name: 'Umetni tablicu' }) as HTMLButtonElement
    expect(insert.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Tablica'), { target: { value: 'Godina\tUdio\n2023\t12,5' } })
    fireEvent.change(screen.getByLabelText('Natpis'), { target: { value: 'Udio po godinama' } })
    expect(insert.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toMatch(/upiši izvor/)
    fireEvent.change(screen.getByLabelText('Izvor'), { target: { value: 'DZS (2024)' } })
    fireEvent.click(insert)
    expect(onSave).toHaveBeenCalledWith({ caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio'], ['2023', '12,5']] })
  })
  it('grafikon traži barem jedan stupac s brojkama i predaje odabranu vrstu', () => {
    const onSave = vi.fn()
    render(<TableDialog chart onSave={onSave} onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Tablica'), { target: { value: 'Godina\tOcjena\n2023\tdobro' } })
    fireEvent.change(screen.getByLabelText('Natpis'), { target: { value: 'Ocjene' } })
    fireEvent.change(screen.getByLabelText('Izvor'), { target: { value: 'Anketa' } })
    const insert = screen.getByRole('button', { name: 'Umetni grafikon' }) as HTMLButtonElement
    expect(insert.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toMatch(/mora imati brojke/)
    fireEvent.change(screen.getByLabelText('Tablica'), { target: { value: 'Godina\tUdio\n2023\t12,5' } })
    fireEvent.click(screen.getByLabelText(/Linija/))
    fireEvent.click(insert)
    expect(onSave).toHaveBeenCalledWith({ caption: 'Ocjene', source: 'Anketa', rows: [['Godina', 'Udio'], ['2023', '12,5']], kind: 'linija' })
  })
})
