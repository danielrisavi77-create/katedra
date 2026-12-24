// Ponovljena uplata, ponovna kupnja, povrat i spor nad bazom s pamćenjem. `contract: false` je baza bez Lekta
// 0221 i 0227 (PGRST202), jer stanje produkcije nije poznato.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ event: null, stripe: null, db: null }))
vi.mock('@/lib/stripe', () => ({ getStripe: () => mocks.stripe }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db }))

import { POST } from './route'
import { withdrawalWaiverMetadata } from '../../../lib/stripe/withdrawal-waiver.js'

const projectId = '11111111-1111-4111-8111-111111111111'
const DAY = 24 * 3600 * 1000
const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
const mismatch = { data: null, error: { code: '23514', message: 'Paid project lock snapshot does not match' } }

function world({ contract = true, project = true, spent = false, topic = 'Tema', workType = 'graduate' } = {}) {
  const w = { entitlements: [], locks: [], topups: new Set(), ledger: new Map(), topic, workType, revoked: new Set(), payments: new Map(), refunds: [], spent, project, canonical: { deleted_at: null },
    fail: {}, rpcCalls: [] }
  const live = (e) => e.status === 'active' && Date.parse(e.purchase_expires_at) > Date.now()
  const state = () => (w.entitlements.some(live) ? (w.spent ? 'spent' : 'active') : 'none')
  const revoke = (refs) => {
    const all = new Set(refs.filter(Boolean))
    for (const [cs, pi] of w.payments) if (all.has(cs) || all.has(pi)) { all.add(cs); all.add(pi) }
    all.forEach((ref) => w.revoked.add(ref))
    const hit = w.entitlements.filter((e) => all.has(e.order_id))
    const fresh = hit.filter((e) => e.status === 'active')
    fresh.forEach((e) => { e.status = 'refunded' })
    return { data: { status: fresh.length ? 'revoked' : hit.length ? 'already_revoked' : 'recorded' }, error: null }
  }
  const rpcs = {
    read_katedra_pass_refund: ({ p_session_id }) => (contract ? { data: w.ledger.get(p_session_id) ?? null, error: null } : missing),
    claim_katedra_pass_refund: (p) => {
      if (!contract) return missing
      const row = w.ledger.get(p.p_session_id) ?? { session_id: p.p_session_id, payment_intent_id: p.p_payment_intent_id, amount: p.p_amount, currency: p.p_currency, status: 'requested', refund_id: null, creation_attempted_at: null }
      w.ledger.set(p.p_session_id, row)
      return { data: { ...row, lease_token: 'lease' }, error: null }
    },
    mark_katedra_refund_attempt: () => ({ data: null, error: null }),
    record_katedra_pass_refund: (p) => { Object.assign(w.ledger.get(p.p_session_id), { status: p.p_status, refund_id: p.p_refund_id }); return { data: null, error: null } },
    katedra_pass_purchase_state: () => (contract ? { data: { status: state() }, error: null } : missing),
    katedra_bind_pass_payment: (p) => {
      if (!contract) return missing
      w.payments.set(p.p_session_id, p.p_payment_intent_id)
      return w.revoked.has(p.p_session_id) || w.revoked.has(p.p_payment_intent_id) ? revoke([p.p_session_id]) : { data: { status: 'bound' }, error: null }
    },
    katedra_revoke_pass: (p) => (contract ? revoke([p.p_session_id, p.p_payment_intent_id]) : missing),
    katedra_grant: (p) => { w.topups.add(p.p_session); return { data: 1, error: null } },
    lock_paid_project: (p) => {
      if (!w.canonical || w.canonical.deleted_at) return { data: null, error: { code: '42501', message: 'Project is missing or is not owned by the payment user' } }
      let lock = w.locks[0]
      if (!lock) { lock = { payment_id: p.p_payment_id }; w.locks.push(lock) }
      else if (lock.payment_id !== p.p_payment_id) {
        const holder = w.entitlements.find((e) => e.order_id === lock.payment_id)
        const used = w.entitlements.some((e) => e.order_id === p.p_payment_id)
        if (!contract || !holder || used || state() === 'active') return mismatch
        lock.payment_id = p.p_payment_id
      }
      Object.assign(lock, { lock_id: 'lock-1', user_id: p.p_user_id, project_id: p.p_project_id, topic: p.p_topic, work_type: p.p_work_type, product_key: p.p_product_key, locked_at: '2026-12-01T00:00:00Z', status: 'locked' })
      return { data: [{ ...lock }], error: null }
    },
  }
  w.db = {
    rpc: vi.fn(async (name, params) => { w.rpcCalls.push(name); return w.fail[name] ?? rpcs[name](params) }),
    from(table) {
      const filters = []
      let patch = null
      const rows = () => {
        if (table === 'katedra_projects') return w.project ? [{ user_id: 'user-1', project_id: projectId, work_type_canonical: w.workType, topic: w.topic }] : []
        if (table === 'katedra_project_locks') return w.locks
        if (table === 'academic_projects') return w.canonical ? [{ id: projectId, user_id: 'user-1', ...w.canonical }] : []
        return w.entitlements
      }
      const match = () => rows().filter((row) => filters.every((f) => f(row)))
      const q = {
        select() { return patch ? Promise.resolve(w.fail.update ?? { data: match().map((row) => Object.assign(row, patch)), error: null }) : q },
        eq(c, v) { filters.push((row) => row[c] === v); return q },
        gt(c, v) { filters.push((row) => row[c] > v); return q },
        or() { return q }, limit() { return q },
        update(value) { patch = value; return q },
        async maybeSingle() { return w.fail[table] ?? { data: match()[0] ?? null, error: null } },
        async insert(row) {
          if (w.fail.insert) return w.fail.insert
          if (w.entitlements.some((e) => e.order_id === row.order_id)) return { error: { code: '23505' } }
          w.entitlements.push({ id: `e-${row.order_id}`, status: w.revoked.has(row.order_id) ? 'refunded' : 'active', ...row })
          return { error: null }
        },
      }
      return q
    },
  }
  w.stripe = {
    webhooks: { constructEvent: () => mocks.event },
    refunds: {
      list: vi.fn(async ({ payment_intent }) => ({ data: w.refunds.filter((x) => x.payment_intent === payment_intent), has_more: false })),
      create: vi.fn(async ({ payment_intent }) => { const x = { id: `re_${payment_intent}`, status: 'succeeded', payment_intent, amount: 12990, currency: 'eur' }; w.refunds.push(x); return x }),
      retrieve: vi.fn(),
    },
    checkout: { sessions: { list: vi.fn(async ({ payment_intent }) => ({ data: [{ id: payment_intent.replace('pi_', 'cs_'), metadata: { product_id: 'katedra_pass_diplomski' } }] })) } },
  }
  mocks.db = w.db
  mocks.stripe = w.stripe
  w.status = (id) => w.entitlements.find((e) => e.order_id === `cs_${id}`)?.status
  w.expire = () => w.entitlements.forEach((e) => { e.purchase_expires_at = new Date(Date.now() - DAY).toISOString() })
  return w
}

