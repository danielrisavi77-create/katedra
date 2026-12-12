import { describe, expect, it } from 'vitest'

import type { Disagreement, ReliabilityReport } from './agreement'
import { CodingIntegrityError } from './agreement'
import { applyResolutions, arbitrationItems, cellId, DEFAULT_STUDENT_DISAGREEMENTS_PER_VARIABLE, splitDisagreements } from './arbitration'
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

  it('default threshold is 20 per variable: at most 20 all to the student, above 20 a seeded 20 to the student and the rest to the third model', () => {
    const cells = (variable: string, count: number, from: number): Disagreement[] => Array.from({ length: count }, (_, i) => ({
      unitId: hexId(from + i),
      variable,
      a: { value: variable === 'antielitizam' ? 'prisutno' : 'nizak', quote: 'elita' },
      b: { value: variable === 'antielitizam' ? 'odsutno' : 'visok', quote: 'proračun' },
    }))
    expect(DEFAULT_STUDENT_DISAGREEMENTS_PER_VARIABLE).toBe(20)
    // 15 + 15: svaka varijabla je ispod praga, pa sve ide studentu (globalni prag bi poslao 10 arbitru).
    const below = splitDisagreements([...cells('antielitizam', 15, 1), ...cells('intenzitet', 15, 101)], { seed: 's1' })
    expect(below.threshold).toBe(20)
    expect(below.student).toHaveLength(30)
    expect(below.arbiter).toEqual([])
    // 25 + 3: prva varijabla 20 studentu i 5 arbitru, druga sve studentu.
    const above = splitDisagreements([...cells('antielitizam', 25, 1), ...cells('intenzitet', 3, 101)], { seed: 's1' })
    expect(above.student.filter((d) => d.variable === 'antielitizam')).toHaveLength(20)
    expect(above.arbiter.filter((d) => d.variable === 'antielitizam')).toHaveLength(5)
    expect(above.student.filter((d) => d.variable === 'intenzitet')).toHaveLength(3)
    expect(above.arbiter.filter((d) => d.variable === 'intenzitet')).toEqual([])
    expect(splitDisagreements([...cells('intenzitet', 3, 101), ...cells('antielitizam', 25, 1)].reverse(), { seed: 's1' })).toEqual(above)
  })

  it('negative control: an arbiter decision that is neither coder\'s code (e.g. from storage) is refused', () => {
    const split = splitDisagreements(DISAGREEMENTS, { threshold: 5, seed: 's1' })
    const cell = split.arbiter[0]
    const base = { codebook: codebook(), report: report(), split, student: [] }
    // 'mozda' nije kod; i valjan kod knjige koji nije kod nijednog kodera nije dopušten. Ovdje: oba kodera 'prisutno'/'odsutno'.
    const forged = { ...DISAGREEMENTS[0], a: { value: 'prisutno', quote: 'elita' }, b: { value: 'prisutno', quote: 'elita' } }
    const narrowReport = report(DISAGREEMENTS.map((d) => (d.unitId === cell.unitId ? { ...forged, unitId: d.unitId } : d)))
    expect(() => applyResolutions({ ...base, report: narrowReport, arbiter: { model: 'gemini-4-carbon', decisions: [{ ref: 'd1', unitId: cell.unitId, variable: cell.variable, value: 'odsutno', quote: null, quoteSpan: null }] } })).toThrow(/nijednog kodera/)
    expect(applyResolutions({ ...base, arbiter: { model: 'gemini-4-carbon', decisions: [{ ref: 'd1', unitId: cell.unitId, variable: cell.variable, value: 'ne_moze_se_odrediti', quote: null, quoteSpan: null }] } }).counts.arbiter).toBe(1)
  })
})
