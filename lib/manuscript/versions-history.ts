import { countDocumentWords } from './model'
import type { ManuscriptV1 } from './types'

/**
 * Local manuscript version history (the authorship story). Versions live in IndexedDB (storage.ts snapshots, through
 * version-store.ts). The localStorage history below is the older place: it is read once and moved, and it stays the
 * fallback when IndexedDB does not work. Nothing here touches /api/state or any server table.
 */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const VERSION_HISTORY_MAX_COUNT = 15
/** Per-snapshot cap of the localStorage fallback only (serialized characters). IndexedDB has no such cap. */
export const VERSION_HISTORY_MAX_SNAPSHOT_CHARS = 400_000
/** Cap for the whole stored history (about 3 MB of UTF-16, well under typical 5 MB quota). */
export const VERSION_HISTORY_MAX_TOTAL_CHARS = 1_500_000
export const VERSION_HISTORY_MIN_INTERVAL_MS = 2 * 60 * 1000
export const VERSION_HISTORY_MIN_WORD_DELTA = 30
export const VERSION_HISTORY_DEBOUNCE_MS = 30_000

export type VersionReason = 'auto' | 'manual' | 'before_restore'

export interface ManuscriptVersion {
  id: string
  createdAt: string
  /** `copy`: sigurnosna kopija prije zamjene teksta (IndexedDB); u localStorage je njezin naziv `before_restore`. */
  reason: VersionReason | 'copy'
  label: string
  wordCount: number
  sectionCount: number
  fingerprint: string
  manuscript: ManuscriptV1
}

export type VersionHistoryStatus = 'loading' | 'available' | 'unavailable' | 'invalid'
export type VersionHistory = { status: VersionHistoryStatus; versions: ManuscriptVersion[] }
export type RecordResult = 'saved' | 'unchanged' | 'skipped' | 'too_large' | 'unavailable'

const REASONS = new Set<string>(['auto', 'manual', 'before_restore'])
export const versionHistoryKey = (projectId: string) => `katedra_manuscript_versions_v1:${projectId}`

/** Content-only fingerprint: edits to title or section text/structure, not timestamps or meta. */
export function manuscriptFingerprint(manuscript: ManuscriptV1): string {
  const body = JSON.stringify([manuscript.title, manuscript.sections.map((s) => [s.id, s.title, s.kind, s.order, s.content])])
  let hash = 5381
  for (let i = 0; i < body.length; i += 1) hash = ((hash * 33) ^ body.charCodeAt(i)) >>> 0
  return `${body.length.toString(36)}-${hash.toString(36)}`
}

export function manuscriptWordCount(manuscript: ManuscriptV1): number {
  return manuscript.sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0)
}

function valid(value: unknown, projectId: string): value is ManuscriptVersion {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const m = v.manuscript as Partial<ManuscriptV1> | undefined
  return typeof v.id === 'string' && typeof v.createdAt === 'string' && Number.isFinite(Date.parse(v.createdAt))
    && typeof v.reason === 'string' && REASONS.has(v.reason) && typeof v.label === 'string'
    && typeof v.wordCount === 'number' && typeof v.sectionCount === 'number' && typeof v.fingerprint === 'string'
    && !!m && m.schemaVersion === 1 && m.projectId === projectId && Array.isArray(m.sections)
}

export function readVersionHistory(storage: StorageLike | null | undefined, projectId: string): VersionHistory {
  if (!storage) return { status: 'unavailable', versions: [] }
  try {
    const raw = storage.getItem(versionHistoryKey(projectId))
    if (raw === null) return { status: 'available', versions: [] }
    if (raw.length > VERSION_HISTORY_MAX_TOTAL_CHARS * 2) return { status: 'invalid', versions: [] }
    let body: { schemaVersion?: unknown; projectId?: unknown; versions?: unknown } | null
    try { body = JSON.parse(raw) } catch { return { status: 'invalid', versions: [] } }
    if (body?.schemaVersion !== 1 || body.projectId !== projectId || !Array.isArray(body.versions)) return { status: 'invalid', versions: [] }
    return { status: 'available', versions: (body.versions as unknown[]).filter((v: unknown) => valid(v, projectId)).slice(-VERSION_HISTORY_MAX_COUNT) }
  } catch {
    return { status: 'unavailable', versions: [] }
  }
}

