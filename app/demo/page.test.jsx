// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND') }),
  demoClient: vi.fn(() => null),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }))
vi.mock('../theme-toggle', () => ({ ThemeToggle: () => null }))
vi.mock('./demo-client', () => ({
  DemoClient: (props) => { mocks.demoClient(props); return <div data-testid="demo-client" /> },
}))

import DemoPage from './page'

const presenter = { id: 'user-presenter', email: 'prezentator@example.com', email_confirmed_at: '2026-12-01T10:00:00.000Z' }

function session(user) {
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) } })
}

function enable(accounts = presenter.email) {
  vi.stubEnv('KATEDRA_DEMO_MODE', 'true')
  vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', accounts)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('/demo page gate (server side)', () => {
  it('is a 404 while demo mode is off, without reading the session', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', '')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', presenter.email)
    session(presenter)

    await expect(DemoPage()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(mocks.demoClient).not.toHaveBeenCalled()
  })

  it('shows sign-in without the demo client when there is no session', async () => {
    enable()
    session(null)

    render(await DemoPage())

    expect(screen.getByRole('alert').getAttribute('data-status')).toBe('401')
    expect(screen.getByRole('link', { name: 'Prijava' }).getAttribute('href')).toBe('/prijava?redirect=%2Fdemo')
    expect(screen.queryByTestId('demo-client')).toBeNull()
  })

  it('refuses a signed-in account that is not allowlisted, without the demo client or billing copy', async () => {
    enable()
    session({ ...presenter, email: 'student@example.com' })

    const { container } = render(await DemoPage())

    expect(screen.getByRole('alert').getAttribute('data-status')).toBe('403')
    expect(screen.queryByTestId('demo-client')).toBeNull()
    expect(container.textContent).not.toContain(presenter.email)
    expect(container.textContent).not.toContain('Naplata')
  })

  it('renders the demo with the billing notice for the allowlisted presenter', async () => {
    enable()
    vi.stubEnv('KATEDRA_SELLABLE_PASSES', 'zavrsni')
    session(presenter)

    const { container } = render(await DemoPage())

    expect(screen.getByTestId('demo-client')).toBeTruthy()
    expect(mocks.demoClient).toHaveBeenCalledWith(expect.objectContaining({ sellablePasses: ['zavrsni'] }))
    expect(screen.getByRole('heading', { level: 1, name: 'Demonstracija pisanja rada' })).toBeTruthy()
    const billing = screen.getByRole('heading', { name: 'Naplata' }).parentElement?.textContent || ''
    expect(billing).toContain('naplaćuje normalno')
    expect(billing).toContain('ne daje besplatno pisanje')
    expect(container.textContent).not.toMatch(/[–—“”„]/u)
  })

  it('negative control: the same presenter is refused when the allowlist changes', async () => {
    enable('other@example.com')
    session(presenter)

    render(await DemoPage())

    expect(screen.getByRole('alert').getAttribute('data-status')).toBe('403')
    expect(screen.queryByTestId('demo-client')).toBeNull()
  })
})