async function send(event) {
  mocks.event = event
  const response = await POST(new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' }))
  return `${response.status} ${await response.text()}`
}
const pay = (id, extra = {}, metadata = {}) => send({
  type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: {
    id: `cs_${id}`, mode: 'payment', payment_status: 'paid', currency: 'eur', amount_total: 12990, payment_intent: `pi_${id}`,
    metadata: { ...withdrawalWaiverMetadata(), user_id: 'user-1', academic_project_id: projectId, product_key: 'diplomski', product_id: 'katedra_pass_diplomski',
      tokens: '12000000', amount_eur: '129.9', topic: 'Tema', lock_confirmation: 'true', ...metadata }, ...extra,
  } },
})
const refunded = (id, full = true) => send({ type: 'charge.refunded', data: { object: { payment_intent: `pi_${id}`, refunded: full } } })
const disputed = (id) => send({ type: 'charge.dispute.created', data: { object: { payment_intent: { id: `pi_${id}` } } } })

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
  vi.stubEnv('RESEND_API_KEY', '')
  for (const level of ['info', 'log', 'warn', 'error']) vi.spyOn(console, level).mockImplementation(() => {})
})

describe('ponovljen događaj stare uplate', () => {
  it('nakon ponovne kupnje ne vraća novac za staru, urednu kupnju', async () => {
    const w = world()
    expect(await pay('stara')).toBe('200 ok')
    w.expire()
    expect(await pay('nova')).toBe('200 ok')
    expect(await pay('stara')).toBe('200 ok')
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
    expect([w.entitlements.length, w.locks[0].payment_id]).toEqual([2, 'cs_nova'])
  })
  it('vrijedi i nakon brisanja projekta, kad baza vezu postavi na null', async () => {
    const w = world()
    await pay('stara')
    w.entitlements[0].academic_project_id = null
    w.project = false
    expect(await pay('stara')).toBe('200 ok')
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
  it('kontrola: doista druga uplata uz aktivan Pass i dalje se vraća', async () => {
    const w = world()
    await pay('prva')
    expect(await pay('druga')).toBe('200 ok')
    expect(w.stripe.refunds.create).toHaveBeenCalledTimes(1)
    expect([w.entitlements.length, w.topups.has('cs_druga'), w.ledger.get('cs_druga').status]).toEqual([1, false, 'succeeded'])
  })
  it('dovršava prekinutu dodjelu tokena', async () => {
    const w = world()
    w.fail.katedra_grant = { data: null, error: { code: 'XX000' } }
    expect(await pay('a')).toBe('500 grant failed')
    delete w.fail.katedra_grant
    expect(await pay('a')).toBe('200 ok')
    expect([w.entitlements.length, w.topups.has('cs_a')]).toEqual([1, true])
  })
  it('vraćen Pass ponovljeni događaj ne oživljava', async () => {
    const w = world()
    await pay('a')
    await refunded('a')
    w.topups.clear()
    expect(await pay('a')).toBe('200 ok')
    expect([w.status('a'), w.topups.size]).toEqual(['refunded', 0])
  })
  it('tuđi zapis iste sesije i nedostupno čitanje ne daju ni Pass ni povrat', async () => {
    const w = world()
    await pay('a')
    w.entitlements[0].user_id = 'user-2'
    expect(await pay('a')).toMatch(/^500/)
    w.fail.entitlements = { data: null, error: { code: 'XX000' } }
    expect(await pay('b')).toMatch(/^500/)
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual([1, 0])
  })
})

describe('ponovna kupnja za isti projekt', () => {
  it.each([
    ['istekao', (w) => w.expire()],
    ['vraćen', () => refunded('prva')],
    ['potrošen', (w) => { w.spent = true }],
  ])('%s Pass može se kupiti ponovno', async (_ime, zavrsi) => {
    const w = world()
    await pay('prva')
    await zavrsi(w)
    expect(await pay('druga')).toBe('200 ok')
    expect([w.status('druga'), w.locks[0].payment_id, w.topups.has('cs_druga')]).toEqual(['active', 'cs_druga', true])
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
  it('kontrola: dok prva dodjela traje, druga uplata se vraća', async () => {
    const w = world()
    w.locks.push({ lock_id: 'lock-1', user_id: 'user-1', project_id: projectId, topic: 'Tema', work_type: 'diplomski', product_key: 'diplomski', payment_id: 'cs_prva', locked_at: '2026-12-01T00:00:00Z', status: 'locked' })
    expect(await pay('druga')).toBe('200 ok')
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual([0, 1])
  })
  it('dvije istodobne isporuke iste ponovne kupnje daju Pass, a ne i povrat', async () => {
    const w = world()
    await pay('prva')
    w.spent = true
    const rpc = w.db.rpc.getMockImplementation()
    let first = true
    w.db.rpc.mockImplementation(async (name, params) => {
      if (name === 'katedra_pass_purchase_state' && first) {
        first = false
        // Druga isporuka cijela prođe prije ovog odgovora; proračuni se zbroje i stanje je opet 'active'.
        expect(await pay('druga')).toBe('200 ok')
        w.spent = false
      }
      return rpc(name, params)
    })
    expect(await pay('druga')).toBe('200 ok')
    expect([w.entitlements.length, w.status('druga'), w.topups.has('cs_druga')]).toEqual([2, 'active', true])
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
  it('vraćena uplata ne može kasnije dobiti Pass ni bez događaja povrata', async () => {
    const w = world()
    await pay('prva')
    expect(await pay('druga')).toBe('200 ok')
    expect([w.revoked.has('cs_druga'), w.revoked.has('cs_prva'), w.status('prva')]).toEqual([true, false, 'active'])
    w.fail.katedra_revoke_pass = { data: null, error: { code: '57014' } }
    expect(await pay('treća')).toBe('500 duplicate refund pending')
  })
  it.each(['succeeded', 'pending'])('uplata u povratu (%s) kojoj je druga isporuka dodijelila Pass: ponavljanje ga gasi', async (status) => {
    const w = world()
    await pay('a')
    w.ledger.set('cs_a', { session_id: 'cs_a', status })
    w.fail.katedra_revoke_pass = { data: null, error: { code: '57014' } }
    expect(await pay('a')).toBe('500 pass revocation failed')
    delete w.fail.katedra_revoke_pass
    expect(await pay('a')).toBe('200 ok')
    expect(w.status('a')).toBe('refunded')
  })
  it('kontrola: propao povrat ne gasi dodijeljen Pass, a nečitljiva knjiga čeka ponavljanje', async () => {
    const w = world()
    await pay('a')
    w.ledger.set('cs_a', { session_id: 'cs_a', status: 'failed' })
    expect(await pay('a')).toBe('200 ok')
    w.fail.read_katedra_pass_refund = { data: null, error: { code: '57014' } }
    expect(await pay('a')).toBe('500 refund state unavailable')
    expect(w.status('a')).toBe('active')
  })
  it('potrošen Pass i obrisan projekt: baza stanje ne daje, a novac se vraća jednom', async () => {
    const w = world()
    await pay('prva')
    w.canonical = { deleted_at: '2026-12-01T00:00:00Z' }
    w.fail.katedra_pass_purchase_state = { data: null, error: { code: '42501' } }
    expect(await pay('druga')).toBe('200 ok')
    expect(await pay('druga')).toBe('200 ok')
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual([1, 1])
  })
  it('kontrola: nedostupno stanje ili brava ne vraća novac nego čeka ponavljanje', async () => {
    const w = world()
    await pay('prva')
    w.fail.katedra_pass_purchase_state = { data: null, error: { code: '57014' } }
    expect(await pay('druga')).toBe('500 pass purchase state unavailable')
    w.expire()
    w.fail.lock_paid_project = { data: null, error: { code: '57014' } }
    expect(await pay('druga')).toBe('500 project lock failed')
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual([1, 0])
  })
})

describe('povrat i spor', () => {
  it.each([['puni povrat', refunded], ['spor', disputed]])('%s gasi baš taj Pass, i pri ponavljanju', async (_ime, posalji) => {
    const w = world()
    await pay('prva')
    w.expire()
    await pay('druga')
    expect(await posalji('druga')).toBe('200 ok')
    expect(await posalji('druga')).toBe('200 ok')
    expect([w.status('prva'), w.status('druga')]).toEqual(['active', 'refunded'])
  })
  it('spor koji stigne prije dodjele: Pass i tokeni ne nastaju', async () => {
    const w = world()
    expect(await disputed('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.status('a'), w.topups.size]).toEqual(['refunded', 0])
  })
  it('kontrola: djelomičan povrat i tuđa uplata ne gase ništa', async () => {
    const w = world()
    await pay('a')
    expect(await refunded('a', false)).toBe('200 partial refund ignored')
    w.stripe.checkout.sessions.list.mockResolvedValue({ data: [] })
    expect(await refunded('a')).toBe('200 ignored')
    w.stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: 'cs_a', metadata: { product_id: 'slot_diplomski' } }] })
    expect(await refunded('a')).toBe('200 ignored')
    expect([w.status('a'), w.rpcCalls.includes('katedra_revoke_pass')]).toEqual(['active', false])
  })
  it('kontrola: pad Stripea ili baze traži ponavljanje', async () => {
    const w = world()
    await pay('a')
    w.stripe.checkout.sessions.list.mockRejectedValueOnce(new Error('mreža'))
    expect(await refunded('a')).toBe('500 payment lookup unavailable')
    w.fail.katedra_revoke_pass = { data: null, error: { code: '57014' } }
    expect(await refunded('a')).toBe('500 pass revocation failed')
    expect(w.status('a')).toBe('active')
  })
  it('upit banke ne gasi Pass, a povlačenje novca ga gasi', async () => {
    const w = world()
    await pay('a')
    const dispute = (type, status) => send({ type: `charge.dispute.${type}`, data: { object: { payment_intent: 'pi_a', status } } })
    expect(await dispute('created', 'warning_needs_response')).toBe('200 dispute inquiry ignored')
    expect(w.status('a')).toBe('active')
    expect(await dispute('funds_withdrawn', 'needs_response')).toBe('200 ok')
    expect(w.status('a')).toBe('refunded')
  })
  it('dobiven spor i propao povrat ostavljaju zapis za ručnu provjeru, izgubljen spor ne', async () => {
    const w = world()
    await pay('a')
    const logged = () => console.error.mock.calls.filter(([line]) => String(line).includes('manual_review_required')).length
    expect(await send({ type: 'charge.dispute.closed', data: { object: { payment_intent: 'pi_a', status: 'lost' } } })).toBe('200 ignored')
    expect(await send({ type: 'charge.dispute.closed', data: { object: { payment_intent: 'pi_a', status: 'warning_closed' } } })).toBe('200 ignored')
    expect(logged()).toBe(0)
    expect(await send({ type: 'charge.dispute.closed', data: { object: { payment_intent: 'pi_a', status: 'won' } } })).toBe('200 ok')
    expect(await send({ type: 'refund.failed', data: { object: { id: 're_a', payment_intent: 'pi_a', status: 'failed' } } })).toBe('200 ok')
    expect([logged(), w.status('a')]).toEqual([2, 'active'])
  })
  it('neuspjela veza uplate ne dodjeljuje tokene', async () => {
    const w = world()
    w.fail.katedra_bind_pass_payment = { data: null, error: { code: '57014' } }
    expect(await pay('a')).toBe('500 pass payment binding failed')
    expect(w.topups.size).toBe(0)
    delete w.fail.katedra_bind_pass_payment
    expect(await pay('a')).toBe('200 ok')
    expect(w.topups.size).toBe(1)
  })
})

describe('Pass kupljen prije veze sesije i PaymentIntenta', () => {
  it('povrat ga gasi i bez veze, jer sesiju nalazi u Stripeu', async () => {
    const w = world()
    await pay('a')
    w.payments.clear()
    expect(await refunded('a')).toBe('200 ok')
    expect(w.status('a')).toBe('refunded')
  })
  it('ponovljen događaj dopisuje vezu, i za istekao Pass', async () => {
    const w = world()
    await pay('a')
    w.payments.clear()
    w.expire()
    await pay('a')
    expect(w.payments.get('cs_a')).toBe('pi_a')
  })
})

describe('Pass koji se vrati u aktivan nakon početka plaćanja (procjena zatvorena na manji iznos)', () => {
  it('druga uplata se vraća, stari Pass ostaje', async () => {
    const w = world({ spent: true })
    await pay('prva')
    w.spent = false
    expect(await pay('druga')).toBe('200 ok')
    expect([w.status('prva'), w.entitlements.length, w.ledger.get('cs_druga').status]).toEqual(['active', 1, 'succeeded'])
  })
  it('i kad se promijeni između provjere stanja i preuzimanja brave', async () => {
    const w = world({ spent: true })
    await pay('prva')
    const rpc = w.db.rpc.getMockImplementation()
    w.db.rpc.mockImplementation(async (name, params) => { if (name === 'lock_paid_project') w.spent = false; return rpc(name, params) })
    expect(await pay('druga')).toBe('200 ok')
    expect([w.status('prva'), w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual(['active', 1, 1])
  })
  it('kad je nova uplata već preuzela bravu, a dodjela pala: povrat, ili Pass, nikad ni jedno', async () => {
    const w = world({ spent: true })
    await pay('prva')
    w.fail.insert = { error: { code: '57014' } }
    expect(await pay('druga')).toBe('500 entitlement grant failed')
    delete w.fail.insert
    w.spent = false
    expect(await pay('druga')).toBe('200 ok')
    expect([w.status('prva'), w.status('druga'), w.ledger.get('cs_druga').status]).toEqual(['active', undefined, 'succeeded'])
  })
})

describe('projekt obrisan prije dodjele', () => {
  it('novac se vraća jednom, Pass ne nastaje', async () => {
    const w = world({ project: false })
    expect(await pay('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length, w.ledger.get('cs_a').status]).toEqual([0, 1, 'succeeded'])
  })
  it.each([['obrisan', null], ['označen obrisanim', { deleted_at: '2026-12-01T00:00:00Z' }]])('kanonski projekt %s, a kopija ostala: novac se vraća jednom', async (_label, canonical) => {
    const w = world()
    w.canonical = canonical
    expect(await pay('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.entitlements.length, w.stripe.refunds.create.mock.calls.length]).toEqual([0, 1])
  })
  it.each([['živ projekt', null], ['nečitljiv projekt', { data: null, error: { code: '57014' } }]])('kontrola: brava odbija s 42501, %s: Stripe ponavlja, bez povrata', async (_label, read) => {
    const w = world()
    w.fail.lock_paid_project = { data: null, error: { code: '42501', message: 'Only service role may lock a paid project' } }
    if (read) w.fail.academic_projects = read
    expect(await pay('a')).toBe('500 project lock failed')
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
  it('kontrola: nedostupno čitanje projekta nije obrisan projekt', async () => {
    const w = world()
    w.fail.katedra_projects = { data: null, error: { code: '57014' } }
    expect(await pay('a')).toBe('500 project lookup failed')
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
})

describe('projekt promijenjen između naplate i dodjele', () => {
  it('nova tema: Pass se dodjeljuje i zaključava današnju temu', async () => {
    const w = world({ topic: 'Nova tema' })
    expect(await pay('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.status('a'), w.locks[0].topic, w.topups.size, w.stripe.refunds.create.mock.calls.length]).toEqual(['active', 'Nova tema', 1, 0])
  })
  it('nova vrsta rada: paket više ne vrijedi, novac se vraća jednom', async () => {
    const w = world({ workType: 'final' })
    expect(await pay('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.entitlements.length, w.locks.length, w.stripe.refunds.create.mock.calls.length, w.ledger.get('cs_a').status]).toEqual([0, 0, 1, 'succeeded'])
  })
})

describe('svaka naplaćena uplata završava Passom, povratom ili 5xx', () => {
  const { withdrawal_waiver_ack: ack } = withdrawalWaiverMetadata()
  const slucajevi = [
    ['drugi iznos', { amount_total: 9990 }, {}],
    ['druga valuta', { currency: 'usd' }, {}],
    ['drugi broj tokena', {}, { tokens: '1' }],
    ['proizvod se ne slaže', {}, { product_id: 'katedra_pass_seminarski' }],
    ['ukinut paket', {}, { product_key: 'stari', product_id: 'katedra_pass_stari' }],
    ['bez odricanja', {}, { withdrawal_waiver_ack: 'false' }],
    ['bez potvrde zaključavanja', {}, { lock_confirmation: 'false' }],
  ]
  it.each(slucajevi)('%s: povrat, bez Passa', async (_ime, extra, metadata) => {
    expect(ack).toBe('true')
    const w = world()
    w.stripe.refunds.create.mockImplementation(async ({ payment_intent }) => {
      const x = { id: 're_x', status: 'succeeded', payment_intent, amount: extra.amount_total ?? 12990, currency: extra.currency ?? 'eur' }
      w.refunds.push(x)
      return x
    })
    expect(await pay('a', extra, metadata)).toBe('200 ok')
    expect([w.entitlements.length, w.topups.size, w.ledger.get('cs_a').status]).toEqual([0, 0, 'succeeded'])
  })
  it.each(slucajevi)('%s: neuspio povrat je 5xx', async (_ime, extra, metadata) => {
    const w = world()
    w.stripe.refunds.create.mockRejectedValue(new Error('mreža'))
    expect(await pay('a', extra, metadata)).toBe('500 undeliverable refund pending')
    expect(w.entitlements).toHaveLength(0)
  })
  it.each([['bez projekta', { academic_project_id: 'nije-uuid' }], ['bez korisnika', { user_id: '' }]])('%s: 5xx s tragom, ne tihi 4xx', async (_ime, metadata) => {
    const w = world()
    expect(await pay('a', {}, metadata)).toBe('500 paid session identity missing')
    expect(vi.mocked(console.error).mock.calls.flat().join()).toContain('manual_review_required')
    expect(w.stripe.refunds.create).not.toHaveBeenCalled()
  })
  it('promjena cijene ne vraća novac za već dodijeljen Pass', async () => {
    const w = world()
    await pay('a')
    w.entitlements[0].status = 'active'
    expect(await pay('a', { amount_total: 9990 }, { amount_eur: '99.9' })).toBe('200 ok')
    expect([w.status('a'), w.stripe.refunds.create.mock.calls.length]).toEqual(['active', 0])
  })
  it('kontrola: neplaćena i tuđa sesija ne diraju ni bazu ni povrat', async () => {
    const w = world()
    expect(await pay('a', { payment_status: 'unpaid' })).toBe('200 ignored')
    expect(await pay('b', {}, { product_key: 'slot', product_id: 'slot_diplomski' })).toBe('200 ignored')
    expect([w.rpcCalls.length, w.stripe.refunds.create.mock.calls.length]).toEqual([0, 0])
  })
})

describe('baza bez novih Lekta migracija', () => {
  it('prva kupnja, ponavljanje i puni povrat rade; log imenuje što nedostaje', async () => {
    const w = world({ contract: false })
    expect(await pay('a')).toBe('200 ok')
    expect(await pay('a')).toBe('200 ok')
    expect([w.entitlements.length, w.topups.size]).toEqual([1, 1])
    expect(await refunded('a')).toBe('200 ok')
    expect(w.status('a')).toBe('refunded')
    const log = vi.mocked(console.error).mock.calls.flat().join('\n')
    expect(log).toContain('refund_ledger_contract_missing')
    expect(log).toContain('pass_contract_missing')
  })
  it('ponovljen događaj vraćenog Passa ne dodjeljuje tokene', async () => {
    const w = world({ contract: false })
    await pay('a')
    await refunded('a')
    w.topups.clear()
    expect(await pay('a')).toBe('200 ok')
    expect([w.status('a'), w.topups.size]).toEqual(['refunded', 0])
  })
  it('druga uplata ne daje drugi Pass; povrat čeka knjigu, bez pada', async () => {
    const w = world({ contract: false })
    await pay('a')
    expect(await pay('b')).toBe('500 duplicate refund pending')
    expect([w.entitlements.length, w.topups.has('cs_b')]).toEqual([1, false])
  })
  it('uplata s povratom u Stripeu ne dobiva Pass, a spor prije dodjele se ponavlja', async () => {
    const w = world({ contract: false })
    w.refunds.push({ id: 're_x', status: 'succeeded', payment_intent: 'pi_a', amount: 12990, currency: 'eur' })
    expect(await pay('a')).toMatch(/^500/)
    expect(w.entitlements).toHaveLength(0)
    expect(await disputed('b')).toBe('500 pass not granted yet')
  })
})
