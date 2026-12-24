import { stableHash } from '../evidence/text'
import { canonicalJson } from './cloud-sync'
import type { ManuscriptSnapshotV1, ManuscriptV1 } from './types'
import { validateLocalManuscript } from './runtime-validation'
import { isMeaningfulChange, manuscriptFingerprint, manuscriptWordCount, type ManuscriptVersion } from './versions-history'

const DB_VERSION = 1
const MANUSCRIPTS = 'manuscripts'
const SNAPSHOTS = 'snapshots'
type SnapshotKind = 'auto' | 'copy' | 'manual'
/** Svaka vrsta ima svoju granicu: povremene verzije ne istiskuju kopije prije prihvata i sukoba, ni one koje je student sam spremio. */
const SNAPSHOT_LIMITS: Record<SnapshotKind, number> = { auto: 15, copy: 20, manual: 15 }
/** Kad je pohrana puna, prvo odlaze povremene verzije, zatim kopije, a zadnje one koje je student sam spremio. */
const EVICTION_ORDER: readonly SnapshotKind[] = ['auto', 'copy', 'manual']
/** Zadnje kopije mogu biti jedini trag verzije koja je upravo izgubila sukob, pa se ni tada ne brišu. */
const PROTECTED_COPIES = 3
export const CLOSED_TAB_COPY = 'Izmjene iz zatvorene kartice (u drugoj je bila novija verzija)'

/**
 * Ishod spremanja. Isti rad smije biti otvoren u dvije kartice, a pohrana je jedna: spremanje nikad ne prepisuje
 * verziju koju ova kartica nije vidjela.
 * - `saved`: spremljeno;
 * - `outdated`: druga kartica je spremila noviju verziju, a ova nema svojih izmjena (učitaj `stored`);
 * - `conflict`: i druga i ova kartica imaju izmjene (odlučuje student).
 */
export type ManuscriptSaveOutcome =
  | { status: 'saved'; /** Broj starih verzija uklonjenih jer najnoviji tekst inače ne bi stao. */ evicted?: number }
  | { status: 'outdated' | 'conflict'; stored: ManuscriptV1 }

/**
 * Revizija sadržaja: sve osim onoga što se mijenja samim gledanjem (otvorena sekcija, vremena izmjene). Kartice se
 * uspoređuju po sadržaju, pa vrijedi i za karticu sa starijom inačicom aplikacije koja ne zna za revizije. Oštećen zapis
 * također ima reviziju (cijeli sadržaj): usporedba ne smije pasti, jer se inače ne bi moglo ni učitati ni spremiti.
 */
export function manuscriptRevision(manuscript: ManuscriptV1): string {
  return canonicalJson({
    ...manuscript,
    activeSectionId: undefined,
    updatedAt: undefined,
    sections: Array.isArray(manuscript.sections) && manuscript.sections.every((section) => section && typeof section === 'object')
      ? [...manuscript.sections].sort((a, b) => a.order - b.order).map((section) => ({ ...section, updatedAt: undefined }))
      : manuscript.sections,
  })
}

