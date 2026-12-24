import { describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import {
  boundVersions, createVersionSnapshotController, isRestoreSnapshotSafe, readVersionHistory, recordManuscriptVersion, restoreManuscriptVersion,
  VERSION_HISTORY_MAX_COUNT, VERSION_HISTORY_MAX_SNAPSHOT_CHARS, versionHistoryKey, type StorageLike,
} from './versions-history'
import type { ManuscriptV1 } from './types'

function memory(limit = Infinity): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { if (v.length > limit) throw new Error('quota'); map.set(k, v) },
    removeItem: (k) => { map.delete(k) },
  }
}
function withText(text: string, projectId = 'p1'): ManuscriptV1 {
  const m = createManuscript({ projectId, workType: 'z' })
  return { ...m, sections: m.sections.map((s, i) => (i === 0 ? { ...s, content: plainTextDocument(text) } : s)) }
}
const words = (n: number, tag = 'w') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ')

describe('manuscript version history', () => {
  it('snapshots a meaningful change and skips empty, unchanged and tiny edits', () => {
    const s = memory()
    expect(recordManuscriptVersion(s, withText(''), { now: 0 })).toBe('skipped')
    expect(recordManuscriptVersion(s, withText(words(50)), { now: 1000 })).toBe('saved')
    expect(recordManuscriptVersion(s, withText(words(50)), { now: 2000 })).toBe('skipped')
    expect(recordManuscriptVersion(s, withText(words(50) + ' x'), { now: 3000 })).toBe('skipped')
    expect(recordManuscriptVersion(s, withText(words(50) + ' x'), { now: 3000 + 3 * 60_000 })).toBe('saved')
    expect(recordManuscriptVersion(s, withText(words(120)), { now: 3500 + 3 * 60_000 })).toBe('saved')
    expect(readVersionHistory(s, 'p1').versions).toHaveLength(3)
  })

  it('bounds count, drops oldest, keeps the newest', () => {
    const s = memory()
    for (let i = 0; i < VERSION_HISTORY_MAX_COUNT + 5; i += 1) recordManuscriptVersion(s, withText(words(40, `v${i}_`)), { reason: 'manual', now: i * 1000 })
    const { versions } = readVersionHistory(s, 'p1')
    expect(versions).toHaveLength(VERSION_HISTORY_MAX_COUNT)
    expect(versions.at(-1)?.manuscript.sections[0].content.content?.[0].content?.[0].text).toContain('v19_0')
  })

  it('bounds total size and skips oversized snapshots', () => {
    const s = memory()
    expect(recordManuscriptVersion(s, withText('a'.repeat(VERSION_HISTORY_MAX_SNAPSHOT_CHARS)), { reason: 'manual' })).toBe('too_large')
    expect(readVersionHistory(s, 'p1').versions).toHaveLength(0)
    const big = (tag: string) => withText(`${tag} ${'a'.repeat(300_000)}`)
    for (let i = 0; i < 8; i += 1) recordManuscriptVersion(s, big(String(i)), { reason: 'manual', now: i })
    const kept = readVersionHistory(s, 'p1').versions
    expect(kept.length).toBeLessThan(8)
    expect(kept.length).toBeGreaterThan(0)
    expect(boundVersions(kept)).toHaveLength(kept.length)
  })

  it('sheds old versions on quota errors and reports unavailable when nothing fits', () => {
    const s = memory(8000)
    expect(recordManuscriptVersion(s, withText('mala'), { reason: 'manual', now: 1 })).toBe('saved')
    expect(recordManuscriptVersion(s, withText(words(2000)), { reason: 'manual', now: 2 })).toBe('unavailable')
    expect(recordManuscriptVersion(null, withText('x'), { reason: 'manual' })).toBe('unavailable')
  })

  it('ignores corrupt or foreign-project data', () => {
    const s = memory()
    s.map.set(versionHistoryKey('p1'), '{bad')
    expect(readVersionHistory(s, 'p1').status).toBe('invalid')
    expect(recordManuscriptVersion(s, withText(words(40)), { reason: 'manual' })).toBe('saved')
    expect(readVersionHistory(s, 'p1').status).toBe('available')
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => {}, removeItem: () => {} }
    expect(readVersionHistory(broken, 'p1').status).toBe('unavailable')
    s.map.set(versionHistoryKey('p1'), JSON.stringify({ schemaVersion: 1, projectId: 'other', versions: [] }))
    expect(readVersionHistory(s, 'p1').status).toBe('invalid')
    expect(recordManuscriptVersion(s, withText(words(40)), { reason: 'manual' })).toBe('saved')
    expect(readVersionHistory(s, 'p1').versions).toHaveLength(1)
  })

  it('restore safety: only saved/unchanged snapshots allow a silent restore', () => {
    expect(isRestoreSnapshotSafe('saved')).toBe(true)
    expect(isRestoreSnapshotSafe('unchanged')).toBe(true)
    expect(isRestoreSnapshotSafe('too_large')).toBe(false)
    expect(isRestoreSnapshotSafe('unavailable')).toBe(false)
    const s = memory()
    expect(isRestoreSnapshotSafe(recordManuscriptVersion(s, withText('a'.repeat(VERSION_HISTORY_MAX_SNAPSHOT_CHARS)), { reason: 'before_restore' }))).toBe(false)
  })

  it('restores snapshot content under the current project identity', () => {
    const s = memory()
    recordManuscriptVersion(s, withText('stari tekst'), { reason: 'manual', now: 1 })
    const version = readVersionHistory(s, 'p1').versions[0]
    const current = { ...withText('novi tekst'), activeSectionId: 'nepostojeca' }
    const restored = restoreManuscriptVersion(current, version, new Date('2026-01-01T00:00:00Z'))
    expect(restored.sections[0].content).toEqual(version.manuscript.sections[0].content)
    expect(restored.projectId).toBe('p1')
    expect(restored.activeSectionId).toBe(version.manuscript.sections[0].id)
    expect(restored.updatedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('debounces: only the last manuscript in the window is recorded', () => {
    vi.useFakeTimers()
    const s = memory()
    const onRecorded = vi.fn()
    const c = createVersionSnapshotController({ delayMs: 1000, record: (value) => onRecorded(recordManuscriptVersion(s, value), value) })
    c.schedule(withText(words(40, 'a')))
    vi.advanceTimersByTime(500)
    c.schedule(withText(words(60, 'b')))
    vi.advanceTimersByTime(999)
    expect(onRecorded).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onRecorded).toHaveBeenCalledWith('saved', expect.objectContaining({ projectId: 'p1' }))
    expect(readVersionHistory(s, 'p1').versions).toHaveLength(1)
    c.schedule(withText(words(200, 'c'))); c.cancel(); vi.advanceTimersByTime(5000)
    expect(onRecorded).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
