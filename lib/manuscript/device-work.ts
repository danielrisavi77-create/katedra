import { createEvidenceStore } from '../evidence/store'
import { removeSharedOf } from '../share/store'
import { backupJson } from './backup-file'
import { getBrowserStorage } from './browser-storage'
import { createCloudSyncClient, deviceId, manuscriptHash, readSyncMeta, writeSyncConsent, writeSyncMeta, type CloudSyncClient } from './cloud-sync'
import { figureStore } from './figure-store'
import { createLiveSessionStore } from './live-session-store'
import { undecidedChapterIds, type LiveSession } from './live-writing'
import { clearRemoved, figureIds, localProjectsOf, removedProjects, sweepStorage } from './local-owner'
import { countDocumentWords } from './model'
import { createManuscriptStore } from './storage'
import type { ManuscriptV1 } from './types'

/** Jedan rad na ovom uređaju, onako kako ga student treba vidjeti prije odjave. */
export interface DeviceWork {
  projectId: string
  title: string
  words: number
  manuscript: ManuscriptV1
  /** Točno ova verzija teksta je na računu. */
  onAccount: boolean
  /** Napisana poglavlja koja još nisu prihvaćena; žive samo na ovom uređaju. */
  undecided: Array<{ title: string; text: string }>
}

const undecidedOf = (session: LiveSession | undefined): DeviceWork['undecided'] => session
  ? undecidedChapterIds(session).flatMap((id) => { const chapter = session.chapters[id]; return chapter?.text.trim() ? [{ title: chapter.title, text: chapter.text }] : [] })
  : []

/** Radovi računa na ovom uređaju koji imaju tekst ili napisano što čeka odluku. */
export async function deviceWorks(userId: string, storage: Storage): Promise<DeviceWork[]> {
  const store = createManuscriptStore()
  const live = createLiveSessionStore()
  try {
    const works: DeviceWork[] = []
    for (const { projectId } of localProjectsOf(storage, userId, await store.list())) {
      const manuscript = await store.load(projectId)
      if (!manuscript) continue
      const words = manuscript.sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0)
      const undecided = undecidedOf((await live.load(projectId).catch(() => null))?.session)
      if (!words && !undecided.length) continue
      const synced = readSyncMeta(storage, `${userId}.${projectId}`)
      works.push({ projectId, title: manuscript.title.trim() || 'Rad bez naslova', words, manuscript, undecided, onAccount: Boolean(synced && synced.hash === await manuscriptHash(manuscript)) })
    }
    return works
  } finally { store.close() }
}

/** Svi radovi računa na uređaju, i prazni: kod uklanjanja ne smije ostati ni naslov. */
export async function deviceProjectIds(userId: string, storage: Storage): Promise<string[]> {
  const store = createManuscriptStore()
  try { return localProjectsOf(storage, userId, await store.list()).map((item) => item.projectId) } finally { store.close() }
}

export type AccountSave = 'saved' | 'conflict' | 'limit' | 'failed'

/** Sprema jedan rad na račun istim ugovorom kao radni prostor. Verziju s drugog uređaja nikad ne prepisuje. */
export async function saveWorkToAccount(work: DeviceWork, userId: string, storage: Storage, client: CloudSyncClient = createCloudSyncClient()): Promise<AccountSave> {
  try {
    const key = `${userId}.${work.projectId}`
    const hash = await manuscriptHash(work.manuscript)
    const result = await client.put(work.projectId, {
      baseRevision: readSyncMeta(storage, key)?.revision ?? 0, manuscript: work.manuscript, deviceId: deviceId(storage), consent: writeSyncConsent(storage, userId),
    })
    if (result.status === 'saved' || result.status === 'unchanged') {
      writeSyncMeta(storage, key, { revision: result.revision, hash, syncedAt: result.updatedAt })
      return 'saved'
    }
    return result.status === 'conflict' ? 'conflict' : result.status === 'limit' ? 'limit' : 'failed'
  } catch { return 'failed' }
}

/** Datoteke za preuzimanje: kopija koju Katedra zna vratiti i, zasebno, tekst poglavlja koja čekaju odluku. */
export function workFiles(work: DeviceWork): Array<{ name: string; type: string; body: string }> {
  return [
    { name: `katedra-backup-${work.projectId}.json`, type: 'application/json', body: backupJson(getBrowserStorage(), work.manuscript, work.projectId) },
    ...(work.undecided.length ? [{ name: `katedra-neprihvaceno-${work.projectId}.txt`, type: 'text/plain;charset=utf-8', body: work.undecided.map((chapter) => `${chapter.title}\n\n${chapter.text}`).join('\n\n\n') }] : []),
  ]
}

/** Uklanja radove iz svih lokalnih baza i zapisa. Pad jedne baze ne ostavlja ostale; tada se javlja greška. */
export async function removeWorks(projectIds: readonly string[], storage: Storage): Promise<void> {
  const store = createManuscriptStore()
  const live = createLiveSessionStore()
  const evidence = createEvidenceStore()
  const failures: unknown[] = []
  const attempt = async (action: () => Promise<unknown>) => { try { await action() } catch (error) { failures.push(error) } }
  for (const projectId of projectIds) {
    await attempt(async () => figureStore().remove(figureIds(await store.remove(projectId))))
    await attempt(() => live.remove(projectId))
    await attempt(() => evidence.clear(projectId))
  }
  store.close()
  if (failures.length) throw failures[0]
  sweepStorage(storage, projectIds)
}

/** Uklanjanje svega što je račun ostavio: radovi, podijeljene datoteke i postavke vezane uz njegov id. */
export async function removeAccountFromDevice(userId: string, projectIds: readonly string[], storage: Storage): Promise<void> {
  await removeWorks(projectIds, storage)
  await removeSharedOf(userId)
  sweepStorage(storage, [userId])
}

/** Dovršava uklanjanje koje je druga kartica mogla poništiti zadnjim spremanjem. */
export async function finishRemoval(storage: Storage): Promise<void> {
  const ids = removedProjects(storage)
  if (!ids.length) return
  await removeWorks(ids, storage)
  clearRemoved(storage)
}
