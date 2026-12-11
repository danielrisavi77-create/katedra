// Lokalna pohrana dokaza po projektu: IndexedDB (projectId -> sourceId), uz memorijski fallback.
import { EVIDENCE_LIMITS, type EvidenceSourceRecord } from './types'

const STORE = 'sources'
const DB_VERSION = 1

export class EvidenceStoreError extends Error {
  code: 'too_many_sources' | 'too_many_pages' | 'too_much_text'
  constructor(code: EvidenceStoreError['code'], message: string) { super(message); this.name = 'EvidenceStoreError'; this.code = code }
}

export interface EvidenceStore {
  list(projectId: string): Promise<EvidenceSourceRecord[]>
  get(projectId: string, sourceId: string): Promise<EvidenceSourceRecord | null>
  put(projectId: string, record: EvidenceSourceRecord): Promise<void>
  remove(projectId: string, sourceId: string): Promise<void>
  clear(projectId: string): Promise<void>
  exportAll(projectId: string): Promise<string>
  backend: 'indexeddb' | 'memory'
}

function checkCaps(existing: EvidenceSourceRecord[], record: EvidenceSourceRecord) {
  const others = existing.filter((r) => r.sourceId !== record.sourceId)
  if (others.length >= EVIDENCE_LIMITS.maxSources) throw new EvidenceStoreError('too_many_sources', `Najvise ${EVIDENCE_LIMITS.maxSources} izvora po projektu.`)
  if (record.pageCount > EVIDENCE_LIMITS.maxPages) throw new EvidenceStoreError('too_many_pages', 'Izvor ima previse stranica.')
  if (record.textChars > EVIDENCE_LIMITS.maxTextChars) throw new EvidenceStoreError('too_much_text', 'Izvor ima previse teksta.')
}

const exportJson = (records: EvidenceSourceRecord[]) => JSON.stringify({ version: 1, sources: records }, null, 2)
const byDate = (a: EvidenceSourceRecord, b: EvidenceSourceRecord) => a.ingestedAt.localeCompare(b.ingestedAt) || a.sourceId.localeCompare(b.sourceId)

export function createMemoryEvidenceStore(): EvidenceStore {
  const data = new Map<string, Map<string, EvidenceSourceRecord>>()
  const bucket = (projectId: string) => { let m = data.get(projectId); if (!m) { m = new Map(); data.set(projectId, m) } return m }
  const list = async (projectId: string) => [...bucket(projectId).values()].map((r) => structuredClone(r)).sort(byDate)
  return {
    backend: 'memory',
    list,
    async get(projectId, sourceId) { const r = bucket(projectId).get(sourceId); return r ? structuredClone(r) : null },
    async put(projectId, record) { checkCaps(await list(projectId), record); bucket(projectId).set(record.sourceId, structuredClone(record)) },
    async remove(projectId, sourceId) { bucket(projectId).delete(sourceId) },
    async clear(projectId) { data.delete(projectId) },
    async exportAll(projectId) { return exportJson(await list(projectId)) },
  }
}

type Row = { key: string; projectId: string; record: EvidenceSourceRecord }

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error) })
}

export function createIndexedDbEvidenceStore(databaseName = 'katedra-evidence'): EvidenceStore {
  let dbPromise: Promise<IDBDatabase> | null = null
  const db = () => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const open = indexedDB.open(databaseName, DB_VERSION)
        open.onupgradeneeded = () => { open.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('projectId', 'projectId') }
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
    }
    return dbPromise
  }
  const key = (projectId: string, sourceId: string) => `${projectId}\u0000${sourceId}`
  const list = async (projectId: string) => {
    const rows = await req<Row[]>((await db()).transaction(STORE).objectStore(STORE).index('projectId').getAll(projectId))
    return rows.map((r) => r.record).sort(byDate)
  }
  return {
    backend: 'indexeddb',
    list,
    async get(projectId, sourceId) {
      const row = await req<Row | undefined>((await db()).transaction(STORE).objectStore(STORE).get(key(projectId, sourceId)))
      return row?.record ?? null
    },
    async put(projectId, record) {
      checkCaps(await list(projectId), record)
      const tx = (await db()).transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ key: key(projectId, record.sourceId), projectId, record } satisfies Row)
      await done(tx)
    },
    async remove(projectId, sourceId) {
      const tx = (await db()).transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(key(projectId, sourceId))
      await done(tx)
    },
    async clear(projectId) {
      const tx = (await db()).transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const keys = await req<IDBValidKey[]>(store.index('projectId').getAllKeys(projectId))
      keys.forEach((k) => store.delete(k))
      await done(tx)
    },
    async exportAll(projectId) { return exportJson(await list(projectId)) },
  }
}

/** IndexedDB kad postoji, inace memorija (SSR, privatni nacin rada). */
export function createEvidenceStore(databaseName?: string): EvidenceStore {
  if (typeof indexedDB === 'undefined') return createMemoryEvidenceStore()
  return createIndexedDbEvidenceStore(databaseName)
}
