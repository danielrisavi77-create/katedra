import { describe, expect, it, vi } from 'vitest'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import { executeRecoveredProviderOperation } from './provider-execution-recovery.server'

function operation() {
  return { userId: 'user-1', projectId: 'project-1', runId: 'run-1', requestId: 'original-request',
    provider: 'fixture', model: 'fixture-model', attempt: 1, operation: 'provider' as const,
    execution: executionContextFixture, payload: { messages: [{ role: 'user', content: 'Synthetic input' }] },
    execute: vi.fn(async () => ({ value: { output: 'Original answer' }, usage: { inputTokens: 10, outputTokens: 20 } })) }
}

describe('original provider response recovery', () => {
  it('replays identical original value and usage with one provider call and one debit', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    const first = await executeRecoveredProviderOperation(fixture.db, input)
    const second = await executeRecoveredProviderOperation(fixture.db, input)
    expect(second).toEqual(first)
    expect(second).toMatchObject({ value: { output: 'Original answer' }, charged: 110, billingState: 'settled' })
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })
  it('does not call the provider after an ambiguous start acknowledgement', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    fixture.faults.add('start_agent_provider_execution:after')
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    expect(input.execute).not.toHaveBeenCalled()
  })
  it.each(['commit_agent_provider_response:after', 'settle_agent_provider_execution:after'])('recovers %s without regeneration', async fault => {
    const fixture = executionRecoveryFixture(), input = operation()
    fixture.faults.add(fault)
    try { await executeRecoveredProviderOperation(fixture.db, input) } catch { /* later invocation recovers */ }
    await expect(executeRecoveredProviderOperation(fixture.db, input)).resolves.toMatchObject({ value: { output: 'Original answer' }, charged: 110 })
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })
  it('asks the caller before a new start only, and never before replaying an existing response', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    const authorizeStart = vi.fn(async () => {})
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(executeRecoveredProviderOperation(fixture.db, { ...input, authorizeStart })).rejects.toBeDefined()
    expect(authorizeStart).toHaveBeenCalledTimes(1)
    // Oporavak istog kljuca: odluka o novom pozivu (npr. pravilo fakulteta) vise se ne pita, a
    // odbijanje ne smije odbaciti ni ponovno naplatiti odgovor koji vec postoji.
    const refuse = vi.fn(async () => { throw new Error('refused') })
    await expect(executeRecoveredProviderOperation(fixture.db, { ...input, authorizeStart: refuse })).resolves.toMatchObject({ value: { output: 'Original answer' } })
    expect(refuse).not.toHaveBeenCalled()
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })
  it('passes a refused new start through unchanged, before any reservation, start or provider call', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    class Refused extends Error {}
    const refused = new Refused('not now')
    await expect(executeRecoveredProviderOperation(fixture.db, { ...input, authorizeStart: () => { throw refused } })).rejects.toBe(refused)
    expect(fixture.rpc.mock.calls.map(([name]) => name)).toEqual(['claim_agent_provider_execution'])
    expect(input.execute).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(0)
  })
  it('rejects changed input without making a second provider call', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    await executeRecoveredProviderOperation(fixture.db, input)
    await expect(executeRecoveredProviderOperation(fixture.db, { ...input, payload: { changed: true } })).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
  it('rejects withdrawn consent on replay', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    await executeRecoveredProviderOperation(fixture.db, input)
    fixture.withdraw()
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
  it('refuses corrupt stored bytes without regenerating', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    await executeRecoveredProviderOperation(fixture.db, input)
    const e = fixture.executions.get(input.requestId)!
    fixture.objects.set(e.storagePath, new TextEncoder().encode('corrupt'))
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
  it('waits for canonical upload reconciliation before recovering an ambiguous upload', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    fixture.faults.add('upload:after')
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(fixture.debitCount()).toBe(0)
    fixture.confirmUploads()
    await expect(executeRecoveredProviderOperation(fixture.db, input)).resolves.toMatchObject({ value: { output: 'Original answer' } })
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })
  it('never regenerates deleted response bytes', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    await executeRecoveredProviderOperation(fixture.db, input)
    fixture.objects.clear()
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
  it('persists unknown usage without estimating a debit', async () => {
    const fixture = executionRecoveryFixture(), input = { ...operation(), execute: vi.fn(async () => ({ value: 'answer' })) }
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(fixture.executions.get(input.requestId)).toMatchObject({ inputTokens: null, outputTokens: null, charged: null })
    expect(fixture.objects.size).toBe(2)
    expect(fixture.debitCount()).toBe(0)
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
  it('does not describe an unrecorded response as durable evidence', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    fixture.faults.add('record_agent_provider_response:before')
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(fixture.executions.get(input.requestId)).toMatchObject({ status: 'unresolved' })
    expect(fixture.objects.size).toBe(0)
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(0)
  })
  it('tells a lost answer apart from a recorded one, so the caller knows which may still arrive', async () => {
    const lost = executionRecoveryFixture(), recorded = executionRecoveryFixture(), input = operation()
    lost.faults.add('record_agent_provider_response:before')
    await expect(executeRecoveredProviderOperation(lost.db, input)).rejects.toBeDefined()
    await expect(executeRecoveredProviderOperation(lost.db, input)).rejects.toMatchObject({ executionStatus: 'unresolved' })
    recorded.faults.add('upload:after')
    await expect(executeRecoveredProviderOperation(recorded.db, input)).rejects.toBeDefined()
    await expect(executeRecoveredProviderOperation(recorded.db, input)).rejects.toMatchObject({ executionStatus: 'response_recorded' })
  })
  it('authorizes one provider start across concurrent invocations', async () => {
    const fixture = executionRecoveryFixture(), input = operation()
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => executeRecoveredProviderOperation(fixture.db, input)))
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(input.execute).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })
  it('uses the original price after a pricing change', async () => {
    // gemini-3.8-flash: promotivna cijena do 2026-12-31, od 2027-01-01 dvostruka (registar).
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-31T12:00:00Z'))
      const fixture = executionRecoveryFixture(), input = { ...operation(), model: 'gemini-3.8-flash' }
      const first = await executeRecoveredProviderOperation(fixture.db, input)
      expect(first.charged).toBe(28)
      vi.setSystemTime(new Date('2027-01-02T12:00:00Z'))
      expect(await executeRecoveredProviderOperation(fixture.db, input)).toEqual(first)
      const fresh = executionRecoveryFixture()
      expect((await executeRecoveredProviderOperation(fresh.db, { ...input, requestId: 'after-switch' })).charged).toBe(55)
    } finally {
      vi.useRealTimers()
    }
  })
  it('settles at the price of the instant it reserved, even when the step crosses a price change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-31T23:59:59Z'))
      const fixture = executionRecoveryFixture(), base = { ...operation(), model: 'gemini-3.8-flash' }
      const execute = vi.fn(async () => {
        vi.setSystemTime(new Date('2027-01-01T00:00:30Z'))
        return base.execute()
      })
      expect((await executeRecoveredProviderOperation(fixture.db, { ...base, execute })).charged).toBe(28)
    } finally {
      vi.useRealTimers()
    }
  })
  it('bills cached input at the model cache price and ignores an inconsistent cache breakdown', async () => {
    // gpt-6.2-sol: 10.000 ulaz (9.000 iz cachea) + 100 izlaz = 1.300 jedinica; bez cachea 7.000.
    const cachedUsage = { inputTokens: 10_000, outputTokens: 100, cachedInputTokens: 9_000 }
    const cached = { ...operation(), model: 'gpt-6.2-sol', execute: vi.fn(async () => ({ value: { output: 'A' }, usage: cachedUsage })) }
    const first = await executeRecoveredProviderOperation(executionRecoveryFixture().db, cached)
    expect(first).toMatchObject({ charged: 1_300, usage: cachedUsage })
    // Negativna kontrola: cache veci od ukupnog ulaza se odbacuje i ulaz placa punu cijenu.
    const broken = { ...cached, requestId: 'broken-cache', execute: vi.fn(async () => ({ value: { output: 'A' }, usage: { inputTokens: 10_000, outputTokens: 100, cachedInputTokens: 20_000 } })) }
    expect(await executeRecoveredProviderOperation(executionRecoveryFixture().db, broken)).toMatchObject({ charged: 7_000, usage: { inputTokens: 10_000, outputTokens: 100 } })
  })
  it('does not treat provider timeouts as a new retryable attempt', async () => {
    const fixture = executionRecoveryFixture(), input = { ...operation(), execute: vi.fn(async () => { throw Error('timeout') }) }
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toMatchObject({ billingState: 'pending_reconciliation' })
    await expect(executeRecoveredProviderOperation(fixture.db, input)).rejects.toBeDefined()
    expect(input.execute).toHaveBeenCalledTimes(1)
  })
})