/** `unchanged`: ista verzija već postoji; `skipped`: za povremenu verziju nema dovoljno promjena. */
export type SnapshotOutcome = 'saved' | 'unchanged' | 'skipped'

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
  /** Uklanjanje starih verzija nije pomoglo: ne ponavlja se pri svakom pokušaju, da puni disk ne pojede cijelu povijest. */
  const spent = new Set<string>()
  /** Zadnje spremanje rada koje još traje. */
  const saving = new Map<string, Promise<unknown>>()

  /**
   * Izvodi zapis, a kad je pohrana puna, uklanja najstarije verzije ovog rada i pokušava ponovno. Uklanja najviše onoliko
   * koliko bi trebalo da nova verzija stane; ako ni to ne pomogne, mjesto nije zauzela povijest i ona ostaje.
   */
  const withRoom = async <T>(manuscript: ManuscriptV1, scope: 'save' | SnapshotKind, attempt: () => Promise<T>): Promise<{ value: T; evicted: number }> => {
    const kinds = scope === 'auto' ? (['auto'] as const) : EVICTION_ORDER
    let evicted = 0
    let freed = 0
    for (;;) {
      try {
        const value = await attempt()
        spent.delete(scope)
        return { value, evicted }
      } catch (error) {
        if (storageIssue(error) !== 'full' || spent.has(scope)) throw error
        const removed = freed > 2 * JSON.stringify(manuscript).length ? 0 : await evictOldest(await database(), manuscript.projectId, kinds).catch(() => 0)
        if (!removed) { spent.add(scope); throw error }
        evicted += 1
        freed += removed
      }
    }
  }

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

  /** Jedan pokušaj spremanja (za `save`). */
  const write = async (manuscript: ManuscriptV1, options: { keepCopy?: string }): Promise<ManuscriptSaveOutcome> => {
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
            const stored = validateLocalManuscript(raw, projectId)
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
      // Tek prekid nosi razlog (puna pohrana): u onerror je transaction.error još prazan. Greška zahtjeva uvijek prekida.
      transaction.onabort = () => {
        if (before === undefined) known.delete(projectId)
        else known.set(projectId, before)
        reject(failure || transaction.error || new Error('IndexedDB transakcija nije uspjela.'))
      }
      transaction.oncomplete = () => {
        if (outcome.status === 'saved') {
          durable.set(projectId, mine)
          if (left) forgetLeft([leavingId(projectId)])
        }
        resolve(outcome)
      }
    })
  }

  return {
    async load(projectId: string): Promise<ManuscriptV1 | null> {
      const db = await database()
      const range = leavingRange(projectId)
      await adoptLeft(db, projectId).catch(() => undefined)
      if (await requestValue(db.transaction(SNAPSHOTS).objectStore(SNAPSHOTS).count(range))) await settleLeaving(db, projectId, range).catch(() => undefined)
      const value = await requestValue<ManuscriptV1 | undefined>(db.transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).get(projectId))
      if (!value) return null
      known.set(projectId, manuscriptRevision(value))
      durable.set(projectId, manuscriptRevision(value))
      return validateLocalManuscript(value, projectId)
    },

    /** Radovi spremljeni na ovom uređaju, najnoviji prvi (za odabir rada na /podijeli). */
    async list(): Promise<Array<{ projectId: string; title: string }>> {
      const all = await requestValue<ManuscriptV1[]>((await database()).transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).getAll())
      return all
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map((value) => ({ projectId: value.projectId, title: (typeof value.title === 'string' && value.title.trim()) || 'Rad bez naslova' }))
    },

    /**
     * Usporedba i zapis u istoj transakciji, pa dvije kartice ne mogu prepisati jedna drugu ni kad spremaju u istom
     * trenutku. Spremanja istog rada idu redom kojim su zatražena: ponovljeni upis nakon oslobađanja mjesta inače bi
     * prepisao noviji tekst, koji je u međuvremenu stao. `keepCopy`: kartica se zatvara i nema koga pitati, pa se njezina verzija u sukobu sprema kao kopija.
     */
    async save(manuscript: ManuscriptV1, options: { keepCopy?: string } = {}): Promise<ManuscriptSaveOutcome> {
      const run = () => withRoom(manuscript, 'save', () => write(manuscript, options))
      const before = saving.get(manuscript.projectId)
      const turn = before ? before.then(run, run) : run()
      saving.set(manuscript.projectId, turn)
      const { value, evicted } = await turn.finally(() => { if (saving.get(manuscript.projectId) === turn) saving.delete(manuscript.projectId) })
      return value.status === 'saved' && evicted ? { ...value, evicted } : value
    },

    /** Je li ova kartica u koraku s onim što je spremljeno na uređaju (bez zapisivanja). */
    async check(manuscript: ManuscriptV1): Promise<{ status: 'current' } | { status: 'outdated' | 'conflict'; stored: ManuscriptV1 }> {
      const projectId = manuscript.projectId
      const raw = await requestValue<ManuscriptV1 | undefined>((await database()).transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).get(projectId))
      if (!raw) return { status: 'current' }
      const theirs = manuscriptRevision(raw)
      const mine = manuscriptRevision(manuscript)
      if (theirs === mine || theirs === known.get(projectId)) return { status: 'current' }
      const stored = validateLocalManuscript(raw, projectId)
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
      const entry: ManuscriptSnapshotV1 = { ...snapshotOf(manuscript, CLOSED_TAB_COPY), id: leavingId(projectId), leaving: { base: base === undefined ? null : stableHash(base) } }
      left = true
      // Safari nakon zatvaranja ne dovrši ni ovaj jedan zapis u IndexedDB, a zamrznuta stranica s otvorenom transakcijom
      // zaključa bazu svakoj sljedećoj. Zato IndexedDB samo kad zapis ne stane drugamo.
      if (writeLeft(entry)) return
      const transaction = (await database()).transaction(SNAPSHOTS, 'readwrite')
      transaction.objectStore(SNAPSHOTS).put(entry)
      transaction.commit?.()
      await waitForTransaction(transaction)
    },

    /** Student je vidio `stored` i odlučio ga zamijeniti: sljedeće spremanje smije prepisati točno tu verziju. */
    acknowledge(stored: ManuscriptV1): void {
      known.set(stored.projectId, manuscriptRevision(stored))
      durable.set(stored.projectId, manuscriptRevision(stored))
    },

    /**
     * Nova verzija u povijesti. `auto`: povremena, samo uz dovoljno promjena; `manual`: spremio je student; bez oznake:
     * sigurnosna kopija prije zamjene teksta, koja se uvijek zapisuje. Vraća se tek kad je zapis potvrđen.
     */
    async snapshot(manuscript: ManuscriptV1, reason: string, options: { auto?: boolean; manual?: boolean } = {}): Promise<SnapshotOutcome> {
      const entry = snapshotOf(manuscript, reason, options)
      return (await withRoom(manuscript, snapshotKind(entry), async () => writeSnapshot(await database(), entry))).value
    },

    /**
     * Dodaje verzije iz stare povijesti ili iz preuzete datoteke. Ključ nosi id verzije, pa ponovljeni prijenos i dvije
     * kartice u istom trenutku ne stvaraju duplikate; ili su zapisane sve ili nijedna.
     */
    async addVersions(projectId: string, versions: readonly StoredVersion[], { imported = false } = {}): Promise<void> {
      const transaction = (await database()).transaction(SNAPSHOTS, 'readwrite', { durability: 'strict' })
      const store = transaction.objectStore(SNAPSHOTS)
      const failure: Failure = { error: null }
      const labels = new Set(versions.map((version) => version.label))
      const present = new Set<string>()
      const mark = (manuscript: ManuscriptV1, label: string) => { try { return `${manuscriptFingerprint(manuscript)}|${label}` } catch { return null } }
      eachSnapshot(store, projectId, transaction, failure, (entry) => {
        present.add(entry.id)
        const known = labels.has(entry.reason) ? mark(entry.manuscript, entry.reason) : null
        if (known) present.add(known)
      }, () => {
        for (const version of versions) {
          const id = `${projectId}:version:${version.id}`
          if (present.has(id) || present.has(mark(version.manuscript, version.label) ?? id)) continue
          store.put({
            id, projectId, reason: version.label, createdAt: String(version.manuscript.updatedAt ?? version.createdAt), savedAt: version.createdAt,
            ...(version.reason === 'auto' ? { auto: true } : version.reason === 'manual' ? { manual: true } : {}),
            ...(imported ? { imported: true } : {}),
            manuscript: version.manuscript,
          } satisfies ManuscriptSnapshotV1)
        }
      })
      await waitForTransaction(transaction, failure)
    },

    /** Zapis kakav jest, i kad se ne može otvoriti (za preuzimanje prije uklanjanja). */
    async raw(projectId: string): Promise<unknown> {
      return requestValue<unknown>((await database()).transaction(MANUSCRIPTS).objectStore(MANUSCRIPTS).get(projectId))
    },

    /** Broj verzija i kopija projekta, bez čitanja njihova sadržaja. */
    async countSnapshots(projectId: string): Promise<number> {
      return requestValue((await database()).transaction(SNAPSHOTS).objectStore(SNAPSHOTS).count(snapshotRange(projectId)))
    },

    /** Kopije projekta, najnovije spremljena prva. */
    async listSnapshots(projectId: string): Promise<ManuscriptSnapshotV1[]> {
      const db = await database()
      const all = await requestValue<ManuscriptSnapshotV1[]>(db.transaction(SNAPSHOTS).objectStore(SNAPSHOTS).getAll(snapshotRange(projectId)))
      return all.filter((snapshot) => snapshot.projectId === projectId).sort(newestFirst)
    },

    /** Briše rad i sve njegove kopije, i zapise zatvorenih kartica. Vraća ono što je obrisano (za slike uz rad). */
    async remove(projectId: string): Promise<ManuscriptV1[]> {
      const transaction = (await database()).transaction([MANUSCRIPTS, SNAPSHOTS], 'readwrite')
      const manuscripts = transaction.objectStore(MANUSCRIPTS)
      const snapshots = transaction.objectStore(SNAPSHOTS)
      const main = manuscripts.get(projectId) as IDBRequest<ManuscriptV1 | undefined>
      const copies = snapshots.getAll(snapshotRange(projectId)) as IDBRequest<ManuscriptSnapshotV1[]>
      copies.onsuccess = () => {
        manuscripts.delete(projectId)
        copies.result.forEach((entry) => snapshots.delete(entry.id))
      }
      await waitForTransaction(transaction)
      forgetLeft(leftKeys(projectId))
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

/**
 * Otvara rad pri pokretanju, ali ne čeka dulje od `waitMs`. Učitavanje koje kasni ne smije pohrani s kojom kartica
 * nastavlja reći da je tekst viđen: prazan rad bi ga tada prepisao bez pitanja. Zato se nastavlja s novom pohranom, za
 * koju je zatečeni tekst nepoznat (spremanje postaje sukob), a zakašnjeli tekst stiže kroz `late`.
 */
export async function openStoredManuscript(projectId: string, waitMs: number, create: () => ManuscriptStore = createManuscriptStore): Promise<{
  store: ManuscriptStore; manuscript: ManuscriptV1 | null; failed: boolean; late: Promise<ManuscriptV1 | null> | null
}> {
  const store = create()
  const loading = store.load(projectId)
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), waitMs) })
  try {
    const manuscript = await Promise.race([loading, deadline])
    if (manuscript !== 'late') return { store, manuscript, failed: false, late: null }
    return { store: create(), manuscript: null, failed: true, late: loading.catch(() => null).finally(() => store.close()) }
  } catch {
    return { store, manuscript: null, failed: true, late: null }
  } finally { clearTimeout(timer) }
}

