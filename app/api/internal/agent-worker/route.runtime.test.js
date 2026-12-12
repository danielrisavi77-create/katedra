import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createAnthropicAgentProvider: vi.fn(),
  createGatewayAgentProvider: vi.fn(),
  createProviderRouter: vi.fn(),
  createProviderBackedExecutor: vi.fn(),
  runAgentWorkerLoop: vi.fn(),
  loadRunManuscriptContext: vi.fn(),
  loadActiveRunManuscriptContext: vi.fn(),
  loadActiveRunContextSnapshot: vi.fn(),
  manifestStore: { list: vi.fn() },
  loadRunContextSnapshot: vi.fn(),
  loadRunMaterialContexts: vi.fn(),
  runContextStoragePaths: vi.fn(),
  verifyAgentResult: vi.fn(),
  storeAgentStepResult: vi.fn(),
  loadAgentRunResults: vi.fn(),
  packProfileHint: vi.fn(),
  executeBilledAgentProvider: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/agents/anthropic-provider', () => ({ createAnthropicAgentProvider: mocks.createAnthropicAgentProvider }))
vi.mock('@/lib/agents/provider-gateway', () => ({ createGatewayAgentProvider: mocks.createGatewayAgentProvider }))
vi.mock('@/lib/agents/provider-router', () => ({ createProviderRouter: mocks.createProviderRouter }))
vi.mock('@/lib/agents/provider-worker', () => ({ createProviderBackedExecutor: mocks.createProviderBackedExecutor }))
vi.mock('@/lib/agents/worker-loop', () => ({ runAgentWorkerLoop: mocks.runAgentWorkerLoop }))
vi.mock('@/lib/agents/run-context-loader', () => ({
  createSupabaseRunPayloadManifestStore: () => mocks.manifestStore,
  loadRunManuscriptContext: mocks.loadRunManuscriptContext,
  loadRunContextSnapshot: mocks.loadRunContextSnapshot,
  loadRunMaterialContexts: mocks.loadRunMaterialContexts,
}))
vi.mock('@/lib/agents/run-context-access', () => ({ loadActiveRunManuscriptContext: mocks.loadActiveRunManuscriptContext, loadActiveRunContextSnapshot: mocks.loadActiveRunContextSnapshot }))
vi.mock('@/lib/agents/run-context', () => ({ runContextStoragePaths: mocks.runContextStoragePaths }))
vi.mock('@/lib/agents/verifier', () => ({ verifyAgentResult: mocks.verifyAgentResult }))
vi.mock('@/lib/agents/run-result-storage', () => ({ storeAgentStepResult: mocks.storeAgentStepResult, loadAgentRunResults: mocks.loadAgentRunResults }))
vi.mock('@/lib/agents/pack-profile.server', () => ({ packProfileHint: mocks.packProfileHint, packProfileRecord: async () => null }))
// Kanonsko izvodenje (claim, oporavak, naplata) ima vlastite testove; ovdje se zamjenjuje da test
// zada je li pod kljucem vec postojao naplaceni odgovor (oporavak) ili je ovo novo pokretanje.
vi.mock('@/lib/agents/billed-provider-execution', async (importOriginal) => ({ ...(await importOriginal()), executeBilledAgentProvider: mocks.executeBilledAgentProvider }))

const run = {
  run_id: 'run-1',
  user_id: 'user-1',
  project_id: 'project-1',
  source_policy: 'uploaded_only',
  status: 'running',
}

function request(body = { runId: 'run-1' }) {
  return new Request('http://localhost/api/internal/agent-worker', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-katedra-agent-worker-token': 'worker-secret',
      'x-request-id': 'worker-request-1',
    },
    body: JSON.stringify(body),
  })
}

function database(runRecord = run) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    async maybeSingle() { return { data: runRecord, error: null } },
  }
  return {
    from: vi.fn(() => query),
    storage: { from: vi.fn(() => ({ download: vi.fn() })) },
  }
}

async function loadRoute() {
  vi.resetModules()
  return import('./route')
}

