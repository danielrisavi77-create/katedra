import { describe, expect, it } from 'vitest'

import type { Disagreement, ReliabilityReport } from './agreement'
import { CodingIntegrityError } from './agreement'
import { applyResolutions, arbitrationItems, cellId, splitDisagreements } from './arbitration'
import { codebook, hexId } from './test-fixtures'

const DISAGREEMENTS: Disagreement[] = Array.from({ length: 12 }, (_, i) => ({
  unitId: hexId(i + 1),
  variable: 'antielitizam',
  a: { value: 'prisutno', quote: 'elita' },
  b: { value: 'odsutno', quote: 'proračun' },
}))

function report(disagreements = DISAGREEMENTS): ReliabilityReport {
  return {
    codebookVersion: 'a'.repeat(64),
    coderModels: { A: ['claude-haiku-5-5'], B: ['gemini-3.8-flash'] },
    independence: 'cross-provider',
    units: 20,
    variables: [],
    agreements: [{ unitId: hexId(99), variable: 'antielitizam', value: 'odsutno' }],
    disagreements,
    excluded: [],
    datasetHash: 'c'.repeat(64),
  }
}

describe('arbitration selection (owner decision 14.1, point 2)', () => {
  it('up to the threshold everything goes to the student', () => {
    const split = splitDisagreements(DISAGREEMENTS, { threshold: 12, seed: 's1' })
    expect(split.student).toHaveLength(12)
    expect(split.arbiter).toEqual([])
  })

  it('above the threshold the student gets exactly the threshold, chosen by seed, the rest goes to the third model', () => {
    const split = splitDisagreements(DISAGREEMENTS, { threshold: 5, seed: 's1' })
    expect(split.student).toHaveLength(5)
    expect(split.arbiter).toHaveLength(7)
    const all = new Set([...split.student, ...split.arbiter].map((d) => cellId(d.unitId, d.variable)))
    expect(all.size).toBe(12)
    expect(splitDisagreements([...DISAGREEMENTS].reverse(), { threshold: 5, seed: 's1' })).toEqual(split)
    // Izbor nije "prvih pet po redu": sjeme bira.
    expect(split.student.map((d) => d.unitId)).not.toEqual(DISAGREEMENTS.slice(0, 5).map((d) => d.unitId))
    expect(splitDisagreements(DISAGREEMENTS, { threshold: 5, seed: 's2' }).student).not.toEqual(split.student)
    expect(() => splitDisagreements(DISAGREEMENTS, { threshold: -1, seed: 's1' })).toThrow()
  })

  it('applies arbiter and student decisions; anything unresolved is excluded with a reason, never dropped', () => {
    const split = splitDisagreements(DISAGREEMENTS, { threshold: 5, seed: 's1' })
    const items = arbitrationItems(split.arbiter, () => 'tekst jedinice')
    const decisions = items.slice(0, 6).map((item) => ({ ref: item.ref, unitId: item.unitId, variable: item.variable, value: 'odsutno', quote: null, quoteSpan: null }))
    const failedByArbiter = split.arbiter[6]
    const student = [...split.student.slice(0, 4), failedByArbiter].map((d) => ({ unitId: d.unitId, variable: d.variable, value: 'prisutno' }))
    const resolved = applyResolutions({ codebook: codebook(), report: report(), split, arbiter: { model: 'gemini-4-carbon', decisions }, student })
    expect(resolved.counts).toEqual({ agreement: 1, arbiter: 6, student: 5, excluded: 1 })
    expect(resolved.excluded[0].reason).toContain('čeka studentovu odluku')
    expect(resolved.cells.length + resolved.excluded.length).toBe(13)
  })

  it('negative controls: arbiter equal to a coder model, decisions outside the assignment, student code outside the codebook', () => {
    const split = splitDisagreements(DISAGREEMENTS, { threshold: 5, seed: 's1' })
    const base = { codebook: codebook(), report: report(), split, student: [] as Array<{ unitId: string; variable: string; value: string }> }
    expect(() => applyResolutions({ ...base, arbiter: { model: 'claude-haiku-5-5', decisions: [] } })).toThrow(CodingIntegrityError)
    const stolen = split.student[0]
    expect(() => applyResolutions({ ...base, arbiter: { model: 'gemini-4-carbon', decisions: [{ ref: 'd1', unitId: stolen.unitId, variable: stolen.variable, value: 'odsutno', quote: null, quoteSpan: null }] } })).toThrow(/nije dodijeljena/)
    expect(() => applyResolutions({ ...base, arbiter: null, student: [{ unitId: stolen.unitId, variable: 'antielitizam', value: 'mozda' }] })).toThrow(/kodne knjige/)
    const arbiterCell = split.arbiter[0]
    expect(() => applyResolutions({ ...base, arbiter: { model: 'gemini-4-carbon', decisions: [{ ref: 'd1', unitId: arbiterCell.unitId, variable: arbiterCell.variable, value: 'odsutno', quote: null, quoteSpan: null }] }, student: [{ unitId: arbiterCell.unitId, variable: arbiterCell.variable, value: 'prisutno' }] })).toThrow(/nije dodijeljena/)
  })
})
