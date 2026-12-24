import { stableHash } from '../evidence/text'
import { readStoredPlan, type AutopilotPlan } from './autopilot'
import { canonicalJson } from './cloud-sync'
import { REPAIR_ACTIVITY } from './source-repair/types'
import { createLiveSession, isChapterTask, liveReducer, undecidedChapterIds, type LiveSession, type LiveTask } from './live-writing'
import { countDocumentWords } from './model'
import type { ManuscriptV1 } from './types'

/**
 * Pisanje uživo na ovom uređaju: plan, poglavlja koja čekaju odluku, izjava i pregled. Sve to je već plaćeno, a živi samo
 * u memoriji kartice, pa se sprema lokalno (zasebna IndexedDB baza) i vraća nakon osvježavanja ili pada kartice.
 * Tekst ostaje na uređaju kao i rukopis; ne ide u /api/state ni u sinkronizaciju.
 */
export interface LiveSessionRecord {
  schemaVersion: 1
  projectId: string
  savedAt: string
  session: LiveSession
  /** Zadnji cijeli plan: vrijedi ako je osvježavanje prekinulo njegovu izmjenu. */
  lastPlan?: AutopilotPlan | null
}

export interface LiveSessionStore {
  load(projectId: string): Promise<LiveSessionRecord | null>
  save(record: LiveSessionRecord): Promise<void>
  /** Zapis pri zatvaranju stranice: gotov prije povratka, bez otvorene transakcije koju bi Safari zamrznuo sa stranicom. */
  leave(record: LiveSessionRecord): Promise<void>
  remove(projectId: string): Promise<void>
}

const STORE = 'sessions'
const LEFT_PREFIX = 'katedra_live_leaving_v1:'

const leftStorage = () => { try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null } }
const forgetLeft = (projectId: string) => { try { leftStorage()?.removeItem(`${LEFT_PREFIX}${projectId}`) } catch { /* nedostupna pohrana */ } }
function readLeft(projectId: string): LiveSessionRecord | null {
  try {
    const value: unknown = JSON.parse(leftStorage()?.getItem(`${LEFT_PREFIX}${projectId}`) ?? 'null')
    return isRecord(value, projectId) ? value : null
  } catch { return null }
}

/**
 * Otisak onoga što student može promijeniti između prekida i nastavka, a mijenja napisano: njegovi podaci
 * (meta.studentData) i citatni stil (ključevi izvora ili autor i godina). Plaćeni dio se preuzima samo uz isti otisak,
 * da jedno poglavlje ne spoji stare brojke ili dva načina citiranja. Izvori se vežu po id-u, pa ne ulaze u otisak.
 */
export function writingBasis(manuscript: Pick<ManuscriptV1, 'meta'>, citationStyle = ''): string {
  // Vrijeme odgovora nije sadržaj: ponovno potvrđeni isti podaci ne smiju tražiti novo plaćanje.
  const { at: _at, ...studentData } = manuscript.meta?.studentData ?? { at: '' }
  return stableHash(canonicalJson({ studentData, citationStyle }))
}
const CHECK_INTERRUPTED = 'Provjera je prekinuta.'