beforeEach(() => {
  vi.stubEnv('KATEDRA_GATE_VERIFIER_URL', '')
  vi.stubEnv('KATEDRA_GATE_VERIFIER_TOKEN', '')
  vi.stubEnv('KATEDRA_GATE_VERIFIER_REQUIRED', 'false')
  vi.stubEnv('KATEDRA_AGENT_RUNS_ENABLED', 'true')
  vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
  vi.stubEnv('KATEDRA_MATERIALS_ENABLED', 'true')
  vi.stubEnv('KATEDRA_AGENT_WORKER_TOKEN', 'worker-secret')
  vi.stubEnv('KATEDRA_AGENT_WORKER_CRON_SECRET', 'cron-secret')
  vi.stubEnv('KATEDRA_WORKER_APP_URL', 'https://worker.example.test')
  vi.stubEnv('KATEDRA_MATERIAL_DELETE_RPC_CONTRACT', 'v1')
  vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
  vi.stubEnv('KATEDRA_RATE_LIMIT_STORE', 'supabase')
  vi.stubEnv('KATEDRA_AGENT_MODEL', 'claude-sonnet-5')
  vi.stubEnv('ANTHROPIC_API_KEY', 'provider-secret')
  mocks.createAdminClient.mockReturnValue(database())
  mocks.createAnthropicAgentProvider.mockReturnValue({ id: 'anthropic', capabilities: ['text'] })
  mocks.createGatewayAgentProvider.mockReturnValue({ id: 'gateway', capabilities: ['text'] })
  mocks.createProviderRouter.mockReturnValue({ providerFor: vi.fn() })
  mocks.createProviderBackedExecutor.mockReturnValue(vi.fn())
  mocks.runAgentWorkerLoop.mockResolvedValue({ status: 'retrying', stepsProcessed: 1, lastStepId: 'step-1' })
  mocks.runContextStoragePaths.mockReturnValue({ storagePath: 'user/project/run/context.json' })
  mocks.storeAgentStepResult.mockResolvedValue({ ok: true, value: { manifestId: 'manifest-1' } })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/internal/agent-worker runtime contract', () => {
  it('passes the actual service client through to canonical result allocation', async () => {
    const db = database()
    db.rpc = vi.fn(async () => ({ data: null, error: { code: '40901' } }))
    mocks.createAdminClient.mockReturnValue(db)
    const actual = await vi.importActual('@/lib/agents/run-result-storage')
    mocks.storeAgentStepResult.mockImplementation(actual.storeAgentStepResult)
    const { POST } = await loadRoute()
    await POST(request())
    const { storeResult } = mocks.runAgentWorkerLoop.mock.calls.at(-1)[0]
    await expect(storeResult({ step: { id: 'step-1', agent: 'writing', attempt: 1 }, result: { output: 'Private test result' }, verification: { status: 'verified' } })).rejects.toThrow()
    expect(db.rpc).toHaveBeenCalledWith('reserve_agent_result_payload', expect.objectContaining({ p_user_id: 'user-1', p_run_id: 'run-1', p_step_id: 'step-1' }))
  })
  it('rejects revoked context before reading approval or invoking a provider', async () => {
    mocks.loadActiveRunContextSnapshot.mockRejectedValueOnce(new Error('Context revoked'))
    mocks.loadRunContextSnapshot.mockResolvedValueOnce({ manuscript: { sections: [], sources: [] } })
    const executeProvider = vi.fn()
    mocks.createProviderBackedExecutor.mockReturnValue(executeProvider)
    const { POST } = await loadRoute()
    await POST(request())
    const { execute } = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    await expect(execute({ id: 'writing', agent: 'writing', order: 4 })).rejects.toThrow('Context revoked')
    expect(mocks.loadRunContextSnapshot).not.toHaveBeenCalled()
    expect(executeProvider).not.toHaveBeenCalled()
  })
  it('loads manuscript context through canonical active-manifest authority', async () => {
    const manuscript = { sections: [], sources: [] }
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'original-revision' })
    mocks.loadAgentRunResults.mockResolvedValue([])
    const { POST } = await loadRoute()
    await POST(request())
    const { execute } = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    await execute({ id: 'intake', agent: 'intake', order: 0 })
    const executorOptions = mocks.createProviderBackedExecutor.mock.calls[0][0]
    expect(await executorOptions.loadContext()).toBe(manuscript)
    expect(executorOptions.contextRevision).toBe('original-revision')
    expect(mocks.loadAgentRunResults).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ excludeStepId: 'intake' }))
    expect(mocks.loadActiveRunContextSnapshot).toHaveBeenCalledTimes(1)
    expect(mocks.loadActiveRunContextSnapshot).toHaveBeenCalledWith(
      mocks.manifestStore,
      expect.objectContaining({ download: expect.any(Function) }),
      { runId: run.run_id, projectId: run.project_id, userId: run.user_id, bucket: 'katedra-temporary-materials' },
    )
    expect(mocks.loadRunManuscriptContext).not.toHaveBeenCalled()
  })

  it('passes the 150 second provider timeout and returns the request id', async () => {
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(200)
    expect(response.headers.get('x-request-id')).toBe('worker-request-1')
    expect(mocks.createAnthropicAgentProvider).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'provider-secret',
      model: 'claude-opus-5-5',
      timeoutMs: 150_000,
    }))
    expect(mocks.runAgentWorkerLoop).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', workerId: expect.any(String), storeResult: expect.any(Function) }),
      expect.objectContaining({ execute: expect.any(Function), verify: expect.any(Function) }),
      { maxSteps: 1 },
    )
  })

  it('picks each agent model through the server-side router by role', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-secret')
    mocks.createAnthropicAgentProvider.mockImplementation(({ id, model }) => ({ id, model, capabilities: ['text'] }))
    const { POST } = await loadRoute()

    await POST(request())

    expect(mocks.createAnthropicAgentProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'anthropic', model: 'claude-opus-5-5' }))
    expect(mocks.createAnthropicAgentProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'anthropic-checks', model: 'claude-haiku-5-5' }))
    const { providers, assignments } = mocks.createProviderRouter.mock.calls[0][0]
    expect(assignments).toEqual({
      intake: 'anthropic-checks', sources: 'anthropic-checks', structure: 'anthropic', planning: 'anthropic',
      writing: 'anthropic', citation: 'anthropic-checks', review: 'google-final_review', export: 'anthropic-checks',
    })
    expect(providers.find((provider) => provider.id === 'google-final_review')).toMatchObject({ model: 'gemini-4-carbon' })
  })

  it('never lets the writer review itself: with only an Anthropic key the review agent gets a different Claude model', async () => {
    mocks.createAnthropicAgentProvider.mockImplementation(({ id, model }) => ({ id, model, capabilities: ['text'] }))
    const { POST } = await loadRoute()

    await POST(request())

    const { providers, assignments } = mocks.createProviderRouter.mock.calls[0][0]
    expect(assignments.writing).toBe('anthropic')
    expect(assignments.review).toBe('anthropic-final_review')
    expect(providers.find((provider) => provider.id === 'anthropic').model).toBe('claude-opus-5-5')
    expect(providers.find((provider) => provider.id === 'anthropic-final_review').model).toBe('claude-sonnet-5-5')
  })

  it('keeps scan intake on the approved Anthropic vision path when the checks model is another provider', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-secret')
    vi.stubEnv('KATEDRA_MODEL_CHECKS', 'gemini-3.8-flash')
    vi.stubEnv('KATEDRA_MODEL_CHECKS_FALLBACKS', 'claude-haiku-5-5')
    vi.stubEnv('KATEDRA_ANTHROPIC_VISION_ENABLED', 'true')
    mocks.createAnthropicAgentProvider.mockImplementation(({ id, model, enableVision }) => ({ id, model, capabilities: enableVision ? ['text', 'vision'] : ['text'] }))
    const { POST } = await loadRoute()

    await POST(request())

    const { providers, assignments } = mocks.createProviderRouter.mock.calls[0][0]
    expect(assignments.citation).toBe('google-checks')
    expect(assignments.intake).toBe('anthropic-vision')
    expect(providers.find((provider) => provider.id === 'anthropic-vision')).toMatchObject({ model: 'claude-haiku-5-5', capabilities: ['text', 'vision'] })
  })

  it('leaves intake on the checks model when vision is not enabled', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-secret')
    vi.stubEnv('KATEDRA_MODEL_CHECKS', 'gemini-3.8-flash')
    vi.stubEnv('KATEDRA_ANTHROPIC_VISION_ENABLED', 'false')
    const { POST } = await loadRoute()

    await POST(request())

    expect(mocks.createProviderRouter.mock.calls[0][0].assignments.intake).toBe('google-checks')
  })

  it('trims the provider key before handing it to the adapter', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '  provider-secret\n')
    const { POST } = await loadRoute()

    await POST(request())

    for (const [options] of mocks.createAnthropicAgentProvider.mock.calls) expect(options.apiKey).toBe('provider-secret')
  })

  it('routes citation and review steps to a separately approved verifier gateway', async () => {
    vi.stubEnv('KATEDRA_VERIFIER_POLICY_APPROVED', 'true')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_URL', 'https://verifier.example.test/run')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_KEY', 'verifier-secret')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_MODEL', 'verifier-model')
    const { POST } = await loadRoute()

    await POST(request())

    expect(mocks.createGatewayAgentProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'configured-verifier-gateway',
      endpoint: 'https://verifier.example.test/run',
      apiKey: 'verifier-secret',
      model: 'verifier-model',
      capabilities: ['text'],
      timeoutMs: 150_000,
    }))
    expect(mocks.createProviderRouter).toHaveBeenCalledWith(expect.objectContaining({
      assignments: expect.objectContaining({
        citation: 'gateway',
        review: 'gateway',
      }),
    }))
  })

  function stubSimulation(extra = {}) {
    vi.stubEnv('KATEDRA_AI_SIMULATION', 'true')
    vi.stubEnv('KATEDRA_ENV', 'staging')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://bnyemcnsphlitjradrst.supabase.co')
    vi.stubEnv('KATEDRA_VERIFIER_POLICY_APPROVED', 'true')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_URL', 'https://verifier.example.test/run')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_KEY', 'verifier-secret')
    vi.stubEnv('KATEDRA_VERIFIER_PROVIDER_MODEL', 'verifier-model')
    for (const [name, value] of Object.entries(extra)) vi.stubEnv(name, value)
  }

  it('runs on staging simulation without any AI key and never builds a paid gateway', async () => {
    stubSimulation({ ANTHROPIC_API_KEY: '' })
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(200)
    expect(mocks.createAnthropicAgentProvider).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'simulacija-bez-kljuca', model: 'claude-opus-5-5' }))
    expect(mocks.createGatewayAgentProvider).not.toHaveBeenCalled()
    expect(mocks.runAgentWorkerLoop).toHaveBeenCalledTimes(1)
  })

  it('refuses simulation on a production deploy with a clear 503 before building any provider', async () => {
    stubSimulation({ CONTEXT: 'production' })
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({ code: 'ai_simulation_refused' })
    expect(mocks.createAnthropicAgentProvider).not.toHaveBeenCalled()
    expect(mocks.runAgentWorkerLoop).not.toHaveBeenCalled()
  })

  it('returns a correlated sanitized storage 503 when the admin client is unavailable', async () => {
    const privateDetail = 'private storage connection detail'
    mocks.createAdminClient.mockImplementationOnce(() => { throw new Error(privateDetail) })
    const fetchStub = vi.fn(() => { throw new Error('Unexpected network access') })
    vi.stubGlobal('fetch', fetchStub)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { POST } = await loadRoute()

    const response = await POST(request())
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(response.headers.get('x-request-id')).toBe('worker-request-1')
    expect(body).toEqual({ error: 'Agent worker storage trenutno nije konfiguriran.' })
    expect(errorLog).toHaveBeenCalledTimes(1)
    const event = JSON.parse(errorLog.mock.calls[0][0])
    expect(event).toEqual({
      eventName: 'agent_worker_admin_client_unavailable',
      requestId: 'worker-request-1',
      userId: 'unknown',
      projectId: 'unknown',
      runId: 'run-1',
      outcome: 'failed',
      errorCode: 'Error',
    })
    expect(JSON.stringify(body)).not.toContain(privateDetail)
    expect(JSON.stringify(event)).not.toContain(privateDetail)
    expect(mocks.createAnthropicAgentProvider).not.toHaveBeenCalled()
    expect(mocks.createGatewayAgentProvider).not.toHaveBeenCalled()
    expect(mocks.createProviderBackedExecutor).not.toHaveBeenCalled()
    expect(mocks.runAgentWorkerLoop).not.toHaveBeenCalled()
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it('returns a sanitized 503 when the worker loop cannot complete the RPC contract', async () => {
    mocks.runAgentWorkerLoop.mockRejectedValue(new Error('internal provider or database detail'))
    const { POST } = await loadRoute()

    const response = await POST(request())
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(response.headers.get('x-request-id')).toBe('worker-request-1')
    expect(body).toEqual({ error: 'Agent worker trenutno nije mogao obraditi korak.' })
    expect(JSON.stringify(body)).not.toContain('internal provider')
  })

  it('returns 200 for a bounded retry result so the next cron tick can reclaim it', async () => {
    mocks.runAgentWorkerLoop.mockResolvedValue({ status: 'retrying', stepsProcessed: 1, lastStepId: 'step-1' })
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ runId: 'run-1', status: 'retrying', stepsProcessed: 1 })
  })

  it('returns 503 when the loop reports a backend completion error', async () => {
    mocks.runAgentWorkerLoop.mockResolvedValue({ status: 'failed', stepsProcessed: 1, error: 'completion rpc unavailable' })
    const { POST } = await loadRoute()

    const response = await POST(request())
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(response.headers.get('x-request-id')).toBe('worker-request-1')
    expect(body).toEqual({ error: 'Agent worker trenutno nije mogao obraditi korak.' })
    expect(JSON.stringify(body)).not.toContain('completion rpc')
  })

  it('does not execute an initializing run before its context is activated', async () => {
    mocks.createAdminClient.mockReturnValue(database({ ...run, status: 'initializing' }))
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({ status: 'initializing', stepsProcessed: 0 })
    expect(mocks.runAgentWorkerLoop).not.toHaveBeenCalled()
  })

  it('does not construct an AI execution for a paused run', async () => {
    mocks.createAdminClient.mockReturnValue(database({ ...run, status: 'paused' }))
    const { POST } = await loadRoute()

    const response = await POST(request())

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ status: 'paused', stepsProcessed: 0 })
    expect(mocks.createAnthropicAgentProvider).not.toHaveBeenCalled()
    expect(mocks.runAgentWorkerLoop).not.toHaveBeenCalled()
  })
})


