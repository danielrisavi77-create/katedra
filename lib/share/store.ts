import { createShareRules, SHARE_MAX_BYTES } from './rules.js'

export const SHARE_RULES = createShareRules(SHARE_MAX_BYTES)

export type SharedItem = { id: string; createdAt: number; confirmedProjectId?: string; owner?: string } & (
  | { kind: 'file'; name: string; type: string; size: number; bytes: ArrayBuffer }
  | { kind: 'link'; url: string; title: string }
)

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, set: (value: T) => void) => void): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(SHARE_RULES.db, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(SHARE_RULES.items, { keyPath: 'id' }) }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(SHARE_RULES.items, mode)
      let result = undefined as T
      run(tx.objectStore(SHARE_RULES.items), (value) => { result = value })
      tx.oncomplete = () => resolve(result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

/**
 * Najnoviji prvi; stariji od 24 sata se brišu. Stavka se veže uz prijavljeni račun koji je prvi vidi (service worker ne zna
 * tko dijeli), pa je drugi račun ili gost na istom uređaju više ne vide.
 */
export function listShared(viewer: string | null = null, now = Date.now()): Promise<SharedItem[]> {
  return withStore<SharedItem[]>('readwrite', (store, set) => {
    const all = store.getAll()
    all.onsuccess = () => {
      const items = all.result as SharedItem[]
      const fresh = items.filter((item) => now - item.createdAt < SHARE_RULES.maxAgeMs)
      items.filter((item) => !fresh.includes(item)).forEach((item) => store.delete(item.id))
      const mine = fresh.filter((item) => !item.owner || item.owner === viewer)
      if (viewer) mine.filter((item) => !item.owner).forEach((item) => { item.owner = viewer; store.put(item) })
      set(mine.sort((a, b) => b.createdAt - a.createdAt))
    }
  })
}

export async function putShared(item: SharedItem): Promise<void> {
  await withStore('readwrite', (store) => { store.put(item) })
}

export async function removeShared(id: string): Promise<void> {
  await withStore('readwrite', (store) => { store.delete(id) })
}

/** Preuzima potvrđene poveznice jednog rada i briše ih u istoj transakciji, pa se nijedna ne doda dvaput. */
export function claimConfirmedLinks(projectId: string): Promise<Extract<SharedItem, { kind: 'link' }>[]> {
  return withStore('readwrite', (store, set) => {
    const all = store.getAll()
    all.onsuccess = () => {
      const mine = (all.result as SharedItem[]).filter((item) => item.kind === 'link' && item.confirmedProjectId === projectId)
      mine.forEach((item) => store.delete(item.id))
      set(mine as Extract<SharedItem, { kind: 'link' }>[])
    }
  })
}

/** Uklanja sve stavke jednog računa (odjava uz uklanjanje s uređaja). */
export function removeSharedOf(owner: string): Promise<void> {
  return withStore('readwrite', (store) => {
    const all = store.getAll()
    all.onsuccess = () => (all.result as SharedItem[]).filter((item) => item.owner === owner).forEach((item) => store.delete(item.id))
  })
}
