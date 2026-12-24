// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
const signUp = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signUp } }) }))
vi.mock('../legal-summary-modal', () => ({ default: ({ type }) => <span>{type === 'uvjeti' ? 'Uvjetima korištenja' : 'Politikom privatnosti'}</span> }))

import RegistracijaPage from './page'
import { ThemeProvider } from '../theme-provider'

const source = readFileSync(resolve(process.cwd(), 'app/registracija/page.jsx'), 'utf8')

function renderPage() {
  return render(<ThemeProvider><RegistracijaPage /></ThemeProvider>)
}

function fillForm({ password = 'correct horse battery staple', agree = true } = {}) {
  fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'student@example.com' } })
  fireEvent.change(screen.getByLabelText('Lozinka'), { target: { value: password } })
  if (agree) fireEvent.click(screen.getByLabelText('Slažem se s'))
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/registracija')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('/registracija', () => {
  it('has one main landmark, one h1 and no internal jargon', () => {
    const { container } = renderPage()
    expect(container.querySelectorAll('main')).toHaveLength(1)
    expect(container.querySelector('main').id).toBe('main-content')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).not.toMatch(/projectId/)
    expect(source).not.toMatch(/style=\{\{/)
  })

  it('explains why the submit button is disabled until consent is given', () => {
    renderPage()
    const button = screen.getByRole('button', { name: 'Registriraj se' })
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-describedby')).toBe('registration-consent-hint')
    expect(document.getElementById('registration-consent-hint').textContent).toContain('Uvjetima korištenja')
    fireEvent.click(screen.getByLabelText('Slažem se s'))
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-describedby')).toBeNull()
  })

  it('marks the password invalid when it is too short', async () => {
    renderPage()
    fillForm({ password: 'kratko' })
    fireEvent.submit(screen.getByRole('button', { name: 'Registriraj se' }).closest('form'))
    expect((await screen.findByRole('alert')).textContent).toContain('barem 8 znakova')
    const input = screen.getByLabelText('Lozinka')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toContain('registration-error')
    expect(signUp).not.toHaveBeenCalled()
  })

  it('signs up with the shared project-aware redirect and lets the user correct the address', async () => {
    window.localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'p-1' }))
    signUp.mockResolvedValue({ data: { user: { identities: [{}] }, session: null }, error: null })
    renderPage()
    fillForm()
    fireEvent.click(screen.getByRole('button', { name: 'Registriraj se' }))

    await screen.findByRole('heading', { name: 'Provjeri e-mail' })
    const expectedRedirect = `${window.location.origin}/auth/callback?redirect=${encodeURIComponent('/pisi?projectId=p-1')}&povod=potvrda`
    expect(signUp).toHaveBeenCalledWith({
      email: 'student@example.com',
      password: 'correct horse battery staple',
      options: { emailRedirectTo: expectedRedirect },
    })
    expect(screen.getByText('Nije stiglo? Provjeri neželjenu poštu ili se registriraj ponovno za par minuta.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pošalji ponovno' })).toBeNull()
    expect(source).not.toContain('auth.resend')

    fireEvent.click(screen.getByRole('button', { name: 'Ispravi adresu' }))
    expect(screen.getByLabelText('E-mail').value).toBe('student@example.com')
  })

  it.each([
    ['user_already_exists', 'već postoji'],
    ['email_address_invalid', 'Provjeri e-mail adresu'],
    ['weak_password', 'Lozinka je preslaba: barem 8 znakova'],
    ['unexpected_failure', 'Registracija trenutno nije uspjela. Pokušaj ponovno.'],
  ])('shows Croatian copy for signup error %s', async (code, expected) => {
    signUp.mockResolvedValue({ data: {}, error: { code, message: 'Raw English provider text' } })
    renderPage()
    fillForm()
    fireEvent.click(screen.getByRole('button', { name: 'Registriraj se' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(expected)
    expect(alert.textContent).not.toContain('Raw English')
  })

  it('reports an existing account instead of waiting for an e-mail', async () => {
    signUp.mockResolvedValue({ data: { user: { identities: [] }, session: null }, error: null })
    renderPage()
    fillForm()
    fireEvent.click(screen.getByRole('button', { name: 'Registriraj se' }))
    expect((await screen.findByRole('alert')).textContent).toContain('već postoji')
  })

  it('sends a signed-in user to the safe explicit redirect', async () => {
    window.history.replaceState(null, '', '/registracija?redirect=https%3A%2F%2Fevil.example')
    signUp.mockResolvedValue({ data: { user: { identities: [{}] }, session: { access_token: 'x' } }, error: null })
    renderPage()
    fillForm()
    fireEvent.click(screen.getByRole('button', { name: 'Registriraj se' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/pisi'))
  })
})

describe('/registracija disabled state and Google sign-in', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('marks the primary button with the disabled-style class and styles it', () => {
    renderPage()
    expect(screen.getByRole('button', { name: 'Registriraj se' }).className).toContain('k-auth-primary-btn')
    const css = readFileSync(resolve(process.cwd(), 'app/auth.css'), 'utf8')
    expect(css).toContain('.k-auth-primary-btn:disabled')
    expect(document.getElementById('registration-consent-hint').className).toContain('k-auth-hint')
  })

  it('hides Google sign-in unless the flag is exactly true', () => {
    vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', 'false')
    renderPage()
    expect(screen.queryByRole('button', { name: /Googleom/ })).toBeNull()
  })

  it('keeps Google registration disabled until terms are accepted', () => {
    vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', 'true')
    renderPage()
    const google = screen.getByRole('button', { name: /Nastavi s Googleom/ })
    expect(google.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Slažem se s'))
    expect(google.disabled).toBe(false)
  })
})
