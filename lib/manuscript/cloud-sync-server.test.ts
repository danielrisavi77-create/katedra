import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { canonicalJson } from './cloud-sync'
import { deleteSyncedManuscript, listSyncedManuscripts, manuscriptSyncEnabled, readSyncedManuscript, writeSyncedManuscript } from './cloud-sync-server'
import { createManuscript } from './model'

const user = { id: '11111111-1111-4111-8111-111111111111' }
const consent = { version: 'manuscript-sync-v1', at: '2026-12-11T10:00:00.000Z' }

function fakeSupabase({ row = null as unknown, rpcData = { status: 'saved', revision: 1, updatedAt: 't' } as unknown, error = null as unknown } = {}) {
  const calls: Array<[string, ...unknown[]]> = []
  const chain: any = {}
  for (const name of ['select', 'eq', 'order', 'limit', 'delete']) chain[name] = (...args: unknown[]) => { calls.push([name, ...args]); return chain }
  chain.maybeSingle = async () => ({ data: row, error })
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: row ? [row] : [], error })
  const rpc = vi.fn(async () => ({ data: rpcData, error }))
  return { calls, rpc, client: { from: (table: string) => { calls.push(['from', table]); return chain }, rpc } }
}

describe('zastavica i pristup', () => {
  it('bez zastavice je sve 404 disabled', async () => {
    const { client } = fakeSupabase()
    expect(manuscriptSyncEnabled({})).toBe(false)
    expect((await listSyncedManuscripts(client, user, false)).body.code).toBe('disabled')
    expect((await writeSyncedManuscript(client, user, 'p1', {}, false)).status).toBe(404)
  })
  it('odjavljen 401, anonimni 403', async () => {
    const { client } = fakeSupabase()
    expect((await readSyncedManuscript(client, null, 'p1', true)).status).toBe(401)
    expect((await readSyncedManuscript(client, { ...user, is_anonymous: true }, 'p1', true)).status).toBe(403)
  })
  it('upiti su uvijek ograničeni na korisnika', async () => {
    const { client, calls } = fakeSupabase()
    await listSyncedManuscripts(client, user, true)
    expect(calls).toContainEqual(['eq', 'user_id', user.id])
    await deleteSyncedManuscript(client, user, 'p1', true)
    expect(calls).toContainEqual(['eq', 'project_key', 'p1'])
  })
})

describe('upis', () => {
  const manuscript = createManuscript({ projectId: 'p1', workType: 's', title: 'Tema', now: '2026-01-01T00:00:00.000Z' })

  it('hash računa poslužitelj i šalje RPC s reviziji i pristankom', async () => {
    const { client, rpc } = fakeSupabase()
    const result = await writeSyncedManuscript(client, user, 'p1', { baseRevision: 0, manuscript, deviceId: 'dev-1', consent }, true)
    expect(result).toEqual({ status: 200, body: { status: 'saved', revision: 1, updatedAt: 't' } })
    const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(args.p_content_sha256).toBe(createHash('sha256').update(canonicalJson(args.p_manuscript)).digest('hex'))
    expect(args).toMatchObject({ p_project_key: 'p1', p_base_revision: 0, p_device_id: 'dev-1', p_consent_version: 'manuscript-sync-v1', p_title: 'Tema' })
  })
  it('odbija bez pristanka, s krivim projektom i s neispravnom revizijom', async () => {
    const { client, rpc } = fakeSupabase()
    expect((await writeSyncedManuscript(client, user, 'p1', { baseRevision: 0, manuscript }, true)).status).toBe(400)
    expect((await writeSyncedManuscript(client, user, 'drugi', { baseRevision: 0, manuscript, consent }, true)).status).toBe(400)
    expect((await writeSyncedManuscript(client, user, 'p1', { baseRevision: -1, manuscript, consent }, true)).status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('prosljeđuje konflikt i ne prihvaća nepoznat odgovor', async () => {
    const conflict = fakeSupabase({ rpcData: { status: 'conflict', revision: 4, updatedAt: 't' } })
    expect((await writeSyncedManuscript(conflict.client, user, 'p1', { baseRevision: 2, manuscript, consent }, true)).body.status).toBe('conflict')
    const odd = fakeSupabase({ rpcData: { status: 'ok' } })
    expect((await writeSyncedManuscript(odd.client, user, 'p1', { baseRevision: 2, manuscript, consent }, true)).status).toBe(502)
  })
})

describe('čitanje', () => {
  it('vraća valjan rukopis, 404 not_found bez retka, 422 za neispravan sadržaj', async () => {
    const manuscript = createManuscript({ projectId: 'p1', workType: 'z', now: '2026-01-01T00:00:00.000Z' })
    const row = { project_key: 'p1', title: 'T', revision: 2, content_sha256: 'a'.repeat(64), content_bytes: 10, updated_at: 't', manuscript }
    expect((await readSyncedManuscript(fakeSupabase({ row }).client, user, 'p1', true)).body).toMatchObject({ projectKey: 'p1', revision: 2, manuscript: { projectId: 'p1' } })
    expect((await readSyncedManuscript(fakeSupabase().client, user, 'p1', true)).body.code).toBe('not_found')
    expect((await readSyncedManuscript(fakeSupabase({ row: { ...row, manuscript: { x: 1 } } }).client, user, 'p1', true)).status).toBe(422)
  })
})

describe('pregled: dodatne granice', () => {
  it('brisanje svih kopija briše sve korisnikove retke, ne samo poznati popis', async () => {
    const { deleteAllSyncedManuscripts } = await import('./cloud-sync-server')
    const { client, calls } = fakeSupabase()
    expect((await deleteAllSyncedManuscripts(client, user, true)).status).toBe(200)
    expect(calls).toContainEqual(['delete'])
    expect(calls).toContainEqual(['eq', 'user_id', user.id])
    expect(calls.some(([name, column]) => name === 'eq' && column === 'project_key')).toBe(false)
  })
  it('prosljeđuje granicu broja radova', async () => {
    const manuscript = createManuscript({ projectId: 'p1', workType: 's', now: '2026-01-01T00:00:00.000Z' })
    const { client } = fakeSupabase({ rpcData: { status: 'limit' } })
    expect((await writeSyncedManuscript(client, user, 'p1', { baseRevision: 0, manuscript, consent }, true)).body.status).toBe('limit')
  })
  it('provjera pristupa prije čitanja tijela', async () => {
    const { syncAccessError } = await import('./cloud-sync-server')
    expect(syncAccessError(null, true)?.status).toBe(401)
    expect(syncAccessError(user, false)?.status).toBe(404)
    expect(syncAccessError(user, true)).toBeNull()
  })
})