/** Drop oldest versions until count and total size are within bounds (newest always kept). */
export function boundVersions(versions: ManuscriptVersion[]): ManuscriptVersion[] {
  const next = versions.slice(-VERSION_HISTORY_MAX_COUNT)
  const size = (list: ManuscriptVersion[]) => list.reduce((sum, v) => sum + JSON.stringify(v).length, 0)
  while (next.length > 1 && size(next) > VERSION_HISTORY_MAX_TOTAL_CHARS) next.shift()
  return next
}

function persist(storage: StorageLike, projectId: string, versions: ManuscriptVersion[]): boolean {
  let list = versions
  for (;;) {
    try {
      storage.setItem(versionHistoryKey(projectId), JSON.stringify({ schemaVersion: 1, projectId, versions: list }))
      return true
    } catch {
      // Quota exceeded: shed the oldest snapshot and retry; never evict the one just taken.
      if (list.length <= 1) return false
      list = list.slice(1)
    }
  }
}

/** Is this save a meaningful change worth a snapshot (not every keystroke)? */
export function isMeaningfulChange(latest: Pick<ManuscriptVersion, 'fingerprint' | 'createdAt' | 'sectionCount' | 'wordCount'> | undefined, manuscript: ManuscriptV1, now = Date.now()): boolean {
  if (!latest) return manuscriptWordCount(manuscript) > 0
  if (latest.fingerprint === manuscriptFingerprint(manuscript)) return false
  const structural = latest.sectionCount !== manuscript.sections.length
  const wordDelta = Math.abs(manuscriptWordCount(manuscript) - latest.wordCount)
  const elapsed = now - Date.parse(latest.createdAt)
  return structural || wordDelta >= VERSION_HISTORY_MIN_WORD_DELTA || elapsed >= VERSION_HISTORY_MIN_INTERVAL_MS
}

export function recordManuscriptVersion(
  storage: StorageLike | null | undefined,
  manuscript: ManuscriptV1,
  options: { reason?: VersionReason; label?: string; now?: number } = {},
): RecordResult {
  if (!storage) return 'unavailable'
  const reason = options.reason || 'auto'
  const now = options.now ?? Date.now()
  const history = readVersionHistory(storage, manuscript.projectId)
  if (history.status === 'unavailable') return 'unavailable'
  // An unreadable stored blob is replaced rather than blocking new history.
  const existing = history.status === 'available' ? history.versions : []
  const latest = existing.at(-1)
  const fingerprint = manuscriptFingerprint(manuscript)
  if (reason === 'auto' && !isMeaningfulChange(latest, manuscript, now)) return 'skipped'
  if (latest && latest.fingerprint === fingerprint) return 'unchanged'
  const version: ManuscriptVersion = {
    id: globalThis.crypto?.randomUUID?.() || `ver-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date(now).toISOString(),
    reason,
    label: (options.label || (reason === 'manual' ? 'Ručno spremljena verzija' : reason === 'before_restore' ? 'Prije vraćanja verzije' : 'Automatska verzija')).slice(0, 120),
    wordCount: manuscriptWordCount(manuscript),
    sectionCount: manuscript.sections.length,
    fingerprint,
    manuscript,
  }
  if (JSON.stringify(version).length > VERSION_HISTORY_MAX_SNAPSHOT_CHARS) return 'too_large'
  return persist(storage, manuscript.projectId, boundVersions([...existing, version])) ? 'saved' : 'unavailable'
}

/** A restore may proceed silently only when the current text is already safe in history. */
export function isRestoreSnapshotSafe(result: RecordResult): boolean {
  return result === 'saved' || result === 'unchanged'
}

/** Build the manuscript to restore: snapshot content, current project identity, fresh timestamp. */
export function restoreManuscriptVersion(current: ManuscriptV1, version: ManuscriptVersion, now = new Date()): ManuscriptV1 {
  const sections = version.manuscript.sections
  const activeSectionId = sections.some((s) => s.id === current.activeSectionId) ? current.activeSectionId : sections[0]?.id || current.activeSectionId
  return { ...version.manuscript, projectId: current.projectId, activeSectionId, updatedAt: now.toISOString() }
}

/** Debounced snapshotting: only the last manuscript within the window is considered. */
export function createVersionSnapshotController(options: {
  record: (manuscript: ManuscriptV1) => void
  delayMs?: number
}) {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = () => { if (timer) clearTimeout(timer); timer = null }
  return {
    schedule(manuscript: ManuscriptV1) {
      clear()
      timer = setTimeout(() => {
        timer = null
        options.record(manuscript)
      }, options.delayMs ?? VERSION_HISTORY_DEBOUNCE_MS)
    },
    cancel: clear,
  }
}
