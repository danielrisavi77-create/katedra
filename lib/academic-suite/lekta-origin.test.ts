import { afterEach, describe, expect, it, vi } from 'vitest'

import { lektaUrl } from '../../app/pisi/components/project-drawer'
import { LEKTA_PRODUCTION_ORIGIN, lektaOrigin, resolveLektaOrigin } from './lekta-origin'

describe('Lekta origin (NEXT_PUBLIC_LEKTA_URL)', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('defaults to production Lekta when unset or empty', () => {
    expect(resolveLektaOrigin(undefined)).toBe('https://lektahr.netlify.app')
    expect(resolveLektaOrigin('  ')).toBe(LEKTA_PRODUCTION_ORIGIN)
  })

  it('uses a configured https origin (staging), dropping any path', () => {
    expect(resolveLektaOrigin('https://staging--lektahr.netlify.app/')).toBe('https://staging--lektahr.netlify.app')
    expect(resolveLektaOrigin('https://staging--lektahr.netlify.app/nesto?x=1')).toBe('https://staging--lektahr.netlify.app')
    expect(resolveLektaOrigin('http://localhost:5173')).toBe('http://localhost:5173')
  })

  it('negative control: unsafe or malformed values fall back to production, never into the link', () => {
    for (const value of ['javascript:alert(1)', 'http://lekta.example', 'ftp://lekta.example', 'nije adresa', 'https://user:pass@lekta.example', 'https://lekta.example"onclick="x']) {
      expect(resolveLektaOrigin(value)).not.toMatch(/javascript|"|ftp|user/)
    }
    expect(resolveLektaOrigin('javascript:alert(1)')).toBe(LEKTA_PRODUCTION_ORIGIN)
    expect(resolveLektaOrigin('http://lekta.example')).toBe(LEKTA_PRODUCTION_ORIGIN)
  })

  it('drives the project handoff link (lektaUrl)', () => {
    const manuscript = { projectId: 'p-1', workType: 's', meta: { unitId: 'fpzg' } } as unknown as Parameters<typeof lektaUrl>[0]
    expect(lektaUrl(manuscript)).toBe('https://lektahr.netlify.app/?project=p-1&unit=fpzg&work=seminarski')
    vi.stubEnv('NEXT_PUBLIC_LEKTA_URL', 'https://staging--lektahr.netlify.app')
    expect(lektaOrigin()).toBe('https://staging--lektahr.netlify.app')
    expect(lektaUrl(manuscript)).toBe('https://staging--lektahr.netlify.app/?project=p-1&unit=fpzg&work=seminarski')
  })
})
