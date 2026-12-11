// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { manuscriptHash, readSyncMeta, writeSyncConsent, writeSyncMeta, type CloudSyncClient, type RemoteManuscript } from '../../../lib/manuscript/cloud-sync'
import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { useCloudSync } from './use-cloud-sync'

beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
})

const user = { id: 'u1' }
const base = createManuscript({ projectId: 'p1', workType: 's', title: 'Lokalno', now: '2026-01-01T00:00:00.000Z' })

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) } }
}

function fakeClient(over: Partial<CloudSyncClient> = {}): CloudSyncClient {
  return {
    list: vi.fn(async () => []),
    get: vi.fn(async () => null),
    put: vi.fn(async () => ({ status: 'saved' as const, revision: 1, updatedAt: 't1' })),
    remove: vi.fn(async () => undefined),
    ...over,
  }
}

async function remoteOf(manuscript: ManuscriptV1, revision: number): Promise<RemoteManuscript> {
  return { projectKey: manuscript.projectId, title: manuscript.title, revision, hash: await manuscriptHash(manuscript), updatedAt: 't-remote', bytes: 100, manuscript }
}

describe('useCloudSync', () => {
  it('bez pristanka ne šalje ništa i javlja off', async () => {
    const client = fakeClient()
    const storage = memoryStorage()
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.status).toBe('off'))
    expect(client.get).not.toHaveBeenCalled()
    expect(client.put).not.toHaveBeenCalled()
  })

  it('isključena zastavica na poslužitelju skriva sinkronizaciju', async () => {
    const { SyncUnavailableError } = await import('../../../lib/manuscript/cloud-sync')
    const client = fakeClient({ list: vi.fn(async () => { throw new SyncUnavailableError(404) }) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(client.list).toHaveBeenCalled())
    expect(result.current.status).toBe('unavailable')
    expect(client.put).not.toHaveBeenCalled()
  })

  it('novi uređaj bez lokalnog rada povlači kopiju s računa', async () => {
    const remoteManuscript = { ...base, title: 'S računa' }
    const remote = await remoteOf(remoteManuscript, 4)
    const client = fakeClient({ get: vi.fn(async () => remote) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const onRemote = vi.fn()
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: false, hasLocalWork: false, storage: () => storage, onRemote, client }))
    await waitFor(() => expect(onRemote).toHaveBeenCalledWith(remoteManuscript, 'pull'))
    expect(readSyncMeta(storage, 'p1')?.revision).toBe(4)
    expect(result.current.status).toBe('synced')
  })

  it('prvo uključivanje šalje lokalni rad s revizijom 0', async () => {
    const client = fakeClient()
    const storage = memoryStorage()
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.status).toBe('off'))
    act(() => result.current.enable())
    await waitFor(() => expect(client.put).toHaveBeenCalled())
    expect((client.put as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ baseRevision: 0, manuscript: base })
    await waitFor(() => expect(readSyncMeta(storage, 'p1')?.revision).toBe(1))
  })

  it('izmjene na oba uređaja otvaraju konflikt; "s računa" mijenja lokalni rukopis, ništa se ne šalje', async () => {
    const remoteManuscript = { ...base, title: 'Drugi uređaj' }
    const remote = await remoteOf(remoteManuscript, 5)
    const client = fakeClient({ get: vi.fn(async () => remote) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'p1', { revision: 3, hash: 'a'.repeat(64), syncedAt: '' })
    const onRemote = vi.fn()
    const local = { ...base, title: 'Ovaj uređaj' }
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote, client }))
    await waitFor(() => expect(result.current.status).toBe('conflict'))
    expect(client.put).not.toHaveBeenCalled()
    await act(async () => { await result.current.resolveConflict('remote') })
    expect(onRemote).toHaveBeenCalledWith(remoteManuscript, 'conflict-remote')
    expect(readSyncMeta(storage, 'p1')?.revision).toBe(5)
    expect(client.put).not.toHaveBeenCalled()
  })

  it('"zadrži ovu" šalje lokalnu verziju na reviziju s računa', async () => {
    const remote = await remoteOf({ ...base, title: 'Drugi uređaj' }, 5)
    const client = fakeClient({ get: vi.fn(async () => remote), put: vi.fn(async () => ({ status: 'saved' as const, revision: 6, updatedAt: 't6' })) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'p1', { revision: 3, hash: 'a'.repeat(64), syncedAt: '' })
    const local = { ...base, title: 'Ovaj uređaj' }
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.status).toBe('conflict'))
    await act(async () => { await result.current.resolveConflict('local') })
    expect((client.put as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ baseRevision: 5, manuscript: local })
    expect(readSyncMeta(storage, 'p1')?.revision).toBe(6)
  })

  it('isključivanje s brisanjem briše kopije s računa', async () => {
    const client = fakeClient({ list: vi.fn(async () => [{ projectKey: 'p2', title: '', revision: 1, hash: 'b'.repeat(64), updatedAt: '', bytes: 1 }]) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.available).toBe(true))
    await act(async () => { await result.current.disable({ deleteRemote: true }) })
    expect(client.remove).toHaveBeenCalledWith('p2')
    expect(client.remove).toHaveBeenCalledWith('p1')
    expect(result.current.status).toBe('off')
  })
})
