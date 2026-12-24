// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const signUp = vi.fn()
const resend = vi.fn()
const push = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signUp, resend } }) }))
vi.mock('./legal-summary-modal', () => ({ default: () => <span /> }))

import PrijavaPage from './prijava/page'
import RegistracijaPage from './registracija/page'
import ZaboravljenaLozinkaPage from './zaboravljena-lozinka/page'
import { ThemeProvider } from './theme-provider'

const LOAD = /nije se učitala/
const REJECTED = 'Sigurnosna provjera nije prošla. Pokušaj ponovno.'
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body })
const captchaReply = () => reply(400, { error: REJECTED, code: 'captcha_failed' })
const script = () => document.querySelector('script[src*="challenges.cloudflare.com"]')
const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body))

let widget
let issued

// auto: token stiže odmah; inače test sam zove callbacke zadnjeg widgeta.
function installTurnstile({ auto = true } = {}) {
  window.turnstile = {
    render: vi.fn((_el, options) => {
      widget = options
      if (auto) options.callback(`tok-${++issued}`)
      return 'w'
    }),
    remove: vi.fn(),
  }
}

function open(Page) {
  return render(<ThemeProvider><Page /></ThemeProvider>)
}

const flows = {
  prijava: { Page: PrijavaPage, button: 'Prijavi se', password: true },
  reset: { Page: ZaboravljenaLozinkaPage, button: 'Pošalji link' },
}

function fill({ button, password }) {
  fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'student@example.com' } })
  if (password) fireEvent.change(screen.getByLabelText('Lozinka'), { target: { value: 'lozinka-za-test' } })
  fireEvent.click(screen.getByRole('button', { name: button }))
}

beforeEach(() => {
  issued = 0
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'javni-kljuc')
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  cleanup()
  delete window.turnstile
  document.head.querySelectorAll('script').forEach((s) => s.remove())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe.each(Object.entries(flows))('captcha: %s', (_name, flow) => {
  it('bez ključa nema skripte, widgeta ni polja u zahtjevu', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '')
    fetch.mockResolvedValue(reply(503, {}))
    open(flow.Page)
    expect(screen.queryByRole('group', { name: 'Sigurnosna provjera' })).toBeNull()
    fill(flow)
    await screen.findByRole('alert')
    expect(script()).toBeNull()
    expect(sent()[0]).not.toHaveProperty('captchaToken')
  })

  it('šalje token, a nakon odbijanja traži novi i kaže da je razlog provjera', async () => {
    installTurnstile()
    fetch.mockResolvedValue(captchaReply())
    open(flow.Page)
    fill(flow)
    expect((await screen.findByRole('alert')).textContent).toBe(REJECTED)
    const button = screen.getByRole('button', { name: flow.button })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(sent().map((b) => b.captchaToken)).toEqual(['tok-1', 'tok-2'])
    await waitFor(() => expect(screen.getByRole('button', { name: flow.button }).disabled).toBe(false))
  })

  it('blokirana skripta: poziv ide bez tokena, poruka imenuje blokator, gumb se vraća', async () => {
    fetch.mockResolvedValue(captchaReply())
    open(flow.Page)
    fill(flow)
    await waitFor(() => expect(script()).toBeTruthy())
    act(() => script().onerror())
    expect((await screen.findByRole('alert')).textContent).toMatch(LOAD)
    expect(sent()[0]).not.toHaveProperty('captchaToken')
    expect(screen.getByRole('button', { name: flow.button }).disabled).toBe(false)
  })

  it('spora provjera istječe i ne ostavlja gumb zaglavljen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    installTurnstile({ auto: false })
    fetch.mockResolvedValue(captchaReply())
    open(flow.Page)
    fill(flow)
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(fetch).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(16_000))
    expect((await screen.findByRole('alert')).textContent).toContain('na vrijeme')
    expect(screen.getByRole('button', { name: flow.button }).disabled).toBe(false)
  })

  it('najavi potrebnu radnju, premjesti fokus s onemogućenog gumba i nastavi', async () => {
    installTurnstile({ auto: false })
    fetch.mockResolvedValue(captchaReply())
    open(flow.Page)
    fill(flow)
    await waitFor(() => expect(window.turnstile.render).toHaveBeenCalled())
    act(() => widget['before-interactive-callback']())
    expect(screen.getByRole('status').textContent).toContain('Dovrši sigurnosnu provjeru')
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Sigurnosna provjera' }))
    await act(async () => widget.callback('tok-klik'))
    await waitFor(() => expect(sent()[0].captchaToken).toBe('tok-klik'))
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('odlazak sa stranice tijekom provjere ne šalje zahtjev', async () => {
    installTurnstile({ auto: false })
    const view = open(flow.Page)
    fill(flow)
    await waitFor(() => expect(window.turnstile.render).toHaveBeenCalled())
    view.unmount()
    await act(async () => {})
    expect(fetch).not.toHaveBeenCalled()
  })
})

