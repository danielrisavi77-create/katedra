// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { checkSeries, MONO_COLORS, READY_PALETTES, seriesOf } from '../../../lib/manuscript/palette'
import type { ManuscriptSectionV1, TiptapNode } from '../../../lib/manuscript/types'
import { DiagramDialog } from './diagram-dialog'
import { DisplayColorsDialog } from './display-colors-dialog'
import { FootnoteDialog } from './footnote-dialog'
import { ManuscriptEditor } from './manuscript-editor'
import { TableDialog } from './table-dialog'

beforeEach(() => { window.localStorage.clear() })
afterEach(cleanup)
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('Boje prikaza', () => {
  it('Nova kombinacija svaki put daje drugu čitljivu paletu i pamti je na uređaju', () => {
    const onSave = vi.fn()
    render(<DisplayColorsDialog style={{ colors: READY_PALETTES[0].colors, tableLook: 'obojeno' }} onSave={onSave} onClose={vi.fn()} />)
    const seen = new Set<string>()
    for (let index = 0; index < 5; index += 1) {
      press('Nova kombinacija')
      const value = Array.from({ length: 6 }, (_, at) => (screen.getByLabelText(`Boja ${at + 1}`) as HTMLInputElement).value)
      expect(checkSeries(value)).toEqual([])
      seen.add(value.join())
    }
    expect(seen.size).toBe(5)
    press('Primijeni na rad')
    expect(seen.has(onSave.mock.calls[0][0].colors)).toBe(true)
    // Početna paleta rada i pet ponuđenih.
    expect(JSON.parse(window.localStorage.getItem('katedra_seen_palettes') || '[]')).toHaveLength(6)
  })

  it('loša vlastita boja upozori, ali se smije spremiti; popravak je na gumb', () => {
    const onSave = vi.fn()
    render(<DisplayColorsDialog style={{ colors: READY_PALETTES[0].colors, tableLook: 'obojeno' }} onSave={onSave} onClose={vi.fn()} />)
    expect(screen.queryByRole('alert')).toBeNull()
    type('Boja 1, zapis', '#ffff00')
    expect(screen.getByRole('alert').textContent).toMatch(/Boja 1 je presvijetla/)
    press('Primijeni na rad')
    expect(onSave.mock.calls[0][0].colors.startsWith('#ffff00,')).toBe(true)
    press('Popravi boje')
    expect(screen.queryByRole('alert')).toBeNull()
    press('Primijeni na rad')
    expect(checkSeries(seriesOf(onSave.mock.calls[1][0].colors) ?? [])).toEqual([])
  })

  it('crno-bijelo pravilo fakulteta piše i uklanja odabir boja', () => {
    render(<DisplayColorsDialog rule={{ mono: true, tableLook: null, text: 'Profil fakulteta traži crno-bijele prikaze.' }} style={{ colors: READY_PALETTES[0].colors, tableLook: 'obojeno' }} onSave={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('note').textContent).toContain('crno-bijele prikaze')
    expect(screen.queryByRole('button', { name: 'Nova kombinacija' })).toBeNull()
    expect(decodeURIComponent((screen.getByAltText(/Uzorak grafikona/) as HTMLImageElement).src)).toContain(seriesOf(MONO_COLORS)?.[0])
  })

  it('pojedina tablica može imati svoje boje', () => {
    const onSave = vi.fn()
    render(<TableDialog style={{ colors: READY_PALETTES[0].colors, tableLook: 'obojeno' }} onSave={onSave} onClose={vi.fn()} />)
    type('Tablica', 'A\tB\n1\t2')
    type('Natpis', 'N')
    type('Izvor', 'I')
    fireEvent.click(screen.getByLabelText('Ovaj prikaz ima svoje boje'))
    press('Jadran')
    press('Umetni tablicu')
    expect(onSave.mock.calls[0][0].colors).toBe(READY_PALETTES[1].colors)
  })
})

describe('FootnoteDialog', () => {
  it('objašnjenje prolazi bez upozorenja; navod izvora u radu koji citira u tekstu upozori, ali se sprema', () => {
    const onSave = vi.fn()
    const { rerender } = render(<FootnoteDialog citesInText onSave={onSave} onClose={vi.fn()} />)
    expect((screen.getByRole('button', { name: 'Umetni fusnotu' }) as HTMLButtonElement).disabled).toBe(true)
    type('Tekst fusnote', 'Pojam se ovdje koristi [šire]\nnego u zakonu.')
    expect(screen.queryByRole('note')).toBeNull()
    press('Umetni fusnotu')
    expect(onSave).toHaveBeenCalledWith('Pojam se ovdje koristi (šire) nego u zakonu.')
    type('Tekst fusnote', 'Ivić, Ana, Politički sustav, 2020, str. 5.')
    expect(screen.getByRole('note').textContent).toMatch(/citira u tekstu/)
    rerender(<FootnoteDialog citesInText={false} onSave={onSave} onClose={vi.fn()} />)
    expect(screen.queryByRole('note')).toBeNull()
  })
})

describe('DiagramDialog', () => {
  it('traži retke, natpis i izvor, crta pregled i sprema podatke', () => {
    const onSave = vi.fn()
    render(<DiagramDialog onSave={onSave} onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Predloži/ })).toBeNull()
    type('Korak, redak 1', 'Anketa')
    expect(screen.queryByAltText('Pregled dijagrama')).toBeNull()
    type('Korak, redak 2', 'Obrada')
    expect(screen.getByAltText('Pregled dijagrama')).toBeTruthy()
    press('Pomakni redak 2 gore')
    type('Natpis', 'Tijek')
    type('Izvor', 'vlastita izrada')
    press('Umetni dijagram')
    expect(onSave).toHaveBeenCalledWith({ kind: 'tijek', rows: [['Obrada', ''], ['Anketa', '']], caption: 'Tijek', source: 'vlastita izrada' })
  })

  it('prijedlog samo popuni polja; promjena vrste ne briše upisano', async () => {
    const onSave = vi.fn()
    render(<DiagramDialog onSuggest={async (kind) => ({ kind, caption: 'Prijedlog', rows: [['Uzrok A', 'Posljedica B'], ['C', 'D']], dropped: ['Izmišljeno'] })} onSave={onSave} onClose={vi.fn()} />)
    press(/Predloži iz teksta/)
    await waitFor(() => expect(screen.getByText(/Izostavljeno jer toga nema u tekstu: Izmišljeno/)).toBeTruthy())
    expect(onSave).not.toHaveBeenCalled()
    type('Vrsta', 'uzrok')
    expect((screen.getByLabelText('Posljedica, redak 1') as HTMLInputElement).value).toBe('Posljedica B')
  })
})