/** Verzija iz stare povijesti (localStorage) ili iz preuzete datoteke. */
export type StoredVersion = Pick<ManuscriptVersion, 'id' | 'createdAt' | 'reason' | 'label' | 'manuscript'>

type SnapshotStamp = Pick<ManuscriptSnapshotV1, 'createdAt' | 'savedAt'>
type SnapshotMeta = SnapshotStamp & { id: string; kind: SnapshotKind }
type Failure = { error: unknown }

const snapshotRange = (projectId: string) => IDBKeyRange.bound(`${projectId}:`, `${projectId}:\uffff`)
const snapshotKind = (entry: Pick<ManuscriptSnapshotV1, 'auto' | 'manual'>): SnapshotKind => entry.auto ? 'auto' : entry.manual ? 'manual' : 'copy'
const savedTime = (entry: SnapshotStamp) => entry.savedAt ?? entry.createdAt
const newestFirst = (a: SnapshotStamp, b: SnapshotStamp) => savedTime(b).localeCompare(savedTime(a)) || b.createdAt.localeCompare(a.createdAt)

/**
 * Obilazi kopije projekta jednu po jednu (velik rad ne stoji cijeli u memoriji više puta), zatim zove `done` u istoj
 * transakciji. Greška u obradi prekida transakciju i postaje razlog neuspjeha.
 */