export function createLiveSessionStore(databaseName = 'katedra-live-sessions'): LiveSessionStore {
  let opening: Promise<IDBDatabase> | null = null
  const database = () => {
    if (!opening) {
      const current = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1)
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'projectId' }) }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error || new Error('IndexedDB se ne može otvoriti.'))
      })
      opening = current
      const forget = () => { if (opening === current) opening = null }
      current.then((db) => { db.onclose = forget; db.onversionchange = () => { db.close(); forget() } }, forget)
    }
    return opening
  }
  const write = async (action: (store: IDBObjectStore) => void) => {
    const transaction = (await database()).transaction(STORE, 'readwrite')
    action(transaction.objectStore(STORE))
    // Odmah potvrđeno: zapis pri zatvaranju stranice inače bi nestao s njom.
    transaction.commit?.()
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(transaction.error || new Error('Pisanje uživo nije spremljeno.'))
      transaction.oncomplete = () => resolve()
      transaction.onerror = fail
      transaction.onabort = fail
    })
  }
  const save = async (record: LiveSessionRecord) => { await write((store) => store.put(record)); forgetLeft(record.projectId) }
  return {
    async load(projectId) {
      const request = (await database()).transaction(STORE).objectStore(STORE).get(projectId) as IDBRequest<unknown>
      const value = await new Promise<unknown>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const stored = isRecord(value, projectId) ? value : null
      const left = readLeft(projectId)
      if (!left || (stored && stored.savedAt >= left.savedAt)) { forgetLeft(projectId); return stored && withWholePlan(stored) }
      await save(left).catch(() => undefined)
      return withWholePlan(left)
    },
    save,
    async leave(record) {
      const storage = leftStorage()
      if (storage) try { storage.setItem(`${LEFT_PREFIX}${record.projectId}`, JSON.stringify(record)); return } catch { /* ne stane: ostaje redoviti zapis */ }
      await save(record)
    },
    async remove(projectId) { forgetLeft(projectId); await write((store) => store.delete(projectId)) },
  }
}

/** Zapis starije inačice može imati plan bez nekog polja; vraća se potpun ili nikakav. */
function withWholePlan(record: LiveSessionRecord): LiveSessionRecord {
  const { plan } = record.session
  return {
    ...record, session: plan ? { ...record.session, plan: { ...plan, plan: readStoredPlan(plan.plan) } } : record.session,
    ...(record.lastPlan ? { lastPlan: readStoredPlan(record.lastPlan) } : {}),
  }
}

function isRecord(value: unknown, projectId: string): value is LiveSessionRecord {
  const record = value as LiveSessionRecord | undefined
  const session = record?.session
  return record?.schemaVersion === 1 && record.projectId === projectId && session?.source === 'chat' && Array.isArray(session.tasks)
    && session.tasks.every((task) => typeof task?.id === 'string' && typeof task.kind === 'string' && typeof task.status === 'string')
    && Boolean(session.chapters) && Object.values(session.chapters).every((chapter) => typeof chapter?.text === 'string' && typeof chapter.sectionId === 'string')
}

/**
 * Spremljena sesija spremna za nastavak. Ništa ne nastavlja samo: korak koji je bio u tijeku postaje prekinut
 * (poglavlje s tekstom) ili čeka (bez teksta), a gotov plan koji je čekao odobrenje ostaje, da se ne plaća ponovno.
 * Vraća null kad nema ničega što bi se izgubilo.
 */
