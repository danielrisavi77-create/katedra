import type { ManuscriptV1 } from './types'

/**
 * Opt-in sinkronizacija rukopisa medu uredajima.
 *
 * Lokalni IndexedDB ostaje primarna kopija; poslužitelj čuva jednu zadnju kopiju po projektu
 * (Lekta migracija 0213, `katedra_put_manuscript`). Konkurentnost je optimistična: klijent šalje
 * reviziju od koje je krenuo, a poslužitelj vraća `conflict` kad je drugi uređaj u međuvremenu
 * spremio novu verziju. Ništa se ne prepisuje bez odluke korisnika.
 */

export const MANUSCRIPT_SYNC_CONSENT_VERSION = 'manuscript-sync-v1'
export const MANUSCRIPT_SYNC_MAX_BYTES = 5 * 1024 * 1024
const PROJECT_KEY_RE = /^[A-Za-z0-9_-]{1,100}$/
export const META_PREFIX = 'katedra-manuscript-sync-meta:'
const CONSENT_PREFIX = 'katedra-manuscript-sync-consent:'
const DEVICE_KEY = 'katedra-device-id'

export type SyncMeta = { revision: number; hash: string; syncedAt: string }
export type SyncConsent = { version: typeof MANUSCRIPT_SYNC_CONSENT_VERSION; at: string }
export type RemoteSummary = { projectKey: string; title: string; revision: number; hash: string; updatedAt: string; bytes: number }
export type RemoteManuscript = RemoteSummary & { manuscript: ManuscriptV1 }
export type PutResult =
  | { status: 'saved' | 'unchanged'; revision: number; updatedAt: string }
  | { status: 'conflict'; revision: number; updatedAt: string }
  | { status: 'missing' }
  | { status: 'limit' }
  | { status: 'opted_out' }

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function isSyncableProjectKey(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_KEY_RE.test(value)
}

/** Stabilan JSON: ključevi sortirani, pa isti rukopis uvijek daje isti hash na svakom uređaju. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

export async function manuscriptHash(manuscript: ManuscriptV1, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(manuscript))
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function readJsonValue(storage: KeyValueStorage | null, key: string): unknown {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJsonValue(storage: KeyValueStorage | null, key: string, value: unknown) {
  try { storage?.setItem(key, JSON.stringify(value)) } catch { /* puna ili blokirana pohrana: sinkronizacija ostaje neoznačena */ }
}

export function readSyncMeta(storage: KeyValueStorage | null, projectKey: string): SyncMeta | null {
  const value = readJsonValue(storage, META_PREFIX + projectKey) as Partial<SyncMeta> | null
  if (!value || !Number.isInteger(value.revision) || (value.revision as number) < 1 || typeof value.hash !== 'string' || !/^[0-9a-f]{64}$/.test(value.hash)) return null
  return { revision: value.revision as number, hash: value.hash, syncedAt: typeof value.syncedAt === 'string' ? value.syncedAt : '' }
}

export function writeSyncMeta(storage: KeyValueStorage | null, projectKey: string, meta: SyncMeta) {
  writeJsonValue(storage, META_PREFIX + projectKey, meta)
}

export function clearSyncMeta(storage: KeyValueStorage | null, projectKey: string) {
  try { storage?.removeItem(META_PREFIX + projectKey) } catch { /* ignore */ }
}

export function readSyncConsent(storage: KeyValueStorage | null, userId: string): SyncConsent | null {
  const value = readJsonValue(storage, CONSENT_PREFIX + userId) as Partial<SyncConsent> | null
  if (!value || value.version !== MANUSCRIPT_SYNC_CONSENT_VERSION || typeof value.at !== 'string' || Number.isNaN(Date.parse(value.at))) return null
  return { version: MANUSCRIPT_SYNC_CONSENT_VERSION, at: value.at }
}

export function writeSyncConsent(storage: KeyValueStorage | null, userId: string, now = new Date()): SyncConsent {
  const consent: SyncConsent = { version: MANUSCRIPT_SYNC_CONSENT_VERSION, at: now.toISOString() }
  writeJsonValue(storage, CONSENT_PREFIX + userId, consent)
  return consent
}

