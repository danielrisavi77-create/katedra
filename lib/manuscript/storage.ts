import { stableHash } from '../evidence/text'
import { canonicalJson } from './cloud-sync'
import type { ManuscriptSnapshotV1, ManuscriptV1 } from './types'
import { validateStoredManuscript } from './runtime-validation'

const DB_VERSION = 1
const MANUSCRIPTS = 'manuscripts'
const SNAPSHOTS = 'snapshots'
const SNAPSHOT_LIMIT = 20
/** Povremene kopije velikih radova broje se zasebno, da ne istisnu kopije prije prihvata, uvoza i sukoba. */
const AUTO_SNAPSHOT_LIMIT = 8
const AUTO_SNAPSHOT_INTERVAL_MS = 2 * 60 * 1000
export const CLOSED_TAB_COPY = 'Izmjene iz zatvorene kartice (u drugoj je bila novija verzija)'

/**
 * Ishod spremanja. Isti rad smije biti otvoren u dvije kartice, a pohrana je jedna: spremanje nikad ne prepisuje
 * verziju koju ova kartica nije vidjela.
 * - `saved`: spremljeno;
 * - `outdated`: druga kartica je spremila noviju verziju, a ova nema svojih izmjena (učitaj `stored`);
 * - `conflict`: i druga i ova kartica imaju izmjene (odlučuje student).
 */
export type ManuscriptSaveOutcome =
  | { status: 'saved' }
  | { status: 'outdated' | 'conflict'; stored: ManuscriptV1 }

/**
 * Revizija sadržaja: sve osim onoga što se mijenja samim gledanjem (otvorena sekcija, vremena izmjene). Kartice se
 * uspoređuju po sadržaju, pa vrijedi i za karticu sa starijom inačicom aplikacije koja ne zna za revizije.
 */
export function manuscriptRevision(manuscript: ManuscriptV1): string {
  return canonicalJson({
    ...manuscript,
    activeSectionId: undefined,
    updatedAt: undefined,
    sections: Array.isArray(manuscript.sections)
      ? [...manuscript.sections].sort((a, b) => a.order - b.order).map((section) => ({ ...section, updatedAt: undefined }))
      : manuscript.sections,
  })
}

export type StorageIssue = 'full' | 'unavailable' | 'failed'

/** Razlog neuspjelog spremanja koji student može razumjeti i na njega reagirati. */
export function storageIssue(error: unknown): StorageIssue {
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : ''
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return 'full'
  if (typeof indexedDB === 'undefined' || ['InvalidStateError', 'SecurityError', 'NotAllowedError', 'ReferenceError'].includes(name)) return 'unavailable'
  return 'failed'
}

