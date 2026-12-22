// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ZaboravljenaLozinkaPage from './page'
import { ThemeProvider } from '../theme-provider'

const source = readFileSync(resolve(process.cwd(), 'app/zaboravljena-lozinka/page.jsx'), 'utf8')

const reply = (ok, body, status = ok ? 200 : 429) => ({ ok, status, json: async () => body })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('uses the Katedra server-side password reset endpoint', () => {
  expect(source).toContain("fetch('/api/auth/password-reset'")
  expect(source).toContain('retryAt')
  expect(source).toContain('toLocaleTimeString')
  expect(source).not.toContain('resetPasswordForEmail')
  expect(source).not.toContain('window.location.origin')
})

describe('/zaboravljena-lozinka', () => {
  async function sendFirstLink(fetchMock) {
    vi.stubGlobal('fetch', fetchMock)
    const view = render(<ThemeProvider><ZaboravljenaLozinkaPage /></ThemeProvider>)
    expect(view.container.querySelectorAll('main#main-content')).toHaveLength(1)
    expect(view.container.querySelectorAll('h1')).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'student@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Pošalji link' }))
    await screen.findByRole('heading', { level: 1, name: 'Provjeri e-mail' })
    return view
  }

  // Lažni sat se postavlja prije renderiranja, pa i stranični tick od 1 s i Date.now idu po njemu.
  const passTime = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

  it('holds the resend button for 60 s, then resends without revealing whether the account exists', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = vi.fn().mockResolvedValue(reply(true, { ok: true }))
    await sendFirstLink(fetchMock)

    const resendButton = screen.getByRole('button', { name: 'Pošalji ponovno' })
    expect(resendButton.disabled).toBe(true)
    expect(resendButton.getAttribute('aria-describedby')).toBe('forgot-cooldown-hint')
    expect(document.getElementById('forgot-cooldown-hint').textContent).toMatch(/za \d+ s/)

    await passTime(50_000)
    expect(resendButton.disabled).toBe(true)
    await passTime(11_000)
    expect(resendButton.disabled).toBe(false)
    fireEvent.click(resendButton)
    expect((await screen.findByRole('status')).textContent).toBe('Ako postoji račun za ovu adresu, poslali smo novi link.')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/password-reset')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ email: 'student@example.com' })
    expect(resendButton.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Ispravi adresu' }))
    expect(screen.getByLabelText('E-mail').value).toBe('student@example.com')
  })

  it('shows the wait message and retry time only for a rate-limit response', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply(true, { ok: true }))
      .mockResolvedValueOnce(reply(false, { error: 'Previše zahtjeva za reset lozinke. Pričekaj malo pa pokušaj ponovno.', retryAt: '2026-11-29T10:15:00.000Z' }, 429))
      .mockResolvedValueOnce(reply(false, { error: 'Interni detalj', retryAt: '2026-11-29T10:15:00.000Z' }, 503))
    await sendFirstLink(fetchMock)

    await passTime(61_000)
    const resendButton = screen.getByRole('button', { name: 'Pošalji ponovno' })
    expect(resendButton.disabled).toBe(false)
    fireEvent.click(resendButton)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Pričekaj')
    expect(alert.textContent).toContain('Najranije pokušaj ponovno u')
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Pošalji ponovno' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Slanje trenutno nije dostupno. Pokušaj ponovno.'))
  })

  it('clears the cooldown interval on unmount', async () => {
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const { unmount } = await sendFirstLink(vi.fn().mockResolvedValue(reply(true, { ok: true })))
    clearSpy.mockClear()
    unmount()
    expect(clearSpy).toHaveBeenCalled()
  })
})
