// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { computeNextStep } from '../../../lib/manuscript/next-step'
import { OutlinePanel } from './outline-panel'
import { ProjectHome } from './project-home'

afterEach(cleanup)

describe('ProjectHome', () => {
  it('renders one primary continuation action with the current stage and word count', () => {
    const manuscript = createManuscript({
      projectId: 'project-1',
      title: 'Digitalizacija javne uprave',
      workType: 'z',
    })
    manuscript.meta = { ...manuscript.meta, currentState: 'draft', materials: ['upute mentora'], mentor: 'Ana Mentor', deadline: '2026-09-15' }
    manuscript.sections = manuscript.sections.map((section) => ({ ...section, content: plainTextDocument('Ovo je stvarni nacrt rada.'), status: 'draft' as const }))

    render(<ProjectHome manuscript={manuscript} passActive syncStatus="synced" onNavigate={vi.fn()} />)

    expect(screen.getAllByRole('button', { name: 'Nastavi pisati' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Nastavi pisati' }).getAttribute('data-primary-action')).toBe('true')
    expect(document.querySelector('.pis-project-stage')?.textContent).toBe('Faza: Pisanje')
    expect(screen.getByText(/25 riječi/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Kako nastaje tvoj rad' })).toBeTruthy()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('ne tvrdi da je Lekta profil povezan dok studij nije odabran', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    manuscript.meta = { ...manuscript.meta, unitId: 'fpzg', profileId: '' }
    render(<ProjectHome manuscript={manuscript} passActive={false} syncStatus="local_only" onNavigate={vi.fn()} />)
    expect(screen.getByText('Studij nije odabran')).toBeTruthy()
    expect(screen.queryByText('Profil povezan')).toBeNull()
  })

  it('places Literatura between Plan and Pisanje in the active project path', () => {
    const manuscript = createManuscript({ projectId: 'project-1', title: 'Tema rada', workType: 'z' })
    manuscript.meta = { ...manuscript.meta, currentState: 'draft', materials: ['upute'] }
    manuscript.sections = manuscript.sections.map((section) => ({ ...section, content: plainTextDocument('Nacrt rada.'), status: 'draft' as const }))

    render(<ProjectHome manuscript={manuscript} passActive syncStatus="local_only" onNavigate={vi.fn()} />)

    const steps = within(screen.getByRole('region', { name: 'Od teme do predaje' })).getAllByRole('listitem')
    expect(steps.map((step) => step.textContent)).toEqual(['Tema', 'Plan', 'Literatura', 'Pisanje', 'Revizija', 'Lekta', 'Predaja'])
    expect(steps.map((step) => step.getAttribute('data-state'))).toEqual(['complete', 'complete', 'complete', 'active', 'upcoming', 'upcoming', 'upcoming'])
  })

  it('uses a local source as Completion Scan material context', () => {
    const manuscript = createManuscript({ projectId: 'project-1', title: 'Tema rada', workType: 'z' })
    manuscript.meta = { ...manuscript.meta, currentState: 'outline' }
    manuscript.sources = [{ id: 'source-1', title: 'Relevantna literatura', verified: false }]

    render(<ProjectHome manuscript={manuscript} passActive syncStatus="local_only" onNavigate={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Počni pisati' })).toBeTruthy()
    expect(screen.getByText('1 zapis')).toBeTruthy()
    expect(screen.queryByText(/dodati postojeći tekst, upute ili literaturu/)).toBeNull()
  })

  it('shows the same next step on project home and in the writing sidebar', () => {
    const manuscript = createManuscript({ projectId: 'project-1', title: 'Tema rada', workType: 'z' })
    manuscript.meta = { ...manuscript.meta, currentState: 'topic', materials: ['upute'] }
    const expected = computeNextStep(manuscript).title

    const home = render(<ProjectHome manuscript={manuscript} passActive={false} syncStatus="local_only" onNavigate={vi.fn()} />)
    expect(screen.getByRole('heading', { name: expected })).toBeTruthy()
    expect(screen.queryByText(/Pripremi osnovu projekta/)).toBeNull()
    home.unmount()

    const noop = vi.fn()
    render(<OutlinePanel manuscript={manuscript} onActivate={noop} onAdd={noop} onMove={noop} onRemove={noop} onRename={noop} onStatus={noop} />)
    expect(screen.getByText(expected)).toBeTruthy()
  })

  it('passes the target section when the next step opens writing', async () => {
    const onNavigate = vi.fn()
    const manuscript = createManuscript({ projectId: 'project-1', title: 'Tema rada', workType: 'z' })
    manuscript.meta = { ...manuscript.meta, materials: ['upute'] }
    render(<ProjectHome manuscript={manuscript} passActive={false} syncStatus="local_only" onNavigate={onNavigate} />)
    screen.getByRole('button', { name: 'Počni pisati' }).click()
    expect(onNavigate).toHaveBeenCalledWith('writing', manuscript.sections[0].id)
  })

  it('labels the stage badge and flags long titles so they can be scaled down', () => {
    const manuscript = createManuscript({ projectId: 'p', title: 'Utjecaj digitalizacije javne uprave na povjerenje građana u institucije lokalne samouprave u Republici Hrvatskoj', workType: 'z' })
    render(<ProjectHome manuscript={manuscript} passActive={false} syncStatus="local_only" onNavigate={vi.fn()} />)
    expect(document.querySelector('.pis-project-stage')?.textContent).toMatch(/^Faza: /)
    expect(document.getElementById('project-home-title')?.getAttribute('data-long')).toBe('true')
  })
})
