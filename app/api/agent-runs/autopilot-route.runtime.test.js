import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { approvePlan } from '@/lib/academic/plan-gate'
import { createManuscript } from '@/lib/manuscript/model'
import { screenedSource, TEST_SCREENING_ENV } from '@/lib/server/sources/__fixtures__/signed-screen'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveOwnedProjectResult: vi.fn(),
  readProjectLock: vi.fn(),
  validateLockedProjectMutation: vi.fn(),
  resolveCanonicalProjectPass: vi.fn(),
  resolveProjectCapability: vi.fn(),
  cleanupStaleInitializingAgentRun: vi.fn(),
  createAgentRun: vi.fn(),
  activateAgentRun: vi.fn(),
  cancelAgentRun: vi.fn(),
  storeAgentRunContext: vi.fn(),
  evaluateAgentGenerationPolicy: vi.fn(),
  serverAutopilot: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => ({ from: vi.fn() })) }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))
vi.mock('@/lib/academic-suite/project-lock', () => ({ readProjectLock: mocks.readProjectLock, validateLockedProjectMutation: mocks.validateLockedProjectMutation }))
vi.mock('@/lib/product/server-capabilities', () => ({ resolveCanonicalProjectPass: mocks.resolveCanonicalProjectPass, resolveProjectCapability: mocks.resolveProjectCapability }))
vi.mock('@/lib/agents/backend-contract', () => ({
  cleanupStaleInitializingAgentRun: mocks.cleanupStaleInitializingAgentRun,
  createAgentRun: mocks.createAgentRun,
  activateAgentRun: mocks.activateAgentRun,
  cancelAgentRun: mocks.cancelAgentRun,
}))
vi.mock('@/lib/agents/run-context-storage', () => ({ storeAgentRunContext: mocks.storeAgentRunContext }))
vi.mock('@/lib/agents/policy-gate', () => ({ evaluateAgentGenerationPolicy: mocks.evaluateAgentGenerationPolicy }))
vi.mock('@/lib/academic-suite/process-facts.server', () => ({ loadProcessFactsFromDisk: vi.fn(async () => ({})) }))
vi.mock('@/lib/deployment/agentic-availability', () => ({
  isAgenticWorkspaceAvailable: vi.fn(() => true),
  isAgentWebResearchAvailable: vi.fn(() => false),
  isServerAutopilotAvailable: mocks.serverAutopilot,
}))

const PROJECT = '11111111-1111-4111-8111-111111111111'
const NOW = '2026-12-11T10:00:00.000Z'
const manuscript = { ...createManuscript({ projectId: PROJECT, title: 'Turizam', workType: 's', now: NOW }) }
const chapterIds = manuscript.sections.filter((section) => section.kind === 'chapter' || section.kind === 'conclusion').map((section) => section.id)
// RP7: server prihvaca samo plan koji prolazi PLAN GATE i nosi studentovo odobrenje vezano uz otisak plana.
const draftPlan = { thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai', chapters: [
  { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst.', visuals: [] },
  { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: 'Analiza.', visuals: [], sources: ['I1'], subchapters: [{ title: 'Dio', words: 300, content: 'Sadržaj.', sources: ['I1'] }] },
] }
const plan = approvePlan(draftPlan, 's', '2026-12-11T10:00:00.000Z')