export function createManuscriptStore({ databaseName = 'katedra-manuscripts' } = {}) {
  let databasePromise: Promise<IDBDatabase> | null = null
  /** Zadnja revizija koju je ova kartica učitala ili spremila, po projektu. */
  const known = new Map<string, string>()
  /** Revizija koja je potvrđeno na disku: spremanje u tijeku nije dovoljno, jer ga zatvaranje stranice prekida. */
  const durable = new Map<string, string>()
  const instance = Math.random().toString(36).slice(2)
  const leavingId = (projectId: string) => `${leavingPrefix(projectId)}${instance}`
  let left = false

  const database = () => {
    if (!databasePromise) {
      const opening = openDatabase(databaseName)
      databasePromise = opening
      const forget = () => { if (databasePromise === opening) databasePromise = null }
      // Neuspjelo otvaranje i baza koju je preglednik zatvorio ne smiju zauvijek ugasiti spremanje.
      opening.then((db) => { db.onclose = forget; db.onversionchange = () => { db.close(); forget() } }, forget)
    }
    return databasePromise
  }

  return {
    async load(projectId: string): Promise<ManuscriptV1 | null> {
      const db = await database()
      const range = leavingRange(projectId)
      if (await requestValue(db.transaction(SNAPSHOTS).objectStore(SNAPSHOTS).count(range))) await settleLeaving(db, projectId, range).catch(() => undefined)
      const value = await requestValue<ManuscriptV1 | undefined>(db.transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).get(projectId))
      if (!value) return null
      known.set(projectId, manuscriptRevision(value))
      durable.set(projectId, manuscriptRevision(value))
      return validateStoredManuscript(value, projectId)
    },

    /** Radovi spremljeni na ovom uređaju, najnoviji prvi (za odabir rada na /podijeli). */
    async list(): Promise<Array<{ projectId: string; title: string }>> {
      const all = await requestValue<ManuscriptV1[]>((await database()).transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).getAll())
      return all
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map((value) => ({ projectId: value.projectId, title: value.title?.trim() || 'Rad bez naslova' }))
    },

    /**
     * Usporedba i zapis u istoj transakciji, pa dvije kartice ne mogu prepisati jedna drugu ni kad spremaju u istom
     * trenutku. `keepCopy`: kartica se zatvara i nema koga pitati, pa se njezina verzija u sukobu sprema kao kopija.
     */
    async save(manuscript: ManuscriptV1, options: { keepCopy?: string } = {}): Promise<ManuscriptSaveOutcome> {
      const db = await database()
      const projectId = manuscript.projectId
      const mine = manuscriptRevision(manuscript)
      const before = known.get(projectId)
      return new Promise((resolve, reject) => {
        const transaction = db.transaction([MANUSCRIPTS, SNAPSHOTS], 'readwrite')
        const manuscripts = transaction.objectStore(MANUSCRIPTS)
        const snapshots = transaction.objectStore(SNAPSHOTS)
        let outcome: ManuscriptSaveOutcome = { status: 'saved' }
        let failure: unknown = null
        const request = manuscripts.get(projectId) as IDBRequest<ManuscriptV1 | undefined>
        request.onsuccess = () => {
          try {
            const raw = request.result
            const theirs = raw ? manuscriptRevision(raw) : null
            if (raw && theirs !== mine) {
              const stored = validateStoredManuscript(raw, projectId)
              if (!stored) {
                // Zapis koji se ne može otvoriti ne nestaje kad se spremi novi: ostaje kao kopija za preuzimanje.
                snapshots.put(snapshotOf(raw, 'Zapis koji se nije mogao otvoriti'))
              } else if (theirs !== known.get(projectId)) {
                outcome = { status: known.get(projectId) === mine ? 'outdated' : 'conflict', stored }
                if (outcome.status === 'conflict' && options.keepCopy) snapshots.put(snapshotOf(manuscript, options.keepCopy))
                return
              }
            }
            manuscripts.put(manuscript)
            known.set(projectId, mine)
            if (left) snapshots.delete(leavingId(projectId))
          } catch (error) {
            failure = error
            transaction.abort()
          }
        }
        const fail = () => {
          if (before === undefined) known.delete(projectId)
          else known.set(projectId, before)
          reject(failure || transaction.error || new Error('IndexedDB transakcija nije uspjela.'))
        }
        transaction.oncomplete = () => { if (outcome.status === 'saved') durable.set(projectId, mine); resolve(outcome) }
        transaction.onerror = fail
        transaction.onabort = fail
      })
    },

    /** Je li ova kartica u koraku s onim što je spremljeno na uređaju (bez zapisivanja). */
    async check(manuscript: ManuscriptV1): Promise<{ status: 'current' } | { status: 'outdated' | 'conflict'; stored: ManuscriptV1 }> {
      const projectId = manuscript.projectId
      const raw = await requestValue<ManuscriptV1 | undefined>((await database()).transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).get(projectId))
      if (!raw) return { status: 'current' }
      const theirs = manuscriptRevision(raw)
      const mine = manuscriptRevision(manuscript)
      if (theirs === mine || theirs === known.get(projectId)) return { status: 'current' }
      const stored = validateStoredManuscript(raw, projectId)
      if (!stored) return { status: 'current' }
      return { status: known.get(projectId) === mine ? 'outdated' : 'conflict', stored }
    },

    /**
     * Stranica se zatvara ili osvježava. Usporedba i zapis (`save`) trebaju dva koraka, a nakon zatvaranja drugi se više ne
     * izvede, pa bi nestalo ono što je napisano od zadnjeg spremanja. Ovdje je sve u jednom zapisu koji se odmah
     * potvrđuje; sljedeće učitavanje ga nastavlja ili, ako je druga kartica u međuvremenu pisala, čuva kao kopiju.
     */
    async leave(manuscript: ManuscriptV1): Promise<void> {
      const projectId = manuscript.projectId
      const base = durable.get(projectId)
      if (base === manuscriptRevision(manuscript)) return
      const transaction = (await database()).transaction(SNAPSHOTS, 'readwrite')
      left = true
      transaction.objectStore(SNAPSHOTS).put({ ...snapshotOf(manuscript, CLOSED_TAB_COPY), id: leavingId(projectId), leaving: { base: base === undefined ? null : stableHash(base) } } satisfies ManuscriptSnapshotV1)
      transaction.commit?.()
      await waitForTransaction(transaction)
    },

    /** Student je vidio `stored` i odlučio ga zamijeniti: sljedeće spremanje smije prepisati točno tu verziju. */
    acknowledge(stored: ManuscriptV1): void {
      known.set(stored.projectId, manuscriptRevision(stored))
      durable.set(stored.projectId, manuscriptRevision(stored))
    },

    async snapshot(manuscript: ManuscriptV1, reason: string, options: { auto?: boolean } = {}): Promise<void> {
      const db = await database()
      const snapshot = snapshotOf(manuscript, reason, options.auto)
      if (options.auto) {
        const latest = (await this.listSnapshots(manuscript.projectId))[0]
        if (latest && (manuscriptRevision(latest.manuscript) === manuscriptRevision(manuscript)
          || (latest.auto && Date.now() - Date.parse(latest.savedAt ?? latest.createdAt) < AUTO_SNAPSHOT_INTERVAL_MS))) return
      }
      await transactionDone(db.transaction(SNAPSHOTS, 'readwrite'), (store) => store.put(snapshot))
      const all = await this.listSnapshots(manuscript.projectId)
      const stale = [
        ...all.filter((entry) => !entry.auto).slice(SNAPSHOT_LIMIT),
        ...all.filter((entry) => entry.auto).slice(AUTO_SNAPSHOT_LIMIT),
      ].filter((entry) => entry.id !== snapshot.id)
      if (stale.length) await transactionDone(db.transaction(SNAPSHOTS, 'readwrite'), (store) => stale.forEach((entry) => store.delete(entry.id)))
    },

    /** Kopije projekta, najnovije spremljena prva. */
    async listSnapshots(projectId: string): Promise<ManuscriptSnapshotV1[]> {
      const db = await database()
      const range = IDBKeyRange.bound(`${projectId}:`, `${projectId}:\uffff`)
      const all = await requestValue<ManuscriptSnapshotV1[]>(db.transaction(SNAPSHOTS).objectStore(SNAPSHOTS).getAll(range))
      const time = (entry: ManuscriptSnapshotV1) => entry.savedAt ?? entry.createdAt
      return all
        .filter((snapshot) => snapshot.projectId === projectId)
        .sort((a, b) => time(b).localeCompare(time(a)) || b.createdAt.localeCompare(a.createdAt))
    },

    /** Briše rad i sve njegove kopije, i zapise zatvorenih kartica. Vraća ono što je obrisano (za slike uz rad). */
    async remove(projectId: string): Promise<ManuscriptV1[]> {
      const transaction = (await database()).transaction([MANUSCRIPTS, SNAPSHOTS], 'readwrite')
      const manuscripts = transaction.objectStore(MANUSCRIPTS)
      const snapshots = transaction.objectStore(SNAPSHOTS)
      const main = manuscripts.get(projectId) as IDBRequest<ManuscriptV1 | undefined>
      const copies = snapshots.getAll(IDBKeyRange.bound(`${projectId}:`, `${projectId}:\uffff`)) as IDBRequest<ManuscriptSnapshotV1[]>
      copies.onsuccess = () => {
        manuscripts.delete(projectId)
        copies.result.forEach((entry) => snapshots.delete(entry.id))
      }
      await waitForTransaction(transaction)
      known.delete(projectId)
      durable.delete(projectId)
      return [...(main.result ? [main.result] : []), ...copies.result.map((entry) => entry.manuscript)]
    },

    close(): void {
      if (databasePromise) void databasePromise.then((db) => db.close(), () => undefined)
      databasePromise = null
    },
  }
}

