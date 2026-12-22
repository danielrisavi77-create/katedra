import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

it('defines production transport and browser isolation headers', () => {
  const source = readFileSync(resolve(process.cwd(), 'next.config.mjs'), 'utf8')

  expect(source).toContain('Strict-Transport-Security')
  expect(source).toContain('Permissions-Policy')
  // Glasovni unos treba mikrofon samo za vlastito podrijetlo; kamera i lokacija ostaju zabranjene.
  expect(source).toContain('camera=(), microphone=(self), geolocation=()')
  expect(source).not.toContain('microphone=*')
  expect(source).toContain('X-Frame-Options')
})

it('allows both local loopback development origins', () => {
  const source = readFileSync(resolve(process.cwd(), 'next.config.mjs'), 'utf8')

  expect(source).toContain("allowedDevOrigins: ['localhost', '127.0.0.1']")
})

it('allows Turnstile only as a script and a frame', async () => {
  const { default: config } = await import('./next.config.mjs')
  const [{ headers }] = await config.headers()
  const csp = headers.find((h) => h.key === 'Content-Security-Policy').value.split('; ')
  const withTurnstile = csp.filter((d) => d.includes('cloudflare')).map((d) => d.split(' ')[0])

  expect(withTurnstile).toEqual(['script-src', 'frame-src'])
  expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com")
  expect(csp.join()).not.toContain('*.cloudflare')
})