it('wires the export gate to the verified plan, scoped loaders and text-free log', async () => {
  vi.stubEnv('KATEDRA_GATE_VERIFIER_URL', 'https://gate.example')
  vi.stubEnv('KATEDRA_GATE_VERIFIER_TOKEN', 'gate-fixture-token')
  const manuscript = { version: 1, id: 'm', title: 'PRIVATE manuscript', workType: 'd', meta: { profileId: 'known' }, sections: [], sources: [] }
  const makeArtifact = (agent, order, plan, extra = {}) => ({
    materialId: agent, stepId: agent, agent, verifier: `${agent}_verifier`, stepOrder: order, attempt: 1,
    projectId: 'project-1', runId: 'run-1', verification: { status: 'verified', issues: [], evidence: [] },
    citations: [], createdAt: '2026-09-07T00:00:00Z', output: `<!-- PLAN:JSON -->${JSON.stringify(plan)}<!-- /PLAN:JSON -->`, ...extra,
  })
  mocks.loadRunManuscriptContext.mockResolvedValue(manuscript)
  mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript })
  mocks.loadAgentRunResults.mockResolvedValue([
    makeArtifact('structure', 2, { thesis: 'PRIVATE thesis', perspectives: [{ label: 'a', position: 'a', why: 'a' }, { label: 'b', position: 'b', why: 'b' }], chapters: [{ sectionId: 's1', title: 'Chapter', pages: 2 }] }),
    makeArtifact('planning', 3, { chapters: [{ sectionId: 's1', content: 'PRIVATE program', sources: ['source-1'] }] }),
    makeArtifact('planning', 3, { thesis: 'OTHER RUN' }, { stepId: 'foreign-run', runId: 'other' }),
    makeArtifact('planning', 3, { thesis: 'OTHER PROJECT' }, { stepId: 'foreign-project', projectId: 'other' }),
    makeArtifact('planning', 3, { thesis: 'REJECTED' }, { stepId: 'rejected', verification: { status: 'blocked' } }),
    makeArtifact('planning', 8, { thesis: 'FUTURE' }, { stepId: 'future' }),
  ])
  mocks.packProfileHint.mockResolvedValue({ name: 'Known', citation: 'APA' })
  mocks.verifyAgentResult.mockReturnValue({ status: 'verified', issues: [], evidence: [] })
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'done', result: {
    status: 'needs_revision', issues: [{ code: 'gate_finding', message: 'PRIVATE finding', blocking: true }],
    gate: { faza: 'predaja', prolaz: false, koraci: [{ korak: 'argument', stanje: 'nalaz', blokira: true, naziv: 'PRIVATE title' }] }, gateExitCode: 1,
  } })))
  vi.stubGlobal('fetch', fetchMock)
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const { POST } = await loadRoute()
  expect((await POST(request())).status).toBe(200)
  const { verify } = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
  const agentResult = { agent: 'export', output: 'PRIVATE output', citations: [], provider: 'fixture', usage: { inputTokens: 1, outputTokens: 1 } }
  expect((await verify(agentResult, { step: { id: 'export', order: 7, agent: 'export', attempt: 2 } })).status).toBe('needs_revision')
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body).toMatchObject({ runId: 'run-1', stepId: 'export', agent: 'export', attempt: 2, manuscript, profile: { citation: 'APA' }, agentResult, planReady: true, planApproved: false,
    plan: { thesis: 'PRIVATE thesis', chapters: [{ sectionId: 's1', title: 'Chapter', content: 'PRIVATE program', sources: ['source-1'] }] },
  })
  expect(body.plan.chapters).toHaveLength(1)
  expect(mocks.packProfileHint).toHaveBeenCalledWith('known')
  expect(mocks.loadAgentRunResults).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ runId: 'run-1', projectId: 'project-1', userId: 'user-1' }))
  expect(mocks.verifyAgentResult).toHaveBeenCalledWith(agentResult, { requireIndependentSourceVerification: true, requireIndependentPassageVerification: true })
  const log = String(info.mock.calls.at(-1)[0])
  expect(log).not.toContain('PRIVATE')
  expect(JSON.parse(log)).toMatchObject({ eventName: 'agent_gate_verified', requestId: 'worker-request-1', gate: { faza: 'predaja', prolaz: false, exitCode: 1 } })
})

