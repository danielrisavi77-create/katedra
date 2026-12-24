// Ponovna kupnja: sve što bi webhook odbio nakon naplate odbija se prije nje.
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createAdminClient: vi.fn(), create: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/stripe', () => ({ getStripe: () => ({ checkout: { sessions: { create: mocks.create } } }) }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProjectResult: async () => ({ ok: true, value: { projectId } }) }))

import { POST } from './route'
import { WITHDRAWAL_WAIVER_COPY_VERSION } from '@/lib/stripe/withdrawal-waiver'

const projectId = '11111111-1111-4111-8111-111111111111'
const svjeze = () => new Date(Date.now() - 3600_000).toISOString()
const lockRow = { lock_id: 'l', user_id: 'user-1', project_id: projectId, topic: 'Tema', work_type: 'diplomski', product_key: 'diplomski', payment_id: 'cs_stara', locked_at: '2026-12-01T00:00:00Z', status: 'locked' }

async function buy({ active = null, lock = null, previous = { id: 'e-1' }, state = null, rpcError = null, lockError = null, refund = null, budget = { data: { work_type: 'diplomski' }, error: null }, adminError = null } = {}) {
  const rpc = vi.fn(async (name) => name === 'read_katedra_pass_refund' ? { data: refund, error: null } : { data: state ? { status: state } : null, error: rpcError })
  const budgetEq = vi.fn(() => ({ maybeSingle: async () => { if (budget instanceof Error) throw budget; return budget } }))
  const adminFrom = vi.fn(() => ({ select: () => ({ eq: budgetEq }) }))
  mocks.createAdminClient.mockImplementation(() => { if (adminError) throw adminError; return { rpc, from: adminFrom } })
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: 's@example.test' } } }) },
    from(table) {
      let byOrder = false
      const q = { select: () => q, or: () => q, gt: () => q, limit: () => q, eq: (c) => { if (c === 'order_id') byOrder = true; return q },
        maybeSingle: async () => table === 'katedra_projects' ? { data: { project_id: projectId, work_type_canonical: 'graduate', topic: 'Tema' }, error: null }
          : table === 'katedra_project_locks' ? { data: lockError ? null : lock, error: lockError }
            : { data: byOrder ? previous : active, error: null } }
      return q
    },
  })
  const response = await POST(new Request('http://localhost/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ package: 'diplomski', projectId, topic: 'Tema', lockConfirmation: true, withdrawalWaiver: true, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION }) }))
  return { status: response.status, body: await response.json(), rpc, adminFrom, budgetEq }
}

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('KATEDRA_SELLABLE_PASSES', 'diplomski')
  vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000')
  mocks.create.mockReset().mockResolvedValue({ url: 'https://checkout.test/s' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('prva kupnja ne traži novi ugovor od baze', async () => {
  const { status, rpc } = await buy({ rpcError: { code: 'PGRST202' } })
  expect([status, rpc.mock.calls.length]).toEqual([200, 0])
})
it.each([
  ['uplata bez Passa starija od četiri dana', { lock: lockRow, previous: null, state: 'none' }],
  ['vraćena uplata bez Passa', { lock: { ...lockRow, locked_at: svjeze() }, previous: null, state: 'none', refund: { session_id: 'cs_stara', status: 'succeeded' } }],
  ['završen Pass', { lock: lockRow, state: 'none' }], ['potrošen Pass', { active: { id: 'e-1' }, lock: lockRow, state: 'spent' }]])('dopušta ponovnu kupnju: %s', async (_ime, stanje) => {
  expect((await buy(stanje)).status).toBe(200)
  expect(mocks.create).toHaveBeenCalledTimes(1)
})
it.each([
  ['aktivan Pass', { active: { id: 'e-1' }, lock: lockRow, state: 'active' }, 409, /već ima aktivan Pass/],
  ['aktivan Pass, stara baza', { active: { id: 'e-1' }, lock: lockRow, rpcError: { code: 'PGRST202' } }, 409, /već ima aktivan Pass/],
  ['istekao Pass, stara baza', { lock: lockRow, rpcError: { code: 'PGRST202' } }, 503, /još nije dostupna\. Ništa nije naplaćeno/],
  ['prva uplata još traje', { lock: { ...lockRow, locked_at: svjeze() }, previous: null, state: 'none' }, 409, /još se obrađuje/],
  ['prva uplata, povrat tek u tijeku', { lock: { ...lockRow, locked_at: svjeze() }, previous: null, state: 'none', refund: { session_id: 'cs_stara', status: 'pending' } }, 409, /još se obrađuje/],
  ['druga tema', { lock: { ...lockRow, topic: 'Stara tema' }, state: 'none' }, 409, /zaključan/],
  ['nedostupno stanje', { lock: lockRow, rpcError: { code: '57014' } }, 503, /nije uspjela/],
  ['nedostupna brava', { lockError: { code: '57014' } }, 503, /nije uspjela/],
])('odbija prije naplate: %s', async (_ime, stanje, status, poruka) => {
  const result = await buy(stanje)
  expect([result.status, mocks.create.mock.calls.length]).toEqual([status, 0])
  expect(result.body.error).toMatch(poruka)
})

it('dokup uz aktivan Pass vrijedi kratko, prva kupnja nema poseban rok', async () => {
  await buy({ active: { id: 'e-1' }, lock: lockRow, state: 'spent' })
  await buy()
  const [dokup, prva] = mocks.create.mock.calls.map(([input]) => input.expires_at)
  expect(dokup - Date.now() / 1000).toBeGreaterThan(30 * 60)
  expect(dokup - Date.now() / 1000).toBeLessThan(35 * 60)
  expect(prva).toBeUndefined()
})
it('prije naplate čita proračun za AI baš za kupljeni Pass', async () => {
  const { status, adminFrom, budgetEq } = await buy()
  expect(status).toBe(200)
  expect(adminFrom.mock.calls).toEqual([['katedra_pass_budgets']])
  expect(budgetEq.mock.calls).toEqual([['work_type', 'diplomski']])
  expect(budgetEq.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0])
})
it('Pass bez proračuna odbija istom porukom kao neprodajni Pass', async () => {
  const result = await buy({ budget: { data: null, error: null } })
  vi.stubEnv('KATEDRA_SELLABLE_PASSES', '')
  const neprodajni = await buy()
  expect([result.status, result.body]).toEqual([403, neprodajni.body])
  expect(result.body.code).toBe('pass_not_sellable')
  expect(mocks.create).not.toHaveBeenCalled()
})
it.each([
  ['greška baze', { data: null, error: { code: 'PGRST205' } }], ['prekid veze', new Error('fetch failed')],
])('ne naplaćuje kad proračun nije čitljiv: %s', async (_ime, budget) => {
  const result = await buy({ budget })
  expect([result.status, mocks.create.mock.calls.length]).toEqual([503, 0])
  expect(result.body.error).toMatch(/Ništa nije naplaćeno/)
})
it('ne naplaćuje bez poslužiteljskog ključa za bazu', async () => {
  const { status } = await buy({ adminError: new Error('Missing service role') })
  expect([status, mocks.create.mock.calls.length]).toEqual([503, 0])
})
