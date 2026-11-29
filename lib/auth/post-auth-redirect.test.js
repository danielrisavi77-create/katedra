import { describe, expect, it } from 'vitest'

import { getBrowserStorage, resolvePostAuthRedirect } from './post-auth-redirect'

const storageWith = (value) => ({ getItem: (key) => (key === 'rp_manifest' ? value : null) })

describe('resolvePostAuthRedirect', () => {
  it('keeps a safe explicit redirect', () => {
    expect(resolvePostAuthRedirect('/racun?tab=1', storageWith('{"projectId":"p-1"}'))).toBe('/racun?tab=1')
  })

  it('falls back to /pisi for an unsafe explicit redirect without using the stored project', () => {
    expect(resolvePostAuthRedirect('https://evil.example', storageWith('{"projectId":"p-1"}'))).toBe('/pisi')
    expect(resolvePostAuthRedirect('//evil.example', storageWith('{"projectId":"p-1"}'))).toBe('/pisi')
  })

  it('reopens the locally remembered project when no redirect was requested', () => {
    expect(resolvePostAuthRedirect(null, storageWith('{"projectId":" p-1 "}'))).toBe('/pisi?projectId=p-1')
  })

  it('uses /pisi when there is no storage, no manifest or no project', () => {
    expect(resolvePostAuthRedirect(null)).toBe('/pisi')
    expect(resolvePostAuthRedirect('', storageWith(null))).toBe('/pisi')
    expect(resolvePostAuthRedirect(null, storageWith('{"projectId":42}'))).toBe('/pisi')
  })

  it('survives a malformed manifest and a storage that throws', () => {
    expect(resolvePostAuthRedirect(null, storageWith('{not json'))).toBe('/pisi')
    expect(resolvePostAuthRedirect(null, { getItem: () => { throw new Error('blocked') } })).toBe('/pisi')
  })
})

describe('getBrowserStorage', () => {
  it('returns null outside the browser', () => {
    expect(getBrowserStorage()).toBeNull()
  })
})
