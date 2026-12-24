import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getStripe: vi.fn(),
  createAdminClient: vi.fn(),
  getKatedraPackage: vi.fn(),
  send: vi.fn(),
  resendKeys: [],
}))

vi.mock('@/lib/stripe', () => ({ getStripe: mocks.getStripe }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/stripe/catalog', () => ({
  getKatedraPackage: mocks.getKatedraPackage,
  PURCHASE_WINDOW_DAYS: { diplomski: 365 },
}))
vi.mock('resend', () => ({
  Resend: class {
    constructor(key) { mocks.resendKeys.push(key) }
    emails = { send: mocks.send }
  },
}))

import { POST } from './route'
import { WITHDRAWAL_WAIVER_COPY, WITHDRAWAL_WAIVER_COPY_VERSION, withdrawalWaiverMetadata } from '../../../lib/stripe/withdrawal-waiver.js'
import { purchaseConfirmationIdempotencyKey } from '../../../lib/stripe/purchase-confirmation.js'

const projectId = '11111111-1111-4111-8111-111111111111'
const baseMetadata = {
  user_id: 'user-1', academic_project_id: projectId, product_key: 'diplomski',
  product_id: 'katedra_pass_diplomski', tokens: '12000000', amount_eur: '129.9',
  topic: 'TAJNA-TEMA-RUKOPISA',
}

function paidEvent(metadata, sessionId = 'cs_paid') {
  return {
    type: 'checkout.session.completed',
    created: 1_796_000_000,
    data: { object: {
      id: sessionId, mode: 'payment', payment_status: 'paid', currency: 'eur', amount_total: 12_990,
      payment_intent: 'pi_paid', customer_details: { email: 'kupac@example.com' }, metadata,
    } },
  }
}

function request() {
  return new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'stripe-signature': 'sig' }, body: '{}' })
}

function setup(event, { insertError = null } = {}) {
  const inserts = []
  let replay = false
  const session = event.data.object
  const refundCreate = vi.fn().mockResolvedValue({ id: 're_1', status: 'succeeded', payment_intent: session.payment_intent, amount: session.amount_total, currency: session.currency })
  const rpc = vi.fn(async (name) => {
    if (name === 'claim_katedra_pass_refund') return { data: { session_id: session.id, payment_intent_id: session.payment_intent, amount: session.amount_total, currency: session.currency, status: 'requested', lease_token: 'l', refund_id: null, creation_attempted_at: null }, error: null }
    if (['mark_katedra_refund_attempt', 'record_katedra_pass_refund'].includes(name)) return { data: null, error: null }
    if (name === 'read_katedra_pass_refund') return { data: null, error: null }
    if (name === 'katedra_grant') return { data: null, error: null }
    if (name === 'katedra_bind_pass_payment') return { data: { status: 'bound' }, error: null }
    if (name === 'katedra_revoke_pass') return { data: { status: 'recorded' }, error: null }
    throw new Error('unexpected rpc ' + name)
  })
  const from = vi.fn((table) => {
    const query = {
      select() { return query }, eq() { return query }, or() { return query }, gt() { return query }, limit() { return query },
      async insert(row) { inserts.push([table, row]); replay = true; return { error: insertError } },
      async maybeSingle() {
        if (table === 'katedra_projects') return { data: { user_id: 'user-1', project_id: projectId, work_type_canonical: 'graduate', topic: 'x' }, error: null }
        if (table === 'entitlements' && replay) {
          return { data: { id: 'e-1', user_id: 'user-1', academic_project_id: projectId, provider: 'stripe', order_id: event.data.object.id, product_id: 'katedra_pass_diplomski', work_type: 'diplomski' }, error: null }
        }
        return { data: null, error: null }
      },
    }
    return query
  })
  mocks.createAdminClient.mockReturnValue({ rpc, from })
  mocks.getStripe.mockReturnValue({
    webhooks: { constructEvent: () => event },
    refunds: { create: refundCreate, list: vi.fn().mockResolvedValue({ data: [], has_more: false }) },
  })
  return { rpc, from, inserts, refundCreate }
}

