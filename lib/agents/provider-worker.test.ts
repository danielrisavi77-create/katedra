import { describe, expect, it, vi } from 'vitest'

import type { AgentProvider } from './contracts'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import { PRODUCED_BEFORE_POLICY_BLOCK, type AgentGenerationPolicy, type AgentGenerationPolicyEvaluation } from './policy-gate'
import { RetryableAgentProviderError } from './provider-execution'
import { AgentInputUnavailableError, createProviderBackedExecutor, stepOutputTokens } from './provider-worker'
import { AgentBillingReconciliationError } from './billing-errors'
import { loadRunManuscriptContext } from './run-context-loader'

const manuscript = {
  schemaVersion: 1 as const,
  projectId: 'project-1',
  title: 'Rad',
  workType: 's' as const,
  activeSectionId: 'section-1',
  sections: [{ id: 'section-1', title: 'Uvod', kind: 'chapter' as const, order: 0, status: 'draft' as const, content: { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: 'Teza.' }] }] }, updatedAt: '2026-08-14T10:00:00.000Z' }],
  sources: [{ id: 'source-1', title: 'Izvor', urlOrDoi: 'https://example.com', verified: true }],
  meta: {},
  createdAt: '2026-08-14T10:00:00.000Z',
  updatedAt: '2026-08-14T10:00:00.000Z',
}

function billingDependencies() {
  return { db: executionRecoveryFixture().db, userId: 'user-1', model: 'agent-model' }
}

