import { describe, expect, it } from 'vitest'

import { estimateAllPapers, paperCalls } from './cost-estimate'

describe('cost per paper estimate', () => {
  const at = new Date('2026-12-11T12:00:00Z')

  it('is deterministic for a date and covers every work type and role', () => {
    const first = estimateAllPapers(at)
    expect(estimateAllPapers(at)).toEqual(first)
    expect(first.map((estimate) => estimate.type)).toEqual(['seminar', 'zavrsni', 'diplomski'])
    for (const estimate of first) {
      expect(estimate.byRole.map((row) => [row.role, row.model])).toEqual([
        ['writing', 'claude-opus-5-5'], ['checks', 'claude-haiku-5-5'], ['final_review', 'gemini-4-carbon'],
      ])
      // Student nikad ne trosi vise jedinica nego uz danasnju naplatu.
      expect(estimate.routedUnits).toBeLessThanOrEqual(estimate.legacyUnits)
    }
    expect(first[2].routedUsd).toBeGreaterThan(first[0].routedUsd)
  })

  it('counts one citation check and one revision per chapter', () => {
    const calls = paperCalls('diplomski')
    expect(calls.find((call) => call.task === 'citation_check')?.calls).toBe(6)
    expect(calls.find((call) => call.task.startsWith('improve'))?.calls).toBe(6)
    expect(calls.find((call) => call.task === 'final_review')).toMatchObject({ role: 'final_review', calls: 1 })
  })

  it('reflects the gemini-3.8-flash price switch in the per-model comparison', () => {
    const before = estimateAllPapers(new Date('2026-12-31T12:00:00Z'))[0].allOnModel.find((row) => row.model === 'gemini-3.8-flash')!.usd
    const after = estimateAllPapers(new Date('2027-01-01T12:00:00Z'))[0].allOnModel.find((row) => row.model === 'gemini-3.8-flash')!.usd
    expect(after).toBeCloseTo(before * 2, 10)
  })
})
