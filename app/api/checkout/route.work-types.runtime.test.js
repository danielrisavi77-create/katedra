// Checkout za specijalisticki i doktorski Pass: pravi katalog i prava provjera vrste rada,
// samo Supabase i Stripe su lazni. Negativne kontrole: pogresna vrsta projekta i nekupljiv Pass.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getStripe: vi.fn(),
  resolveOwnedProjectResult: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
// Pass ima proračun za AI; odbijanje bez njega pokriva route.repurchase.test.js.
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: (_c, workType) => ({ maybeSingle: async () => ({ data: { work_type: workType }, error: null }) }) }) }) }) }))
vi.mock('@/lib/stripe', () => ({ getStripe: mocks.getStripe }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))

import { POST } from './route'
import { WITHDRAWAL_WAIVER_COPY_VERSION } from '@/lib/stripe/withdrawal-waiver'

const projectId = '11111111-1111-4111-8111-111111111111'
const waiver = { withdrawalWaiver: true, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION }

function request(body) {
  return new Request('http://localhost/api/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify(body),
  })
}

function clientFor(workTypeCanonical) {
  let seen = 0
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', email: 'student@example.test' } } }) },
    from() {
      const query = {
        select() { return query },
        eq() { return query },
        is() { return query },
        or() { return query },
        gt() { return query },
        limit() { return query },
        async maybeSingle() {
          // Prvi upit je projekt, drugi je postojeci aktivni Pass (nema ga).
          return seen++ === 0
            ? { data: { project_id: projectId, work_type_canonical: workTypeCanonical, topic: 'Tema' }, error: null }
            : { data: null, error: null }
        },
      }
      return query
    },
  }
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000')
  mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: true, value: { projectId } })
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/checkout: specijalisticki i doktorski Pass', () => {
  it.each([
    ['specijalisticki', 'specialist', 20000, 'katedra_pass_specijalisticki', 'Katedra Specijalistički Pass'],
    ['doktorski', 'doctoral', 50000, 'katedra_pass_doktorski', 'Katedra Doktorski Pass'],
  ])('naplacuje paket %s za projekt vrste %s', async (pkg, canonical, cents, productId, name) => {
    vi.stubEnv('KATEDRA_SELLABLE_PASSES', pkg)
    mocks.createClient.mockResolvedValue(clientFor(canonical))
    const create = vi.fn().mockResolvedValue({ url: 'https://checkout.test/session' })
    mocks.getStripe.mockReturnValue({ checkout: { sessions: { create } } })

    const response = await POST(request({ package: pkg, projectId, topic: 'Tema', lockConfirmation: true, ...waiver }))

    expect(response.status).toBe(200)
    const session = create.mock.calls[0][0]
    expect(session.line_items[0].price_data.unit_amount).toBe(cents)
    expect(session.line_items[0].price_data.product_data.name).toBe(name)
    expect(session.metadata).toMatchObject({ product_key: pkg, product_id: productId, academic_project_id: projectId })
  })

  it.each([
    ['doktorski', 'graduate'],
    ['doktorski', 'specialist'],
    ['specijalisticki', 'graduate'],
    ['specijalisticki', 'doctoral'],
    ['diplomski', 'doctoral'],
  ])('odbija paket %s za projekt vrste %s prije Stripea', async (pkg, canonical) => {
    vi.stubEnv('KATEDRA_SELLABLE_PASSES', 'seminarski,zavrsni,diplomski,specijalisticki,doktorski')
    mocks.createClient.mockResolvedValue(clientFor(canonical))

    const response = await POST(request({ package: pkg, projectId, topic: 'Tema', lockConfirmation: true, ...waiver }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'Vrsta rada u projektu ne odgovara odabranom paketu.' })
    expect(mocks.getStripe).not.toHaveBeenCalled()
  })

  it.each(['specijalisticki', 'doktorski'])('ostaje nekupljiv bez KATEDRA_SELLABLE_PASSES: %s', async (pkg) => {
    vi.stubEnv('KATEDRA_SELLABLE_PASSES', '')
    mocks.createClient.mockResolvedValue(clientFor(pkg === 'doktorski' ? 'doctoral' : 'specialist'))

    const response = await POST(request({ package: pkg, projectId, topic: 'Tema', lockConfirmation: true, ...waiver }))

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'pass_not_sellable' })
    expect(mocks.getStripe).not.toHaveBeenCalled()
  })

  it('ukljucen samo doktorski ne otvara specijalisticki', async () => {
    vi.stubEnv('KATEDRA_SELLABLE_PASSES', 'doktorski')
    mocks.createClient.mockResolvedValue(clientFor('specialist'))

    const response = await POST(request({ package: 'specijalisticki', projectId, topic: 'Tema', lockConfirmation: true, ...waiver }))

    expect(response.status).toBe(403)
  })
})