function eachSnapshot(store: IDBObjectStore, projectId: string, transaction: IDBTransaction, failure: Failure, visit: (entry: ManuscriptSnapshotV1) => void, done: () => void): void {
  const request = store.openCursor(snapshotRange(projectId))
  request.onsuccess = () => {
    try {
      const cursor = request.result
      if (!cursor) { done(); return }
      const entry = cursor.value as ManuscriptSnapshotV1
      if (entry.projectId === projectId) visit(entry)
      cursor.continue()
    } catch (error) {
      failure.error = error
      transaction.abort()
    }
  }
}

function sameContent(a: ManuscriptV1, b: ManuscriptV1): boolean {
  try { return manuscriptRevision(a) === manuscriptRevision(b) } catch { return false }
}

/** Povremena verzija ima smisla tek kad se tekst dovoljno razlikuje od zadnje spremljene. */
function worthKeeping(latest: ManuscriptSnapshotV1 | null, manuscript: ManuscriptV1): boolean {
  if (!latest) return manuscriptWordCount(manuscript) > 0
  if (sameContent(latest.manuscript, manuscript)) return false
  const previous = latest.auto ? validateLocalManuscript(latest.manuscript, manuscript.projectId) : null
  return !previous || isMeaningfulChange({ fingerprint: '', createdAt: savedTime(latest), sectionCount: previous.sections.length, wordCount: manuscriptWordCount(previous) }, manuscript)
}