describe('uređivač: fusnota i prikazi u svakom radu', () => {
  const section = (content: TiptapNode[]): ManuscriptSectionV1 => ({ id: 's', title: 'Analiza', kind: 'chapter', order: 0, status: 'draft', content: { type: 'doc', content }, updatedAt: '' })
  const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls[onChange.mock.calls.length - 1][0] as TiptapNode

  it('izbornik Umetni nudi svih pet vrsta i boje, a dijagram ulazi iza odlomka i ne briše tekst', async () => {
    const onChange = vi.fn()
    render(<ManuscriptEditor section={section([{ type: 'paragraph', content: [{ type: 'text', text: 'Prvi odlomak.' }] }])} onChange={onChange} onSelectionChange={vi.fn()} onDisplayStyleChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '+ Umetni' }))
    // Prikazi su samo u izborniku, na svakoj širini; u traci ostaje fusnota.
    expect(document.querySelector('.pis-formatbar')?.textContent).toContain('Fusnota')
    expect(document.querySelector('.pis-formatbar')?.textContent).not.toMatch(/Tablica|Grafikon|Dijagram|Slika|Boje/)
    const menu = screen.getByRole('dialog', { name: 'Umetni' })
    for (const name of ['Fusnota', 'Tablica', 'Grafikon', 'Dijagram', 'Slika', 'Boje prikaza']) expect(menu.textContent).toContain(name)
    fireEvent.click(Array.from(menu.querySelectorAll('button')).find((item) => item.textContent?.includes('Dijagram')) as HTMLButtonElement)
    type('Korak, redak 1', 'A')
    type('Korak, redak 2', 'B')
    type('Natpis', 'N')
    type('Izvor', 'I')
    press('Umetni dijagram')
    expect(last(onChange).content?.map((node) => node.type).slice(0, 2)).toEqual(['paragraph', 'dataDiagram'])
    expect(JSON.stringify(last(onChange))).toContain('Prvi odlomak.')
  })

  it('promjena palete rada odmah prebojava prikaz, a sadržaj rukopisa se ne mijenja', async () => {
    const table: TiptapNode = { type: 'dataTable', attrs: { caption: 'T', source: 'I', rows: [['A'], ['1']] } }
    const onChange = vi.fn()
    const props = { section: section([table]), onChange, onSelectionChange: vi.fn() }
    const { container, rerender } = render(<ManuscriptEditor {...props} />)
    await waitFor(() => expect(container.querySelector('figure[data-table]')).toBeTruthy())
    expect(container.querySelector('figure[data-table]')?.hasAttribute('data-look')).toBe(false)
    rerender(<ManuscriptEditor {...props} displayStyle={{ colors: READY_PALETTES[0].colors, tableLook: 'obojeno' }} />)
    expect((container.querySelector('figure[data-table]') as HTMLElement).style.getPropertyValue('--pis-t-head')).toBe(READY_PALETTES[0].colors.split(',')[0])
    expect(onChange).not.toHaveBeenCalled()
  })
})
