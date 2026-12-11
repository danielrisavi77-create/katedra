import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'app/prijava/page.jsx'), 'utf8')

it('uses the shared Katedra auth shell without changing login behavior', () => {
  expect(source).toContain('auth-page')
  expect(source).toContain('auth-brand')
  expect(source).not.toContain('data-skin="kreda"')
  expect(source).toContain('Od teme do obrane')
  expect(source).not.toContain('Od teme do Katedre')
  expect(source).toContain('resolvePostAuthRedirect')
  expect(source).toContain('id="main-content"')
  expect(source).not.toContain('fallback={null}')
  expect(source).toContain("fetch('/api/auth/login'")
  expect(source).toContain('window.location.assign(redirect)')
  expect(source).not.toContain('signInWithPassword')
})

import { readFileSync as readSrc } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { it as itGoogle, expect as expectGoogle } from 'vitest'

itGoogle('prijava offers the env-gated Google button and the unified logo', () => {
  const src = readSrc(resolvePath(process.cwd(), 'app/prijava/page.jsx'), 'utf8')
  expectGoogle(src).toContain('<GoogleAuthButton')
  expectGoogle(src).toContain('<BrandMark')
  expectGoogle(src).not.toContain('logo-badge')
  const btn = readSrc(resolvePath(process.cwd(), 'app/google-auth-button.jsx'), 'utf8')
  expectGoogle(btn).toContain('isGoogleAuthEnabled()')
})