export function clearSyncConsent(storage: KeyValueStorage | null, userId: string) {
  try { storage?.removeItem(CONSENT_PREFIX + userId) } catch { /* ignore */ }
}

export function deviceId(storage: KeyValueStorage | null, random: () => string = () => globalThis.crypto.randomUUID()): string {
  try {
    const existing = storage?.getItem(DEVICE_KEY)
    if (existing && PROJECT_KEY_RE.test(existing)) return existing
    const created = random().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'device'
    storage?.setItem(DEVICE_KEY, created)
    return created
  } catch {
    return 'device'
  }
}

export type SyncPlan =
  | { action: 'none' }
  | { action: 'push'; baseRevision: number }
  | { action: 'pull' }
  | { action: 'adopt'; revision: number; hash: string }
  | { action: 'conflict'; remoteRevision: number }

/**
 * Odluka nakon otvaranja projekta ili nakon lokalne promjene.
 * `localChangedSinceSync` je istina kad lokalni hash nije onaj koji je zadnji put sinkroniziran.
 */
export function planSync(input: {
  localHash: string | null
  hasLocalWork: boolean
  meta: SyncMeta | null
  remote: { revision: number; hash: string } | null
}): SyncPlan {
  const { localHash, hasLocalWork, meta, remote } = input
  if (!remote) {
    if (!localHash || !hasLocalWork) return { action: 'none' }
    return { action: 'push', baseRevision: 0 }
  }
  if (localHash && localHash === remote.hash) {
    return meta?.revision === remote.revision && meta.hash === remote.hash ? { action: 'none' } : { action: 'adopt', revision: remote.revision, hash: remote.hash }
  }
  if (!localHash || !hasLocalWork) return { action: 'pull' }
  const localChangedSinceSync = !meta || meta.hash !== localHash
  if (meta && meta.revision === remote.revision) return { action: 'push', baseRevision: remote.revision }
  if (meta && meta.revision < remote.revision && !localChangedSinceSync) return { action: 'pull' }
  return { action: 'conflict', remoteRevision: remote.revision }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export class SyncUnavailableError extends Error {
  constructor(readonly status: number) { super(`Sinkronizacija nije dostupna (${status}).`) }
}

export function createCloudSyncClient(fetcher: Fetcher = (input, init) => fetch(input, init)) {
  const base = '/api/manuscripts'
  const json = async <T>(response: Response): Promise<T> => {
    if (!response.ok) throw new SyncUnavailableError(response.status)
    return await response.json() as T
  }
  return {
    async list(): Promise<RemoteSummary[]> {
      const payload = await json<{ manuscripts?: RemoteSummary[] }>(await fetcher(base, { cache: 'no-store' }))
      return Array.isArray(payload.manuscripts) ? payload.manuscripts : []
    },
    async get(projectKey: string): Promise<RemoteManuscript | null> {
      const response = await fetcher(`${base}/${encodeURIComponent(projectKey)}`, { cache: 'no-store' })
      if (response.status === 404) {
        const payload = await response.json().catch(() => null) as { code?: string } | null
        if (payload?.code === 'not_found') return null
        throw new SyncUnavailableError(404)
      }
      return await json<RemoteManuscript>(response)
    },
    async put(projectKey: string, body: { baseRevision: number; manuscript: ManuscriptV1; deviceId: string; consent: SyncConsent }, init: { keepalive?: boolean } = {}): Promise<PutResult> {
      const response = await fetcher(`${base}/${encodeURIComponent(projectKey)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: init.keepalive,
      })
      return await json<PutResult>(response)
    },
    async removeAll(): Promise<void> {
      const response = await fetcher(base, { method: 'DELETE' })
      if (!response.ok) throw new SyncUnavailableError(response.status)
    },
    async remove(projectKey: string): Promise<void> {
      const response = await fetcher(`${base}/${encodeURIComponent(projectKey)}`, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw new SyncUnavailableError(response.status)
    },
  }
}

export type CloudSyncClient = ReturnType<typeof createCloudSyncClient>