it('requires explicit plan approval before provider execution even in autonomous mode with an optional service', async () => {
  const { buildPlanReview } = await import('@/lib/agents/plan-approval')
  const { selectVerifiedAgentArtifacts } = await import('@/lib/agents/artifact-chain')
  const manuscript = { schemaVersion: 1, projectId: 'project-1', title: 'Topic', workType: 's', sections: [], sources: [], meta: {} }
  const saved = { materialId: 'plan-1', stepId: 'planning', agent: 'planning', verifier: 'planning_verifier', stepOrder: 3, attempt: 1, projectId: 'project-1', runId: 'run-1', createdAt: '2026-09-01T00:00:00Z', citations: [], verification: { status: 'verified' },
    output: '<!-- PLAN:JSON -->{"thesis":"Thesis","chapters":[{"sectionId":"s1","content":"Program","sources":["src1"]}]}<!-- /PLAN:JSON -->' }
  mocks.loadAgentRunResults.mockResolvedValue([saved])
  mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript })
  mocks.createAdminClient.mockReturnValue(database({ ...run, mode: 'autonomous' }))
  const executeProvider = vi.fn().mockResolvedValue({ output: 'Generated' })
  mocks.createProviderBackedExecutor.mockReturnValue(executeProvider)
  const { POST } = await loadRoute()
  expect((await POST(request())).status).toBe(200)
  const { execute } = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
  const step = { id: 'writing', agent: 'writing', order: 4, attempt: 1 }
  await expect(execute(step)).rejects.toThrow('Plan approval required')
  expect(executeProvider).not.toHaveBeenCalled()
  const review = buildPlanReview(manuscript, selectVerifiedAgentArtifacts([saved], { order: 4 }))
  const planApproval = { schemaVersion: 1, projectId: 'project-1', runId: 'run-1', approvedBy: 'user-1', planRevision: review.planRevision, approvedAt: '2026-09-01T00:00:00Z' }
  mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, planApproval, contextRevision: 'approved-context-revision' })
  // A context request admitted while blocked finishes after the approval check.
  // The billed provider must still receive the approved snapshot, not that later upload.
  mocks.loadRunManuscriptContext.mockResolvedValue({ ...manuscript, title: 'Unapproved concurrent upload' })
  executeProvider.mockImplementation(async () => {
    const options = mocks.createProviderBackedExecutor.mock.calls.at(-1)[0]
    expect(options.contextRevision).toBe('approved-context-revision')
    mocks.loadAgentRunResults.mockResolvedValueOnce([{ ...saved, output: 'Unapproved replacement plan' }])
    expect(await options.loadContext()).toEqual(manuscript)
    expect(await options.loadResults()).toEqual([saved])
    return { output: 'Generated' }
  })
  await expect(execute(step)).resolves.toEqual({ output: 'Generated' })
  expect(executeProvider).toHaveBeenCalledOnce()
  mocks.loadRunContextSnapshot.mockResolvedValue({ manuscript: { ...manuscript, title: 'Changed plan topic' }, planApproval })
  await expect(execute(step)).rejects.toThrow('Plan approval required')
  expect(executeProvider).toHaveBeenCalledOnce()
})

