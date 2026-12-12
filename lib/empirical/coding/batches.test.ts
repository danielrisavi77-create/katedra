import { describe, expect, it } from 'vitest'

import { batchRequestId, CodeCache, MAX_BATCH_ATTEMPTS, planCodingPass, planProblems, UNITS_PER_CALL } from './batches'
import type { UnitCodes } from './parse'
import { hexId, VERSION } from './test-fixtures'

const IDS = Array.from({ length: 23 }, (_, i) => hexId(i + 1))
const BASE = { runId: 'run_1', pass: 'code_a' as const, codebookVersion: VERSION, seed: 'sjeme-42', ids: IDS }

describe('coding plan and billing keys', () => {
  it('plans batches of at most 10 in a seeded order that does not depend on input order', () => {
    const plan = planCodingPass(BASE)
    expect(plan.batches.map((batch) => batch.ids.length)).toEqual([10, 10, 3])
    expect(planProblems(plan, IDS)).toEqual([])
    expect(planCodingPass({ ...BASE, ids: [...IDS].reverse() })).toEqual(plan)
    expect(plan.batches.flatMap((batch) => batch.ids)).not.toEqual([...IDS].sort())
    // Koder A i koder B imaju svaki svoj redoslijed (neovisnost), iz istog zapisanog sjemena.
    expect(planCodingPass({ ...BASE, pass: 'code_b' }).batches[0].ids).not.toEqual(plan.batches[0].ids)
    expect(UNITS_PER_CALL).toBe(10)
  })

  it('billing key per batch is stable for recovery and changes with anything that changes the paid input', async () => {
    const plan = planCodingPass(BASE)
    const key = await batchRequestId(plan, plan.batches[0])
    // Oporavak: isti zamrznuti plan (npr. iz JSON-a pokretanja) daje isti ključ.
    const restored = JSON.parse(JSON.stringify(plan))
    expect(await batchRequestId(restored, restored.batches[0])).toBe(key)
    expect(key).toMatch(/^katedra-emp-[0-9a-f]{64}$/)
    expect(key.length).toBeLessThanOrEqual(100)
    const others = await Promise.all([
      batchRequestId(plan, plan.batches[1]),
      batchRequestId(plan, plan.batches[0], 2),
      batchRequestId({ ...plan, pass: 'code_b' }, plan.batches[0]),
      batchRequestId({ ...plan, runId: 'run_2' }, plan.batches[0]),
      batchRequestId({ ...plan, codebookVersion: 'b'.repeat(64) }, plan.batches[0]),
      batchRequestId(plan, { ...plan.batches[0], ids: [...plan.batches[0].ids].reverse() }),
    ])
    expect(new Set([key, ...others]).size).toBe(7)
    await expect(batchRequestId(plan, plan.batches[0], MAX_BATCH_ATTEMPTS + 1)).rejects.toThrow()
  })

  it('cached units are left out at plan time and never paid again', () => {
    const cached = new Set(IDS.slice(0, 5))
    const plan = planCodingPass({ ...BASE, isCached: (id) => cached.has(id) })
    expect(plan.cached).toEqual(IDS.slice(0, 5))
    expect(plan.batches.flatMap((batch) => batch.ids).some((id) => cached.has(id))).toBe(false)
    expect(planProblems(plan, IDS)).toEqual([])
  })

  it('negative control: a plan that loses or repeats a unit is reported', () => {
    const plan = planCodingPass(BASE)
    const lost = { ...plan, batches: plan.batches.map((batch, i) => (i === 2 ? { ...batch, ids: batch.ids.slice(1) } : batch)) }
    expect(planProblems(lost, IDS).length).toBeGreaterThan(0)
    const repeated = { ...plan, cached: [plan.batches[0].ids[0]] }
    expect(planProblems(repeated, IDS).length).toBeGreaterThan(0)
  })

  it('same input, same codes from the cache; the first stored record wins and parse errors are not cached', () => {
    const record: UnitCodes = { unitId: IDS[0], codebookVersion: VERSION, coder: 'A', model: 'claude-haiku-5-5', provider: 'anthropic', cells: { antielitizam: { status: 'coded', value: 'prisutno', quote: 'elita', quoteSpan: { offset: 0, length: 5 } } } }
    const cache = new CodeCache([record])
    expect(cache.put({ ...record, cells: { antielitizam: { status: 'coded', value: 'odsutno', quote: null, quoteSpan: null } } })).toBe(true)
    expect(cache.get(VERSION, 'A', IDS[0])).toEqual(record)
    expect(cache.has(VERSION, 'B', IDS[0])).toBe(false)
    expect(cache.has('b'.repeat(64), 'A', IDS[0])).toBe(false)
    expect(cache.put({ ...record, unitId: IDS[1], cells: { antielitizam: { status: 'uncoded', reason: 'parse_error' } } })).toBe(false)
  })
})
