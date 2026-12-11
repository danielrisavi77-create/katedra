import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))

import { GET } from './route'

const presenter = { id: 'user-presenter', email: 'prezentator@example.com', email_confirmed_at: '2026-12-01T10:00:00.000Z' }

function signedIn(user) {
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) } })
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('GET /api/demo/access', () => {
  it('answers 404 while demo mode is off, before reading the session', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', '')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', presenter.email)
    signedIn(presenter)

    const response = await GET()

    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('answers 401 without a session', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', 'true')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', presenter.email)
    signedIn(null)

    const response = await GET()

    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers 403 to a signed-in account that is not allowlisted, without leaking the list', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', 'true')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', presenter.email)
    signedIn({ ...presenter, email: 'student@example.com' })

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(JSON.stringify(body)).not.toContain(presenter.email)
  })

  it('answers 200 to the confirmed allowlisted presenter', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', 'true')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', ` ${presenter.email.toUpperCase()} `)
    signedIn(presenter)

    const response = await GET()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ demo: true })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('negative control: an unconfirmed presenter email is refused', async () => {
    vi.stubEnv('KATEDRA_DEMO_MODE', 'true')
    vi.stubEnv('KATEDRA_DEMO_ACCOUNTS', presenter.email)
    signedIn({ ...presenter, email_confirmed_at: null })

    expect((await GET()).status).toBe(403)
  })
})
