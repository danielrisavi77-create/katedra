import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadDocumentFacts, loadProfileHint, resetProfileHintCache } from './profile-hint-client'

const pack = {
  profiles: [
    { id: 'fpzg-diplomski', label: 'FPZG, diplomski', status: 'verified', citation: 'fpzg', wordMin: 1, minReferences: 20, sections: ['Uvod'], font: 'x' },
    { id: 'bez-stila', unitId: 'x' },
    { id: 'fpzg-zavrsni', unitId: 'fpzg', label: 'FPZG, završni', status: 'partial', font: 'Times New Roman', size: 12, spacing: 1.5, citation: 'fpzg', sections: ['sadržaj', 'uvod'] },
    { id: 'los-unos', unitId: 'fpzg', font: '', size: 72, spacing: '1,5' },
  ],
  units: [{ id: 'fpzg', name: 'Fakultet političkih znanosti', inst: 'Sveučilište u Zagrebu' }],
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

describe('loadDocumentFacts', () => {
  beforeEach(() => resetProfileHintCache())
  afterEach(() => vi.unstubAllGlobals())

  it('maps typography and the unit from the same cached pack, without touching the prompt hint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadDocumentFacts('fpzg-zavrsni', 'fpzg')).toEqual({
      profileFound: true, status: 'partial', profileLabel: 'FPZG, završni', font: 'Times New Roman', size: 12, spacing: 1.5, citation: 'fpzg',
      sections: ['sadržaj', 'uvod'], unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu',
    })
    expect(await loadProfileHint('fpzg-zavrsni')).not.toHaveProperty('font')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('drops out-of-range or malformed values instead of guessing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pack))))
    const facts = await loadDocumentFacts('los-unos', null)
    expect(facts).toEqual({ profileFound: true, status: 'partial', unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu' })
  })

  it('reports an unavailable pack and an empty selection openly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 503 })))
    expect(await loadDocumentFacts('fpzg-zavrsni', 'fpzg')).toEqual({ profileFound: false, packUnavailable: true })
    expect(await loadDocumentFacts(null, null)).toEqual({ profileFound: false })
  })
})
