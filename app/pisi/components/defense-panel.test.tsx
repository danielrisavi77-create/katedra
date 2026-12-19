// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { DefensePanel } from './defense-panel'

afterEach(() => cleanup())

describe('DefensePanel', () => {
  it('pokazuje kostur, brojke s oznakom izvora i pitanja s mjestom odgovora', () => {
    const base = createManuscript({ projectId: 'p', workType: 'd' })
    const manuscript = { ...base, title: 'Rad o odazivu', sections: base.sections.map((section, index) => index === 0 ? { ...section, content: plainTextDocument('Cilj rada je ispitati odaziv birača. U uzorku 61 % ispitanika glasa redovito.') } : section) }
    render(<DefensePanel manuscript={manuscript} openMentorTasks={2} />)
    expect(screen.getByText('Problem, cilj i istraživačko pitanje')).toBeTruthy()
    expect(screen.getByText('Cilj rada je ispitati odaziv birača.')).toBeTruthy()
    expect(screen.getByText(/bez izvora u rečenici/)).toBeTruthy()
    expect(screen.getByText('Koja su ograničenja vašeg rada?')).toBeTruthy()
    expect(screen.getByText('2 otvoreno')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preuzmi kostur (.md)' })).toBeTruthy()
  })
})
