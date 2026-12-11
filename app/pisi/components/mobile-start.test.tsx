// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAcademicCatalog } from '../../../lib/manuscript/academic-catalog'
import { MobileStart } from './mobile-start'

afterEach(cleanup)

const catalog = createAcademicCatalog({
  units: [{ id: 'fpzg', name: 'Fakultet političkih znanosti', inst: 'Sveučilište u Zagrebu', profiles: ['p1'] }],
  profiles: [{ id: 'p1', unitId: 'fpzg', label: 'FPZG · Politologija · završni rad', workTypes: ['final'], status: 'verified' }],
})

describe('MobileStart', () => {
  it('keeps the plan button disabled until a work type is chosen', async () => {
    render(<MobileStart catalog={catalog} catalogLoading={false} onComplete={vi.fn()} />)
    expect((screen.getByRole('button', { name: /napravi plan/i }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Završni' }))
    expect((screen.getByRole('button', { name: /napravi plan/i }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('offers faculties with their rule status and completes a new start', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<MobileStart catalog={catalog} catalogLoading={false} onComplete={onComplete} />)
    await user.type(screen.getByRole('combobox'), 'politi')
    const option = await screen.findByRole('option', { name: /Fakultet političkih znanosti/ })
    expect(option.textContent).toMatch(/pravila potvrđena/)
    await user.click(option)
    await user.click(screen.getByRole('radio', { name: 'Završni' }))
    await user.type(screen.getByLabelText('Tema'), 'Socijalna Europa')
    await user.click(screen.getByRole('button', { name: /napravi plan/i }))
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ startMode: 'new', workType: 'z', unitId: 'fpzg', profileId: 'p1', title: 'Socijalna Europa', currentState: 'topic' }))
  })

  it('"Predloži mi temu" clears the topic and starts without one', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<MobileStart catalog={catalog} catalogLoading={false} onComplete={onComplete} />)
    await user.click(screen.getByRole('radio', { name: 'Završni' }))
    await user.type(screen.getByLabelText('Tema'), 'Nešto')
    await user.click(screen.getByRole('button', { name: 'Predloži mi temu' }))
    await user.click(screen.getByRole('button', { name: /napravi plan/i }))
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ title: '', currentState: 'no_topic' }))
  })
})
