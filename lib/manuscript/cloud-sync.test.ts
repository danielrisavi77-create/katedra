import { describe, expect, it } from 'vitest'
import { webcrypto } from 'node:crypto'
import { canonicalJson, clearSyncConsent, createCloudSyncClient, deviceId, isSyncableProjectKey, manuscriptHash, planSync, readSyncConsent, readSyncMeta, writeSyncConsent, writeSyncMeta } from './cloud-sync'
import { createManuscript } from './model'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) } }
}
const H = (c: string) => c.repeat(64)

describe('canonicalJson i hash', () => {
  it('ne ovisi o redoslijedu ključeva i preskače undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, undefined], c: 'x' }, z: undefined })).toBe('{"a":{"c":"x","d":[1,null]},"b":1}')
  })
  it('isti rukopis s drukčijim redoslijedom ključeva daje isti hash', async () => {
    const m = createManuscript({ projectId: 'p1', workType: 's', now: '2026-01-01T00:00:00.000Z' })
    const shuffled = JSON.parse(JSON.stringify({ ...m, title: m.title, projectId: m.projectId }))
    const subtle = webcrypto.subtle as unknown as SubtleCrypto
    expect(await manuscriptHash(shuffled, subtle)).toBe(await manuscriptHash(m, subtle))
    expect(await manuscriptHash({ ...m, title: 'drugo' }, subtle)).not.toBe(await manuscriptHash(m, subtle))
  })
})

describe('planSync', () => {
  const remote = { revision: 3, hash: H('b') }
  it.each([
    ['nema udaljene kopije, ima lokalni rad', { localHash: H('a'), hasLocalWork: true, meta: null, remote: null }, { action: 'push', baseRevision: 0 }],
    ['nema udaljene ni lokalnog rada', { localHash: H('a'), hasLocalWork: false, meta: null, remote: null }, { action: 'none' }],
    ['novi uređaj bez lokalnog rada povlači', { localHash: null, hasLocalWork: false, meta: null, remote }, { action: 'pull' }],
    ['isti sadržaj bez meta: preuzmi reviziju', { localHash: H('b'), hasLocalWork: true, meta: null, remote }, { action: 'adopt', revision: 3, hash: H('b') }],
    ['sve sinkronizirano', { localHash: H('b'), hasLocalWork: true, meta: { revision: 3, hash: H('b'), syncedAt: '' }, remote }, { action: 'none' }],
    ['lokalna izmjena na istoj reviziji: push', { localHash: H('c'), hasLocalWork: true, meta: { revision: 3, hash: H('b'), syncedAt: '' }, remote }, { action: 'push', baseRevision: 3 }],
    ['udaljeno novije, lokalno netaknuto: pull', { localHash: H('a'), hasLocalWork: true, meta: { revision: 2, hash: H('a'), syncedAt: '' }, remote }, { action: 'pull' }],
    ['oboje mijenjano: konflikt', { localHash: H('c'), hasLocalWork: true, meta: { revision: 2, hash: H('a'), syncedAt: '' }, remote }, { action: 'conflict', remoteRevision: 3 }],
    ['lokalni rad bez meta, različit od udaljenog: konflikt', { localHash: H('c'), hasLocalWork: true, meta: null, remote }, { action: 'conflict', remoteRevision: 3 }],
  ] as const)('%s', (_name, input, expected) => {
    expect(planSync(input as Parameters<typeof planSync>[0])).toEqual(expected)
  })
})

describe('lokalna meta i pristanak', () => {
  it('sprema i čita valjanu metu, odbacuje neispravnu', () => {
    const s = memoryStorage()
    writeSyncMeta(s, 'p1', { revision: 2, hash: H('a'), syncedAt: 'x' })
    expect(readSyncMeta(s, 'p1')).toEqual({ revision: 2, hash: H('a'), syncedAt: 'x' })
    s.setItem('katedra-manuscript-sync-meta:p2', JSON.stringify({ revision: 0, hash: 'kratko' }))
    expect(readSyncMeta(s, 'p2')).toBeNull()
  })
  it('pristanak je vezan uz korisnika i verziju', () => {
    const s = memoryStorage()
    writeSyncConsent(s, 'u1', new Date('2026-12-11T10:00:00Z'))
    expect(readSyncConsent(s, 'u1')).toEqual({ version: 'manuscript-sync-v1', at: '2026-12-11T10:00:00.000Z' })
    expect(readSyncConsent(s, 'u2')).toBeNull()
    clearSyncConsent(s, 'u1')
    expect(readSyncConsent(s, 'u1')).toBeNull()
  })
  it('device id je stabilan', () => {
    const s = memoryStorage()
    const first = deviceId(s, () => 'abc-123')
    expect(deviceId(s, () => 'drugi')).toBe(first)
  })
  it('ključ projekta', () => {
    expect(isSyncableProjectKey('k_abc-1')).toBe(true)
    expect(isSyncableProjectKey('../x')).toBe(false)
  })
})

describe('klijent', () => {
  it('404 not_found znači da kopije nema, a 404 disabled da sinkronizacija nije dostupna', async () => {
    const client = (code: string) => createCloudSyncClient(async () => new Response(JSON.stringify({ code }), { status: 404 }))
    await expect(client('not_found').get('p1')).resolves.toBeNull()
    await expect(client('disabled').get('p1')).rejects.toThrow('Sinkronizacija nije dostupna')
  })
})
