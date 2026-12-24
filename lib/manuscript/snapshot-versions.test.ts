import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import { mergeVersions, snapshotVersions } from './snapshot-versions'
import { createManuscriptStore } from './storage'
import type { ManuscriptV1 } from './types'
import { readVersionHistory, recordManuscriptVersion, restoreManuscriptVersion, type StorageLike } from './versions-history'

const withText = (text: string): ManuscriptV1 => {
  const base = createManuscript({ projectId: 'p1', workType: 'z', title: 'Rad' })
  return { ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: plainTextDocument(text) } : section) }
}
const memory = (): StorageLike => {
  const map = new Map<string, string>()
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value) }, removeItem: (key) => { map.delete(key) } }
}

describe('sigurnosne kopije u povijesti verzija', () => {
  it('rad iznad 400.000 znakova povijest preskače, a kopija ga vidi i vraća cijelog', async () => {
    const large = withText('riječ '.repeat(38_000))
    const doubled = { ...large, sections: large.sections.map((section, index) => index < 2 ? { ...section, content: large.sections[0].content } : section) }
    const storage = memory()
    // Negativna kontrola: bez kopije povijest ovog rada je prazna.
    expect(recordManuscriptVersion(storage, doubled)).toBe('too_large')
    expect(readVersionHistory(storage, 'p1').versions).toHaveLength(0)

    const store = createManuscriptStore({ databaseName: 'copies-test' })
    await store.snapshot(doubled, 'Automatska kopija', { auto: true })
    const { versions } = snapshotVersions(await store.listSnapshots('p1'), 'p1')
    store.close()
    expect(versions.map((version) => [version.reason, version.label])).toEqual([['auto', 'Automatska kopija']])
    expect(restoreManuscriptVersion(withText('danas'), versions[0]).sections.map((section) => section.content)).toEqual(doubled.sections.map((section) => section.content))
  })

  it('oštećena kopija se ne nudi za vraćanje, a ista verzija s oba mjesta prikazuje se jednom', () => {
    const manuscript = withText('Isti tekst.')
    const storage = memory()
    recordManuscriptVersion(storage, manuscript, { reason: 'before_restore', label: 'Prije uvoza' })
    const history = readVersionHistory(storage, 'p1').versions
    const snapshot = (id: string, reason: string, value: ManuscriptV1) => ({ id, projectId: 'p1', reason, createdAt: value.updatedAt, savedAt: '2026-01-01T00:00:00.000Z', manuscript: value })
    const { versions, damaged } = snapshotVersions([snapshot('1', 'Prije uvoza', manuscript), snapshot('2', 'Prije prihvata', manuscript), snapshot('3', 'x', { ...manuscript, sections: null as never })], 'p1')
    expect(damaged.map((entry) => entry.id)).toEqual(['3'])
    expect(mergeVersions(history, versions).map((version) => version.label)).toEqual(['Prije prihvata', 'Prije uvoza'])
  })
})