describe('server autopilot runs', () => {
  beforeEach(() => { vi.stubEnv('KATEDRA_SERVER_AUTOPILOT', 'true') })

  async function autopilotContext() {
    const { createManuscript } = await import('@/lib/manuscript/model')
    const { prepareAutopilotSpec } = await import('@/lib/agents/autopilot-run')
    const { approvePlan } = await import('@/lib/academic/plan-gate')
    const manuscript = createManuscript({ projectId: 'project-1', title: 'Turizam', workType: 's', now: '2026-12-11T10:00:00.000Z' })
    // RP7: server prihvaca samo plan koji prolazi PLAN GATE i ima studentovo odobrenje vezano uz otisak plana.
    const plan = approvePlan({ thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai', chapters: [
      { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst.', visuals: [] },
      { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: 'Analiza.', visuals: [], sources: ['I1'], subchapters: [{ title: 'Dio', words: 300, content: 'Sadržaj.', sources: ['I1'] }] },
    ] }, 's', '2026-12-11T10:00:00.000Z')
    const prepared = prepareAutopilotSpec(plan, manuscript)
    if (!prepared.ok) throw new Error(prepared.error)
    return { manuscript, spec: prepared.spec }
  }

  it('runs a frozen autopilot plan without the agent plan-approval gate and verifies only its own unbilled steps', async () => {
    const { manuscript, spec } = await autopilotContext()
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'context-1', autopilot: spec })
    mocks.loadAgentRunResults.mockResolvedValue([])
    const { POST } = await loadRoute()
    expect((await POST(request())).status).toBe(200)
    const handlers = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    const step = { id: 'intake', agent: 'intake', order: 1, attempt: 1 }
    const result = await handlers.execute(step)
    expect(result).toMatchObject({ provider: 'katedra-autopilot', usage: { inputTokens: 0, outputTokens: 0 } })
    expect(mocks.createProviderBackedExecutor).not.toHaveBeenCalled()
    expect(await handlers.verify({ ...result, agent: 'intake' }, { step })).toMatchObject({ status: 'verified' })
    expect(mocks.verifyAgentResult).not.toHaveBeenCalled()
    expect(handlers.allowUnbilledVerified(step, result)).toBe(true)
    expect(handlers.allowUnbilledVerified(step, { ...result })).toBe(false)
  })

  it('blocks an in-flight autopilot step without a provider call once the flag is switched off', async () => {
    vi.stubEnv('KATEDRA_SERVER_AUTOPILOT', '')
    const { manuscript, spec } = await autopilotContext()
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'context-1', autopilot: spec })
    mocks.loadAgentRunResults.mockResolvedValue([])
    // Novo pokretanje: kanonski claim prolazi, a odluku o pozivu providera donosi izvrsitelj.
    const provider = vi.fn()
    mocks.executeBilledAgentProvider.mockImplementation(async (_db, billed) => {
      await billed.authorizeStart?.()
      provider()
      return { output: 'Ne smije nastati.', citations: [], provider: 'anthropic', usage: { inputTokens: 1, outputTokens: 1 } }
    })
    const { POST } = await loadRoute()
    await POST(request())
    const handlers = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    const { AgentStepBlockedError } = await import('@/lib/agents/step-errors')
    const step = { id: 'writing', agent: 'writing', order: 5, attempt: 1, sectionId: spec.sectionIds[0], executionLease: { workerId: 'w', claimedAt: new Date().toISOString() } }
    await expect(handlers.execute(step)).rejects.toBeInstanceOf(AgentStepBlockedError)
    await expect(handlers.execute(step)).rejects.toThrow(/isključeno/)
    expect(provider).not.toHaveBeenCalled()
    await expect(handlers.execute({ id: 'intake', agent: 'intake', order: 1, attempt: 1 })).rejects.toThrow(/isključeno/)
    expect(mocks.createProviderBackedExecutor).not.toHaveBeenCalled()
  })

  it('still delivers the response this attempt already paid for after the flag is switched off', async () => {
    vi.stubEnv('KATEDRA_SERVER_AUTOPILOT', '')
    const { manuscript, spec } = await autopilotContext()
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'context-1', autopilot: spec })
    mocks.loadAgentRunResults.mockResolvedValue([])
    const paid = { output: 'Placeno poglavlje.', citations: [], provider: 'anthropic', usage: { inputTokens: 120, outputTokens: 340 }, billingState: 'settled' }
    const citationStart = vi.fn()
    // Oporavak: claim vraca vec spremljen odgovor pa se authorizeStart ne zove; provjera citata je
    // novo pokretanje pod vlastitim kljucem i prekidac je odbija prije providera.
    mocks.executeBilledAgentProvider.mockImplementation(async (_db, billed) => {
      if (billed.agent !== 'citation') return paid
      await billed.authorizeStart?.()
      citationStart()
      return paid
    })
    const { POST } = await loadRoute()
    await POST(request())
    const handlers = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    const step = { id: 'writing', agent: 'writing', order: 5, attempt: 1, sectionId: spec.sectionIds[0], executionLease: { workerId: 'w', claimedAt: new Date().toISOString() } }
    // Staro ponasanje: AgentStepBlockedError prije izvrsitelja, pa je naplaceno poglavlje odbaceno.
    const result = await handlers.execute(step)
    expect(result).toMatchObject({ output: 'Placeno poglavlje.', usage: { inputTokens: 120, outputTokens: 340 }, citationCheck: { status: 'failed', message: expect.stringMatching(/isključeno/) } })
    expect(citationStart).not.toHaveBeenCalled()
    expect(await handlers.verify({ ...result, agent: 'writing' }, { step })).toMatchObject({ status: 'verified' })
  })

  it('stops instead of switching flows when the frozen plan was changed', async () => {
    const { manuscript, spec } = await autopilotContext()
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'context-1', autopilot: { ...spec, plan: { ...spec.plan, thesis: 'Podmetnuta teza.' } } })
    mocks.loadAgentRunResults.mockResolvedValue([])
    const { POST } = await loadRoute()
    await POST(request())
    const handlers = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    await expect(handlers.execute({ id: 'writing', agent: 'writing', order: 5, attempt: 1, sectionId: spec.sectionIds[0] })).rejects.toThrow(/promijeni/)
    expect(mocks.createProviderBackedExecutor).not.toHaveBeenCalled()
  })

  it('keeps the ordinary agent path, unbilled steps refused, when the context has no autopilot spec (negative control)', async () => {
    const manuscript = { schemaVersion: 1, projectId: 'project-1', title: 'Topic', workType: 's', sections: [], sources: [], meta: {} }
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript, contextRevision: 'context-1' })
    mocks.loadAgentRunResults.mockResolvedValue([])
    const { POST } = await loadRoute()
    await POST(request())
    const handlers = mocks.runAgentWorkerLoop.mock.calls.at(-1)[1]
    await handlers.execute({ id: 'intake', agent: 'intake', order: 0, attempt: 1 })
    expect(mocks.createProviderBackedExecutor).toHaveBeenCalledOnce()
    expect(handlers.allowUnbilledVerified({ id: 'intake', agent: 'intake', order: 0, attempt: 1 }, { output: 'x', provider: 'katedra-autopilot', citations: [], usage: { inputTokens: 0, outputTokens: 0 } })).toBe(false)
  })
})
