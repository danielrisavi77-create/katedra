// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DeadlineReminder } from './deadline-reminder'

const NOW = new Date('2026-11-29T10:00:00Z')

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('DeadlineReminder', () => {
  it('ne prikazuje ništa bez roka ili kad je rok daleko', () => {
    const { container, rerender } = render(<DeadlineReminder projectId="p1" title="T" now={NOW} />)
    expect(container.textContent).toBe('')
    rerender(<DeadlineReminder projectId="p1" title="T" deadline="2027-06-01" now={NOW} />)
    expect(container.textContent).toBe('')
  })

  it('prikazuje podsjetnik i iskreno kaže da nije e-pošta', () => {
    render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={NOW} />)
    expect(screen.getByRole('status').textContent).toContain('Rok predaje je za 2 dana.')
    expect(screen.getByRole('status').textContent).toMatch(/podsjetnik u aplikaciji/)
    expect(screen.getByRole('status').textContent).toMatch(/Ne šaljemo e-poštu/)
  })

  it('odbacivanje se pamti lokalno po pragu i po projektu', () => {
    const { unmount } = render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={NOW} />)
    fireEvent.click(screen.getByRole('button', { name: 'Odbaci' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(window.localStorage.getItem('katedra.deadline-reminders.v1.p1')).toContain('deadline:2026-12-01:3')
    unmount()

    render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={NOW} />)
    expect(screen.queryByRole('status')).toBeNull()
    cleanup()

    render(<DeadlineReminder projectId="p2" title="T" deadline="2026-12-01" now={NOW} />)
    expect(screen.getByRole('status')).toBeTruthy()
    cleanup()

    render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={new Date('2026-11-30T10:00:00Z')} />)
    expect(screen.getByRole('status').textContent).toContain('sutra')
  })

  it('nudi .ics preuzimanje za rok', () => {
    render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={NOW} />)
    expect(screen.getByRole('button', { name: 'Preuzmi .ics' })).toBeTruthy()
  })
})
