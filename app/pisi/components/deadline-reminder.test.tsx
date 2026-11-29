// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

  describe('osvježavanje sata bez remounta', () => {
    afterEach(() => vi.useRealTimers())

    it('prelazi u novi dan u lokalnoj ponoći', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 10, 29, 23, 59, 0))
      render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" />)
      expect(screen.getByRole('status').textContent).toContain('za 2 dana')
      act(() => { vi.advanceTimersByTime(2 * 60 * 1000) })
      expect(screen.getByRole('status').textContent).toContain('sutra')
    })

    it('osvježava se na visibilitychange i focus', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 10, 29, 10, 0, 0))
      render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" />)
      expect(screen.getByRole('status').textContent).toContain('za 2 dana')
      vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0))
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(screen.getByRole('status').textContent).toContain('sutra')
      vi.setSystemTime(new Date(2026, 11, 1, 10, 0, 0))
      act(() => { window.dispatchEvent(new Event('focus')) })
      expect(screen.getByRole('status').textContent).toContain('danas')
    })

    it('čisti timer i slušatelje pri unmountu', () => {
      vi.useFakeTimers()
      const add = vi.spyOn(window, 'addEventListener')
      const remove = vi.spyOn(window, 'removeEventListener')
      const { unmount } = render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" />)
      expect(add).toHaveBeenCalledWith('focus', expect.any(Function))
      unmount()
      expect(remove).toHaveBeenCalledWith('focus', expect.any(Function))
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('nudi .ics preuzimanje za rok', () => {
    render(<DeadlineReminder projectId="p1" title="T" deadline="2026-12-01" now={NOW} />)
    expect(screen.getByRole('button', { name: 'Preuzmi .ics' })).toBeTruthy()
  })
})