describe('provider-backed worker context', () => {
  it('runs citation verification again on the recovered original provider output', async () => {
    const fixture = executionRecoveryFixture()
    const run = vi.fn(async function* () {
      yield { type: 'completed' as const, value: { output: 'Original proposal', usage: { inputTokens: 10, outputTokens: 4 } } }
    })
    const verifyCitations = vi.fn(async citations => citations)
    const execute = createProviderBackedExecutor({ projectId: 'project-1', runId: 'run-1',
      contextRevision: executionContextFixture.contextRevision, loadContext: async () => manuscript,
      router: { providerFor: () => ({ id: 'fixture', capabilities: ['text'], run }) },
      billing: { db: fixture.db, userId: 'user-1', model: 'fixture-model' }, verifyCitations })
    const step = { id: 'step-1', agent: 'writing' as const, verifier: 'writing_verifier' as const, order: 4,
      attempt: 1 as const, status: 'running' as const,
      executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } }
    expect(await execute(step)).toEqual(await execute(step))
    expect(run).toHaveBeenCalledTimes(1)
    expect(verifyCitations).toHaveBeenCalledTimes(2)
    expect(fixture.debitCount()).toBe(1)
  })
  it.each([['writing', 4096 + 6144], ['structure', 2048 + 6144]] as const)('%s: a thinking model gets room for thinking, and the reservation covers the same cap', async (agent, cap) => {
    const fixture = executionRecoveryFixture()
    const run = vi.fn(async function* (_input: unknown) {
      yield { type: 'completed' as const, value: { output: 'Tekst.', usage: { inputTokens: 10, outputTokens: cap } } }
    })
    const execute = createProviderBackedExecutor({ projectId: 'project-1', runId: 'run-1',
      contextRevision: executionContextFixture.contextRevision, loadContext: async () => manuscript,
      router: { providerFor: () => ({ id: 'anthropic', model: 'claude-opus-5-6', capabilities: ['text'], run }) },
      billing: { db: fixture.db, userId: 'user-1' } })
    await execute({ id: 'step-1', agent, verifier: `${agent}_verifier` as const, order: 4, attempt: 1, status: 'running',
      executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })
    expect((run.mock.calls[0][0] as { payload: { maxTokens: number } }).payload.maxTokens).toBe(cap)
    const reserved = Number((fixture.rpc.mock.calls.find(([name]) => name === 'katedra_reserve_request')?.[1] as { p_estimated_charge: number }).p_estimated_charge)
    expect(reserved).toBeGreaterThanOrEqual(cap * 5)
    expect(reserved).toBeLessThan(100_000)
  })

  it('keeps the old cap for a model outside the registry and never exceeds the daily ceiling on a long input', () => {
    expect(stepOutputTokens('writing', 'gateway-model', 1_000)).toEqual({ maxTokens: 4096 })
    expect(stepOutputTokens('structure', 'gateway-model', 1_000)).toEqual({ maxTokens: 2048 })
    const long = stepOutputTokens('writing', 'claude-opus-5-6', 200_000)
    expect(long.maxTokens).toBeGreaterThan(4096)
    expect(long.maxTokens * 5 + 200_100 / 3).toBeLessThanOrEqual(100_000)
    // Ulaz koji sam trosi strop: granica teksta ostaje, nikad manja nego prije.
    expect(stepOutputTokens('writing', 'claude-opus-5-6', 400_000).maxTokens).toBe(4096)
  })

  it('refuses an answer cut at the output limit after it is settled once', async () => {
    const fixture = executionRecoveryFixture()
    const run = vi.fn(async function* () {
      yield { type: 'completed' as const, value: { output: 'Pola tek', usage: { inputTokens: 10, outputTokens: 4096 }, truncated: true } }
    })
    const execute = createProviderBackedExecutor({ projectId: 'project-1', runId: 'run-1',
      contextRevision: executionContextFixture.contextRevision, loadContext: async () => manuscript,
      router: { providerFor: () => ({ id: 'fixture', capabilities: ['text'], run }) },
      billing: { db: fixture.db, userId: 'user-1', model: 'fixture-model' } })
    const step = { id: 'step-1', agent: 'writing' as const, verifier: 'writing_verifier' as const, order: 4,
      attempt: 1 as const, status: 'running' as const,
      executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } }
    await expect(execute(step)).rejects.toMatchObject({ name: 'TruncatedAnswerError', code: 'invalid_output' })
    expect(fixture.debitCount()).toBe(1)
  })

  it('loads and validates a manuscript from private storage', async () => {
    const storage = { download: vi.fn(async () => new TextEncoder().encode(JSON.stringify({ manuscript })).buffer) }

    await expect(loadRunManuscriptContext(storage, { storagePath: 'user/project/run/manuscript-context.json', projectId: 'project-1' })).resolves.toEqual(manuscript)
  })

  it('passes only the scoped section and verified sources to the provider', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run(input) {
        const payload = JSON.stringify(input.payload)
        expect(payload).toContain('Teza.')
        expect(payload).toContain('https://example.com')
        expect(payload).toContain('Jasnija teza.')
        expect(payload).toContain('sourceCandidates')
        expect(payload).not.toContain('verifiedSources')
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      loadMaterials: async () => [{ id: 'material-1', name: 'Upute', kind: 'mentor', text: 'Jasnija teza.', warnings: [] }],
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      output: 'Nacrt.',
      provider: 'fake',
      citations: [{ id: 'source-1', verified: false }],
    })
  })

  it('passes verified outputs from earlier agents into the next provider context', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run(input) {
        const payload = JSON.stringify(input.payload)
        expect(payload).toContain('Verificirani plan')
        expect(payload).not.toContain('Neprovjereni plan')
        yield { type: 'completed', value: { output: 'Nacrt iz plana.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      loadResults: async () => [
        {
          schemaVersion: 1,
          kind: 'agent-step-result',
          materialId: 'agent-result:planning:1',
          projectId: 'project-1',
          runId: 'run-1',
          stepId: 'planning-step',
          stepOrder: 3,
          agent: 'planning',
          verifier: 'planning_verifier',
          attempt: 1,
          output: 'Verificirani plan',
          citations: [],
          verification: { status: 'verified', issues: [], evidence: [] },
          provider: 'planner',
          usage: { inputTokens: 8, outputTokens: 6 },
          createdAt: '2026-08-16T10:00:00.000Z',
          expiresAt: '2026-08-19T10:00:00.000Z',
        },
        {
          schemaVersion: 1,
          kind: 'agent-step-result',
          materialId: 'agent-result:bad:1',
          projectId: 'project-1',
          runId: 'run-1',
          stepId: 'bad-step',
          stepOrder: 2,
          agent: 'structure',
          verifier: 'structure_verifier',
          attempt: 1,
          output: 'Neprovjereni plan',
          citations: [],
          verification: { status: 'needs_revision', issues: [], evidence: [] },
          provider: 'planner',
          usage: { inputTokens: 8, outputTokens: 6 },
          createdAt: '2026-08-16T10:00:00.000Z',
          expiresAt: '2026-08-19T10:00:00.000Z',
        },
      ],
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'run-1:writing:section-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 4, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      output: 'Nacrt iz plana.',
      inputArtifactIds: ['agent-result:planning:1'],
    })
  })

  it('uses the billing lifecycle when worker billing is configured', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Naplaćeni nacrt.', usage: { inputTokens: 4, outputTokens: 5 } } }
      },
    }
    const { db, rpc } = executionRecoveryFixture()
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      router: { providerFor: () => provider },
      billing: { db, userId: 'user-1', model: 'agent-model' },
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({ output: 'Naplaćeni nacrt.' })
    expect(rpc).toHaveBeenCalledWith('claim_agent_provider_execution', expect.objectContaining({
      p_identity: expect.objectContaining({ requestId: 'run-1:step-1:1', projectId: 'project-1' }),
    }))
  })

  it('records the billed model in provider telemetry', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const provider: AgentProvider = {
        id: 'fake-provider',
        model: 'provider-model',
        capabilities: ['text'],
        async *run() {
          yield { type: 'completed', value: { output: 'Telemetrijski nacrt.', usage: { inputTokens: 4, outputTokens: 5 } } }
        },
      }
      const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
        projectId: 'project-1',
        runId: 'run-1',
        loadContext: async () => manuscript,
        router: { providerFor: () => provider },
        billing: { db: billingDependencies().db, userId: 'user-1', model: 'fallback-model' },
      })

      await execute({ id: 'step-telemetry', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })

      const events = info.mock.calls
        .map(([line]) => {
          try { return JSON.parse(String(line)) as Record<string, unknown> } catch { return null }
        })
        .filter((event): event is Record<string, unknown> => Boolean(event))
      expect(events).toContainEqual(expect.objectContaining({ eventName: 'agent_provider_completed', model: 'provider-model' }))
    } finally {
      info.mockRestore()
    }
  })

  it('keeps a DOI as DOI evidence instead of labeling it as a URL', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => ({ ...manuscript, sources: [{ id: 'source-doi', title: 'DOI izvor', urlOrDoi: '10.1234/example', verified: true }] }),
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      citations: [{ id: 'source-doi', doi: '10.1234/example', verified: false }],
    })
  })

  it('normalizes DOI URLs from the manuscript before building inherited evidence', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => ({ ...manuscript, sources: [{ id: 'source-doi-url', title: 'DOI URL izvor', urlOrDoi: 'https://doi.org/10.1234/example', verified: true }] }),
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      citations: [{ id: 'source-doi-url', doi: '10.1234/example', verified: false }],
    })
  })

  it('does not treat inherited manuscript sources as independently verified without a verifier', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => ({ ...manuscript, sources: [{ id: 'source-unchecked', title: 'Nepotvrđen izvor', urlOrDoi: '10.1234/example', verified: true }] }),
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      citations: [{ id: 'source-unchecked', doi: '10.1234/example', verified: false }],
    })
  })

  it('replaces provider citation trust with the independent verification result', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield {
          type: 'completed',
          value: {
            output: JSON.stringify({
              output: 'Nacrt s novim izvorom.',
              citations: [{ id: 'source-new', doi: '10.1000/example', verified: true }],
              claims: [{ id: 'claim-new', text: 'Nacrt s novim izvorom.', citationIds: ['source-new'] }],
            }),
            usage: { inputTokens: 10, outputTokens: 4 },
          },
        }
      },
    }
    const verifyCitations = vi.fn(async (citations) => citations.map((citation) => ({
      ...citation,
      verified: citation.id === 'source-new',
      verification: { status: citation.id === 'source-new' ? 'verified' : 'needs_review', method: 'crossref', checkedAt: '2026-08-16T12:00:00.000Z' },
    })))
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      verifyCitations,
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      citations: expect.arrayContaining([expect.objectContaining({ id: 'source-new', verified: true, verification: expect.objectContaining({ status: 'verified' }) })]),
    })
    expect(verifyCitations).toHaveBeenCalled()
  })

  it('runs claim passages through the independent verifier before returning the result', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield {
          type: 'completed',
          value: {
            output: JSON.stringify({
              output: 'Nacrt s dokazom.',
              citations: [{ id: 'source-1', doi: '10.1000/example', verified: false }],
              claims: [{ id: 'claim-1', text: 'Tvrdnja.', citationIds: ['source-1'], support: [{ citationId: 'source-1', quote: 'Odlomak.', locator: 'p. 4' }] }],
            }),
            usage: { inputTokens: 10, outputTokens: 4 },
          },
        }
      },
    }
    const verifyCitations = vi.fn(async (citations) => citations.map((citation) => ({
      ...citation,
      verified: true,
      verification: { status: 'verified', method: 'crossref', checkedAt: '2026-08-16T12:00:00.000Z' },
    })))
    const verifyPassages = vi.fn(async ({ claims }) => claims.map((claim) => ({
      ...claim,
      support: claim.support?.map((support) => ({
        ...support,
        verification: { status: 'verified' as const, method: 'independent_gateway' as const, checkedAt: '2026-08-16T12:00:00.000Z', claimSupported: 'supported' as const },
      })),
    })))
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      verifyCitations,
      verifyPassages,
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({
      claims: [{ support: [{ verification: { status: 'verified', claimSupported: 'supported' } }] }],
    })
    expect(verifyPassages).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', runId: 'run-1', requestId: 'run-1:step-1:1:passage', agent: 'writing_verifier', attempt: 1 }))
  })

  it('records verifier provider, usage and outcome without logging manuscript content', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const provider: AgentProvider = {
        id: 'fake',
        capabilities: ['text'],
        async *run() {
          yield {
            type: 'completed',
            value: {
              output: JSON.stringify({
                output: 'Nacrt s dokazom.',
                citations: [{ id: 'source-1', doi: '10.1000/example', verified: false }],
                claims: [{ id: 'claim-1', text: 'Tajna tvrdnja.', citationIds: ['source-1'], support: [{ citationId: 'source-1', quote: 'Tajni citat.' }] }],
              }),
              usage: { inputTokens: 10, outputTokens: 4 },
            },
          }
        },
      }
      const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
        projectId: 'project-1',
        runId: 'run-1',
        loadContext: async () => manuscript,
        verifyPassages: async ({ claims }) => ({
          claims: claims.map((claim) => ({
            ...claim,
            support: claim.support?.map((support) => ({
              ...support,
              verification: { status: 'verified' as const, method: 'independent_gateway' as const, checkedAt: '2026-08-16T12:00:00.000Z', claimSupported: 'supported' as const },
            })),
          })),
          provider: 'independent-verifier',
          model: 'verifier-model',
          usage: { inputTokens: 80, outputTokens: 20 },
          billingState: 'settled' as const,
          charged: 180,
          outcome: 'verified' as const,
        }),
        router: { providerFor: () => provider },
        billing: billingDependencies(),
      })

      await execute({ id: 'step-verified', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })

      const passageLog = info.mock.calls
        .map(([line]) => typeof line === 'string' ? line : '')
        .map((line) => {
          try { return JSON.parse(line) as Record<string, unknown> } catch { return null }
        })
        .find((event) => event?.eventName === 'agent_passage_verifier_completed')
      expect(passageLog).toMatchObject({
        requestId: 'run-1:step-verified:1:passage',
        provider: 'independent-verifier',
        model: 'verifier-model',
        inputTokens: 80,
        outputTokens: 20,
        charged: 180,
        billingState: 'settled',
        outcome: 'verified',
      })
      expect(JSON.stringify(passageLog)).not.toContain('Tajna')
    } finally {
      info.mockRestore()
    }
  })

  it('keeps scan images as provider-native attachments instead of embedding base64 in text context', async () => {
    const provider: AgentProvider = {
      id: 'vision',
      capabilities: ['text', 'vision'],
      async *run(input) {
        const payload = input.payload as { messages: Array<{ content: string }>; images?: Array<{ mimeType: string; data: string }> }
        expect(payload.images).toEqual([{ mimeType: 'image/png', data: 'iVBORw==' }])
        expect(payload.messages[0].content).not.toContain('iVBORw==')
        yield { type: 'completed', value: { output: 'Analiza skena.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      loadMaterials: async () => [{ id: 'scan-1', name: 'Sken', kind: 'scan', warnings: [], image: { mimeType: 'image/png', data: 'iVBORw==' } }],
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-vision', agent: 'intake', verifier: 'intake_verifier', order: 0, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({ output: 'Analiza skena.' })
  })

  it('uses the selected provider model for billing attribution', async () => {
    const provider: AgentProvider = {
      id: 'research-gateway',
      model: 'research-model',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Rezultat.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const { db, rpc } = executionRecoveryFixture()
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      router: { providerFor: () => provider },
      billing: { db, userId: 'user-1', model: 'default-model' },
    })

    await execute({ id: 'step-model', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })

    expect(rpc).toHaveBeenCalledWith('claim_agent_provider_execution', expect.objectContaining({ p_identity: expect.objectContaining({ model: 'research-model' }) }))
  })

  it('bounds the default billing request id when a section id is long', async () => {
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run() {
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const { db, rpc } = executionRecoveryFixture()
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      router: { providerFor: () => provider },
      billing: { db, userId: 'user-1', model: 'agent-model' },
    })

    await execute({ id: `run-1:writing:${'x'.repeat(200)}`, agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })

    const reservation = (rpc.mock.calls as unknown as Array<[string, Record<string, unknown>]>).find(([name]) => name === 'katedra_reserve_request')?.[1]
    expect(reservation.p_request_id).toHaveLength(78)
    expect(reservation.p_request_id).toMatch(/^katedra-agent-[a-f0-9]{64}$/)
  })
})