export type ManuscriptStore = ReturnType<typeof createManuscriptStore>

const leavingPrefix = (projectId: string) => `${projectId}:leaving:`
const leavingRange = (projectId: string) => IDBKeyRange.bound(leavingPrefix(projectId), `${leavingPrefix(projectId)}\uffff`)

/** Zapisi zatvorenih kartica: nastavak spremljene verzije postaje rad, sve ostalo ostaje kao obična kopija. */
function settleLeaving(db: IDBDatabase, projectId: string, range: IDBKeyRange): Promise<void> {
  const transaction = db.transaction([MANUSCRIPTS, SNAPSHOTS], 'readwrite')
  const manuscripts = transaction.objectStore(MANUSCRIPTS)
  const snapshots = transaction.objectStore(SNAPSHOTS)
  const main = manuscripts.get(projectId) as IDBRequest<ManuscriptV1 | undefined>
  const left = snapshots.getAll(range) as IDBRequest<ManuscriptSnapshotV1[]>
  left.onsuccess = () => {
    let current = main.result ? manuscriptRevision(main.result) : null
    for (const { leaving, ...entry } of [...left.result].sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)))) {
      const revision = manuscriptRevision(entry.manuscript)
      snapshots.delete(entry.id)
      if (revision === current) continue
      if ((leaving?.base ?? null) === (current === null ? null : stableHash(current)) && validateStoredManuscript(entry.manuscript, projectId)) {
        manuscripts.put(entry.manuscript)
        current = revision
      } else snapshots.put({ ...entry, id: `${projectId}:${entry.createdAt}:${Math.random().toString(36).slice(2)}` })
    }
  }
  return waitForTransaction(transaction)
}

function snapshotOf(manuscript: ManuscriptV1, reason: string, auto = false): ManuscriptSnapshotV1 {
  return {
    id: `${manuscript.projectId}:${manuscript.updatedAt}:${Math.random().toString(36).slice(2)}`,
    projectId: manuscript.projectId,
    reason,
    createdAt: String(manuscript.updatedAt ?? ''),
    savedAt: new Date().toISOString(),
    ...(auto ? { auto: true } : {}),
    manuscript: structuredClone(manuscript),
  }
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(MANUSCRIPTS)) db.createObjectStore(MANUSCRIPTS, { keyPath: 'projectId' })
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB se ne može otvoriti.'))
  })
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB operacija nije uspjela.'))
  })
}

function transactionDone(transaction: IDBTransaction, action: (store: IDBObjectStore) => void): Promise<void> {
  action(transaction.objectStore(transaction.objectStoreNames[0]))
  return waitForTransaction(transaction)
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transakcija nije uspjela.'))
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transakcija je prekinuta.'))
  })
}