/** Usporedba, zapis i granica vrste u istoj transakciji, pa dvije kartice ne spremaju istu verziju dvaput. */
async function writeSnapshot(db: IDBDatabase, entry: ManuscriptSnapshotV1): Promise<SnapshotOutcome> {
  const kind = snapshotKind(entry)
  const transaction = db.transaction(SNAPSHOTS, 'readwrite', { durability: kind === 'auto' ? 'default' : 'strict' })
  const store = transaction.objectStore(SNAPSHOTS)
  const failure: Failure = { error: null }
  const same: SnapshotMeta[] = []
  const last: { entry: ManuscriptSnapshotV1 | null } = { entry: null }
  let outcome: SnapshotOutcome = 'saved'
  eachSnapshot(store, entry.projectId, transaction, failure, (value) => {
    if (value.leaving) return
    const own = snapshotKind(value) === kind
    if (own && !value.imported) same.push({ id: value.id, kind, createdAt: value.createdAt, savedAt: value.savedAt })
    if ((kind === 'auto' || (kind === 'manual' && own)) && (!last.entry || newestFirst(value, last.entry) < 0)) last.entry = value
  }, () => {
    if (kind === 'manual' && last.entry && sameContent(last.entry.manuscript, entry.manuscript)) { outcome = 'unchanged'; return }
    if (kind === 'auto' && !worthKeeping(last.entry, entry.manuscript)) { outcome = 'skipped'; return }
    store.put(entry)
    same.sort(newestFirst).slice(SNAPSHOT_LIMITS[kind] - 1).forEach((old) => store.delete(old.id))
  })
  await waitForTransaction(transaction, failure)
  return outcome
}

/** Briše jednu najstariju verziju zadanih vrsta i vraća njezinu veličinu; 0 kad nema što ukloniti. */
async function evictOldest(db: IDBDatabase, projectId: string, kinds: readonly SnapshotKind[]): Promise<number> {
  const transaction = db.transaction(SNAPSHOTS, 'readwrite')
  const store = transaction.objectStore(SNAPSHOTS)
  const failure: Failure = { error: null }
  const all: SnapshotMeta[] = []
  let size = 0
  eachSnapshot(store, projectId, transaction, failure, (entry) => {
    if (!entry.leaving) all.push({ id: entry.id, kind: snapshotKind(entry), createdAt: entry.createdAt, savedAt: entry.savedAt })
  }, () => {
    all.sort(newestFirst)
    const kept = new Set(all.filter((entry) => entry.kind === 'copy').slice(0, PROTECTED_COPIES).map((entry) => entry.id))
    const oldest = kinds.map((kind) => all.filter((entry) => entry.kind === kind && !kept.has(entry.id)).at(-1)).find((entry) => entry !== undefined)
    if (!oldest) return
    const read = store.get(oldest.id) as IDBRequest<ManuscriptSnapshotV1>
    read.onsuccess = () => { size = JSON.stringify(read.result).length; store.delete(oldest.id) }
  })
  await waitForTransaction(transaction, failure)
  return size
}

