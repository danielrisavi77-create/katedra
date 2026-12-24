import { getBrowserStorage } from './browser-storage'
import { validateLocalManuscript } from './runtime-validation'
import { mergeVersions, snapshotVersions } from './snapshot-versions'
import { createManuscriptStore, storageIssue, type ManuscriptStore, type StorageIssue, type StoredVersion } from './storage'
import type { ManuscriptSnapshotV1, ManuscriptV1 } from './types'
import { readVersionHistory, recordManuscriptVersion, versionHistoryKey, type ManuscriptVersion, type StorageLike, type VersionHistoryStatus } from './versions-history'

/**
 * Povijest verzija na ovom uređaju: IndexedDB, bez granice veličine rukopisa. Kad IndexedDB ne radi (privatni prozor,
 * puna pohrana), verzija ide u staru povijest u localStorageu, s njezinim granicama; čim baza proradi, prenosi se.
 * Zapisi su u istoj bazi kao kopije rada, pa ih odjava i brisanje rada uklanjaju zajedno s njim (`store.remove`).
 */
type Store = Pick<ManuscriptStore, 'snapshot' | 'addVersions' | 'listSnapshots'>
export interface VersionPlaces { store: Store; storage: StorageLike | null }

let shared: ManuscriptStore | null = null
const browserPlaces = (): VersionPlaces => ({ store: shared ??= createManuscriptStore(), storage: getBrowserStorage() })

/** Baza koja se ne odaziva ne smije zaustaviti ono što verziju čeka (prihvat poglavlja, vraćanje, izmjene). */
const DATABASE_WAIT_MS = 8_000
function inTime<T>(job: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('IndexedDB se ne odaziva.')), DATABASE_WAIT_MS) })
  return Promise.race([job, late]).finally(() => clearTimeout(timer))
}

/** `copy`: sigurnosna kopija prije zamjene teksta. */
export type VersionKind = 'auto' | 'manual' | 'copy'
export type VersionSave = 'saved' | 'unchanged' | 'skipped' | StorageIssue

const DEFAULT_LABEL: Record<VersionKind, string> = { auto: 'Automatska verzija', manual: 'Ručno spremljena verzija', copy: 'Sigurnosna kopija' }

/** Tekst je potvrđeno zapisan kao verzija; samo tada se smije tiho zamijeniti. */
export const isVersionSafe = (result: VersionSave): boolean => result === 'saved' || result === 'unchanged'

export async function saveVersion(manuscript: ManuscriptV1, { kind, label = DEFAULT_LABEL[kind] }: { kind: VersionKind; label?: string }, { store, storage }: VersionPlaces = browserPlaces()): Promise<VersionSave> {
  try {
    return await inTime(store.snapshot(manuscript, label, { auto: kind === 'auto', manual: kind === 'manual' }))
  } catch (error) {
    const kept = recordManuscriptVersion(storage, manuscript, { reason: kind === 'copy' ? 'before_restore' : kind, label })
    return kept === 'too_large' || kept === 'unavailable' ? storageIssue(error) : kept
  }
}

/**
 * Trenutni tekst prije zamjene (vraćanje verzije, backup). Vraća točno onaj tekst koji je zapisan, i samo dok je on još
 * trenutni: što je dopisano tijekom zapisa, zapisuje se u novom krugu. `unsaved` odlučuje kad zapis ne uspije.
 */
export async function secureCurrentText({ current, archive, unsaved }: {
  current: () => ManuscriptV1 | null
  archive: (value: ManuscriptV1) => Promise<boolean>
  unsaved: (value: ManuscriptV1) => boolean
}): Promise<{ status: 'secured'; value: ManuscriptV1 } | { status: 'stopped' | 'changing' }> {
  for (let round = 0; round < 5; round += 1) {
    const value = current()
    if (!value || (!(await archive(value)) && !unsaved(value))) return { status: 'stopped' }
    if (current() === value) return { status: 'secured', value }
  }
  return { status: 'changing' }
}

export interface VersionList { status: VersionHistoryStatus; versions: ManuscriptVersion[]; damaged: ManuscriptSnapshotV1[] }

