// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '../theme-provider'
import RacunPage from './page'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Moj račun anonymous state', () => {
  it('shows loading, then an error with retry (no login prompt) when the fetch fails for a logged-in user, and keeps withdrawal reachable', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'Poslužitelj ne odgovara.' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ user: { email: 'a@b.hr' }, projects: [], passes: [], usage: null, warnings: [] }) })
    vi.stubGlobal('fetch', fetchMock)

    render(<ThemeProvider><RacunPage /></ThemeProvider>)
    expect(screen.getByText(/Učitavam/)).toBeTruthy()

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Poslužitelj ne odgovara.'))
    expect(screen.queryByRole('link', { name: /prijavi se/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Jednostrani raskid ugovora' })).toBeTruthy()
    expect(document.querySelectorAll('main').length).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovno' }))
    await waitFor(() => expect(screen.getByText('a@b.hr')).toBeTruthy())
    expect(screen.getByText(/Još nemaš nijedan projekt/)).toBeTruthy()
    expect(screen.getByText(/Još nemaš Pass/)).toBeTruthy()
  })

  it('links the delete confirmation input to its error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url) => url === '/api/account/delete'
      ? { ok: false, json: async () => ({ error: 'Nije uspjelo.' }) }
      : { ok: true, json: async () => ({ user: { email: 'a@b.hr' }, projects: [], passes: [], usage: null, warnings: [] }) }))
    render(<ThemeProvider><RacunPage /></ThemeProvider>)
    await waitFor(() => expect(screen.getByText('a@b.hr')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /zatraži brisanje/i }))
    const input = screen.getByLabelText(/OBRIŠI RAČUN za potvrdu/)
    fireEvent.change(input, { target: { value: 'OBRIŠI RAČUN' } })
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdi zahtjev' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Nije uspjelo.'))
    expect(input.getAttribute('aria-describedby')).toContain('account-delete-error')
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('does not expose account-only deletion or withdrawal actions before login', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Prijavi se.' }),
    }))

    render(<ThemeProvider><RacunPage /></ThemeProvider>)

    await waitFor(() => expect(screen.getByRole('link', { name: /prijavi se/i })).toBeTruthy())

    expect(screen.queryByRole('button', { name: /brisanje ra/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /jednostrani raskid/i })).toBeNull()
    expect(screen.getByRole('link', { name: /prijavi se/i }).getAttribute('href')).toBe('/prijava?redirect=/racun')
  })

  it('leads with a login prompt (before the privacy text) for a logged-out visitor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'Prijavi se.' }) }))
    render(<ThemeProvider><RacunPage /></ThemeProvider>)
    const heading = await screen.findByRole('heading', { name: 'Prijavi se u svoj račun' })
    const privacy = screen.getByRole('heading', { name: 'Ti odlučuješ što ostaje.' })
    expect(heading.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Registriraj se' }).getAttribute('href')).toContain('/registracija')
  })

  it('does not render unavailable account data as confirmed zeros', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        user: { email: 'student@example.com' },
        projects: null,
        passes: null,
        usage: null,
        warnings: ['Projekti trenutačno nisu dostupni.', 'AI potrošnja trenutačno nije dostupna.'],
      }),
    }))

    render(<ThemeProvider><RacunPage /></ThemeProvider>)

    await waitFor(() => expect(screen.getByText('student@example.com')).toBeTruthy())

    expect(document.body.textContent).not.toContain('0projekata')
    expect(document.body.textContent).not.toContain('0AI zahtjeva')
    expect(screen.getAllByText(/AI potrošnja trenutačno nije dostupna/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Projekti trenutačno nisu dostupni/i).length).toBeGreaterThan(0)
  })

  it('keeps project and Pass scope visible in the authenticated account overview', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        user: { email: 'student@example.com' },
        projects: [{ project_id: 'project-1', topic: 'Digitalizacija javne uprave', work_type_canonical: 'diplomski', deadline: '2026-12-01', lekta_score: null }],
        passes: [{ academic_project_id: 'project-1', product_id: 'katedra_diplomski', status: 'active' }],
        usage: { requests: 2, inputTokens: 10, outputTokens: 20, charged: 1 },
        warnings: [],
      }),
    }))

    render(<ThemeProvider><RacunPage /></ThemeProvider>)

    await waitFor(() => expect(screen.getByText('student@example.com')).toBeTruthy())

    expect(screen.getByRole('heading', { name: 'Identitet računa' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Moji projekti' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Pass po projektu' })).toBeTruthy()
    expect(screen.getAllByText('Digitalizacija javne uprave').length).toBeGreaterThanOrEqual(1)
  })

  it('shows the admin workspace only when the server marks the account as admin', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ user: { email: 'danielrisavi77@gmail.com' }, admin: true, projects: [], passes: [], usage: { requests: 0, inputTokens: 0, outputTokens: 0, charged: 0 }, warnings: [] }),
    }))

    render(<ThemeProvider><RacunPage /></ThemeProvider>)

    await waitFor(() => expect(screen.getByText('danielrisavi77@gmail.com')).toBeTruthy())
    expect(screen.getByRole('link', { name: /admin pregled/i }).getAttribute('href')).toBe('/admin')
  })

  it.each([
    [{ ok: true, status: 200, json: async () => ({ manuscripts: [{ projectKey: 'p1' }] }) }, /Na računu su spremljene zadnje verzije rukopisa \(radova: 1\)/, /ostaju na ovom uređaju/],
    [{ ok: true, status: 200, json: async () => ({ manuscripts: [] }) }, /Rukopis i lokalne verzije ostaju na ovom uređaju/, /spremljene zadnje verzije/],
    [{ ok: false, status: 503, json: async () => ({}) }, /Na račun se sprema samo ako si to uključio/, /ostaju na ovom uređaju|spremljene zadnje verzije/],
  ])('describes manuscript storage from the real account state', async (manuscripts, expected, forbidden) => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url) => url === '/api/manuscripts'
      ? manuscripts
      : { ok: true, status: 200, json: async () => ({ user: { email: 'a@b.hr' }, projects: [], passes: [], usage: null, warnings: [] }) }))
    render(<ThemeProvider><RacunPage /></ThemeProvider>)
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/manuscripts', expect.anything()))
    await screen.findByText(expected)
    expect(document.body.textContent).not.toMatch(forbidden)
  })

  it('offers a separate download for every manuscript saved on the account', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url) => ({ ok: true, status: 200, json: async () => url === '/api/manuscripts'
      ? { manuscripts: [{ projectKey: 'p1', title: 'Moj rad' }] }
      : { user: { email: 'a@b.hr' }, projects: [], passes: [], usage: null, warnings: [] } })))
    render(<ThemeProvider><RacunPage /></ThemeProvider>)
    const link = await screen.findByRole('link', { name: 'Preuzmi rukopis' })
    expect(link.getAttribute('href')).toBe('/api/account/export?rukopis=p1')
  })
})