describe('provider-backed worker: vrsta istraživanja u uputi', () => {
  const systemFor = async (researchKind?: 'empirijski' | 'teorijski') => {
    let system = ''
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run(input) {
        system = (input.payload as { system: string }).system
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      // Završni rad bez priloženih podataka: razina traži redak PODACI.
      loadContext: async () => ({ ...manuscript, workType: 'z' as const, title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine', sources: [], meta: { unitId: 'fpzg-politologija-zavrsni', ...(researchKind ? { researchKind } : {}) } }),
      runMode: 'autonomous',
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })
    await execute({ id: 'step-1', agent: 'planning', verifier: 'planning_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })
    return system
  }

  it('teorijski rad dobiva redak bez podataka i zabranu metodologije, uzorka i kodiranja', async () => {
    const system = await systemFor('teorijski')
    expect(system).toContain('PODACI: student nije priložio skup podataka, a rad je teorijski.')
    expect(system).toContain('VRSTA ISTRAŽIVANJA: teorijski rad.')
    expect(system).not.toContain('Bez podataka planiraj metodologiju i plan analize')
    expect(system).not.toContain('VRSTA ISTRAŽIVANJA: empirijski rad.')
  })

  it('kontrola: studentova vrsta "empirijski" zadržava planiranje metodologije', async () => {
    const system = await systemFor('empirijski')
    expect(system).toContain('Bez podataka planiraj metodologiju i plan analize')
    expect(system).toContain('VRSTA ISTRAŽIVANJA: empirijski rad.')
    expect(system).not.toContain('a rad je teorijski.')
  })
})

describe('provider-backed worker doctrine', () => {
  it.each(['absent', 'loaded'] as const)('builds the system prompt with %s optional loaders', async (loaderState) => {
    let payload: { system: string; messages: { content: string }[] } | undefined
    const provider: AgentProvider = {
      id: 'fake',
      capabilities: ['text'],
      async *run(input) {
        payload = input.payload as typeof payload
        yield { type: 'completed', value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
      },
    }
    const execute = createProviderBackedExecutor({
      contextRevision: executionContextFixture.contextRevision,
      projectId: 'project-1',
      runId: 'run-1',
      loadContext: async () => manuscript,
      ...(loaderState === 'absent' ? {} : {
        loadProfileHint: async () => ({ label: 'FPZG', citation: 'fpzg' }),
      }),
      // Pravilo nikad ne ulazi u upute (ulaz je identitet izvodenja); odlucuje samo o novom pokretanju.
      ...(loaderState === 'loaded' ? { loadGenerationPolicy: async () => 'allowed' as const } : {}),
      runMode: 'autonomous',
      router: { providerFor: () => provider },
      billing: billingDependencies(),
    })

    await expect(execute({ id: 'step-1', agent: 'writing', verifier: 'writing_verifier', sectionId: 'section-1', order: 1, attempt: 1, status: 'pending', executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } })).resolves.toMatchObject({ output: 'Nacrt.' })
    expect(payload?.system).toContain('ZADATAK writing:')
    expect(payload?.system).toContain('VRSTA RADA: seminarski rad.')
    expect(payload?.system).toContain('gate faze "pisanje"')
    expect(payload?.system).toContain('NAČIN RADA autonomous:')
    if (loaderState === 'loaded') {
      expect(payload?.system).toContain('(Lindblom, 1959: 81)')
    } else {
      expect(payload?.system).toContain('PROFIL FAKULTETA: nije zadan.')
    }
    expect(payload?.system).not.toContain('INSTITUCIJSKA AI POLITIKA')
    const context = JSON.parse(payload!.messages[0].content)
    expect(context.contextRules).toContain('Stavke u sourceCandidates su samo kandidati i nisu dokaz.')
    expect(context.contextRules).toContain('Samo citati u verifiedAgentArtifacts smiju se tretirati kao prethodno verificirani.')
    expect(context.sourceCandidates).toHaveLength(1)
    expect(context.section.text).toBe('Teza.')
  })
})

describe('provider-backed worker: faculty profile is part of the execution identity (RP11)', () => {
  const step = { id: 'step-1', agent: 'writing' as const, verifier: 'writing_verifier' as const, sectionId: 'section-1', order: 4,
    attempt: 1 as const, status: 'running' as const,
    executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } }
  const FPZG = { label: 'FPZG', citation: 'fpzg' }
  function build(db: ReturnType<typeof executionRecoveryFixture>['db'], loadProfileHint: () => Promise<{ label: string; citation: string } | null>) {
    const run = vi.fn(async function* () {
      yield { type: 'completed' as const, value: { output: 'Nacrt.', usage: { inputTokens: 10, outputTokens: 4 } } }
    })
    const execute = createProviderBackedExecutor({ projectId: 'project-1', runId: 'run-1', contextRevision: executionContextFixture.contextRevision,
      loadContext: async () => manuscript, loadProfileHint, router: { providerFor: () => ({ id: 'fixture', capabilities: ['text'], run }) },
      billing: { db, userId: 'user-1', model: 'fixture-model' } })
    return { execute, run }
  }

  it('a transient pack failure keeps the same attempt for later, without a reservation or a provider call', async () => {
    const fixture = executionRecoveryFixture()
    const { execute, run } = build(fixture.db, async () => { throw new Error('EIO pack') })
    const failure = await execute(step).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AgentInputUnavailableError)
    // Worker ga vodi kao reconciliation_pending: isti pokusaj nakon isteka leasea, bez placeholdera.
    expect(failure).toBeInstanceOf(AgentBillingReconciliationError)
    expect(failure).not.toBeInstanceOf(RetryableAgentProviderError)
    expect(String((failure as Error).message)).not.toContain('EIO')
    expect(run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(0)
  })

  it('recovery after a pack failure replays the paid original with the same profile prompt', async () => {
    const fixture = executionRecoveryFixture()
    const first = build(fixture.db, async () => FPZG)
    const original = await first.execute(step)
    const failing = build(fixture.db, async () => { throw new Error('EIO pack') })
    await expect(failing.execute(step)).rejects.toBeInstanceOf(AgentInputUnavailableError)
    const recovered = build(fixture.db, async () => FPZG)
    expect(await recovered.execute(step)).toEqual(original)
    expect(first.run).toHaveBeenCalledTimes(1)
    expect(failing.run).not.toHaveBeenCalled()
    expect(recovered.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
  })

  it('negative control: the old null fallback changes the prompt and cannot recover the paid original', async () => {
    const fixture = executionRecoveryFixture()
    const first = build(fixture.db, async () => FPZG)
    await first.execute(step)
    // Stari put (.catch(() => null)) davao je upute bez profila: drugi ulazni otisak istog pokusaja.
    // Kanonski claim vidi sukob identiteta: placeni original ostaje zaglavljen u reconciliationu.
    const fallback = build(fixture.db, async () => null)
    const conflict = await fallback.execute(step).catch((error: unknown) => error)
    expect(conflict).toBeInstanceOf(AgentBillingReconciliationError)
    expect(conflict).not.toBeInstanceOf(AgentInputUnavailableError)
    expect(conflict).toMatchObject({ billingState: 'pending_reconciliation' })
    expect(fallback.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
  })
})

describe('provider-backed worker and the faculty rule (recovery before policy)', () => {
  const BLOCKED: AgentGenerationPolicyEvaluation = {
    state: 'blocked',
    resolved: { capability: 'generate_large_sections', stance: 'banned', effective: 'blocked', sourceFactId: 'fpzg-ai-2026' },
    decision: { effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false },
  }
  const writingStep = { id: 'step-1', agent: 'writing' as const, verifier: 'writing_verifier' as const, sectionId: 'section-1', order: 4,
    attempt: 1 as const, status: 'running' as const,
    executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt } }
  function build(db: ReturnType<typeof executionRecoveryFixture>['db'], loadGenerationPolicy: () => Promise<AgentGenerationPolicy | AgentGenerationPolicyEvaluation>) {
    const run = vi.fn(async function* () {
      yield { type: 'completed' as const, value: { output: 'Nacrt poglavlja.', usage: { inputTokens: 10, outputTokens: 4 } } }
    })
    const execute = createProviderBackedExecutor({ projectId: 'project-1', runId: 'run-1',
      contextRevision: executionContextFixture.contextRevision, loadContext: async () => manuscript,
      router: { providerFor: () => ({ id: 'fixture', capabilities: ['text'], run }) },
      billing: { db, userId: 'user-1', model: 'fixture-model' }, loadGenerationPolicy })
    return { execute, run }
  }

  it('replays the paid response when the rule changed between the attempt and recovery, instead of an identity conflict', async () => {
    const fixture = executionRecoveryFixture()
    const first = build(fixture.db, async () => 'allowed')
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(writingStep)).rejects.toThrow()
    expect(fixture.debitCount()).toBe(1)
    // Staro ponasanje: blokada je dodala zastitu u upute, otisak ulaza se promijenio, claim je javio
    // sukob identiteta i korak je zauvijek ostao u rekoncilijaciji uz placen, neisporucen odgovor.
    const resumed = build(fixture.db, async () => BLOCKED)
    const result = await resumed.execute(writingStep)
    expect(result).toMatchObject({ output: 'Nacrt poglavlja.', policyNotice: { kind: 'produced_before_policy_block', message: PRODUCED_BEFORE_POLICY_BLOCK } })
    expect(resumed.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
  })

  it('does not start a new writing call under a block or an unreadable rule, and charges nothing', async () => {
    const blockedFixture = executionRecoveryFixture()
    const blocked = build(blockedFixture.db, async () => BLOCKED)
    await expect(blocked.execute(writingStep)).rejects.toMatchObject({ code: 'academic_policy_block', policy: { sourceFactId: 'fpzg-ai-2026' } })
    const unreadableFixture = executionRecoveryFixture()
    const unreadable = build(unreadableFixture.db, async () => { throw new Error('pack') })
    await expect(unreadable.execute(writingStep)).rejects.toBeInstanceOf(RetryableAgentProviderError)
    for (const fixture of [blockedFixture, unreadableFixture]) {
      expect(fixture.rpc.mock.calls.map(([name]) => name).filter((name) => name !== 'claim_agent_provider_execution')).toEqual([])
      expect(fixture.debitCount()).toBe(0)
    }
    expect(blocked.run).not.toHaveBeenCalled()
    expect(unreadable.run).not.toHaveBeenCalled()
    // Negativna kontrola: korak koji ne pise tekst rada ne cita pravilo i radi kao prije.
    const review = build(executionRecoveryFixture().db, async () => BLOCKED)
    await expect(review.execute({ ...writingStep, agent: 'review', verifier: 'review_verifier' })).resolves.toMatchObject({ output: 'Nacrt poglavlja.' })
    expect(review.run).toHaveBeenCalledOnce()
  })
})
