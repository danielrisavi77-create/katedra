import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  resolveOwnedProject: vi.fn(),
  resolveOwnedProjectResult: vi.fn(async (...args) => ({ ok: true, value: await mocks.resolveOwnedProject(...args) })),
  resolveProjectCapability: vi.fn(),
  validateChatRequest: vi.fn(),
  countChatInputChars: vi.fn(),
  countChatAttachmentChars: vi.fn(),
  isDistributedRateLimitConfigured: vi.fn(),
  releaseRateLimitReservation: vi.fn(async (reservation, onError) => {
    try {
      await reservation.release()
      return true
    } catch (error) {
      onError?.(error, 1)
      return false
    }
  }),
  reserveDistributedRequest: vi.fn(),
  reserveUserRequest: vi.fn(),
  ensureFreeStarterGrant: vi.fn(),
  resolveCapability: vi.fn(),
  loadProcessFactsFromDisk: vi.fn(),
  lookupActiveProjectPass: vi.fn(),
  createAnthropicUsageParser: vi.fn(),
  buildBillingConsumeParams: vi.fn(),
  resolveBillingOutcome: vi.fn(),
  authorizeProjectAiRequest: vi.fn(),
  isAdminOverrideUser: vi.fn(),
  validateCostCeiling: vi.fn(),
  estimateChatCharge: vi.fn(),
  maxAffordableOutputTokens: vi.fn(),
  AI_COST_LIMITS: { maxInputChars: 20_000, maxDailyCharge: 100_000 },
  AI_MODEL_COST_MULTIPLIERS: { 'claude-sonnet-5': 1 },
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProject: mocks.resolveOwnedProject, resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))
vi.mock('@/lib/product/server-capabilities', () => ({ resolveProjectCapability: mocks.resolveProjectCapability }))
vi.mock('@/lib/chat/validation', () => ({
  validateChatRequest: mocks.validateChatRequest,
  countChatInputChars: mocks.countChatInputChars,
  countChatAttachmentChars: mocks.countChatAttachmentChars,
}))
vi.mock('@/lib/ai/rate-limit', () => ({
  isDistributedRateLimitConfigured: mocks.isDistributedRateLimitConfigured,
  releaseRateLimitReservation: mocks.releaseRateLimitReservation,
  reserveDistributedRequest: mocks.reserveDistributedRequest,
  reserveUserRequest: mocks.reserveUserRequest,
}))
vi.mock('@/lib/limits', () => ({ MIN_BALANCE: 100 }))
vi.mock('@/lib/katedra-free-starter', () => ({ ensureFreeStarterGrant: mocks.ensureFreeStarterGrant }))
vi.mock('@/lib/academic-suite/process-facts', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveCapability: mocks.resolveCapability,
}))
vi.mock('@/lib/academic-suite/process-facts.server', () => ({ loadProcessFactsFromDisk: mocks.loadProcessFactsFromDisk }))
vi.mock('@/lib/academic-suite/repositories/entitlements', () => ({ lookupActiveProjectPass: mocks.lookupActiveProjectPass }))
vi.mock('@/lib/ai/anthropic-sse', () => ({ createAnthropicUsageParser: mocks.createAnthropicUsageParser }))
vi.mock('@/lib/ai/billing-contract', () => ({ buildBillingConsumeParams: mocks.buildBillingConsumeParams, resolveBillingOutcome: mocks.resolveBillingOutcome }))
vi.mock('@/lib/ai/project-access', () => ({ authorizeProjectAiRequest: mocks.authorizeProjectAiRequest }))
vi.mock('@/lib/auth/admin-access', () => ({ isAdminOverrideUser: mocks.isAdminOverrideUser }))
vi.mock('@/lib/ai/cost-policy', () => ({
  AI_COST_LIMITS: mocks.AI_COST_LIMITS,
  AI_MODEL_COST_MULTIPLIERS: mocks.AI_MODEL_COST_MULTIPLIERS,
  estimateChatCharge: mocks.estimateChatCharge,
  maxAffordableOutputTokens: mocks.maxAffordableOutputTokens,
  validateCostCeiling: mocks.validateCostCeiling,
}))

