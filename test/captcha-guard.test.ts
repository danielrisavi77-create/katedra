import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { captchaGuard } from './captcha-guard'

const root = resolve(__dirname, '..')
const SKIP = new Set(['node_modules', 'Lekta', 'docs', 'public', 'dist', 'fixtures', 'data'])

function sources(dir = ''): { path: string; text: string }[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name
    if (entry.isDirectory()) return entry.name.startsWith('.') || SKIP.has(entry.name) ? [] : sources(path)
    if (!/\.(m?[jt]sx?|cjs)$/.test(entry.name) || /\.(test|bundle)\.|captcha-guard/.test(entry.name)) return []
    const text = readFileSync(join(root, path), 'utf8')
    // Parsiraju se samo datoteke koje spominju Auth; naziv metode mora doslovno pisati u kodu.
    return /signIn|signUp|resetPassword|resend|auth\/v1|api\/auth/.test(text) ? [{ path, text }] : []
  })
}

const check = (text: string, path = 'app/x.js') => captchaGuard([{ path, text }]).problems

describe('gard nad Auth pozivima zaštićenima captchom', () => {
  it('svi pozivi u repozitoriju prosljeđuju token', () => {
    const { problems, calls } = captchaGuard(sources())
    expect(problems).toEqual([])
    // Popis dokazuje da gard stvarno vidi pozive; novi se poziv svjesno dodaje ovdje.
    expect(calls).toEqual([
      'app/api/auth/login/route.js: signInWithPassword',
      'app/api/auth/password-reset/route.js: resetPasswordForEmail',
      'app/prijava/page.jsx: /api/auth/login',
      'app/registracija/page.jsx: signUp',
      'app/zaboravljena-lozinka/page.jsx: /api/auth/password-reset',
      // Zove ga samo app/prijava/page.jsx; da token stvarno stigne dokazuje app/auth-captcha.test.jsx.
      'lib/auth/email-confirmation.js: resend',
    ])
  })

  it.each([
    ['prijava bez tokena', 's.auth.signInWithPassword({ email, password })'],
    ['token na krivoj razini', 's.auth.signUp({ email, captchaToken: t })'],
    ['prazan token', 's.auth.signInWithOtp({ email, options: { captchaToken: undefined } })'],
    ['anonimna prijava bez argumenta', 's.auth.signInAnonymously()'],
    ['reset s tokenom u options', "s.auth.resetPasswordForEmail(email, { options: { captchaToken: t } })"],
    ['ponovno slanje potvrde', "s.auth.resend({ type: 'signup', email })"],
    ['zagrada umjesto točke', "s.auth['signUp']({ email })"],
    ['opcionalno ulančavanje', 's?.auth?.signUp?.({ email })'],
    ['spremljena metoda', 'const f = s.auth.signUp; f({ email })'],
    ['destrukturirana metoda', 'const { signUp } = s.auth; signUp({ email })'],
    ['izravan REST', 'fetch(`${url}/auth/v1/token?grant_type=password`, { body })'],
  ])('pada: %s', (_name, code) => {
    expect(check(code)).toHaveLength(1)
  })

  it('pada kad pozivatelj vlastite rute ne šalje token', () => {
    const route = { path: 'app/api/auth/otp/route.js', text: 's.auth.signInWithOtp({ email, options: { captchaToken: t } })' }
    const page = (body: string) => ({ path: 'app/y.jsx', text: `fetch('/api/auth/otp', { body: JSON.stringify(${body}) })` })
    expect(captchaGuard([route, page('{ email }')]).problems).toHaveLength(1)
    expect(captchaGuard([route, page('{ email, captchaToken }')]).problems).toEqual([])
  })

  it('prolazi uz token, uvjetni spread i nezaštićene pozive', () => {
    expect(check('s.auth.signUp({ email, options: { emailRedirectTo, captchaToken } })')).toEqual([])
    expect(check('s.auth.resetPasswordForEmail(email, { ...(t ? { captchaToken: t } : {}) })')).toEqual([])
    expect(check("s.auth.signInWithOAuth({ provider: 'google' }); s.auth.updateUser({ password }); resend()")).toEqual([])
  })
})
