import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveOwnedProjectResult: vi.fn(),
  loadProcessFactsFromDisk: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))
vi.mock('@/lib/academic-suite/process-facts.server', () => ({ loadProcessFactsFromDisk: mocks.loadProcessFactsFromDisk }))

import { POST } from './route'

const PROJECT = { projectId: '11111111-1111-4111-8111-111111111111', guestProjectId: 'guest-1' }
const VERIFIED_BAN = {
  id: 'fpzg-ai-2026', unitId: 'fpzg', scope: 'faculty', label: 'Pravilnik o AI-ju', aiPolicy: 'banned',
  status: 'verified', verifiedDate: '2026-12-01', source: { t: 'Pravilnik', u: 'https://example.test/ai' },
}
const pack = (entries) => ({ schemaVersion: '0.1', generatedAt: '2026-12-01', entries })

function request(body, headers = {}) {
  return new Request('http://localhost/api/projects/ai-ack', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost', ...headers },
    body: JSON.stringify(body),
  })
}

const validBody = (overrides = {}) => ({
  projectId: PROJECT.projectId,
  capability: 'generate_large_sections',
  factId: 'fpzg-ai-2026',
  statementVersion: 'mentor-ai-v1',
  confirmed: true,
  ...overrides,
})

const READ_AT = '2026-12-11T09:59:00.123456+00:00'

