import { createEvidenceStore } from '../evidence/store'
import { removeSharedOf } from '../share/store'
import { stableHash } from '../evidence/text'
import { backupJson } from './backup-file'
import { getBrowserStorage } from './browser-storage'
import { canonicalJson, createCloudSyncClient, deviceId, manuscriptHash, readSyncMeta, writeSyncConsent, writeSyncMeta, type CloudSyncClient, type RemoteSummary } from './cloud-sync'
import { figureStore } from './figure-store'
import { createLiveSessionStore } from './live-session-store'
import { undecidedChapterIds, type LiveSession } from './live-writing'
import { clearRemoved, figureIds, localProjectsOf, removedProjects, sweepStorage } from './local-owner'
import { countDocumentWords, hasOutlinePlan, hasOwnWork, hasWrittenContent } from './model'
import { createManuscriptStore, manuscriptRevision } from './storage'
import type { ManuscriptV1 } from './types'
import { moveLocalVersions, versionsFile } from './version-store'
import { versionHistoryKey } from './versions-history'

/** Jedan rad na ovom uređaju, onako kako ga student treba vidjeti prije odjave. */
export interface DeviceWork {
  projectId: string
  title: string
  words: number
  /** Null kad se zapis ne može otvoriti; tada je u `raw` ono što je na uređaju. */
  manuscript: ManuscriptV1 | null
  sources: number
  /** Plan poglavlja u radu ili plan pisanja uživo koji još čeka. */
  plan: boolean
  raw: unknown
  /** Broj sačuvanih verzija i kopija; nikad nisu na računu. */
  copies: number
  /** Račun je potvrdio točno ovu verziju teksta; null kad stanje na računu nije bilo moguće provjeriti. */
  onAccount: boolean | null
  /** Napisana poglavlja koja još nisu prihvaćena; žive samo na ovom uređaju. */
  undecided: Array<{ title: string; text: string }>
  /** Otisak teksta: potvrda za uklanjanje vrijedi samo za ono što je student vidio. */
  mark: string
}

/** Uklanjanjem bi nestalo nešto čega nema na računu, pa traži izričitu potvrdu. */
export const isAtRisk = (work: DeviceWork): boolean => !work.manuscript || work.onAccount !== true || work.undecided.length > 0 || (work.words === 0 && work.copies > 0)

const undecidedOf = (session: LiveSession | undefined): DeviceWork['undecided'] => session
  ? undecidedChapterIds(session).flatMap((id) => { const chapter = session.chapters[id]; return chapter?.text.trim() ? [{ title: chapter.title, text: chapter.text }] : [] })
  : []

/**
 * Radovi računa na ovom uređaju koji imaju tekst, izvore, plan, sačuvane kopije ili napisano što čeka odluku, i oni koji se ne mogu
 * otvoriti: uklanjanje briše i njih, pa ih student mora vidjeti. `remote`: popis s računa; null kad nije dostupan.
 */
export async function deviceWorks(userId: string, storage: Storage, remote: readonly RemoteSummary[] | null): Promise<DeviceWork[]> {
  const store = createManuscriptStore()
  const live = createLiveSessionStore()
  try {
    const works: DeviceWork[] = []
    for (const { projectId, title } of localProjectsOf(storage, userId, await store.list())) {
      const manuscript = await store.load(projectId)
      const raw = manuscript ?? await store.raw(projectId)
      const words = manuscript ? manuscript.sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0) : 0
      const session = (await live.load(projectId).catch(() => null))?.session
      const undecided = undecidedOf(session)
      const plan = Boolean(session?.plan || session?.tasks.length) || Boolean(manuscript && hasOutlinePlan(manuscript))
      await moveLocalVersions(projectId, { store, storage }).catch(() => undefined)
      // Stara povijest koja se nije dala prenijeti (nečitljiva ili puna pohrana) i dalje je kopija.
      const copies = await store.countSnapshots(projectId) + (storage.getItem(versionHistoryKey(projectId)) === null ? 0 : 1)
      if (manuscript && !hasOwnWork(manuscript) && !plan && !undecided.length && !copies) continue
      const saved = remote?.find((item) => item.projectKey === projectId)
      works.push({
        projectId, title, words, manuscript, sources: manuscript?.sources.length ?? 0, plan, raw, copies, undecided,
        onAccount: remote === null ? null : Boolean(manuscript && saved && saved.hash === await manuscriptHash(manuscript)),
        mark: stableHash(canonicalJson([manuscript ? manuscriptRevision(manuscript) : raw, undecided])),
      })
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
  if (!work.manuscript) return 'failed'
  try {
    // Rad bez teksta ne smije tiho zamijeniti napisani tekst na računu.
    if (!hasWrittenContent(work.manuscript)) {
      const remote = await client.get(work.projectId)
      if (remote && hasWrittenContent(remote.manuscript)) return 'conflict'
    }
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
    { name: `${work.manuscript ? 'katedra-backup' : 'katedra-neotvoreno'}-${work.projectId}.json`, type: 'application/json', body: work.manuscript ? backupJson(getBrowserStorage(), work.manuscript, work.projectId) : JSON.stringify(work.raw, null, 2) },
    ...(work.undecided.length ? [{ name: `katedra-neprihvaceno-${work.projectId}.txt`, type: 'text/plain;charset=utf-8', body: work.undecided.map((chapter) => `${chapter.title}\n\n${chapter.text}`).join('\n\n\n') }] : []),
  ]
}

/** Starije verzije rada; "Vrati backup" u Povijesti ih vraća. Čitaju se tek na zahtjev jer velik rad ima desetke MB. */
export async function workVersionFiles(projectId: string, storage: Storage): Promise<Array<{ name: string; type: string; body: string }>> {
  const store = createManuscriptStore()
  try {
    const body = await versionsFile(projectId, { store, storage })
    return body ? [{ name: `katedra-verzije-${projectId}.json`, type: 'application/json', body }] : []
  } finally { store.close() }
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
