import { afterEach, describe, expect, it, vi } from 'vitest'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import { executeRecoveredProviderOperation } from './provider-execution-recovery.server'
import { AgentStepBlockedError } from './step-errors'
import { AgentBillingReconciliationError } from './billing-errors'

// Autopilot na serveru (Lekta 0215, ugovor v3): iscrpljen proracun Passa zaustavlja korak jasnom
// porukom, bez poziva providera i bez cekanja rekoncilijacije.
function operation() {
  return { userId: 'user-1', projectId: 'project-1', runId: 'run-1', requestId: 'budget-request',
    provider: 'fixture', model: 'fixture-model', attempt: 1, operation: 'provider' as const,
    execution: executionContextFixture, payload: { messages: [{ role: 'user', content: 'Synthetic input' }] },
    execute: vi.fn(async () => ({ value: { output: 'x' }, usage: { inputTokens: 1, outputTokens: 1 } })) }
}

function withReservation(status: string) {
  const fixture = executionRecoveryFixture()
  const original = fixture.rpc.getMockImplementation()!
  fixture.rpc.mockImplementation(async (name: string, params: Record<string, any>) => name === 'katedra_reserve_request'
    ? { data: { status, scope: 'pass', budget: 200_000, spent: 190_000, remaining: 10_000 }, error: null }
    : original(name, params))
  return fixture
}

afterEach(() => vi.unstubAllEnvs())

describe('proracun Passa u autopilotu na serveru', () => {
  it('v3: rezervacija nosi projekt, a budget zaustavlja korak porukom o proracunu', async () => {
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v3')
    const fixture = withReservation('budget'), input = operation()
    const failure = await executeRecoveredProviderOperation(fixture.db, input).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AgentStepBlockedError)
    expect(failure).toMatchObject({ code: 'pass_budget_exhausted', message: expect.stringMatching(/^Iskorišten je proračun ovog paketa/) })
    const reserve = fixture.rpc.mock.calls.find(([name]) => name === 'katedra_reserve_request')
    expect(reserve?.[1]).toMatchObject({ p_project_id: 'project-1' })
    expect(input.execute).not.toHaveBeenCalled()
  })

  it('negativna kontrola: rate ostaje prolazna rezervacija (released), ne blokada', async () => {
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v3')
    const fixture = withReservation('rate'), input = operation()
    const failure = await executeRecoveredProviderOperation(fixture.db, input).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AgentBillingReconciliationError)
    expect(failure).toMatchObject({ billingState: 'released' })
    expect(input.execute).not.toHaveBeenCalled()
  })

  it('negativna kontrola: bez v3 rezervacija ne salje projekt', async () => {
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const fixture = executionRecoveryFixture(), input = operation()
    await executeRecoveredProviderOperation(fixture.db, input)
    const reserve = fixture.rpc.mock.calls.find(([name]) => name === 'katedra_reserve_request')
    expect(reserve?.[1]).not.toHaveProperty('p_project_id')
  })
})