import { POST } from './route'

const project = { projectId: '11111111-1111-4111-8111-111111111111', guestProjectId: 'guest-1' }

const snapshot = (meta = {}) => ({
  title: 'Turizam',
  workType: 'd',
  sections: [
    { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: 'Istraživačko pitanje ovog rada.' },
    { id: 'analiza', title: '2. Analiza', kind: 'chapter', text: '' },
  ],
  sources: [],
  meta,
})
const taskBody = (task, extra = {}, meta = {}) => ({ projectId: project.projectId, task, context: { manuscript: snapshot(meta) }, ...extra })

function request(body = { projectId: project.projectId, messages: [{ role: 'user', content: 'Bok' }] }, extraHeaders = {}) {
  return new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost', ...extraHeaders },
    body: JSON.stringify(body),
  })
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  mocks.resolveOwnedProjectResult.mockImplementation(async (...args) => ({ ok: true, value: await mocks.resolveOwnedProject(...args) }))
  mocks.isAdminOverrideUser.mockReturnValue(false)
  mocks.estimateChatCharge.mockReturnValue(1_000)
  mocks.maxAffordableOutputTokens.mockReturnValue(8_192)
  mocks.countChatAttachmentChars.mockReturnValue(0)
  mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, code: 'allowed' })
})

