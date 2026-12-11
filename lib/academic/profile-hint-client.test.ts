import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadProfileHint, resetProfileHintCache } from './profile-hint-client'

const pack = {
  profiles: [
    { id: 'fpzg-diplomski', label: 'FPZG, diplomski', status: 'verified', citation: 'fpzg', wordMin: 1, minReferences: 20, sections: ['Uvod'], font: 'x' },
    { id: 'bez-stila', unitId: 'x' },
  ],
}

describe('loadProfileHint', () => {
  beforeEach(() => resetProfileHintCache())
  afterEach(() => vi.unstubAllGlobals())

  it('fetches the pack once, caches it and maps only hint fields', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    const hint = await loadProfileHint('fpzg-diplomski')
    expect(hint).toEqual({ label: 'FPZG, diplomski', status: 'verified', citation: 'fpzg', wordMin: 1, minReferences: 20, sections: ['Uvod'] })
    expect(await loadProfileHint('bez-stila')).toEqual({})
    expect(await loadProfileHint('nepoznat')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns null without fetching for an empty id', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadProfileHint(null)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns null on failure and retries later', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('x', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadProfileHint('fpzg-diplomski')).toBeNull()
    expect((await loadProfileHint('fpzg-diplomski'))?.citation).toBe('fpzg')
  })
})
