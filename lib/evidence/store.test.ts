import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createIndexedDbEvidenceStore, createMemoryEvidenceStore, EvidenceStoreError, type EvidenceStore } from './store'
import { EVIDENCE_LIMITS, type EvidenceSourceRecord } from './types'

const record = (sourceId: string, over: Partial<EvidenceSourceRecord> = {}): EvidenceSourceRecord => ({
  sourceId, fileName: `${sourceId}.pdf`, pageCount: 3, pageKind: 'printed', hints: { title: 'T' }, passages: [], textChars: 100, ingestedAt: `2026-12-11T10:00:0${sourceId.length % 10}Z`, ...over,
})

describe.each([
  ['memorija', () => createMemoryEvidenceStore()],
  ['IndexedDB', () => createIndexedDbEvidenceStore(`t-${Math.random()}`)],
] as Array<[string, () => EvidenceStore]>)('EvidenceStore (%s)', (_name, make) => {
  it('odvaja projekte, brise po izvoru, exporta i cisti', async () => {
    const store = make()
    await store.put('p1', record('src_1'))
    await store.put('p1', record('src_22'))
    await store.put('p2', record('src_9'))
    expect((await store.list('p1')).map((r) => r.sourceId)).toEqual(['src_1', 'src_22'])
    expect(await store.get('p1', 'src_9')).toBeNull()
    await store.remove('p1', 'src_1')
    expect((await store.list('p1')).map((r) => r.sourceId)).toEqual(['src_22'])
    expect(JSON.parse(await store.exportAll('p1')).sources).toHaveLength(1)
    await store.clear('p1')
    expect(await store.list('p1')).toEqual([])
    expect(await store.list('p2')).toHaveLength(1)
  })

  it('primjenjuje ogranicenja (20 izvora, 300 stranica, 2 MB teksta)', async () => {
    const store = make()
    for (let i = 0; i < EVIDENCE_LIMITS.maxSources; i += 1) await store.put('p', record(`s${i}`))
    await expect(store.put('p', record('extra'))).rejects.toMatchObject({ code: 'too_many_sources' })
    await expect(store.put('p', record('s0', { pageCount: 301 }))).rejects.toBeInstanceOf(EvidenceStoreError)
    await expect(store.put('p', record('s0', { textChars: 2_000_001 }))).rejects.toMatchObject({ code: 'too_much_text' })
    await store.put('p', record('s0', { hints: { title: 'novo' } }))
    expect((await store.get('p', 's0'))?.hints.title).toBe('novo')
  })
})