function setup({ user = { id: 'user-1' }, row = { unit_id: 'fpzg', gen: { f_fakultet: 'FPZG' }, updated_at: READ_AT }, rows, facts = pack([VERIFIED_BAN]), writeResult, writeResults, rpcResult = { data: null, error: { code: 'PGRST202' } } } = {}) {
  const updates = []
  const rpcCalls = []
  const filters = []
  const reads = rows ? [...rows] : null
  const writes = writeResults ? [...writeResults] : null
  const client = {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    async rpc(name, args) { rpcCalls.push({ name, args }); return rpcResult },
    from(table) {
      let mode = 'select'
      const query = {
        select() { return query },
        update(value) { mode = 'update'; updates.push({ table, value }); return query },
        eq(column, value) { filters.push([mode, column, value]); return query },
        async maybeSingle() {
          if (mode === 'update') return (writes ? writes.shift() : writeResult) ?? { data: { project_id: PROJECT.projectId }, error: null }
          return { data: reads ? reads.shift() : row, error: null }
        },
      }
      return query
    },
  }
  mocks.createClient.mockResolvedValue(client)
  mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: true, value: PROJECT })
  mocks.loadProcessFactsFromDisk.mockResolvedValue(facts)
  return { updates, filters, rpcCalls }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'))
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/projects/ai-ack', () => {
  it('records a server-stamped confirmation for every generation capability gated by the same verified rule', async () => {
    const { updates, filters } = setup()

    const response = await POST(request(validBody({ at: '2020-01-01T00:00:00.000Z' })))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      ok: true, factId: 'fpzg-ai-2026', at: '2026-12-11T10:00:00.000Z', statementVersion: 'mentor-ai-v1',
      acknowledged: ['paraphrase_for_submission', 'generate_submission_text', 'generate_large_sections'],
    })
    const ack = { factId: 'fpzg-ai-2026', at: '2026-12-11T10:00:00.000Z', statementVersion: 'mentor-ai-v1' }
    expect(updates).toEqual([{ table: 'katedra_projects', value: { gen: { f_fakultet: 'FPZG', aiAck: {
      paraphrase_for_submission: ack, generate_submission_text: ack, generate_large_sections: ack,
    } } } }])
    expect(filters).toEqual(expect.arrayContaining([
      ['update', 'user_id', 'user-1'], ['update', 'project_id', PROJECT.projectId], ['update', 'updated_at', READ_AT],
    ]))
  })

  it('rejects a stale fact id so a changed rule needs a fresh confirmation', async () => {
    const { updates } = setup()

    const response = await POST(request(validBody({ factId: 'fpzg-ai-2025' })))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ reason: 'POLICY_CHANGED', sourceFactId: 'fpzg-ai-2026' })
    expect(updates).toEqual([])
  })

  it.each([
    ['no rule at all', pack([])],
    ['only an unverified rule', pack([{ ...VERIFIED_BAN, status: 'unverified' }])],
  ])('does not record a confirmation when the faculty has %s', async (_label, facts) => {
    const { updates } = setup({ facts })

    const response = await POST(request(validBody()))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ reason: 'ACK_NOT_REQUIRED' })
    expect(updates).toEqual([])
  })

  it.each([
    ['an unticked checkbox', validBody({ confirmed: 'true' }), 400],
    ['a non-generation capability', validBody({ capability: 'research_discovery' }), 400],
    ['an outdated statement version', validBody({ statementVersion: 'mentor-ai-v0' }), 409],
    ['a malformed fact id', validBody({ factId: 'x'.repeat(121) }), 400],
    ['a missing project id', validBody({ projectId: '' }), 400],
  ])('rejects %s without writing', async (_label, body, status) => {
    const { updates } = setup()

    const response = await POST(request(body))

    expect(response.status).toBe(status)
    expect(updates).toEqual([])
  })

  it('requires a signed-in owner of the project', async () => {
    setup({ user: null })
    expect((await POST(request(validBody()))).status).toBe(401)

    const { updates } = setup()
    mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: true, value: null })
    expect((await POST(request(validBody()))).status).toBe(404)
    expect(updates).toEqual([])
  })

  it('rejects a cross-site request before reading the body', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const { updates } = setup()

    const response = await POST(request(validBody(), { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))

    expect(response.status).toBe(403)
    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('fails closed when the policy pack cannot be loaded or nothing was written', async () => {
    setup({ facts: null })
    expect((await POST(request(validBody()))).status).toBe(503)

    setup({ writeResult: { data: null, error: { code: 'PGRST000' } } })
    expect((await POST(request(validBody()))).status).toBe(500)
  })

  it('never overwrites a concurrent state sync with stale gen: re-reads and writes on top of it', async () => {
    const LATER = '2026-12-11T09:59:30.000001+00:00'
    const { updates, filters } = setup({
      rows: [
        { unit_id: 'fpzg', gen: { f_fakultet: 'FPZG' }, updated_at: READ_AT },
        { unit_id: 'fpzg', gen: { f_fakultet: 'FPZG', f_kolegij: 'Javne politike' }, updated_at: LATER },
      ],
      writeResults: [{ data: null, error: null }, { data: { project_id: PROJECT.projectId }, error: null }],
    })

    const response = await POST(request(validBody()))

    expect(response.status).toBe(200)
    expect(filters.filter(([mode, column]) => mode === 'update' && column === 'updated_at')).toEqual([
      ['update', 'updated_at', READ_AT], ['update', 'updated_at', LATER],
    ])
    expect(updates.at(-1).value.gen).toMatchObject({ f_fakultet: 'FPZG', f_kolegij: 'Javne politike' })
  })

  it('reports failure, not success, when the row keeps changing or the write is refused', async () => {
    const { updates } = setup({ writeResult: { data: null, error: null } })
    const info = vi.mocked(console.info)

    const response = await POST(request(validBody()))

    expect(response.status).toBe(409)
    expect(updates).toHaveLength(2)
    expect(info.mock.calls.some(([line]) => String(line).includes('academic_policy_mentor_ack'))).toBe(false)
  })

  describe('Lekta 0214 RPC', () => {
    it('upisuje potvrdu kroz katedra_set_ai_ack i vraća vrijeme iz baze, bez izravnog upisa', async () => {
      const stored = { factId: 'fpzg-ai-2026', at: '2026-12-11T10:00:01.500Z', statementVersion: 'mentor-ai-v1' }
      const { updates, rpcCalls } = setup({ rpcResult: { data: { status: 'saved', aiAck: { generate_large_sections: stored } }, error: null } })
      const response = await POST(request(validBody()))
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({ ok: true, at: '2026-12-11T10:00:01.500Z' })
      expect(updates).toEqual([])
      expect(rpcCalls).toEqual([{ name: 'katedra_set_ai_ack', args: {
        p_project_id: PROJECT.projectId, p_fact_id: 'fpzg-ai-2026',
        p_capabilities: ['paraphrase_for_submission', 'generate_submission_text', 'generate_large_sections'],
        p_statement_version: 'mentor-ai-v1',
      } }])
    })

    it('ne pada na stari izravni upis kad RPC odbije poziv', async () => {
      const { updates } = setup({ rpcResult: { data: null, error: { code: '42501', message: 'KATEDRA_AI_ACK_AUTH' } } })
      const response = await POST(request(validBody()))
      expect(response.status).toBe(500)
      expect(updates).toEqual([])
    })

    it('tuđi ili nepostojeći projekt iz RPC-a je 404', async () => {
      setup({ rpcResult: { data: null, error: { code: 'P0002' } } })
      const response = await POST(request(validBody()))
      expect(response.status).toBe(404)
    })
  })
})