const leavingPrefix = (projectId: string) => `${projectId}:leaving:`
const leavingRange = (projectId: string) => IDBKeyRange.bound(leavingPrefix(projectId), `${leavingPrefix(projectId)}\uffff`)

const LEFT_PREFIX = 'katedra_leaving_v1:'
const leftStorage = () => { try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null } }

/** Zapis zatvorene kartice koji je na disku prije nego što stranica nestane; `false` kad ne stane ili pohrane nema. */
function writeLeft(entry: ManuscriptSnapshotV1): boolean {
  const storage = leftStorage()
  if (!storage) return false
  try { storage.setItem(`${LEFT_PREFIX}${entry.id}`, JSON.stringify(entry)); return true } catch { return false }
}

function forgetLeft(ids: readonly string[]): void {
  try { ids.forEach((id) => leftStorage()?.removeItem(`${LEFT_PREFIX}${id}`)) } catch { /* nedostupna pohrana */ }
}

function leftKeys(projectId: string): string[] {
  try { return Object.keys(leftStorage() ?? {}).filter((key) => key.startsWith(`${LEFT_PREFIX}${leavingPrefix(projectId)}`)).map((key) => key.slice(LEFT_PREFIX.length)) } catch { return [] }
}

/** Zapise iz `localStorage` prebacuje među zapise zatvorenih kartica; izvor briše tek kad je prijenos potvrđen. */
async function adoptLeft(db: IDBDatabase, projectId: string): Promise<void> {
  const ids = leftKeys(projectId)
  if (!ids.length) return
  const transaction = db.transaction(SNAPSHOTS, 'readwrite')
  for (const id of ids) {
    try {
      const entry = JSON.parse(leftStorage()?.getItem(`${LEFT_PREFIX}${id}`) ?? 'null') as ManuscriptSnapshotV1 | null
      if (entry?.id === id && entry.projectId === projectId && entry.leaving && entry.manuscript) transaction.objectStore(SNAPSHOTS).put(entry)
    } catch { /* oštećen zapis: nema što prenijeti */ }
  }
  await waitForTransaction(transaction)
  forgetLeft(ids)
}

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
      if ((leaving?.base ?? null) === (current === null ? null : stableHash(current)) && validateLocalManuscript(entry.manuscript, projectId)) {
        manuscripts.put(entry.manuscript)
        current = revision
      } else snapshots.put({ ...entry, id: `${projectId}:${entry.createdAt}:${Math.random().toString(36).slice(2)}` })
    }
  }
  return waitForTransaction(transaction)
}

function snapshotOf(manuscript: ManuscriptV1, reason: string, { auto = false, manual = false } = {}): ManuscriptSnapshotV1 {
  return {
    id: `${manuscript.projectId}:${manuscript.updatedAt}:${Math.random().toString(36).slice(2)}`,
    projectId: manuscript.projectId,
    reason,
    createdAt: String(manuscript.updatedAt ?? ''),
    savedAt: new Date().toISOString(),
    ...(auto ? { auto: true } : manual ? { manual: true } : {}),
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

function waitForTransaction(transaction: IDBTransaction, failure: Failure = { error: null }): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    // Ne u onerror: ondje je transaction.error još prazan, pa se puna pohrana ne bi prepoznala.
    transaction.onabort = () => reject(failure.error || transaction.error || new Error('IndexedDB transakcija je prekinuta.'))
  })
}
