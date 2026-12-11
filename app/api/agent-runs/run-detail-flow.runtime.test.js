import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), loadAgentRunResults: vi.fn(), loadActiveRunContextSnapshot: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/agents/run-result-storage', () => ({ loadAgentRunResults: mocks.loadAgentRunResults }))
vi.mock('@/lib/agents/run-context-access', () => ({ loadActiveRunContextSnapshot: mocks.loadActiveRunContextSnapshot }))

const params = { params: Promise.resolve({ runId: 'run-1' }) }
const request = (flow) => new Request(`http://localhost/api/agent-runs/run-1?projectId=project-1${flow ? '&flow=1' : ''}`)
let steps

beforeEach(() => {
  vi.stubEnv('KATEDRA_AGENT_RUNS_ENABLED', 'true')
  steps = [{ step_id: 's-1', agent: 'intake', status: 'pending', provider: null }]
  const query = {
    select() { return query }, eq() { return query },
    order: async () => ({ data: steps, error: null }),
    maybeSingle: async () => ({ data: { run_id: 'run-1', project_id: 'project-1', status: 'pending' }, error: null }),
  }
  mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) }, from: () => query, storage: { from: () => ({ download: vi.fn() }) } })
  mocks.loadAgentRunResults.mockResolvedValue([])
})
afterEach(() => { vi.resetModules(); vi.clearAllMocks(); vi.unstubAllEnvs() })

describe('GET /api/agent-runs/:runId run flow', () => {
  it('tells the studio an autopilot run apart before its first step has run', async () => {
    mocks.loadActiveRunContextSnapshot.mockResolvedValue({ manuscript: {}, autopilot: { kind: 'autopilot' } })
    const { GET } = await import('./[runId]/route')
    const body = await (await GET(request(true), params)).json()
    expect(body.flow).toBe('autopilot')
    expect(JSON.stringify(body)).not.toContain('"kind":"autopilot"')
  })

  it('reports unknown, never ordinary, when the context is unreadable and no step has run', async () => {
    mocks.loadActiveRunContextSnapshot.mockRejectedValue(new Error('Aktivni kontekst rukopisa nije dostupan.'))
    const { GET } = await import('./[runId]/route')
    expect((await (await GET(request(true), params)).json()).flow).toBe('unknown')
  })

  it('reads the context only when asked (negative control)', async () => {
    const { GET } = await import('./[runId]/route')
    const body = await (await GET(request(false), params)).json()
    expect(body.flow).toBeUndefined()
    expect(mocks.loadActiveRunContextSnapshot).not.toHaveBeenCalled()
  })
})
