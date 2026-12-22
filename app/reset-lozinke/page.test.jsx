// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
const getSession = vi.fn()
const updateUser = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { getSession, updateUser } }) }))

import ResetLozinkePage from './page'
import { ThemeProvider } from '../theme-provider'

function renderPage() {
  return render(<ThemeProvider><ResetLozinkePage /></ThemeProvider>)
}

async function submitPassword(value) {
  fireEvent.change(await screen.findByLabelText('Nova lozinka'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Spremi novu lozinku' }))
}

// Preusmjerenje čeka REDIRECT_DELAY_MS (1,5 s): lažni sat ga preskače umjesto stvarnog čekanja.
const passRedirectDelay = () => act(async () => { await vi.advanceTimersByTimeAsync(1700) })

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/reset-lozinke')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('/reset-lozinke', () => {
  it('shows an explicit loading state while the recovery session is checked', async () => {
    let resolveSession
    getSession.mockReturnValue(new Promise((r) => { resolveSession = r }))
    const { container } = renderPage()
    expect(screen.getByRole('status').textContent).toContain('Provjeravam')
    expect(container.querySelectorAll('main#main-content')).toHaveLength(1)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    await act(async () => resolveSession({ data: { session: { access_token: 'x' } }, error: null }))
    expect(await screen.findByLabelText('Nova lozinka')).toBeTruthy()
  })

  it('shows "link je istekao" with a way to request a new link when there is no session', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null })
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: 'Link je istekao' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Zatraži novi link' }).getAttribute('href')).toBe('/zaboravljena-lozinka')
    expect(screen.queryByLabelText('Nova lozinka')).toBeNull()
  })

  it('does not call a network failure an expired link', async () => {
    getSession.mockRejectedValueOnce(new Error('offline'))
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toContain('Ne mogu provjeriti')
    expect(screen.queryByText('Link je istekao')).toBeNull()
    getSession.mockResolvedValueOnce({ data: { session: { access_token: 'x' } }, error: null })
    fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovno' }))
    expect(await screen.findByLabelText('Nova lozinka')).toBeTruthy()
  })

  it('switches to the expired state when the session disappears before saving', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' } })
    renderPage()
    await submitPassword('correct horse battery staple 2')
    expect(await screen.findByRole('heading', { name: 'Link je istekao' })).toBeTruthy()
  })

  it('treats an expired-session API error as an expired link', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: { name: 'AuthApiError', code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' } })
    renderPage()
    await submitPassword('correct horse battery staple 2')
    expect(await screen.findByRole('heading', { name: 'Link je istekao' })).toBeTruthy()
  })

  it.each([
    ['same_password', 'Nova lozinka mora biti drukčija od stare.'],
    ['weak_password', 'Lozinka je preslaba: barem 8 znakova'],
    ['unexpected_failure', 'Lozinku trenutno nije moguće promijeniti. Pokušaj ponovno.'],
  ])('shows Croatian copy for update error %s', async (code, expected) => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: { name: 'AuthApiError', code, message: 'Raw English provider text' } })
    renderPage()
    await submitPassword('correct horse battery staple 2')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(expected)
    expect(alert.textContent).not.toContain('Raw English')
  })

  it('validates length with an accessible error', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    renderPage()
    await submitPassword('kratko')
    expect((await screen.findByRole('alert')).textContent).toContain('barem 8 znakova')
    expect(screen.getByLabelText('Nova lozinka').getAttribute('aria-invalid')).toBe('true')
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('redirects through the safe redirect helper after success', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'p-9' }))
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: null })
    renderPage()
    await submitPassword('correct horse battery staple 2')
    expect((await screen.findByRole('status')).textContent).toContain('Preusmjeravam')
    expect(updateUser).toHaveBeenCalledWith({ password: 'correct horse battery staple 2' })
    expect(push).not.toHaveBeenCalled()
    await passRedirectDelay()
    expect(push).toHaveBeenCalledWith('/pisi?projectId=p-9')
  })

  it('ignores an unsafe ?redirect= value', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.history.replaceState(null, '', '/reset-lozinke?redirect=%2F%2Fevil.example')
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: null })
    renderPage()
    await submitPassword('correct horse battery staple 2')
    await screen.findByText(/Preusmjeravam/)
    await passRedirectDelay()
    expect(push).toHaveBeenCalledWith('/pisi')
  })

  it('clears the redirect timer on unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    getSession.mockResolvedValue({ data: { session: { access_token: 'x' } }, error: null })
    updateUser.mockResolvedValue({ error: null })
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    const { unmount } = renderPage()
    await submitPassword('correct horse battery staple 2')
    await screen.findByText(/Preusmjeravam/)
    unmount()
    expect(clearSpy).toHaveBeenCalled()
    await passRedirectDelay()
    expect(push).not.toHaveBeenCalled()
  })
})
