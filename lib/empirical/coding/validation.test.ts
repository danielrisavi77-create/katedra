import { describe, expect, it } from 'vitest'

import { indexLedger } from '../ledger'
import type { ResolvedCell } from './arbitration'
import { hexId } from './test-fixtures'
import { codebook } from './test-fixtures'
import { checkStudentValidation, computeValidation, drawValidationSample, sessionMatchesSeed, validationLedgerEntries, validationRequired, validationSampleSize } from './validation'

const ALL = Array.from({ length: 600 }, (_, i) => hexId(i + 1))

describe('validation subsample (owner decision 14.1, point 3)', () => {
  it('is 10 percent, at least 50, or all units when fewer', () => {
    expect([0, 30, 50, 200, 499, 500, 1000].map(validationSampleSize)).toEqual([0, 30, 50, 50, 50, 50, 100])
  })

  it('is required for zavrsni and diplomski, optional for seminarski, required when the work type is unknown', () => {
    expect(['seminarski', 'zavrsni', 'diplomski', undefined, 'nesto'].map(validationRequired)).toEqual([false, true, true, true, true])
  })

  it('sampling is deterministic with the seed and independent of input order', () => {
    const sample = drawValidationSample(ALL, 'sjeme-1')
    expect(sample).toHaveLength(60)
    expect(new Set(sample).size).toBe(60)
    expect(drawValidationSample([...ALL].reverse(), 'sjeme-1')).toEqual(sample)
    expect(drawValidationSample(ALL, 'sjeme-2')).not.toEqual(sample)
    expect(sessionMatchesSeed({ seed: 'sjeme-1', unitIds: sample }, ALL)).toBe(true)
    // Negativna kontrola: ručno zamijenjena jedinica nije poduzorak sjemena.
    expect(sessionMatchesSeed({ seed: 'sjeme-1', unitIds: [...sample.slice(1), ALL.find((id) => !sample.includes(id))!] }, ALL)).toBe(false)
  })

  it('student codes are accepted only blind, only for the sample and only from the codebook', () => {
    const book = codebook()
    const session = { seed: 's', unitIds: [hexId(1)], modelCodesShownAt: null }
    const codes = { [hexId(1)]: { antielitizam: 'prisutno', intenzitet: 'visok' } }
    expect(checkStudentValidation(session, book, codes)).toEqual({ ok: true })
    expect(checkStudentValidation({ ...session, modelCodesShownAt: '2026-12-12T10:00:00Z' }, book, codes)).toEqual({ ok: false, reason: 'model_codes_shown' })
    expect(checkStudentValidation(session, book, { ...codes, [hexId(2)]: codes[hexId(1)] })).toEqual({ ok: false, reason: 'unit_not_in_sample' })
    expect(checkStudentValidation(session, book, { [hexId(1)]: { antielitizam: 'jako', intenzitet: 'visok' } })).toEqual({ ok: false, reason: 'unknown_code' })
    expect(checkStudentValidation(session, book, { [hexId(1)]: { antielitizam: 'prisutno' } })).toEqual({ ok: false, reason: 'incomplete' })
  })

  it('alpha student vs model consensus; below 0.667 the main coding returns to the codebook', async () => {
    const book = codebook()
    const all = ALL.slice(0, 50)
    const unitIds = drawValidationSample(all, 's')
    const values = unitIds.map((_, i) => (i % 2 ? 'prisutno' : 'odsutno'))
    const levels = ['nizak', 'srednji', 'visok']
    const resolved: ResolvedCell[] = unitIds.flatMap((unitId, i) => [
      { unitId, variable: 'antielitizam', value: values[i], resolution: i === 0 ? 'student' as const : 'agreement' as const },
      { unitId, variable: 'intenzitet', value: levels[i % 3], resolution: 'arbiter' as const },
    ])
    const agreeing = Object.fromEntries(unitIds.map((id, i) => [id, { antielitizam: values[i], intenzitet: levels[i % 3] }]))
    const session = { seed: 's', unitIds, modelCodesShownAt: null }
    const good = await computeValidation({ codebook: book, workType: 'diplomski', session, student: agreeing, resolved, allUnitIds: all })
    expect(good.returnToCodebook).toBe(false)
    expect(good.variables[0]).toMatchObject({ alpha: 1, passed: true, compared: 49 })
    expect(indexLedger(validationLedgerEntries(good)).has('V.alpha.antielitizam')).toBe(true)
    const disagreeing = Object.fromEntries(unitIds.map((id, i) => [id, { antielitizam: values[(i + 1) % 50], intenzitet: levels[i % 3] }]))
    const bad = await computeValidation({ codebook: book, workType: 'diplomski', session, student: disagreeing, resolved, allUnitIds: all })
    expect(bad.variables[0].passed).toBe(false)
    expect(bad.returnToCodebook).toBe(true)
  })

  it('counts only pairable ratings as n, and refuses a sample that is not the seeded one (review thread, PR #132)', async () => {
    const book = codebook()
    const all = ALL.slice(0, 4)
    const unitIds = drawValidationSample(all, 's')
    // intenzitet je ordinalan: dvije jedinice s "ne_moze_se_odrediti" ne ulaze u alfu ni u n.
    const levels = ['nizak', 'visok', 'ne_moze_se_odrediti', 'ne_moze_se_odrediti']
    const resolved: ResolvedCell[] = unitIds.flatMap((unitId, i) => [
      { unitId, variable: 'antielitizam', value: i % 2 ? 'prisutno' : 'odsutno', resolution: 'agreement' as const },
      { unitId, variable: 'intenzitet', value: levels[i], resolution: 'agreement' as const },
    ])
    const student = Object.fromEntries(unitIds.map((id, i) => [id, { antielitizam: i % 2 ? 'prisutno' : 'odsutno', intenzitet: levels[i] }]))
    const session = { seed: 's', unitIds, modelCodesShownAt: null }
    const report = await computeValidation({ codebook: book, workType: 'diplomski', session, student, resolved, allUnitIds: all })
    const intensity = report.variables.find((variable) => variable.variable === 'intenzitet')!
    expect(intensity.compared).toBe(2)
    expect(validationLedgerEntries(report).find((entry) => entry.id === 'V.alpha.intenzitet')?.n).toBe(2)
    // Negativna kontrola: ručno složen poduzorak (drugi redoslijed ili druge jedinice) se odbija.
    await expect(computeValidation({ codebook: book, workType: 'diplomski', session: { ...session, unitIds: [...unitIds].reverse() }, student, resolved, allUnitIds: all })).rejects.toThrow(/sjemena/)
    await expect(computeValidation({ codebook: book, workType: 'diplomski', session, student, resolved, allUnitIds: ALL.slice(0, 5) })).rejects.toThrow(/sjemena/)
  })
})
