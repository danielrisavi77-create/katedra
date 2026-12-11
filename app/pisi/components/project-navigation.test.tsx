// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProjectNavigation } from './project-navigation'

afterEach(cleanup)

describe('ProjectNavigation', () => {
  it('renders student-goal navigation with one active item', () => {
    render(<ProjectNavigation activeItem="writing" workType="z" onNavigate={vi.fn()} />)

    const navigation = screen.getByRole('navigation', { name: 'Projekt' })
    expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Pisanje' }).getAttribute('aria-current')).toBe('page')
    expect(screen.queryByRole('button', { name: 'Generator' })).toBeNull()
  })

  it('renders one primary navigation without duplicating secondary tools', () => {
    render(<ProjectNavigation activeItem="home" workType="d" onNavigate={vi.fn()} />)

    const labels = screen.getAllByRole('button').map((button) => button.textContent)
    expect(labels).toEqual(['Početna', 'Pisanje', 'Literatura', 'Mentor', 'Radionica', 'Predaja'])
    for (const secondary of ['Plan', 'Revizija', 'Povijest', 'Obrana', 'Pravila', 'Pomoć']) expect(screen.queryByRole('button', { name: secondary })).toBeNull()
  })

  it('hides Radionica in manual mode', () => {
    render(<ProjectNavigation activeItem="home" workType="z" projectMode="manual" onNavigate={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Radionica' })).toBeNull()
  })

  it('renders Radionica as the primary agentic destination', () => {
    render(<ProjectNavigation activeItem="studio" workType="z" onNavigate={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Radionica' }).getAttribute('aria-current')).toBe('page')
  })

  it('forwards the exact item id for every rendered navigation action', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    render(<ProjectNavigation activeItem="home" workType="d" onNavigate={onNavigate} />)

    for (const label of ['Početna', 'Pisanje', 'Literatura', 'Mentor', 'Radionica', 'Predaja']) {
      await user.click(screen.getByRole('button', { name: label }))
    }

    expect(onNavigate.mock.calls.map(([item]) => item)).toEqual(['home', 'writing', 'sources', 'mentor', 'studio', 'lekta'])
  })
})