export function recoverSession(record: LiveSessionRecord, manuscript: ManuscriptV1, tasksFor: (manuscript: ManuscriptV1) => LiveTask[]): LiveSession | null {
  let session: LiveSession = record.session
  if (session.phase === 'running' || session.phase === 'pausing') session = liveReducer(session, { type: 'stop' })
  for (const task of session.tasks) {
    if (task.status !== 'running') continue
    session = isChapterTask(task) && session.chapters[task.id]?.text.trim()
      ? liveReducer(session, { type: 'finish_chapter', taskId: task.id, interrupted: true })
      : liveReducer(session, { type: 'reset_task', taskId: task.id })
  }
  for (const chapter of Object.values(session.chapters)) {
    // Popravak izvora mijenja tekst tek na kraju: prekinut ostavlja tekst i nalaze kakvi jesu, a poglavlje čeka odluku.
    if (chapter.citations && session.tasks.find((task) => task.id === chapter.taskId)?.activity === REPAIR_ACTIVITY) {
      session = liveReducer(session, { type: 'source_repair_done', taskId: chapter.taskId, base: chapter.text, text: chapter.text, findings: chapter.citations.findings, uncitedSources: chapter.citations.uncitedSources, log: chapter.sourceRepair ?? { repairs: [], open: [], calls: 0, searches: 0, stoppedBy: 'prekid' } })
    }
    if (chapter.citations?.status === 'running') session = liveReducer(session, { type: 'citation_check_failed', taskId: chapter.taskId, message: CHECK_INTERRUPTED })
  }
  const { statement, audit, plan, ...rest } = session
  session = {
    ...rest,
    ...(statement && !statement.streaming ? { statement } : {}),
    ...(audit && audit.status !== 'running' ? { audit } : {}),
    ...(plan?.plan && !plan.streaming ? { plan } : record.lastPlan ? { plan: { plan: record.lastPlan, streaming: false } } : {}),
  }

  // Poglavlje bez teksta piše se samo ako sekcija još postoji i prazna je: inače bi se platilo ono što je već u radu.
  const empty = new Map(manuscript.sections.map((section) => [section.id, countDocumentWords(section.content) === 0]))
  const kept = session.tasks.filter((task) => !isChapterTask(task) || session.chapters[task.id]?.text.trim() || task.status === 'done' || empty.get(task.sectionId as string) === true)
  // Prihvaćeno poglavlje koje nije stiglo u rukopis (spremanje nije uspjelo, odabrana je druga verzija) opet čeka odluku.
  const chapters = { ...session.chapters }
  const reoffered = new Set(kept.filter((task) => isChapterTask(task) && chapters[task.id]?.decision === 'accepted' && chapters[task.id].text.trim() && empty.get(task.sectionId as string) === true).map((task) => task.id))
  for (const id of reoffered) chapters[id] = { ...chapters[id], decision: 'pending' }
  let tasks = kept.map((task) => reoffered.has(task.id) ? { ...task, status: 'needs_decision' as const, activity: 'Poglavlje nije ostalo u rukopisu. Odluči ponovno.' } : task)
  const lostOutline = session.tasks.some((task) => isChapterTask(task) && !kept.includes(task) && !empty.has(task.sectionId as string)) && !kept.some((task) => isChapterTask(task) && task.status === 'pending')
  if (lostOutline && session.plan?.plan) {
    // Osvježavanje je stiglo prije nego što se struktura iz plana spremila u rukopis: isti plan se ponovno potvrđuje.
    const known = new Set(kept.map((task) => task.id))
    const fresh = tasksFor(manuscript).filter((task) => isChapterTask(task) && !known.has(task.id))
    if (fresh.length) {
      const at = kept.findIndex((task) => task.kind === 'statement')
      tasks = [...tasks.slice(0, at < 0 ? tasks.length : at), ...fresh, ...(at < 0 ? [] : tasks.slice(at))]
        .map((task) => task.kind === 'plan' ? { ...task, status: 'pending' as const, activity: undefined, error: undefined } : task)
    }
  }
  session = liveReducer({ ...session, tasks, chapters }, { type: 'replace_tasks', tasks })

  const worth = Boolean(session.plan?.plan) || Boolean(session.statement?.text.trim()) || session.tasks.some((task) => task.kind === 'sources' && task.status === 'done') || Object.values(session.chapters).some((chapter) => chapter.text.trim())
  if (!worth) return null
  const left = session.tasks.some((task) => task.kind !== 'review' && (task.status === 'pending' || task.status === 'error'))
  return left || session.phase === 'completed' ? session : { ...session, phase: 'completed', activeTaskId: null, error: null }
}

/**
 * Zapis bez pisanja, samo s potrošnjom popravaka izvora: granica vrijedi za rad, pa je ne poništava ni odbacivanje
 * pisanja ni prelazak na server. Null kad ništa nije potrošeno.
 */
export function budgetRecord(session: LiveSession, projectId: string): LiveSessionRecord | null {
  const spent = session.repairBudget
  return spent?.projectId === projectId ? { schemaVersion: 1, projectId, savedAt: new Date().toISOString(), session: { ...createLiveSession('chat'), repairBudget: spent } } : null
}

/** Što vraćena sesija nudi: koliko je napisano, što čeka odluku i ima li još posla. */
export function recoveredSummary(session: LiveSession): { written: number; undecided: number; interrupted: number; hasPlan: boolean; unfinished: boolean } {
  const chapters = Object.values(session.chapters).filter((chapter) => chapter.text.trim())
  return {
    written: chapters.length,
    undecided: undecidedChapterIds(session).length,
    interrupted: chapters.filter((chapter) => chapter.interrupted && chapter.decision === 'pending').length,
    hasPlan: Boolean(session.plan?.plan),
    unfinished: session.phase !== 'completed',
  }
}
