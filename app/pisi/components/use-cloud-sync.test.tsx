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
    removeAll: vi.fn(async () => undefined),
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
    expect(readSyncMeta(storage, 'u1.p1')?.revision).toBe(4)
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
    await waitFor(() => expect(readSyncMeta(storage, 'u1.p1')?.revision).toBe(1))
  })

  it('izmjene na oba uređaja otvaraju konflikt; "s računa" mijenja lokalni rukopis, ništa se ne šalje', async () => {
    const remoteManuscript = { ...base, title: 'Drugi uređaj' }
    const remote = await remoteOf(remoteManuscript, 5)
    const client = fakeClient({ get: vi.fn(async () => remote) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'u1.p1', { revision: 3, hash: 'a'.repeat(64), syncedAt: '' })
    const onRemote = vi.fn()
    const local = { ...base, title: 'Ovaj uređaj' }
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote, client }))
    await waitFor(() => expect(result.current.status).toBe('conflict'))
    expect(client.put).not.toHaveBeenCalled()
    await act(async () => { await result.current.resolveConflict('remote') })
    expect(onRemote).toHaveBeenCalledWith(remoteManuscript, 'conflict-remote')
    expect(readSyncMeta(storage, 'u1.p1')?.revision).toBe(5)
    expect(client.put).not.toHaveBeenCalled()
  })

  it('"zadrži ovu" šalje lokalnu verziju na reviziju s računa', async () => {
    const remote = await remoteOf({ ...base, title: 'Drugi uređaj' }, 5)
    const client = fakeClient({ get: vi.fn(async () => remote), put: vi.fn(async () => ({ status: 'saved' as const, revision: 6, updatedAt: 't6' })) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'u1.p1', { revision: 3, hash: 'a'.repeat(64), syncedAt: '' })
    const local = { ...base, title: 'Ovaj uređaj' }
    const archive = vi.fn(() => true)
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), archive, client }))
    await waitFor(() => expect(result.current.status).toBe('conflict'))
    await act(async () => { await result.current.resolveConflict('local') })
    expect(archive).toHaveBeenCalledWith(remote.manuscript, expect.stringContaining('Verzija s računa'))
    expect((client.put as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ baseRevision: 5, manuscript: local })
    expect(readSyncMeta(storage, 'u1.p1')?.revision).toBe(6)
  })

  it('isključivanje s brisanjem briše kopije s računa', async () => {
    const client = fakeClient({ list: vi.fn(async () => [{ projectKey: 'p2', title: '', revision: 1, hash: 'b'.repeat(64), updatedAt: '', bytes: 1 }]) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.available).toBe(true))
    await act(async () => { await result.current.disable({ deleteRemote: true }) })
    expect(client.removeAll).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('off')
  })

  it('neuspjelo brisanje s računa javlja grešku i vraća false', async () => {
    const client = fakeClient({ removeAll: vi.fn(async () => { throw new Error('x') }) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.available).toBe(true))
    let ok = true
    await act(async () => { ok = await result.current.disable({ deleteRemote: true }) })
    expect(ok).toBe(false)
    expect(result.current.notice).toContain('nije uspjelo')
  })

  it('kopija obrisana s drugog uređaja ne vraća se sama: spremanje se isključuje', async () => {
    const client = fakeClient({ get: vi.fn(async () => null), put: vi.fn(async () => ({ status: 'missing' as const })) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'u1.p1', { revision: 2, hash: 'a'.repeat(64), syncedAt: '' })
    const local = { ...base, title: 'Izmjena' }
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.status).toBe('off'))
    expect(client.put).toHaveBeenCalledTimes(1)
    expect(result.current.notice).toContain('obrisane su s drugog uređaja')
  })

  it('prekinuto otvaranje (npr. dovršen onboarding) ponavlja se i ne gubi povlačenje', async () => {
    const remoteManuscript = { ...base, title: 'S računa' }
    const remote = await remoteOf(remoteManuscript, 4)
    let release: (value: RemoteManuscript) => void = () => undefined
    const get = vi.fn().mockImplementationOnce(() => new Promise<RemoteManuscript>((resolve) => { release = resolve })).mockResolvedValue(remote)
    const client = fakeClient({ get })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const onRemote = vi.fn()
    const { rerender } = renderHook((props: { ready: boolean }) => useCloudSync({ user, manuscript: base, ready: props.ready, hasLocalWork: false, storage: () => storage, onRemote, client }), { initialProps: { ready: false } })
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    rerender({ ready: true })
    release(remote)
    await waitFor(() => expect(onRemote).toHaveBeenCalledWith(remoteManuscript, 'pull'))
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('ako se verzija koja gubi ne može sačuvati, ništa se ne zamjenjuje', async () => {
    const remote = await remoteOf({ ...base, title: 'Drugi uređaj' }, 5)
    const client = fakeClient({ get: vi.fn(async () => remote) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'u1.p1', { revision: 3, hash: 'a'.repeat(64), syncedAt: '' })
    const onRemote = vi.fn()
    const local = { ...base, title: 'Ovaj uređaj' }
    const { result } = renderHook(() => useCloudSync({ user, manuscript: local, ready: true, hasLocalWork: true, storage: () => storage, onRemote, archive: async () => false, client }))
    await waitFor(() => expect(result.current.status).toBe('conflict'))
    await act(async () => { await result.current.resolveConflict('remote') })
    await act(async () => { await result.current.resolveConflict('local') })
    expect(onRemote).not.toHaveBeenCalled()
    expect(client.put).not.toHaveBeenCalled()
    expect(result.current.conflict).not.toBeNull()
    expect(result.current.notice).toContain('ništa nije promijenjeno')
  })

  it('meta je po računu: drugi račun ne nasljeđuje reviziju', async () => {
    const client = fakeClient()
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u2')
    writeSyncMeta(storage, 'u1.p1', { revision: 7, hash: 'a'.repeat(64), syncedAt: '' })
    renderHook(() => useCloudSync({ user: { id: 'u2' }, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(client.put).toHaveBeenCalled())
    expect((client.put as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ baseRevision: 0 })
  })

  it('odjava na računu (opted_out) isključuje spremanje i ne vraća kopiju', async () => {
    const client = fakeClient({ put: vi.fn(async () => ({ status: 'opted_out' as const })) })
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    const { result } = renderHook(() => useCloudSync({ user, manuscript: base, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client }))
    await waitFor(() => expect(result.current.status).toBe('off'))
    expect(client.put).toHaveBeenCalledTimes(1)
  })
})

describe('sinkronizacija istog rada iz dvije kartice', () => {
  /** Server s jednom kopijom i provjerom revizije, kao katedra_put_manuscript. */
  function server(initial: ManuscriptV1) {
    let current = { revision: 4, manuscript: initial }
    const client = fakeClient({
      get: vi.fn(async () => remoteOf(current.manuscript, current.revision)),
      put: vi.fn(async (_key: string, body: { baseRevision: number; manuscript: ManuscriptV1 }) => {
        if (body.baseRevision !== current.revision) return { status: 'conflict' as const, revision: current.revision, updatedAt: 't' }
        current = { revision: current.revision + 1, manuscript: body.manuscript }
        return { status: 'saved' as const, revision: current.revision, updatedAt: 't' }
      }),
    })
    return { client, title: () => current.manuscript.title }
  }
  const setup = async () => {
    const storage = memoryStorage()
    writeSyncConsent(storage, 'u1')
    writeSyncMeta(storage, 'u1.p1', { revision: 4, hash: await manuscriptHash(base), syncedAt: '' })
    const remote = server(base)
    const tab = (localStanding?: () => Promise<'current' | 'behind' | 'unknown'>) => renderHook(({ manuscript, paused }: { manuscript: ManuscriptV1; paused?: boolean }) => useCloudSync({ user, manuscript, paused, localStanding, ready: true, hasLocalWork: true, storage: () => storage, onRemote: vi.fn(), client: remote.client }), { initialProps: { manuscript: base } })
    return { remote, tab }
  }

  it('zastarjela kartica ne prepisuje na računu ono što je druga upravo poslala', async () => {
    const { remote, tab } = await setup()
    const a = tab(); const b = tab()
    await waitFor(() => { expect(a.result.current.status).toBe('synced'); expect(b.result.current.status).toBe('synced') })
    a.rerender({ manuscript: { ...base, title: 'Iz prve' } })
    await waitFor(() => expect(remote.title()).toBe('Iz prve'), { timeout: 6000 })
    b.rerender({ manuscript: { ...base, title: 'Iz druge, bez prve' } })
    await waitFor(() => expect(b.result.current.status).toBe('conflict'), { timeout: 6000 })
    expect(remote.title()).toBe('Iz prve')
  }, 20000)

  it('kartica koja zaostaje za uređajem ne šalje ništa; kartica u koraku preuzima zajedničku reviziju i šalje', async () => {
    const { remote, tab } = await setup()
    let standing: 'current' | 'behind' = 'behind'
    const a = tab(); const b = tab(async () => standing)
    await waitFor(() => { expect(a.result.current.status).toBe('synced'); expect(b.result.current.status).toBe('synced') })
    a.rerender({ manuscript: { ...base, title: 'Iz prve' } })
    await waitFor(() => expect(remote.title()).toBe('Iz prve'), { timeout: 6000 })
    b.rerender({ manuscript: { ...base, title: 'Zaostala' } })
    await waitFor(() => expect(b.result.current.status).toBe('conflict'), { timeout: 6000 })
    expect(remote.client.put).toHaveBeenCalledTimes(1)
    standing = 'current'
    b.rerender({ manuscript: { ...base, title: 'Iz druge, nakon prve' } })
    await waitFor(() => expect(remote.title()).toBe('Iz druge, nakon prve'), { timeout: 6000 })
  }, 25000)

  it('dok student odlučuje između kartica, na račun ne ide ništa', async () => {
    const { remote, tab } = await setup()
    const a = tab()
    await waitFor(() => expect(a.result.current.status).toBe('synced'))
    a.rerender({ manuscript: { ...base, title: 'Neodlučeno' }, paused: true })
    await new Promise((resolve) => setTimeout(resolve, 4500))
    window.dispatchEvent(new Event('pagehide'))
    expect(remote.client.put).not.toHaveBeenCalled()
    // Negativna kontrola: nakon odluke isti tekst odlazi.
    a.rerender({ manuscript: { ...base, title: 'Neodlučeno' }, paused: false })
    await waitFor(() => expect(remote.title()).toBe('Neodlučeno'), { timeout: 6000 })
  }, 20000)
})