function request(body) {
  return new Request(`http://localhost/api/agent-runs?projectId=${PROJECT}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
const startBody = (overrides = {}) => ({
  mode: 'autonomous', sourcePolicy: 'uploaded_only', sectionIds: [], manuscript,
  snapshotConsent: { accepted: true, version: 'agentic-snapshot-v1' }, autopilot: { plan }, ...overrides,
})

beforeEach(() => {
  vi.stubEnv('KATEDRA_AGENT_RUNS_ENABLED', 'true')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', TEST_SCREENING_ENV.SUPABASE_SERVICE_ROLE_KEY)
  const query = { select() { return this }, eq() { return this }, order() { return this }, async maybeSingle() { return { data: { run_id: 'run-1', status: 'pending' }, error: null } }, then(resolve) { return resolve({ data: [], error: null }) } }
  mocks.createClient.mockResolvedValue({ rpc: vi.fn(async () => ({ error: null })), from: vi.fn(() => query), auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } })
  mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: true, value: { projectId: PROJECT } })
  mocks.readProjectLock.mockResolvedValue({ ok: true, lock: {} })
  mocks.validateLockedProjectMutation.mockReturnValue({ ok: true })
  mocks.resolveCanonicalProjectPass.mockResolvedValue({ allowed: true })
  mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, tier: 'seminarski' })
  mocks.cleanupStaleInitializingAgentRun.mockResolvedValue({ ok: true })
  mocks.createAgentRun.mockResolvedValue({ ok: true, runId: 'run-1' })
  mocks.activateAgentRun.mockResolvedValue({ ok: true, value: { runId: 'run-1', status: 'pending' } })
  mocks.storeAgentRunContext.mockResolvedValue({ ok: true, value: { manifestId: 'm-1' } })
  mocks.evaluateAgentGenerationPolicy.mockResolvedValue({ state: 'allowed' })
  mocks.serverAutopilot.mockReturnValue(true)
})

afterEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/agent-runs with a server autopilot plan', () => {
  it('stays dark while KATEDRA_SERVER_AUTOPILOT is off', async () => {
    mocks.serverAutopilot.mockReturnValue(false)
    const { POST } = await import('./route')
    const response = await POST(request(startBody()))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ reason: 'server_autopilot_unavailable' })
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
  })

  it('creates the run with server-chosen sections, the generation capability and a frozen spec', async () => {
    const { POST } = await import('./route')
    const response = await POST(request(startBody()))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ runId: 'run-1', autopilot: true })
    expect(mocks.resolveProjectCapability).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ capability: 'full_generation' }))
    const created = mocks.createAgentRun.mock.calls[0][1]
    expect(created.sectionIds).toEqual(expect.arrayContaining(chapterIds))
    const stored = mocks.storeAgentRunContext.mock.calls[0][1]
    expect(stored.autopilot).toMatchObject({ schemaVersion: 1, kind: 'autopilot', sectionIds: created.sectionIds, plan: { thesis: 'Teza.' } })
    expect(stored.autopilot.planRevision).toMatch(/^[a-f0-9]{64}$/)
    expect(stored.autopilot.pipelineVersion).toBe(2)
  })

  it('records the run in a mode the database accepts for the locked Pass (enforce_katedra_agent_scope)', async () => {
    const { POST } = await import('./route')
    for (const [tier, mode] of [['seminarski', 'accelerated'], ['zavrsni', 'autonomous'], ['diplomski', 'autonomous']]) {
      mocks.createAgentRun.mockClear()
      mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, tier })
      expect((await POST(request(startBody()))).status, tier).toBe(200)
      expect(mocks.createAgentRun.mock.calls[0][1].mode, tier).toBe(mode)
    }
  })

  it('freezes the whole-paper flow with the server start time only while its own switch is on', async () => {
    vi.stubEnv('KATEDRA_WHOLE_PAPER', 'true')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-0123456789abcdef')
    vi.stubEnv('KATEDRA_AI_SIMULATION', '')
    const { POST } = await import('./route')
    expect((await POST(request(startBody()))).status).toBe(200)
    const { autopilot } = mocks.storeAgentRunContext.mock.calls[0][1]
    expect(autopilot.pipelineVersion).toBe(3)
    expect(Date.now() - Date.parse(autopilot.startedAt)).toBeLessThan(60_000)
  })

  it('freezes the full-text passages of a chapter with the spec, and refuses passages of a source not on the list before creating a run', async () => {
    const withSource = { ...manuscript, sources: [screenedSource({ id: 'src-1', title: 'Izvor', authors: 'Horvat, Ana', year: '2020', verified: true }, 'Turizam', 'yes', { userId: 'user-1', projectId: PROJECT })] }
    const passage = { sourceId: 'src-1', pageLabel: '7', pageKind: 'printed', passage: 2, text: 'Odlomak punog teksta.' }
    const { POST } = await import('./route')
    const response = await POST(request(startBody({ manuscript: withSource, autopilot: { plan, evidence: { [chapterIds[0]]: [passage] } } })))
    expect(response.status).toBe(200)
    expect(mocks.storeAgentRunContext.mock.calls[0][1].autopilot.evidence).toEqual({ [chapterIds[0]]: [passage] })

    vi.clearAllMocks()
    mocks.serverAutopilot.mockReturnValue(true)
    const forged = await POST(request(startBody({ manuscript: withSource, autopilot: { plan, evidence: { [chapterIds[0]]: [{ ...passage, sourceId: 'src-tudji' }] } } })))
    expect(forged.status).toBe(400)
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
    expect(mocks.storeAgentRunContext).not.toHaveBeenCalled()
  })

  it('refuses to freeze a run with a source without a valid signed relevance verdict for this user, project and topic', async () => {
    const registry = { id: 'doi:10.1000/r1', title: 'Održivi turizam', year: '2020', origin: 'registry', verified: false }
    const { POST } = await import('./route')
    for (const [label, sources] of [
      ['bez presude', [registry]],
      ['presuda drugog projekta', [screenedSource(registry, 'Turizam', 'yes', { userId: 'user-1', projectId: '22222222-2222-4222-8222-222222222222' })]],
      ['presuda "ne"', [screenedSource(registry, 'Turizam', 'no', { userId: 'user-1', projectId: PROJECT })]],
    ]) {
      const response = await POST(request(startBody({ manuscript: { ...manuscript, sources } })))
      expect(response.status, label).toBe(409)
      expect(await response.json()).toMatchObject({ reason: 'source_screening_required' })
      expect(mocks.createAgentRun, label).not.toHaveBeenCalled()
      expect(mocks.storeAgentRunContext, label).not.toHaveBeenCalled()
    }
    // Negativna kontrola: valjan "da" za isti izvor prolazi.
    const ok = await POST(request(startBody({ manuscript: { ...manuscript, sources: [screenedSource(registry, 'Turizam', 'yes', { userId: 'user-1', projectId: PROJECT })] } })))
    expect(ok.status).toBe(200)
  })

  it('refuses a plan without a valid approval before creating a run (server-side plan_gate approval_is_valid)', async () => {
    const { POST } = await import('./route')
    for (const unapproved of [draftPlan, { ...plan, thesis: 'Promijenjena teza nakon odobrenja.' }]) {
      const response = await POST(request(startBody({ autopilot: { plan: unapproved } })))
      expect(response.status).toBe(409)
    }
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
  })

  it('refuses before creating a run when the faculty rule blocks generation, with the mentor dialog body', async () => {
    mocks.evaluateAgentGenerationPolicy.mockResolvedValue({ state: 'blocked', resolved: { stance: 'prohibited', sourceFactId: 'fact-1' }, decision: { mentorUnlockable: true } })
    const { POST } = await import('./route')
    const response = await POST(request(startBody()))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', sourceFactId: 'fact-1', mentorUnlockable: true })
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
  })

  it('fails closed when the faculty rules cannot be read', async () => {
    mocks.evaluateAgentGenerationPolicy.mockResolvedValue({ state: 'unavailable' })
    const { POST } = await import('./route')
    const response = await POST(request(startBody()))
    expect(response.status).toBe(503)
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
  })

  it('accepts an autopilot plan only for an unattended upload-only run without materials or client-chosen sections', async () => {
    const { POST } = await import('./route')
    for (const overrides of [{ mode: 'guided' }, { sourcePolicy: 'web_research' }, { materialIds: ['m-1'] }, { autopilot: 'plan' }, { sectionIds: [chapterIds[0]] }]) {
      const response = await POST(request(startBody(overrides)))
      expect(response.status).toBe(400)
    }
    expect(mocks.createAgentRun).not.toHaveBeenCalled()
  })

  it('leaves an ordinary agent run untouched (negative control)', async () => {
    const { POST } = await import('./route')
    const body = startBody({ mode: 'guided', autopilot: undefined, sectionIds: [chapterIds[0]] })
    delete body.autopilot
    await POST(request(body))
    expect(mocks.evaluateAgentGenerationPolicy).not.toHaveBeenCalled()
    expect(mocks.resolveProjectCapability).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ capability: 'section_writing' }))
    expect(mocks.storeAgentRunContext.mock.calls[0][1].autopilot).toBeUndefined()
  })

  it('still returns the runId of an activated autopilot run when reading its state fails, while an ordinary run keeps the 503', async () => {
    const failing = { select() { return this }, eq() { return this }, order() { return this }, async maybeSingle() { return { data: null, error: { message: 'down' } } }, then(resolve) { return resolve({ data: null, error: { message: 'down' } }) } }
    mocks.createClient.mockResolvedValue({ rpc: vi.fn(async () => ({ error: null })), from: vi.fn(() => failing), auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } })
    const { POST } = await import('./route')
    const response = await POST(request(startBody()))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ runId: 'run-1', autopilot: true })
    expect(mocks.cancelAgentRun).not.toHaveBeenCalled()

    const body = startBody({ mode: 'guided', sectionIds: [chapterIds[0]] })
    delete body.autopilot
    expect((await POST(request(body))).status).toBe(503)
  })
})

