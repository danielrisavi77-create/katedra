import { describe, expect, it, vi } from 'vitest'

import { PlanApprovalRequiredError } from './plan-approval'
import { processClaimedAgentStep } from './worker'
import { ProviderCapabilityError } from './provider-router'
import { AgentBillingReconciliationError } from './billed-provider-execution'
import { AcademicPolicyBlockedError } from './policy-gate'
import { RetryableAgentProviderError } from './provider-execution'
import { AgentStepBlockedError, TruncatedAnswerError } from './step-errors'

describe('agent worker lease contract', () => {
  it('claims, verifies and completes a step exactly once', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'verified' }, error: null })
    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockResolvedValue({ output: 'Tekst', citations: [{ id: 's-1', url: 'https://example.test', verified: true }], provider: 'test', usage: { inputTokens: 2, outputTokens: 3 } }),
      verify: vi.fn().mockReturnValue({ status: 'verified', issues: [], evidence: [] }),
    })
    expect(result).toMatchObject({ status: 'verified', stepId: 'step-1' })
    expect(rpc).toHaveBeenNthCalledWith(1, 'claim_agent_step', { p_run_id: 'run-1', p_worker_id: 'worker-1' })
    expect(rpc).toHaveBeenNthCalledWith(2, 'complete_agent_step', expect.objectContaining({ p_step_id: 'step-1', p_status: 'verified' }))
  })

  it('persists the result before completing the step and stores only a manifest pointer', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'verified' }, error: null })
    const storeResult = vi.fn().mockResolvedValue({ manifestId: 'manifest-result-1' })
    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1', storeResult }, {
      execute: vi.fn().mockResolvedValue({ output: 'Tekst', citations: [], provider: 'test', usage: { inputTokens: 2, outputTokens: 3 } }),
      verify: vi.fn().mockReturnValue({ status: 'verified', issues: [], evidence: [] }),
    })

    expect(result).toMatchObject({ status: 'verified', stepId: 'step-1' })
    expect(storeResult).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_verification: expect.objectContaining({ resultPayloadId: 'manifest-result-1' }) }))
  })

  it('blocks a step with a cut answer once and keeps its paid usage visible, without the cut text', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })
    const storeResult = vi.fn().mockResolvedValue({ manifestId: 'manifest-1' })
    const cut = { output: 'Pola tek', citations: [], provider: 'anthropic', usage: { inputTokens: 10, outputTokens: 4096 }, billingState: 'settled' as const }
    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1', storeResult }, {
      execute: vi.fn().mockRejectedValue(new TruncatedAnswerError(cut)), verify: vi.fn(),
    })
    expect(result).toMatchObject({ status: 'blocked' })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'blocked' }))
    expect(storeResult.mock.calls[0][0].result).toMatchObject({ output: '', provider: 'anthropic', usage: cut.usage, billingState: 'settled' })
    expect(JSON.stringify([storeResult.mock.calls, rpc.mock.calls])).not.toContain('Pola tek')
  })

  it('keeps the paid usage of a blocked step that delivered nothing', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })
    const storeResult = vi.fn().mockResolvedValue({ manifestId: 'manifest-1' })
    const error = new AgentStepBlockedError('invalid_output', 'Prekratko.')
    error.billed = { output: '', citations: [], provider: 'anthropic', usage: { inputTokens: 10, outputTokens: 20 }, billingState: 'settled' }
    await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1', storeResult }, { execute: vi.fn().mockRejectedValue(error), verify: vi.fn() })
    expect(storeResult.mock.calls[0][0].result).toMatchObject({ usage: { inputTokens: 10, outputTokens: 20 }, billingState: 'settled' })
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'blocked' }))
  })

  it('does not complete a missing claim', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null })
    await expect(processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn(), verify: vi.fn(),
    })).resolves.toEqual({ status: 'idle' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('does not attempt a second completion after the backend reports a stale lease', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 1, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Agent step lease has expired' } })

    await expect(processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockResolvedValue({ output: 'Tekst', citations: [], provider: 'test', usage: { inputTokens: 1, outputTokens: 1 } }),
      verify: vi.fn().mockReturnValue({ status: 'verified', issues: [], evidence: [] }),
    })).resolves.toMatchObject({ status: 'failed', stepId: 'step-1' })

    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls.filter(([name]) => name === 'complete_agent_step')).toHaveLength(1)
  })

  it('requeues a rejected attempt and blocks the third rejection', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })
    const retry = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockResolvedValue({ output: 'Tekst', citations: [], provider: 'test', usage: { inputTokens: 1, outputTokens: 1 } }),
      verify: vi.fn().mockReturnValue({ status: 'needs_revision', issues: [], evidence: [] }),
    })
    expect(retry).toMatchObject({ status: 'retrying', stepId: 'step-1' })
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'failed', p_requeue: true }))

    const thirdRpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 3, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })
    const blocked = await processClaimedAgentStep({ db: { rpc: thirdRpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockResolvedValue({ output: 'Tekst', citations: [], provider: 'test', usage: { inputTokens: 1, outputTokens: 1 } }),
      verify: vi.fn().mockReturnValue({ status: 'needs_revision', issues: [], evidence: [] }),
    })
    expect(blocked).toMatchObject({ status: 'blocked', stepId: 'step-1' })
    expect(thirdRpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'blocked', p_requeue: false }))
  })

  it('blocks instead of marking a run failed when a required provider capability is unavailable', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'sources', verifier: 'sources_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })

    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockRejectedValue(new ProviderCapabilityError('researcher', 'web_research', 'sources')),
      verify: vi.fn(),
    })

    expect(result).toMatchObject({ status: 'blocked', stepId: 'step-1' })
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({
      p_status: 'blocked',
      p_requeue: false,
      p_verification: expect.objectContaining({ status: 'blocked' }),
    }))
  })

  it('requeues a transient provider failure until the bounded attempt limit', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })

    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockRejectedValue(Object.assign(new Error('AI usluga je privremeno nedostupna.'), { retryable: true })),
      verify: vi.fn(),
    })

    expect(result).toMatchObject({ status: 'retrying', stepId: 'step-1' })
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'failed', p_requeue: true }))
  })

  it('does not persist raw provider error messages in the run verification record', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })

    await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockRejectedValue(Object.assign(new Error('private upstream response with prompt text'), { retryable: true })),
      verify: vi.fn(),
    })

    const verification = rpc.mock.calls[1][1].p_verification
    expect(JSON.stringify(verification)).not.toContain('private upstream response')
    expect(verification.issues[0].message).toContain('privremeno')
  })

  it('does not retry a non-retryable billing or configuration failure', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })

    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockRejectedValue(new Error('Agent billing finalization unavailable.')),
      verify: vi.fn(),
    })

    expect(result).toMatchObject({ status: 'failed', stepId: 'step-1' })
    expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'failed', p_requeue: false }))
  })

  it('leaves canonical recovery pending without completing a failed placeholder', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })

    const result = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker-1', runId: 'run-1' }, {
      execute: vi.fn().mockRejectedValue(new AgentBillingReconciliationError('Billing finalizacija je nejasna.', 'pending_reconciliation')),
      verify: vi.fn(),
    })

    expect(result).toMatchObject({ status: 'reconciliation_pending', stepId: 'step-1' })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).not.toHaveBeenCalledWith('complete_agent_step', expect.anything())
  })

  it('preserves the attempt for recovery when settled result persistence is uncertain', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 0, attempt: 1, status: 'running' }], error: null })
      .mockResolvedValueOnce({ data: { status: 'failed' }, error: null })

    const result = await processClaimedAgentStep({
      db: { rpc },
      workerId: 'worker-1',
      runId: 'run-1',
      storeResult: vi.fn().mockRejectedValue(new Error('storage unavailable')),
    }, {
      execute: vi.fn().mockResolvedValue({
        output: 'Tekst',
        citations: [],
        provider: 'test',
        usage: { inputTokens: 2, outputTokens: 3 },
        billingState: 'settled',
      }),
      verify: vi.fn().mockReturnValue({ status: 'verified', issues: [], evidence: [] }),
    })

    expect(result).toMatchObject({ status: 'reconciliation_pending', stepId: 'step-1' })
    expect(rpc).not.toHaveBeenCalledWith('complete_agent_step', expect.anything())
  })
})