describe('POST /api/chat runtime guards', () => {
  it('returns a temporary failure when the project ownership lookup is unavailable', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: false, error: 'projects unavailable' })

    const response = await POST(request())

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: 'Projekt trenutačno nije moguće provjeriti.' })
  })

  it('fails closed with a controlled response when the admin client is unavailable', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.createAdminClient.mockImplementation(() => { throw new Error('missing service role') })

    const response = await POST(request())

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: 'AI pristup trenutno nije konfiguriran za siguran rad.' })
  })

  it('rejects a missing chat capability when project locks are enabled', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.resolveOwnedProject.mockResolvedValue(project)

    const response = await POST(request({
      projectId: project.projectId,
      messages: [{ role: 'user', content: 'Napiši cijelo poglavlje.' }],
    }))

    expect(response.status).toBe(400)
    expect(mocks.resolveProjectCapability).not.toHaveBeenCalled()
  })

  it('rejects an unknown chat capability instead of falling through to legacy access', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: 'user-1' } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.resolveOwnedProject.mockResolvedValue(project)

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'legacy_unbounded_generation',
      messages: [{ role: 'user', content: 'Zaobiđi ograničenja.' }],
    }))

    expect(response.status).toBe(400)
    expect(mocks.resolveProjectCapability).not.toHaveBeenCalled()
  })

  it('fails closed and releases the reservation when Pass lookup is unavailable', async () => {
    const release = vi.fn().mockResolvedValue(undefined)
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: false, error: 'entitlements unavailable' })

    const response = await POST(request())

    expect(response.status).toBe(503)
    expect(release).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch).toBeDefined()
  })

  it('uses the strict project capability gate for paid generation when locks are enabled', async () => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    const serverClient = { auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } }
    mocks.createClient.mockResolvedValue(serverClient)
    mocks.createAdminClient.mockReturnValue({})
    mocks.validateChatRequest.mockReturnValue({ ok: true, value: {} })
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.resolveProjectCapability.mockResolvedValue({ allowed: false, code: 'pass_required', projectId: project.projectId, tier: 'free' })

    // A task-shaped draft: the client capability is ignored and full_generation is derived from the kind.
    const response = await POST(request(taskBody({ kind: 'chapter_draft', sectionId: 'analiza' }, { capability: 'contextual_ai' })))

    expect(response.status).toBe(402)
    expect(mocks.resolveProjectCapability).toHaveBeenCalledWith(serverClient, {
      userId: 'user-1', projectId: project.projectId, capability: 'full_generation',
    })
  })

  it.each(['generate_large_sections', 'generate_submission_text', 'paraphrase_for_submission'])('rejects legacy messages asking for %s before any reservation (deprecated path is for free questions only)', async (capability) => {
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    vi.stubGlobal('fetch', vi.fn())

    const response = await POST(request({
      projectId: project.projectId,
      capability,
      messages: [{ role: 'user', content: 'Napiši tekst za predaju.' }],
    }))

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ reason: 'task_required' })
    expect(mocks.resolveProjectCapability).not.toHaveBeenCalled()
    expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
    expect(mocks.reserveUserRequest).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('rejects an anonymous request before reading the body', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } })

    const response = await POST(request())

    expect(response.status).toBe(401)
    expect(mocks.resolveOwnedProject).not.toHaveBeenCalled()
  })

  it('lets the explicit local admin override stream without Pass or wallet gates', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const rpc = vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null })
    const db = {
      rpc,
      from() { throw new Error('admin override must not read the user wallet or policy rows') },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: {
      id: 'user-daniel', email: 'danielrisavi77@gmail.com', email_confirmed_at: '2026-08-15T10:00:00.000Z',
    } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, tier: 'diplomski', projectId: project.projectId, adminOverride: true, unlimited: true })
    mocks.isAdminOverrideUser.mockReturnValue(true)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.createAnthropicUsageParser.mockReturnValue({ push: vi.fn(), finish: vi.fn(), usage: () => ({ inputTokens: 12, outputTokens: 4 }) })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({
      p_user: input.userId, p_project_id: input.projectId, p_request_id: input.requestId,
      p_charged: input.charged, p_model: input.model, p_in: input.inputTokens, p_out: input.outputTokens,
    }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const encoder = new TextEncoder()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode('data: {"type":"message_delta"}\n\n')); controller.close() },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })))

    const response = await POST(request(taskBody({ kind: 'chapter_draft', sectionId: 'analiza' })))
    await response.text()

    expect(response.status).toBe(200)
    expect(mocks.lookupActiveProjectPass).not.toHaveBeenCalled()
    expect(mocks.authorizeProjectAiRequest).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('does not let the admin allowlist bypass production Pass and wallet gates', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const db = { rpc: vi.fn() }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: {
      id: 'user-daniel', email: 'danielrisavi77@gmail.com', email_confirmed_at: '2026-08-15T10:00:00.000Z',
    } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.isAdminOverrideUser.mockReturnValue(true)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: false })
    mocks.authorizeProjectAiRequest.mockResolvedValue({ allowed: false, reason: 'no-pass', balance: 0 })

    const response = await POST(request({ projectId: project.projectId, capability: 'contextual_ai', messages: [{ role: 'user', content: 'Bok' }] }))

    expect(response.status).toBe(402)
    expect(mocks.lookupActiveProjectPass).toHaveBeenCalledWith(db, { userId: 'user-daniel', projectId: project.projectId })
    expect(mocks.authorizeProjectAiRequest).toHaveBeenCalledWith(db, {
      userId: 'user-daniel', projectId: project.projectId, hasPass: false,
    })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('lets the local admin override stream without a billing contract and does not call billing RPCs', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', '')
    const release = vi.fn().mockResolvedValue(undefined)
    const rpc = vi.fn()
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: {
      id: 'user-daniel', email: 'danielrisavi77@gmail.com', email_confirmed_at: '2026-08-15T10:00:00.000Z',
    } } }) } })
    mocks.createAdminClient.mockReturnValue({ rpc })
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.isAdminOverrideUser.mockReturnValue(true)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(false)
    mocks.reserveUserRequest.mockReturnValue({ allowed: true, release })
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.maxAffordableOutputTokens.mockReturnValue(8_192)
    mocks.estimateChatCharge.mockReturnValue(1_000)
    mocks.createAnthropicUsageParser.mockReturnValue({ push: vi.fn(), finish: vi.fn(), usage: () => ({ inputTokens: 12, outputTokens: 4 }) })
    const encoder = new TextEncoder()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode('data: {"type":"message_delta"}\n\n')); controller.close() },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })))

    const response = await POST(request(taskBody({ kind: 'chapter_draft', sectionId: 'analiza' })))
    await response.text()

    expect(response.status).toBe(200)
    expect(rpc).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('rejects an oversized request body before JSON parsing', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }, { 'content-length': String(33 * 1024 * 1024) }))

    expect(response.status).toBe(413)
    expect(mocks.resolveOwnedProject).not.toHaveBeenCalled()
    expect(mocks.validateChatRequest).not.toHaveBeenCalled()
  })

  it('fails closed in production when the distributed rate-limit store is missing', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(false)

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))

    expect(response.status).toBe(503)
    expect(mocks.reserveUserRequest).not.toHaveBeenCalled()
  })

  it('fails closed in production when project-lock enforcement is not enabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    vi.stubEnv('KATEDRA_RATE_LIMIT_STORE', 'supabase')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'generate_large_sections',
      messages: [{ role: 'user', content: 'Generiraj poglavlje.' }],
    }))

    expect(response.status).toBe(503)
    expect(mocks.createAdminClient).not.toHaveBeenCalled()
  })

  it('fails closed when the configured distributed reservation RPC is unavailable', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: false, reason: 'unavailable' })

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))

    expect(response.status).toBe(503)
    expect(mocks.reserveDistributedRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'user-1' }))
  })

  it('rejects a project that is not owned by the authenticated user', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(null)
    mocks.validateChatRequest.mockReturnValue({ ok: true })

    const response = await POST(request())

    expect(response.status).toBe(404)
    expect(mocks.isDistributedRateLimitConfigured).not.toHaveBeenCalled()
  })

  it('rejects an unknown project with a capability before touching project access state', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue({})
    mocks.resolveOwnedProject.mockResolvedValue(null)
    mocks.validateChatRequest.mockReturnValue({ ok: true })

    const response = await POST(request({
      projectId: 'other-project',
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))

    expect(response.status).toBe(404)
    expect(mocks.isDistributedRateLimitConfigured).not.toHaveBeenCalled()
  })

  it.each([1_024, 8_192])('reserves the provider budget and settles each authenticated stream once (output limit %i)', async (outputLimit) => {
    const { estimateChatCharge } = await vi.importActual('@/lib/ai/cost-policy')
    mocks.estimateChatCharge.mockImplementation(estimateChatCharge)
    mocks.maxAffordableOutputTokens.mockReturnValue(outputLimit)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const rpc = vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null })
    const db = {
      rpc,
      from(table) {
        const query = {
          select() { return query },
          eq() { return query },
          async maybeSingle() {
            if (table === 'katedra_wallets') return { data: { balance: 50_000 }, error: null }
            return { data: { unit_id: 'fpzg', gen: {} }, error: null }
          },
        }
        return query
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
    mocks.loadProcessFactsFromDisk.mockResolvedValue({})
    mocks.resolveCapability.mockReturnValue({ effective: 'allowed', condition: {}, sourceFactId: 'test', stance: 'allowed' })
    mocks.createAnthropicUsageParser.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn(),
      usage: () => ({ inputTokens: 12, outputTokens: 4 }),
    })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({
      p_user: input.userId,
      p_project_id: input.projectId,
      p_request_id: input.requestId,
      p_charged: input.charged,
      p_model: input.model,
      p_in: input.inputTokens,
      p_out: input.outputTokens,
    }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const encoder = new TextEncoder()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"message_delta"}\n\n'))
        controller.close()
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })))

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }, { 'x-request-id': 'reused-client-id' }))
    const body = await response.text()
    const secondResponse = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }, { 'x-request-id': 'reused-client-id' }))
    await secondResponse.text()

    expect(response.status).toBe(200)
    expect(body).toContain('message_delta')
    expect(response.headers.get('x-request-id')).toBe('reused-client-id')
    expect(secondResponse.status).toBe(200)
    expect(secondResponse.headers.get('x-request-id')).toBe('reused-client-id')

    const reservationInputs = mocks.reserveDistributedRequest.mock.calls.map(([, input]) => input)
    expect(reservationInputs).toHaveLength(2)
    const providerPayloads = globalThis.fetch.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(providerPayloads).toHaveLength(2)
    providerPayloads.forEach((payload, index) => {
      expect(payload.max_tokens).toBe(outputLimit)
      expect(reservationInputs[index].estimatedCharge).toBeGreaterThanOrEqual(estimateChatCharge({
        inputChars: 3,
        attachmentChars: 0,
        model: payload.model,
        maxOutputTokens: payload.max_tokens,
        outputWeight: 5,
      }))
    })
    expect(response.headers.get('cache-control')).toContain('private')
    expect(response.headers.get('cache-control')).toContain('no-store')
    const reservationIds = reservationInputs.map(input => input.requestId)
    expect(reservationIds.every(id => id !== 'reused-client-id')).toBe(true)
    expect(new Set(reservationIds).size).toBe(2)

    const billingInputs = rpc.mock.calls
      .filter(([name]) => name === 'katedra_consume')
      .map(([, input]) => input)
    expect(billingInputs).toHaveLength(2)
    expect(billingInputs.map(input => input.p_request_id)).toEqual(reservationIds)
    expect(billingInputs.every(input => input.p_request_id !== 'reused-client-id')).toBe(true)
    expect(release).toHaveBeenCalledTimes(2)
  })

  it('uses the project-scoped v2 balance without requiring the global wallet', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const db = {
      rpc: vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null }),
      from() {
        return {
          select(columns) {
            if (columns === 'balance') throw new Error('global wallet is unavailable')
            return this
          },
          eq() { return this },
          async maybeSingle() { return { data: { unit_id: 'fpzg', gen: {} }, error: null } },
        }
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: false })
    mocks.authorizeProjectAiRequest.mockResolvedValue({ allowed: true, source: 'project_grant', balance: 4_500 })
    mocks.loadProcessFactsFromDisk.mockResolvedValue({})
    mocks.resolveCapability.mockReturnValue({ effective: 'allowed', condition: {}, sourceFactId: 'test', stance: 'allowed' })
    mocks.createAnthropicUsageParser.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn(),
      usage: () => ({ inputTokens: 12, outputTokens: 4 }),
    })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({
      p_user: input.userId,
      p_project_id: input.projectId,
      p_request_id: input.requestId,
      p_charged: input.charged,
      p_model: input.model,
      p_in: input.inputTokens,
      p_out: input.outputTokens,
    }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const encoder = new TextEncoder()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"message_delta"}\n\n'))
        controller.close()
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })))

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))
    await response.text()

    expect(response.status).toBe(200)
    expect(mocks.authorizeProjectAiRequest).toHaveBeenCalledWith(db, {
      userId: 'user-1',
      projectId: project.projectId,
      hasPass: false,
    })
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('fails closed when project access is allowed without a numeric balance', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const query = {
      select() { return query },
      eq() { return query },
      async maybeSingle() { return { data: { balance: 0 }, error: null } },
    }
    const db = { from: vi.fn(() => query) }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: false })
    mocks.authorizeProjectAiRequest.mockResolvedValue({ allowed: true, source: 'project_grant' })

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))

    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.error).toBe(`Projektni wallet trenutno nije mogu${String.fromCodePoint(0x0107)}e provjeriti.`)
    expect(release).toHaveBeenCalledTimes(1)
    expect(mocks.validateCostCeiling).toHaveBeenCalled()
  })

  it('releases the reservation before provider access when the estimated charge exceeds balance', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const db = {
      from() {
        const query = {
          select() { return query },
          eq() { return query },
          async maybeSingle() { return { data: { balance: 10_000 }, error: null } },
        }
        return query
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
    mocks.validateCostCeiling
      .mockReturnValueOnce({ ok: true })
      .mockReturnValueOnce({ ok: false, status: 402, reason: 'insufficient_balance' })

    const response = await POST(request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Bok' }],
    }))

    expect(response.status).toBe(402)
    expect(release).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch).toBeDefined()
  })
})

