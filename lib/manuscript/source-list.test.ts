import { describe, expect, it } from 'vitest'

import { createManuscript } from './model'
import { mergeSourceLists, sourceDoi, withAppliedPlan } from './source-list'
import type { ManuscriptSourceV1 } from './types'

const reg = (doi: string, title = doi): ManuscriptSourceV1 => ({ id: `doi:${doi}`, title, urlOrDoi: `https://doi.org/${doi}`, origin: 'registry', verified: false })
const student: ManuscriptSourceV1 = { id: 'source-1', title: 'Moj izvor', urlOrDoi: 'https://doi.org/10.1000/A', origin: 'student', verified: false }

describe('source lists', () => {
  it('DOI from the locator or the registry id, case-insensitive', () => {
    expect(sourceDoi(student)).toBe('10.1000/a')
    expect(sourceDoi({ id: 'doi:10.1000/b', urlOrDoi: undefined })).toBe('10.1000/b')
    expect(sourceDoi({ id: 'source-2', urlOrDoi: 'https://example.org' })).toBeNull()
  })

  it('merges incoming sources, existing entries win, duplicates by id or DOI are dropped', () => {
    const merged = mergeSourceLists([student], [reg('10.1000/a', 'Isti DOI'), reg('10.1000/b'), reg('10.1000/b')])
    expect(merged.map((s) => s.id)).toEqual(['source-1', 'doi:10.1000/b'])
    expect(merged[0].title).toBe('Moj izvor')
  })
})

describe('applying the plan keeps the sources', () => {
  const base = createManuscript({ projectId: 'p1', title: 'Rad', workType: 'z' })

  it('registry sources carried by the plan manuscript are merged, not dropped', () => {
    const latest = { ...base, sources: [student] }
    const next = { ...base, title: 'stari naslov', sources: [student, reg('10.1000/b')] }
    const applied = withAppliedPlan(latest, next, { sources: [student] })
    expect(applied.sources.map((s) => s.id)).toEqual(['source-1', 'doi:10.1000/b'])
    expect(applied.title).toBe('Rad')
  })

  it('sources added meanwhile stay, and a source the student removed meanwhile does not come back', () => {
    const removed = reg('10.1000/x')
    const latest = { ...base, sources: [reg('10.1000/c')] }
    const next = { ...base, sources: [removed] }
    expect(withAppliedPlan(latest, next, { sources: [removed] }).sources.map((s) => s.id)).toEqual(['doi:10.1000/c'])
    // Negativna kontrola: bez baselinea isti izvor bi se smatrao novim.
    expect(withAppliedPlan(latest, next).sources.map((s) => s.id)).toEqual(['doi:10.1000/c', 'doi:10.1000/x'])
  })
})