it('blocks for explicit plan approval without billing or automatic retry', async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: [{ step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', step_order: 4, attempt: 1, status: 'running' }], error: null })
    .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })
  const verify = vi.fn()
  const outcome = await processClaimedAgentStep({ db: { rpc }, workerId: 'worker', runId: 'run-1' }, {
    execute: vi.fn().mockRejectedValue(new PlanApprovalRequiredError()), verify,
  })
  expect(outcome.status).toBe('blocked')
  expect(verify).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({
    p_status: 'blocked', p_requeue: false, p_usage: { inputTokens: 0, outputTokens: 0 },
    p_verification: expect.objectContaining({ status: 'blocked', issues: [expect.objectContaining({ code: 'gate_finding' })] }),
  }))
})

it('completes a section step that failed before a result, scoped to the claimed section', async () => {
  // Isti uvjet kao storeAgentStepResult: rezultat mora pripadati claimanoj sekciji.
  const storeResult = vi.fn(async ({ step, result }: { step: { sectionId?: string }; result: { sectionId?: string } }) => {
    if (result.sectionId !== step.sectionId) throw new Error('Rezultat agenta ne pripada claimanoj sekciji.')
    return { manifestId: 'manifest-result-1' }
  })
  const claimed = { step_id: 'step-5', agent: 'writing', verifier: 'writing_verifier', section_id: 'uvod', step_order: 5, attempt: 1, status: 'running' }
  const blockedRpc = vi.fn()
    .mockResolvedValueOnce({ data: [claimed], error: null })
    .mockResolvedValueOnce({ data: { status: 'blocked' }, error: null })
  const blocked = await processClaimedAgentStep({ db: { rpc: blockedRpc }, workerId: 'worker-1', runId: 'run-1', storeResult }, {
    execute: vi.fn().mockRejectedValue(new AcademicPolicyBlockedError()),
    verify: vi.fn(),
  })
  expect(blocked).toMatchObject({ status: 'blocked', stepId: 'step-5' })
  expect(blockedRpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'blocked',
    p_verification: expect.objectContaining({ issues: [expect.objectContaining({ code: 'academic_policy_block' })] }) }))

  const retryRpc = vi.fn()
    .mockResolvedValueOnce({ data: [claimed], error: null })
    .mockResolvedValueOnce({ data: { status: 'running' }, error: null })
  const retry = await processClaimedAgentStep({ db: { rpc: retryRpc }, workerId: 'worker-1', runId: 'run-1', storeResult }, {
    execute: vi.fn().mockRejectedValue(new RetryableAgentProviderError('Pravila fakulteta trenutno nije moguće provjeriti.')),
    verify: vi.fn(),
  })
  expect(retry).toMatchObject({ status: 'retrying', stepId: 'step-5' })
  expect(retryRpc).toHaveBeenLastCalledWith('complete_agent_step', expect.objectContaining({ p_status: 'failed', p_requeue: true }))
  expect(storeResult).toHaveBeenCalledTimes(2)
})
