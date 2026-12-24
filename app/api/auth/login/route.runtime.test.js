import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))

import { POST } from './route'

function request(body) {
  return new Request('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify(body),
  })
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/auth/login', () => {
  it('establishes a server-side session for valid credentials', async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null })
    mocks.createClient.mockResolvedValue({ auth: { signInWithPassword } })

    const response = await POST(request({ email: 'daniel@example.com', password: 'correct horse battery staple' }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: 'daniel@example.com',
      password: 'correct horse battery staple',
    })
  })

  it('does not reveal provider auth details for invalid credentials', async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: new Error('provider detail') })
    mocks.createClient.mockResolvedValue({ auth: { signInWithPassword } })

    const response = await POST(request({ email: 'daniel@example.com', password: 'wrong' }))

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Neispravna e-mail adresa ili lozinka.' })
  })

  it('nepotvrđen e-mail javlja samo kad ga Supabase javi (nakon točne lozinke); svaka druga greška ostaje ista', async () => {
    const answer = async (code) => {
      mocks.createClient.mockResolvedValue({ auth: { signInWithPassword: vi.fn().mockResolvedValue({ error: Object.assign(new Error('x'), { code }) }) } })
      return POST(request({ email: 'daniel@example.com', password: 'x' }))
    }
    const unconfirmed = await answer('email_not_confirmed')
    expect(unconfirmed.status).toBe(403)
    expect(await unconfirmed.json()).toMatchObject({ code: 'email_not_confirmed' })
    for (const code of ['invalid_credentials', 'user_not_found', 'user_banned']) {
      const response = await answer(code)
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ error: 'Neispravna e-mail adresa ili lozinka.' })
    }
  })

  it('rejects malformed login payloads before calling Supabase', async () => {
    const signInWithPassword = vi.fn()
    mocks.createClient.mockResolvedValue({ auth: { signInWithPassword } })

    const response = await POST(request({ email: '', password: '' }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Unesi e-mail adresu i lozinku.' })
    expect(signInWithPassword).not.toHaveBeenCalled()
  })

  const valid = { email: 'daniel@example.com', password: 'wrong' }

  it('forwards the captcha token to Supabase', async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null })
    mocks.createClient.mockResolvedValue({ auth: { signInWithPassword } })

    const response = await POST(request({ ...valid, captchaToken: 'tok-1' }))

    expect(response.status).toBe(200)
    expect(signInWithPassword.mock.calls[0][0].options.captchaToken).toBe('tok-1')
  })

  it.each([[42], [{ a: 1 }], ['x'.repeat(2049)], ['a b']])('rejects a malformed captcha token before calling Supabase', async (captchaToken) => {
    const response = await POST(request({ ...valid, captchaToken }))

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('captcha_failed')
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('reports a captcha rejection as such, not as a wrong password, without logging', async () => {
    const log = ['log', 'info', 'warn', 'error'].map((level) => vi.spyOn(console, level))
    const error = Object.assign(new Error('captcha protection: request disallowed'), { status: 400, code: 'captcha_failed' })
    mocks.createClient.mockResolvedValue({ auth: { signInWithPassword: vi.fn().mockResolvedValue({ error }) } })

    const response = await POST(request({ ...valid, captchaToken: 'tok-1' }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Sigurnosna provjera nije prošla. Pokušaj ponovno.', code: 'captcha_failed' })
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    for (const spy of log) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore() }
  })
})