describe('POST /api/chat academic AI-policy gate (owner decision 2026-12-11)', () => {
  const VERIFIED_BAN = {
    capability: 'generate_large_sections', stance: 'banned', effective: 'blocked',
    sourceFactId: 'fpzg-ai-2026', sourceStatus: 'verified', sourceVerifiedDate: '2026-12-01',
  }

  function setupPolicyCase({ row = { unit_id: 'fpzg', gen: {} }, rowError = null, facts = { schemaVersion: '0.1', generatedAt: '2026-08-03', entries: [] } } = {}) {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const db = {
      rpc: vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null }),
      from(table) {
        const query = {
          select() { return query },
          eq() { return query },
          async maybeSingle() {
            if (table === 'katedra_wallets') return { data: { balance: 50_000 }, error: null }
            return rowError ? { data: null, error: rowError } : { data: row, error: null }
          },
        }
        return query
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
    mocks.loadProcessFactsFromDisk.mockResolvedValue(facts)
    mocks.createAnthropicUsageParser.mockReturnValue({ push: vi.fn(), finish: vi.fn(), usage: () => ({ inputTokens: 12, outputTokens: 4 }) })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({ p_request_id: input.requestId }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const encoder = new TextEncoder()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"message_delta"}\n\n'))
        controller.close()
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })))
    return { release }
  }

  const generate = (extra = {}) => request(taskBody({ kind: 'chapter_draft', sectionId: 'analiza' }, extra))

  it('streams generation when the faculty has no AI rule (empty production facts pack)', async () => {
    // Deliberate change from the old fail-closed default: with 0 entries in
    // public/katedra-process-facts.json every project used to get 403 here.
    const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
    mocks.resolveCapability.mockImplementation(resolveCapability)
    setupPolicyCase()

    const response = await POST(generate())
    await response.text()

    expect(response.status).toBe(200)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(response.headers.get('x-katedra-ai-policy')).toBe('unspecified')
    expect(response.headers.get('x-katedra-ai-policy-stance')).toBe('unspecified')
  })

  it('unlocks a verified block with a matching saved mentor confirmation and records the stance', async () => {
    mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
    setupPolicyCase({ row: { unit_id: 'fpzg', gen: { aiAck: { generate_large_sections: {
      factId: 'fpzg-ai-2026', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1',
    } } } } })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    const response = await POST(generate())
    await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('x-katedra-ai-policy')).toBe('mentor-unlocked')
    expect(response.headers.get('x-katedra-ai-policy-stance')).toBe('banned')
    expect(response.headers.get('x-katedra-ai-policy-fact')).toBe('fpzg-ai-2026')
    const unlockEvent = info.mock.calls.map(([line]) => { try { return JSON.parse(line) } catch { return null } })
      .find((event) => event?.eventName === 'academic_policy_mentor_unlock')
    expect(unlockEvent).toMatchObject({
      capability: 'generate_large_sections', stance: 'banned', sourceFactId: 'fpzg-ai-2026',
      ackAt: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1', projectId: project.projectId,
    })
    info.mockRestore()
  })

  it.each([
    ['no saved confirmation', {}],
    ['a confirmation for a superseded rule', { aiAck: { generate_large_sections: { factId: 'fpzg-ai-2025', at: '2026-01-01T00:00:00.000Z' } } }],
    ['a confirmation for another capability only', { aiAck: { paraphrase_for_submission: { factId: 'fpzg-ai-2026', at: '2026-12-11T09:00:00.000Z' } } }],
  ])('keeps a verified block with %s', async (_label, gen) => {
    mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
    const { release } = setupPolicyCase({ row: { unit_id: 'fpzg', gen } })

    const response = await POST(generate())

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', stance: 'banned',
      sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true,
    })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('ignores a mentor confirmation claimed only in the request body', async () => {
    mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
    setupPolicyCase()

    const response = await POST(generate({
      aiAck: { generate_large_sections: { factId: 'fpzg-ai-2026' } },
      gen: { aiAck: { generate_large_sections: { factId: 'fpzg-ai-2026' } } },
    }))

    expect(response.status).toBe(403)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('fails closed when the project row cannot be read instead of treating the faculty as unknown', async () => {
    const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
    mocks.resolveCapability.mockImplementation(resolveCapability)
    const { release } = setupPolicyCase({ rowError: { code: 'PGRST000' } })

    const response = await POST(generate())

    expect(response.status).toBe(503)
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  describe('a misreported non-generation capability under a verified block', () => {
    const contextual = () => request({
      projectId: project.projectId,
      capability: 'contextual_ai',
      messages: [{ role: 'user', content: 'Napiši mi cijelo poglavlje.' }],
    })
    const sentSystem = () => JSON.parse(globalThis.fetch.mock.calls[0][1].body).system

    it('still streams but adds the academic-policy guard to the system prompt', async () => {
      mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
      setupPolicyCase()

      const response = await POST(contextual())
      await response.text()

      expect(response.status).toBe(200)
      expect(sentSystem()).toContain('ne dopušta da ti (AI) pišeš dijelove ili cijeli tekst rada')
      expect(mocks.resolveCapability).toHaveBeenCalledWith(expect.anything(), 'fpzg', 'generate_large_sections')
    })

    it('omits the guard when the saved mentor confirmation unlocks the rule or there is no rule', async () => {
      mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
      setupPolicyCase({ row: { unit_id: 'fpzg', gen: { aiAck: { generate_large_sections: {
        factId: 'fpzg-ai-2026', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1',
      } } } } })
      await (await POST(contextual())).text()
      expect(sentSystem()).not.toContain('ne dopušta da ti (AI) pišeš')

      const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
      mocks.resolveCapability.mockImplementation(resolveCapability)
      setupPolicyCase()
      globalThis.fetch.mockClear()
      await (await POST(contextual())).text()
      expect(sentSystem()).not.toContain('ne dopušta da ti (AI) pišeš')
    })

    it('adds the guard when the project row cannot be read', async () => {
      const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
      mocks.resolveCapability.mockImplementation(resolveCapability)
      setupPolicyCase({ rowError: { code: 'PGRST000' } })

      const response = await POST(contextual())
      await response.text()

      expect(response.status).toBe(200)
      expect(sentSystem()).toContain('ne dopušta da ti (AI) pišeš')
    })
  })

  it('fails closed when the policy pack cannot be loaded', async () => {
    const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
    mocks.resolveCapability.mockImplementation(resolveCapability)
    const { release } = setupPolicyCase({ facts: null })

    const response = await POST(generate())

    expect(response.status).toBe(503)
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
  })

  describe('task-shaped requests: prompts are built on the server', () => {
    const sent = () => JSON.parse(globalThis.fetch.mock.calls[0][1].body)

    it('builds the doctrine, the faculty overlay and the task header server-side', async () => {
      const { resolveCapability } = await vi.importActual('@/lib/academic-suite/process-facts')
      mocks.resolveCapability.mockImplementation(resolveCapability)
      setupPolicyCase()

      const response = await POST(request(taskBody({ kind: 'chapter_draft', sectionId: 'analiza' }, {}, { profileId: 'fpzg-politologija-diplomski' })))
      await response.text()

      expect(response.status).toBe(200)
      expect(response.headers.get('x-katedra-task')).toBe('chapter_draft')
      expect(response.headers.get('x-katedra-deprecated')).toBeNull()
      const upstream = sent()
      expect(upstream.messages).toHaveLength(1)
      expect(upstream.messages[0].content.startsWith('BRIEF PISANJA')).toBe(true)
      expect(upstream.messages[0].content).toContain('KUĆNI STIL (Fakultet političkih znanosti (FPZG)')
      expect(upstream.messages[0].content).toContain('AKTIVNA SEKCIJA: 2. Analiza')
      expect(upstream.system).toContain('Ti si Katedra')
    })

    it('derives the policy capability from the kind: a draft sent as contextual_ai is still blocked', async () => {
      mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
      const { release } = setupPolicyCase()

      const response = await POST(generate({ capability: 'contextual_ai' }))

      expect(response.status).toBe(403)
      await expect(response.json()).resolves.toMatchObject({ reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections' })
      expect(mocks.resolveCapability).toHaveBeenCalledWith(expect.anything(), 'fpzg', 'generate_large_sections')
      expect(globalThis.fetch).not.toHaveBeenCalled()
      expect(release).toHaveBeenCalledTimes(1)
    })

    it('a review sent as generate_large_sections stays contextual and gets the guard under a verified block', async () => {
      mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
      setupPolicyCase()

      const response = await POST(request(taskBody({ kind: 'review_section', sectionId: 'uvod' }, { capability: 'generate_large_sections' })))
      await response.text()

      expect(response.status).toBe(200)
      expect(mocks.resolveProjectCapability).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ capability: 'contextual_ai' }))
      expect(sent().system).toContain('ne dopušta da ti (AI) pišeš')
      expect(sent().messages[0].content.startsWith('BRIEF RECENZIJE')).toBe(true)
    })

    it.each([
      ['an unknown task kind', taskBody({ kind: 'write_everything' }), 400],
      ['a section that is not in the manuscript', taskBody({ kind: 'expand', sectionId: 'nema' }), 400],
      ['evidence over the cap', { ...taskBody({ kind: 'chapter_draft', sectionId: 'analiza' }), context: { manuscript: snapshot(), evidence: [{ sourceId: 's', pageLabel: null, pageKind: 'none', passage: 1, text: 'x'.repeat(12_001) }] } }, 413],
      ['a summary with no written chapters', taskBody({ kind: 'summary_en', sectionId: 'analiza' }), 400],
      ['an active section longer than the input cap on its own', (() => { const body = taskBody({ kind: 'review_section', sectionId: 'uvod' }); body.context.manuscript.sections[0].text = 'Rečenica rada. '.repeat(1_500); return body })(), 400],
    ])('rejects %s before any reservation or provider call', async (_label, body, status) => {
      setupPolicyCase()

      const response = await POST(request(body))

      expect(response.status).toBe(status)
      expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
      expect(globalThis.fetch).not.toHaveBeenCalled()
    })

    it('never logs the manuscript snapshot, instruction or materials, also when billing settlement fails', async () => {
      const spies = ['log', 'info', 'warn', 'error', 'debug'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
      try {
        // Mentor-unlocked verified block plus a settlement failure: the noisiest logging path
        // (academic_policy_mentor_unlock, billing_pending_reconciliation, finalization logs).
        mocks.resolveCapability.mockReturnValue(VERIFIED_BAN)
        setupPolicyCase({ row: { unit_id: 'fpzg', gen: { aiAck: { generate_large_sections: { factId: 'fpzg-ai-2026', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1' } } } } })
        const db = mocks.createAdminClient()
        db.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'down' } })
        mocks.createAdminClient.mockReturnValue(db)
        const marker = 'OZNAKA-RUKOPISA'
        const body = taskBody({ kind: 'improve', sectionId: 'uvod', instruction: `${marker}-uputa` })
        body.context.manuscript.sections[0].text = `${marker}-sekcija`
        body.context.materials = [{ name: `${marker}-materijal.pdf`, text: `${marker}-sadrzaj` }]

        const response = await POST(request(body))
        await response.text().catch(() => '')

        expect(globalThis.fetch).toHaveBeenCalledTimes(1)
        expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body).messages[0].content).toContain(`${marker}-sekcija`)
        const logged = spies.flatMap((spy) => spy.mock.calls.map((call) => call.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '))).join('\n')
        expect(logged.length).toBeGreaterThan(0)
        expect(logged).not.toContain(marker)
      } finally {
        for (const spy of spies) spy.mockRestore()
      }
    })

    it('releases the reservation when a task request fails after reserving (Pass lookup unavailable)', async () => {
      const { release } = setupPolicyCase()
      mocks.lookupActiveProjectPass.mockResolvedValue({ ok: false, error: 'entitlements unavailable' })

      const response = await POST(request(taskBody({ kind: 'question', sectionId: 'uvod', instruction: 'Je li pitanje jasno?' })))

      expect(response.status).toBe(503)
      expect(release).toHaveBeenCalledTimes(1)
      expect(globalThis.fetch).not.toHaveBeenCalled()
    })
  })
})