beforeEach(() => {
  vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'false')
  vi.stubEnv('RESEND_API_KEY', 'test-key')
  vi.stubEnv('KATEDRA_PURCHASE_FROM_EMAIL', 'kupnja@katedra.example')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://katedra.example')
  mocks.getKatedraPackage.mockReturnValue({ productId: 'katedra_pass_diplomski', tokens: 12_000_000, eur: 129.9, workType: 'graduate', name: 'Katedra Diplomski Pass' })
  mocks.send.mockResolvedValue({ data: { id: 'email-1' }, error: null })
  mocks.resendKeys.length = 0
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/webhook withdrawal waiver gate', () => {
  it.each([
    ['no ack', {}, 'waiver_ack_missing'],
    ['ack false', { withdrawal_waiver_ack: 'false', withdrawal_waiver_version: WITHDRAWAL_WAIVER_COPY_VERSION }, 'waiver_ack_missing'],
    ['no version', { withdrawal_waiver_ack: 'true' }, 'waiver_version_unknown'],
    ['unknown version', { withdrawal_waiver_ack: 'true', withdrawal_waiver_version: 'izmisljena-verzija' }, 'waiver_version_unknown'],
  ])('grants nothing and returns the money: %s', async (_label, waiver, reason) => {
    const { rpc, inserts, refundCreate } = setup(paidEvent({ ...baseMetadata, ...waiver }, 'cs_no_waiver'))
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(inserts).toEqual([])
    expect(refundCreate).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls.some(([name]) => name === 'katedra_grant')).toBe(false)
    expect(mocks.send).not.toHaveBeenCalled()
    const logged = vi.mocked(console.error).mock.calls.map(([line]) => String(line)).join('\n')
    expect(logged).toContain('undeliverable_payment_refunded')
    expect(logged).toContain('cs_no_waiver')
    expect(logged).toContain(reason)
  })
})

describe('POST /api/webhook contract confirmation email', () => {
  it('grants the Pass and sends one Croatian confirmation keyed by the Stripe session', async () => {
    const { rpc, inserts } = setup(paidEvent({ ...baseMetadata, ...withdrawalWaiverMetadata(new Date('2026-11-29T10:00:00.000Z')) }))
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0][0]).toBe('entitlements')
    expect(rpc).toHaveBeenCalledWith('katedra_grant', expect.objectContaining({ p_session: 'cs_paid' }))
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.resendKeys).toEqual(['test-key'])
    const [payload, options] = mocks.send.mock.calls[0]
    expect(options).toEqual({ idempotencyKey: purchaseConfirmationIdempotencyKey('cs_paid') })
    expect(payload).toMatchObject({ from: 'kupnja@katedra.example', to: 'kupac@example.com' })
    expect(payload.subject).toContain('Katedra Diplomski Pass')
    expect(payload.text).toContain('Katedra Diplomski Pass')
    expect(payload.text).toContain('129,90')
    expect(payload.text).toContain('[NAZIV TVRTKE]')
    expect(payload.text).toContain(WITHDRAWAL_WAIVER_COPY)
    expect(payload.text).toContain(WITHDRAWAL_WAIVER_COPY_VERSION)
    expect(payload.text).toContain('https://katedra.example/uvjeti')
    expect(payload.text).not.toContain('TAJNA-TEMA-RUKOPISA')
  })

  it('re-sends an identical request with the same idempotency key on a replayed event', async () => {
    const event = paidEvent({ ...baseMetadata, ...withdrawalWaiverMetadata(new Date('2026-11-29T10:00:00.000Z')) })
    setup(event)
    expect((await POST(request())).status).toBe(200)
    setup(event, { insertError: { code: '23505' } })
    expect((await POST(request())).status).toBe(200)
    expect(mocks.send).toHaveBeenCalledTimes(2)
    const [first, second] = mocks.send.mock.calls
    expect(second).toEqual(first)
    expect(second[1]).toEqual({ idempotencyKey: purchaseConfirmationIdempotencyKey('cs_paid') })
  })

  it.each([
    ['no provider key', { RESEND_API_KEY: '' }],
    ['no sender', { KATEDRA_PURCHASE_FROM_EMAIL: '' }],
  ])('still grants and skips sending when email is not configured: %s', async (_label, env) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
    const { inserts } = setup(paidEvent({ ...baseMetadata, ...withdrawalWaiverMetadata() }))
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(mocks.send).not.toHaveBeenCalled()
    const warned = vi.mocked(console.warn).mock.calls.map(([line]) => String(line)).join('\n')
    expect(warned).toContain('purchase_confirmation_email_not_configured')
    expect(warned).toContain('cs_paid')
  })

  it.each([
    ['rejects', () => mocks.send.mockRejectedValue(new Error('provider down'))],
    ['returns an error', () => mocks.send.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', message: 'x' } })],
  ])('does not fail the webhook when the provider %s', async (_label, arrange) => {
    arrange()
    const { inserts } = setup(paidEvent({ ...baseMetadata, ...withdrawalWaiverMetadata() }))
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    const logged = vi.mocked(console.error).mock.calls.map(([line]) => String(line)).join('\n')
    expect(logged).toContain('purchase_confirmation_email_failed')
  })
})
