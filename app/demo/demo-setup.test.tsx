// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAcademicCatalog } from '../../lib/manuscript/academic-catalog'
import { DEMO_PACK_FIXTURE } from './__fixtures__/demo-pack'
import { DemoSetup, loadDemoCatalog } from './demo-setup'

afterEach(() => cleanup())

const catalog = createAcademicCatalog(DEMO_PACK_FIXTURE)
const loadCatalog = () => Promise.resolve(catalog)

function optionTexts(select: HTMLElement): string[] {
  return Array.from((select as HTMLSelectElement).options).map((option) => option.textContent || '')
}

describe('DemoSetup', () => {
  it('reads the catalogue from /katedra-pack.json like onboarding', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(DEMO_PACK_FIXTURE), { status: 200 }))
    const loaded = await loadDemoCatalog(fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith('/katedra-pack.json', { cache: 'force-cache' })
    expect(loaded.units.map((unit) => unit.id)).toEqual(['fpzg', 'efzg'])
  })

  it('renders faculty, work type and programme selectors from the pack', async () => {
    render(<DemoSetup busy={false} error="" onCreate={vi.fn()} loadCatalog={loadCatalog} />)
    const faculty = await screen.findByLabelText('Fakultet')
    // Abecedno, s onim što o pravilima zaista znamo.
    expect(optionTexts(faculty)).toEqual([
      'Odaberi fakultet',
      'Ekonomski fakultet (bez potvrđenih pravila)',
      'Fakultet političkih znanosti (pravila potvrđena)',
    ])
    expect(screen.getByRole('radio', { name: 'Završni rad' })).toHaveProperty('checked', true)

    fireEvent.change(faculty, { target: { value: 'fpzg' } })
    const programme = screen.getByLabelText('Studij')
    expect(optionTexts(programme)).toEqual(['Odaberi studij', 'Politologija'])

    // Negativna kontrola: profil druge vrste rada nije ponuđen dok se vrsta ne promijeni.
    expect(optionTexts(programme)).not.toContain('Diplomski studij politologije')
    fireEvent.click(screen.getByRole('radio', { name: 'Diplomski rad' }))
    expect(optionTexts(screen.getByLabelText('Studij'))).toEqual(['Odaberi studij', 'Diplomski studij politologije'])
  })

  it('submits only a complete choice and shows the DEMO project name first', async () => {
    const onCreate = vi.fn()
    render(<DemoSetup busy={false} error="" onCreate={onCreate} loadCatalog={loadCatalog} />)
    fireEvent.change(await screen.findByLabelText('Fakultet'), { target: { value: 'fpzg' } })
    const submit = screen.getByRole('button', { name: 'Stvori demo projekt' })
    expect(submit).toHaveProperty('disabled', true)

    fireEvent.change(screen.getByLabelText('Tema rada'), { target: { value: '  Populizam   u Hrvatskoj ' } })
    expect(submit).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByLabelText('Studij'), { target: { value: 'fpzg-politologija-zavrsni' } })
    expect(screen.getByText('DEMO Populizam u Hrvatskoj')).toBeTruthy()
    fireEvent.click(submit)

    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      topic: 'Populizam u Hrvatskoj',
      workType: 'z',
      unit: { id: 'fpzg' },
      profile: { id: 'fpzg-politologija-zavrsni' },
    })
  })

  it('allows a faculty without a profile for the work type and says the rules are generic', async () => {
    const onCreate = vi.fn()
    render(<DemoSetup busy={false} error="" onCreate={onCreate} loadCatalog={loadCatalog} />)
    fireEvent.change(await screen.findByLabelText('Fakultet'), { target: { value: 'efzg' } })
    expect(screen.getByRole('note').textContent).toContain('općim pravilima struke')
    fireEvent.change(screen.getByLabelText('Tema rada'), { target: { value: 'Inflacija' } })
    fireEvent.click(screen.getByRole('button', { name: 'Stvori demo projekt' }))
    expect(onCreate.mock.calls[0][0]).toMatchObject({ unit: { id: 'efzg' }, profile: null })
  })

  it('offers a retry when the catalogue cannot be loaded', async () => {
    const failing = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(catalog)
    render(<DemoSetup busy={false} error="" onCreate={vi.fn()} loadCatalog={failing} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Pokušaj ponovno' }))
    await waitFor(() => expect(screen.getByLabelText('Fakultet')).toBeTruthy())
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('offers every study of a faculty, not only the first 12 search hits', async () => {
    const profiles = Array.from({ length: 17 }, (_, index) => ({ id: `unizd-d${index}`, unitId: 'unizd', label: `Sveučilište u Zadru · Studij ${index + 1} · Diplomski rad`, workTypes: ['graduate'] }))
    const big = createAcademicCatalog({ units: [{ id: 'unizd', name: 'Sveučilište u Zadru', inst: 'Sveučilište u Zadru', profiles: profiles.map((profile) => profile.id) }], profiles })
    render(<DemoSetup busy={false} error="" onCreate={vi.fn()} loadCatalog={() => Promise.resolve(big)} />)
    fireEvent.change(await screen.findByLabelText('Fakultet'), { target: { value: 'unizd' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Diplomski rad' }))

    const options = optionTexts(screen.getByLabelText('Studij'))
    expect(options).toHaveLength(18)
    expect(options).toContain('Studij 17')
  })
})
