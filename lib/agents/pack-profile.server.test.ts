import { beforeEach, describe, expect, it, vi } from 'vitest'

const { readFile } = vi.hoisted(() => ({ readFile: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile }))

beforeEach(() => {
  vi.resetModules()
  readFile.mockReset()
})

describe('packProfileHint', () => {
  it('prenosi pravila za pisanje iz paketa, a neispravna odbacuje', async () => {
    readFile.mockResolvedValue(JSON.stringify({ profiles: [
      { id: 'puno', unitId: 'u', writing: { keywords: { min: 3, max: 5 }, quoteLocator: true } },
      { id: 'krivo', unitId: 'u', writing: { keywords: { min: -1 }, quoteLocator: 'da' } },
    ] }))
    const { packProfileHint } = await import('./pack-profile.server')
    expect((await packProfileHint('puno'))?.writing).toEqual({ keywords: { min: 3, max: 5 }, quoteLocator: true })
    expect((await packProfileHint('krivo'))?.writing).toBeUndefined()
  })

  it('returns null for an unknown profileId', async () => {
    readFile.mockResolvedValue(JSON.stringify({ profiles: [{ id: 'known', unitId: 'unit-1', citation: 'fpzg' }] }))
    const { packProfileHint } = await import('./pack-profile.server')
    await expect(packProfileHint('unknown')).resolves.toBeNull()
  })

  it('returns a known profile hint with string citation and caches the pack', async () => {
    readFile.mockResolvedValue(JSON.stringify({ profiles: [{ id: 'known', unitId: 'unit-1', label: 'FPZG', citation: 'fpzg' }] }))
    const { packProfileHint } = await import('./pack-profile.server')
    const hint = await packProfileHint('known')
    expect(hint).toMatchObject({ label: 'FPZG', citation: 'fpzg' })
    expect(typeof hint?.citation).toBe('string')
    readFile.mockRejectedValue(new Error('File unavailable after first read'))
    await expect(packProfileHint('known')).resolves.toEqual(hint)
  })

  it('returns null without throwing when the pack file is missing', async () => {
    readFile.mockRejectedValue(Object.assign(new Error('File not found'), { code: 'ENOENT' }))
    const { packProfileHint } = await import('./pack-profile.server')
    await expect(packProfileHint('known')).resolves.toBeNull()
  })

  it('retries a transient read failure a bounded number of times within one call', async () => {
    readFile.mockRejectedValueOnce(Object.assign(new Error('I/O error'), { code: 'EIO' }))
    readFile.mockResolvedValueOnce(JSON.stringify({ profiles: [{ id: 'known', unitId: 'unit-1', citation: 'fpzg' }] }))
    const { packProfileHint } = await import('./pack-profile.server')
    await expect(packProfileHint('known')).resolves.toMatchObject({ citation: 'fpzg' })
    expect(readFile).toHaveBeenCalledTimes(2)
  })

  it('rejects a lasting read failure after the bounded retries without caching it, so the next call reads the real pack', async () => {
    const eio = () => Object.assign(new Error('I/O error'), { code: 'EIO' })
    readFile.mockRejectedValueOnce(eio()).mockRejectedValueOnce(eio()).mockRejectedValueOnce(eio())
    readFile.mockResolvedValueOnce(JSON.stringify({ profiles: [{ id: 'known', unitId: 'unit-1', citation: 'fpzg' }] }))
    const { packProfileHint, PACK_READ_RETRY_DELAYS_MS } = await import('./pack-profile.server')
    await expect(packProfileHint('known')).rejects.toMatchObject({ code: 'EIO' })
    expect(readFile).toHaveBeenCalledTimes(PACK_READ_RETRY_DELAYS_MS.length + 1)
    await expect(packProfileHint('known')).resolves.toMatchObject({ citation: 'fpzg' })
  })

  it('negative control: a missing pack stays deterministic (cached empty, no second read)', async () => {
    readFile.mockRejectedValueOnce(Object.assign(new Error('File not found'), { code: 'ENOENT' }))
    readFile.mockResolvedValueOnce(JSON.stringify({ profiles: [{ id: 'known', unitId: 'unit-1', citation: 'fpzg' }] }))
    const { packProfileHint } = await import('./pack-profile.server')
    await expect(packProfileHint('known')).resolves.toBeNull()
    await expect(packProfileHint('known')).resolves.toBeNull()
    expect(readFile).toHaveBeenCalledTimes(1)
  })

  it('an invalid pack is deterministic: empty list, never a throw', async () => {
    readFile.mockResolvedValue('{not json')
    const { packProfileHint } = await import('./pack-profile.server')
    await expect(packProfileHint('known')).resolves.toBeNull()
  })
})