it('reset: ponovno slanje traži novi token, a ispravak adrese prekida provjeru', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  installTurnstile()
  fetch.mockResolvedValue(reply(200, { ok: true }))
  open(ZaboravljenaLozinkaPage)
  fill(flows.reset)
  await screen.findByRole('heading', { name: 'Provjeri e-mail' })
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  fireEvent.click(screen.getByRole('button', { name: 'Pošalji ponovno' }))
  await screen.findByText(/poslali smo novi link/)
  expect(sent().map((b) => b.captchaToken)).toEqual(['tok-1', 'tok-2'])

  await act(() => vi.advanceTimersByTimeAsync(61_000))
  installTurnstile({ auto: false })
  fireEvent.click(screen.getByRole('button', { name: 'Pošalji ponovno' }))
  await waitFor(() => expect(window.turnstile.render).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Ispravi adresu' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pošalji link' }).disabled).toBe(false))
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('reset: potvrda navodi adresu na koju je zahtjev poslan', async () => {
  installTurnstile({ auto: false })
  fetch.mockResolvedValue(reply(200, { ok: true }))
  open(ZaboravljenaLozinkaPage)
  fill(flows.reset)
  await waitFor(() => expect(window.turnstile.render).toHaveBeenCalled())
  fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'druga@example.com' } })
  await act(async () => widget.callback('tok'))
  await screen.findByRole('heading', { name: 'Provjeri e-mail' })
  expect(sent()[0].email).toBe('student@example.com')
  expect(screen.getByText('student@example.com')).toBeTruthy()
})

describe('captcha: registracija', () => {
  function register() {
    open(RegistracijaPage)
    fireEvent.click(screen.getByLabelText('Slažem se s'))
    fill({ button: 'Registriraj se', password: true })
  }

  it('prosljeđuje token u signUp i razlikuje odbijanje provjere', async () => {
    installTurnstile()
    signUp.mockResolvedValue({ data: {}, error: { code: 'captcha_failed', message: 'captcha protection' } })
    register()
    expect((await screen.findByRole('alert')).textContent).toBe(REJECTED)
    expect(signUp.mock.calls[0][0].options.captchaToken).toBe('tok-1')
    fireEvent.click(screen.getByRole('button', { name: 'Registriraj se' }))
    await waitFor(() => expect(signUp).toHaveBeenCalledTimes(2))
    expect(signUp.mock.calls[1][0].options.captchaToken).toBe('tok-2')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Registriraj se' }).disabled).toBe(false))
  })

  it('blokator dobiva svoju poruku', async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: 'captcha_failed' } })
    register()
    await waitFor(() => expect(script()).toBeTruthy())
    act(() => script().onerror())
    expect((await screen.findByRole('alert')).textContent).toMatch(LOAD)
  })
})

describe('captcha: ponovno slanje potvrde', () => {
  async function askAgain() {
    fetch.mockResolvedValue(reply(403, { error: 'E-mail još nije potvrđen.', code: 'email_not_confirmed' }))
    open(PrijavaPage)
    fill(flows.prijava)
    return screen.findByRole('button', { name: 'Pošalji poveznicu ponovno' })
  }

  it('prikazuje provjeru i šalje vlastiti, svjež token, a odbijanje imenuje', async () => {
    installTurnstile()
    resend.mockResolvedValue({ error: { code: 'captcha_failed' } })
    const button = await askAgain()
    expect(screen.getByRole('group', { name: 'Sigurnosna provjera' })).toBeTruthy()
    fireEvent.click(button)
    await waitFor(() => expect(resend).toHaveBeenCalledTimes(1))
    expect(sent()[0].captchaToken).toBe('tok-1')
    expect(resend.mock.calls[0][0].options.captchaToken).toBe('tok-2')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(REJECTED))
  })

  it('ne šalje ništa dok provjera nije gotova', async () => {
    installTurnstile()
    resend.mockResolvedValue({ error: null })
    const button = await askAgain()
    installTurnstile({ auto: false })
    fireEvent.click(button)
    await waitFor(() => expect(window.turnstile.render).toHaveBeenCalled())
    expect(resend).not.toHaveBeenCalled()
    await act(async () => widget.callback('tok-klik'))
    await waitFor(() => expect(resend.mock.calls[0]?.[0].options.captchaToken).toBe('tok-klik'))
  })
})