/** Sve verzije projekta, najstarija prva. Usput dovršava prijenos iz stare povijesti; što se ne prenese, i dalje se vidi. */
export async function loadVersions(projectId: string, places: VersionPlaces = browserPlaces()): Promise<VersionList> {
  const { store, storage } = places
  try {
    await inTime(moveLocalVersions(projectId, places)).catch(() => undefined)
    const { versions, damaged } = snapshotVersions(await inTime(store.listSnapshots(projectId)), projectId)
    return { status: 'available', versions: mergeVersions(versions, readVersionHistory(storage, projectId).versions), damaged }
  } catch (error) {
    const local = readVersionHistory(storage, projectId)
    // Baza postoji, ali se ne može pročitati: prazan popis ne smije izgledati kao da verzija nema.
    return { status: storageIssue(error) === 'unavailable' ? local.status : 'unavailable', versions: local.versions, damaged: [] }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Verzije iz zapisa; null kad zapis nije povijest ovog rada. Oštećena verzija se ne odbacuje: ostaje za preuzimanje. */
function versionsIn(raw: string, projectId: string): StoredVersion[] | null {
  let body: unknown
  try { body = JSON.parse(raw) } catch { return null }
  if (!isRecord(body) || body.schemaVersion !== 1 || body.projectId !== projectId || !Array.isArray(body.versions)) return null
  return (body.versions as unknown[]).flatMap((value, index) => {
    if (!isRecord(value) || !isRecord(value.manuscript)) return []
    const createdAt = typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)) ? value.createdAt : new Date(0).toISOString()
    return [{
      id: typeof value.id === 'string' && value.id ? value.id : `bez-oznake-${index}-${createdAt}`,
      createdAt,
      reason: value.reason === 'auto' || value.reason === 'manual' ? value.reason : 'copy',
      label: typeof value.label === 'string' && value.label ? value.label.slice(0, 200) : DEFAULT_LABEL.copy,
      manuscript: value.manuscript as unknown as ManuscriptV1,
    }]
  })
}

/**
 * Prijenos povijesti iz localStoragea. Stari zapis briše se tek nakon potvrđenog upisa i samo ako je još isti: što je
 * druga kartica u međuvremenu dopisala, prenosi se u sljedećem krugu. Prekid ostavlja stari zapis, a ponavljanje ne
 * stvara duplikate (ključ verzije je njezin id).
 */
export async function moveLocalVersions(projectId: string, { store, storage }: VersionPlaces = browserPlaces()): Promise<void> {
  if (!storage) return
  const key = versionHistoryKey(projectId)
  for (let round = 0; round < 3; round += 1) {
    const raw = storage.getItem(key)
    const versions = raw === null ? null : versionsIn(raw, projectId)
    if (!versions) return
    await store.addVersions(projectId, versions)
    if (storage.getItem(key) === raw) { storage.removeItem(key); return }
  }
}

// ---------- datoteka s verzijama ----------

/** Sve verzije rada za preuzimanje (odjava s uklanjanjem); isti oblik čita `importVersions`. Null kad verzija nema. */
export async function versionsFile(projectId: string, places: VersionPlaces = browserPlaces()): Promise<string | null> {
  const { status, versions, damaged } = await loadVersions(projectId, places)
  if (status !== 'available') throw new Error('Povijest verzija nije moguće pročitati.')
  const all = [
    ...versions.map(({ id, createdAt, reason, label, manuscript }) => ({ id, createdAt, reason, label, manuscript })),
    ...damaged.map((entry) => ({ id: entry.id, createdAt: entry.savedAt ?? entry.createdAt, reason: 'copy', label: entry.reason, manuscript: entry.manuscript })),
  ]
  return all.length ? JSON.stringify({ schemaVersion: 1, projectId, versions: all }) : null
}

/** Vraća preuzete verzije u povijest, bez diranja trenutnog teksta. Null kad datoteka nije povijest ovog rada. */
export async function importVersions(raw: string, projectId: string, { store }: VersionPlaces = browserPlaces()): Promise<number | null> {
  const versions = versionsIn(raw, projectId)?.filter((version) => validateLocalManuscript(version.manuscript, projectId))
  if (!versions?.length) return null
  try { await store.addVersions(projectId, versions, { imported: true }) } catch { throw new Error('Verzije iz datoteke nije moguće spremiti na ovaj uređaj. Oslobodi mjesto pa pokušaj ponovno.') }
  return versions.length
}
