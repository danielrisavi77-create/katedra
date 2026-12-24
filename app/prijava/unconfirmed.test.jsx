// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { ThemeProvider } from '../theme-provider'
import PrijavaPage from './page'

const state = vi.hoisted(() => ({ query: '', resend: vi.fn() }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.query), usePathname: () => '/prijava' }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { resend: state.resend } }) }))

beforeEach(() => { state.query = ''; state.resend.mockReset().mockResolvedValue({ error: null }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const login = async (status, body) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })))
  render(<ThemeProvider><PrijavaPage /></ThemeProvider>)
  await userEvent.type(screen.getByLabelText('E-mail'), 'ana@primjer.hr')
  await userEvent.type(screen.getByLabelText('Lozinka'), 'tajna-lozinka')
  await userEvent.click(screen.getByRole('button', { name: 'Prijavi se' }))
}

it('nepotvrđen e-mail nudi ponovno slanje na istu adresu', async () => {
  await login(403, { error: 'E-mail još nije potvrđen.', code: 'email_not_confirmed' })
  await userEvent.click(await screen.findByRole('button', { name: 'Pošalji poveznicu ponovno' }))
  expect(await screen.findByText(/Poslali smo novu poveznicu na ana@primjer.hr/)).toBeTruthy()
  expect(state.resend.mock.calls[0][0]).toMatchObject({ type: 'signup', email: 'ana@primjer.hr' })
})

it('kriva lozinka ne nudi slanje i ne govori ništa o računu', async () => {
  await login(401, { error: 'Neispravna e-mail adresa ili lozinka.' })
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Neispravna e-mail adresa ili lozinka/))
  expect(screen.queryByRole('button', { name: 'Pošalji poveznicu ponovno' })).toBeNull()
})

it('potvrda otvorena na drugom uređaju nije greška', () => {
  state.query = 'error=confirmed_elsewhere'
  render(<ThemeProvider><PrijavaPage /></ThemeProvider>)
  expect(screen.getByRole('status').textContent).toMatch(/potvrđen/)
  expect(screen.queryByText(/nije uspjela/)).toBeNull()
})
