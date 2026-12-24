// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AdminPage, * as pageModule from './page'
import { runModeLabel, runStatusLabel } from './run-labels'
import { ThemeProvider } from '../theme-provider'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function overviewBody(overrides = {}) {
  return {
    admin: { enabled: true, reason: 'allowlisted_confirmed_email' },
    user: { email: 'admin@example.com' },
    projects: [{ project_id: 'project-1', topic: 'Tema rada', work_type_canonical: 'zavrsni' }],
    agentRuns: [{ run_id: 'run-1', status: 'running', mode: 'guided' }, { run_id: 'run-2', status: 'weird_state', mode: 'x_mode' }],
    usage: { requests: 2, inputTokens: 10, outputTokens: 20, charged: 0 },
    featureFlags: { projectLocks: true, agentRuns: false, materials: false, billingContract: 'v2' },
    warnings: [],
    ...overrides,
  }
}

function renderPage() {
  return render(<ThemeProvider><AdminPage /></ThemeProvider>)
}

describe('/admin', () => {
  it('stranica izvozi samo komponentu, pa gradnja prolazi provjeru tipova', () => {
    expect(Object.keys(pageModule)).toEqual(['default'])
  })

  it('renders the protected operational overview returned by the admin API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => overviewBody() }))

    const { container } = renderPage()

    expect(screen.getByRole('status').textContent).toContain('Učitavam')
    await waitFor(() => expect(screen.getByText('admin@example.com')).toBeTruthy())
    expect(screen.getByRole('heading', { level: 1, name: 'Admin pregled' })).toBeTruthy()
    expect(container.querySelectorAll('main#main-content')).toHaveLength(1)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(screen.getByText('Tema rada')).toBeTruthy()
    expect(screen.getByText('Zahtjevi mentoru').nextSibling.textContent).toBe('2')
    expect(screen.getByRole('heading', { name: 'Tijekovi izrade' })).toBeTruthy()
    expect(screen.getByText('Pristup potvrđen')).toBeTruthy()
    expect(screen.getByText('U tijeku')).toBeTruthy()
    expect(screen.getByText('Vođeni tijek')).toBeTruthy()
    expect(screen.getByText('weird_state')).toBeTruthy()
    expect(screen.getByText('x_mode')).toBeTruthy()
    const text = container.textContent
    expect(text).not.toMatch(/Override aktivan|charge|Canonical|Deployment|Feature zastavice|Project locks/)
    expect(container.querySelectorAll('[style]')).toHaveLength(0)
  })

  it('shows the access badge only when the API reports confirmed admin access', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => overviewBody({ admin: undefined }) }))

    renderPage()

    await waitFor(() => expect(screen.getByText('admin@example.com')).toBeTruthy())
    expect(screen.queryByText('Pristup potvrđen')).toBeNull()
  })

  it('does not render operational data when the API denies access (403)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ error: 'Admin pristup nije dopušten.' }),
    }))

    renderPage()

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Admin pristup nije dopušten.'))
    expect(screen.getByRole('heading', { name: 'Nemaš pristup ovom pregledu' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pokušaj ponovno' })).toBeNull()
    expect(screen.queryByText('Operativni pregled')).toBeNull()
  })

  it('offers a retry after a network error and loads on retry', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => overviewBody() })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Pregled trenutno nije dostupan' })).toBeTruthy())
    expect(screen.getByRole('alert').textContent).not.toContain('Failed to fetch')
    fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovno' }))

    await waitFor(() => expect(screen.getByText('admin@example.com')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('treats a 503 as a server problem with retry, not as missing access', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Admin pregled trenutno nije dostupan.' }),
    }))

    renderPage()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Pokušaj ponovno' })).toBeTruthy())
    expect(screen.queryByText('Nemaš pristup ovom pregledu')).toBeNull()
  })
})

describe('admin labels', () => {
  it('localizes known values and falls back to the raw value', () => {
    expect(runStatusLabel('failed')).toBe('Neuspjelo')
    expect(runStatusLabel('mystery')).toBe('mystery')
    expect(runStatusLabel(undefined)).toBe('Nepoznato')
    expect(runModeLabel('autonomous')).toBe('Samostalni tijek')
    expect(runModeLabel('other')).toBe('other')
  })
})
