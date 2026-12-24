// Propali povrat i njegova zamjena. Lažna evidencija vjerno slijedi record_katedra_pass_refund iz Lekta 0221: zamjena
// oznake prolazi samo kad je u bazi već 'failed' ili 'canceled' i kad nova oznaka nije ranije zamijenjena.
import { expect, it, vi } from 'vitest'
import { refundDuplicateProjectPass } from './duplicate-refund'

const input = { userId: 'user-1', projectId: 'project-1', sessionId: 'cs_1', paymentIntent: 'pi_1', amount: 1000, currency: 'eur' }
const re = (id, status, rest = {}) => ({ id, status, payment_intent: 'pi_1', amount: 1000, currency: 'eur', ...rest })
const DEAD = ['failed', 'canceled']

function fixture({ history, hasMore = false, ...row }) {
  const entry = { session_id: 'cs_1', payment_intent_id: 'pi_1', amount: 1000, currency: 'eur', refund_id: 're_a', status: 'failed',
    previous_refund_ids: [], creation_attempted_at: '2026-01-01T00:00:00Z', lease_token: null, last_error_code: null, ...row }
  const rpc = vi.fn(async (name, p) => {
    if (name === 'claim_katedra_pass_refund') { entry.lease_token = entry.status === 'succeeded' ? null : 'lease'; return { data: { ...entry }, error: null } }
    if (name !== 'record_katedra_pass_refund') return { data: null, error: null }
    const changed = entry.refund_id !== null && p.p_refund_id !== null && entry.refund_id !== p.p_refund_id
    if (entry.lease_token !== p.p_lease_token || entry.status === 'succeeded'
      || (changed && !(DEAD.includes(entry.status) && !entry.previous_refund_ids.includes(p.p_refund_id)))) return { data: null, error: { code: '40901' } }
    if (changed) entry.previous_refund_ids = [...entry.previous_refund_ids, entry.refund_id]
    Object.assign(entry, { refund_id: p.p_refund_id ?? entry.refund_id, status: p.p_status, last_error_code: p.p_error_code, lease_token: null })
    return { data: null, error: null }
  })
  const refunds = {
    create: vi.fn(),
    retrieve: vi.fn(async (id) => history.find((item) => item.id === id)),
    list: vi.fn(async () => ({ data: history, has_more: hasMore })),
  }
  return { entry, refunds, run: () => refundDuplicateProjectPass({ refunds }, input, { rpc }) }
}

it.each(DEAD)('zapisuje jedini novi povrat umjesto povrata sa statusom %s', async (status) => {
  const f = fixture({ status, history: [re('re_b', 'succeeded'), re('re_a', status), re('re_c', 'failed')] })
  expect(await f.run()).toEqual({ ok: true, refundId: 're_b' })
  expect(f.entry).toMatchObject({ refund_id: 're_b', status: 'succeeded', previous_refund_ids: ['re_a'] })
  expect(f.refunds.create).not.toHaveBeenCalled()
})
it('tek propali povrat prvo zapisuje kao propao, a zamjenu u sljedećem prolazu', async () => {
  const f = fixture({ status: 'pending', history: [re('re_a', 'failed'), re('re_b', 'pending')] })
  expect(await f.run()).toMatchObject({ ok: false, reason: 'refund_failed' })
  expect(f.entry).toMatchObject({ refund_id: 're_a', status: 'failed' })
  expect(await f.run()).toMatchObject({ ok: false, reason: 'refund_pending', refundId: 're_b' })
  expect(f.entry).toMatchObject({ refund_id: 're_b', status: 'pending', previous_refund_ids: ['re_a'] })
})
it('bez zamjene ostaje stvarni status i ne stvara novi povrat', async () => {
  const f = fixture({ history: [re('re_a', 'canceled')] })
  expect(await f.run()).toMatchObject({ ok: false, reason: 'refund_failed', refundId: 're_a' })
  expect(f.entry).toMatchObject({ refund_id: 're_a', status: 'canceled' })
  expect(f.refunds.create).not.toHaveBeenCalled()
})
it('ranije zamijenjeni povrat nije zamjena', async () => {
  const f = fixture({ refund_id: 're_b', previous_refund_ids: ['re_a'], history: [re('re_b', 'failed'), re('re_a', 'pending')] })
  expect(await f.run()).toMatchObject({ ok: false, reason: 'refund_failed', refundId: 're_b' })
  expect(f.entry).toMatchObject({ refund_id: 're_b', status: 'failed' })
})
it.each([
  ['dva živa', { history: [re('re_a', 'failed'), re('re_b', 'succeeded'), re('re_c', 'pending')] }, 'refund_history_ambiguous'],
  ['nepotpun popis', { hasMore: true, history: [re('re_a', 'failed'), re('re_b', 'succeeded')] }, 'refund_history_ambiguous'],
  ['krivi iznos zamjene', { history: [re('re_a', 'failed'), re('re_b', 'succeeded', { amount: 1 })] }, 'refund_identity_conflict'],
  ['nepoznat status zamjene', { history: [re('re_a', 'failed'), re('re_b', 'novo')] }, 'invalid_provider_response'],
])('ne zamjenjuje povrat i ostavlja ga zamjenjivim: %s', async (_ime, stanje, reason) => {
  const f = fixture(stanje)
  expect(await f.run()).toMatchObject({ ok: false, reason })
  expect(f.entry).toMatchObject({ refund_id: 're_a', status: 'failed', last_error_code: reason, previous_refund_ids: [] })
})
it('živi povrat ne traži zamjenu', async () => {
  const f = fixture({ status: 'pending', history: [re('re_a', 'pending'), re('re_b', 'succeeded')] })
  expect(await f.run()).toMatchObject({ ok: false, reason: 'refund_pending', refundId: 're_a' })
  expect(f.refunds.list).not.toHaveBeenCalled()
})

it('bez zapisane oznake propali povrat ne skriva jedini živi', async () => {
  const f = fixture({ refund_id: null, status: 'needs_review', history: [re('re_a', 'failed'), re('re_b', 'succeeded')] })
  expect(await f.run()).toEqual({ ok: true, refundId: 're_b' })
})
it.each([
  ['jedan', [re('re_a', 'failed')], 'refund_failed'],
  ['više', [re('re_a', 'failed'), re('re_b', 'canceled')], 'refund_history_ambiguous'],
])('bez zapisane oznake sami propali povrati (%s) nikad ne stvaraju novi', async (_ime, history, reason) => {
  const f = fixture({ refund_id: null, status: 'requested', creation_attempted_at: null, history })
  expect(await f.run()).toMatchObject({ ok: false, reason })
  expect(f.refunds.create).not.toHaveBeenCalled()
})
