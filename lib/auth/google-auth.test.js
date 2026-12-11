import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildOAuthRedirectTo, isGoogleAuthEnabled, startGoogleSignIn } from './google-auth'

afterEach(() => vi.unstubAllEnvs())

describe('google auth helper', () => {
  it('is enabled only for the exact string true', () => {
    vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', 'true')
    expect(isGoogleAuthEnabled()).toBe(true)
    for (const v of ['false', '1', '', 'TRUE']) {
      vi.stubEnv('NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED', v)
      expect(isGoogleAuthEnabled()).toBe(false)
    }
  })

  it('reuses the callback with the sanitised post-auth redirect', async () => {
    const signInWithOAuth = vi.fn().mockResolvedValue({ error: null })
    await startGoogleSignIn({ auth: { signInWithOAuth } }, { origin: 'https://k.hr', authRedirect: '/pisi?projectId=1' })
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'https://k.hr/auth/callback?redirect=%2Fpisi%3FprojectId%3D1' },
    })
    expect(buildOAuthRedirectTo('https://k.hr', '/pisi')).toBe('https://k.hr/auth/callback?redirect=%2Fpisi')
  })
})
