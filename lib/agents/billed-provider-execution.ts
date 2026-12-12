import type { AgentInput, AgentProvider, AgentResultV1, UsageRecord } from './contracts'
import { executeAgentProvider, type AgentProviderExecutionOptions } from './provider-execution'
import { executeRecoveredProviderOperation, type ProviderExecutionContext, type RecoverableOperation } from './provider-execution-recovery.server'
import type { TrackedUploadClient } from './tracked-upload'
import { logAiEvent } from '../observability/ai-events'
export { AgentBillingReconciliationError } from './billing-errors'

export type BillingDatabase = TrackedUploadClient
export interface BilledOperationResult<T> {
  value: T
  usage: UsageRecord
  billingState: 'settled'
  charged: number
  /** Trenutak kanonskog pokretanja izvodenja; oporavak istog kljuca vraca isti. */
  createdAt?: string
}

export async function executeBilledAgentProvider(
  db: BillingDatabase,
  input: {
    provider: AgentProvider
    agentInput: AgentInput
    userId: string
    projectId: string
    requestId: string
    agent?: string
    model: string
    execution: ProviderExecutionContext
    maxOutputTokens?: number
    providerOptions?: AgentProviderExecutionOptions
    /** Vidi RecoverableOperation.authorizeStart: samo za novo pokretanje, nikad za oporavak. */
    authorizeStart?: () => Promise<void> | void
    /**
     * Najdulje trajanje poziva providera, racunano u trenutku poziva. Signal ide samo provideru, ne u
     * otisak ulaza, pa ne mijenja identitet izvodenja ni oporavak.
     */
    providerTimeoutMs?: () => number | undefined
    /**
     * Javlja kad je izvodenje nastalo (kanonski `createdAt`, isti pri oporavku). Ne ide u rezultat ni u otisak ulaza;
     * autopilot njime ogranicava odgodu koraka od zadnjeg placenog dijela.
     */
    onSettled?: (meta: { createdAt?: string }) => void
  },
): Promise<Omit<AgentResultV1, 'agent'>> {
  const billed = await executeBilledOperation(db, {
    operation: 'provider',
    execution: input.execution,
    provider: input.provider.id,
    model: input.model,
    agent: input.agent,
    runId: input.agentInput.runId,
    attempt: input.agentInput.attempt,
    payload: input.agentInput.payload,
    userId: input.userId,
    projectId: input.projectId,
    requestId: input.requestId,
    maxOutputTokens: input.maxOutputTokens,
    authorizeStart: input.authorizeStart,
    execute: async () => {
      const timeoutMs = input.providerTimeoutMs?.()
      if (timeoutMs === undefined) {
        const result = await executeAgentProvider(input.provider, input.agentInput, input.providerOptions)
        return { value: result, usage: result.usage }
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), Math.max(1, Math.floor(timeoutMs)))
      try {
        const payload = input.agentInput.payload
        const withSignal = payload && typeof payload === 'object' && !Array.isArray(payload)
          ? { ...input.agentInput, payload: { ...(payload as Record<string, unknown>), signal: controller.signal } }
          : input.agentInput
        const result = await executeAgentProvider(input.provider, withSignal, input.providerOptions)
        return { value: result, usage: result.usage }
      } finally {
        clearTimeout(timer)
      }
    },
  })
  input.onSettled?.({ ...(billed.createdAt ? { createdAt: billed.createdAt } : {}) })
  return { ...billed.value, usage: billed.usage, billingState: billed.billingState }
}

export async function executeBilledOperation<T>(db: BillingDatabase, input: RecoverableOperation<T> & { agent?: string }): Promise<BilledOperationResult<T>> {
  const startedAt = Date.now()
  const result = await executeRecoveredProviderOperation(db, input)
  logAiEvent({ eventName: 'agent_billing_settled', requestId: input.requestId, userId: input.userId,
    projectId: input.projectId, runId: input.runId, agent: input.agent, provider: input.provider,
    model: input.model, attempt: input.attempt, charged: result.charged,
    inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
    billingState: 'settled', outcome: 'settled', latencyMs: Date.now() - startedAt })
  return result
}
