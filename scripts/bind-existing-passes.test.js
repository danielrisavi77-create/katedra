import { expect, it, vi } from 'vitest'
import { bindExistingPasses } from './bind-existing-passes.mjs'

function setup(rows, intents) {
  const rpc = vi.fn(async () => ({ data: { status: 'bound' }, error: null }))
  const q = { select: () => q, eq: () => q, like: () => q, order: () => q, range: async (from) => ({ data: rows.slice(from, from + 500), error: null }) }
  const stripe = { checkout: { sessions: { retrieve: vi.fn(async (id) => { if (!(id in intents)) throw new Error('nema'); return { payment_intent: intents[id] } }) } } }
  return { db: { from: () => q, rpc }, stripe, rpc }
}
const pass = (id, extra = {}) => ({ order_id: id, status: 'active', product_id: 'katedra_pass_zavrsni', academic_project_id: 'p', ...extra })

it('suhi rad ne upisuje ništa, --apply veže svaki Katedrin Pass i nijedan tuđi', async () => {
  const rows = [pass('cs_1'), pass('cs_2', { status: 'refunded' }), pass('cs_lekta', { product_id: 'slot_zavrsni' })]
  const intents = { cs_1: { id: 'pi_1' }, cs_2: { id: 'pi_2' } }
  const dry = setup(rows, intents)
  expect(await bindExistingPasses({ ...dry, apply: false, log: () => {} })).toMatchObject({ passes: 2, wouldBind: 2, bound: 0, failed: 0 })
  expect(dry.rpc).not.toHaveBeenCalled()
  const real = setup(rows, intents)
  expect(await bindExistingPasses({ ...real, apply: true, log: () => {} })).toMatchObject({ bound: 2, failed: 0 })
  expect(real.rpc.mock.calls.map(([, p]) => p.p_payment_intent_id)).toEqual(['pi_1', 'pi_2'])
})
it('vraćenu uplatu s aktivnim Passom i sesiju bez uplate prijavljuje, a grešku ne skriva', async () => {
  const lines = []
  const w = setup([pass('cs_1'), pass('cs_2'), pass('cs_3')], { cs_1: { id: 'pi_1', latest_charge: { refunded: true } }, cs_2: null })
  expect(await bindExistingPasses({ ...w, apply: false, log: (l) => lines.push(l) })).toMatchObject({ needsReview: 2, failed: 1 })
  expect(lines.join('\n')).toMatch(/cs_1: Pass je aktivan, a uplata je vraćena[\s\S]*cs_2: sesija nema[\s\S]*GREŠKA cs_3/)
})
it('prelazi stranice', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => pass(`cs_${i}`))
  const w = setup(rows, Object.fromEntries(rows.map((r) => [r.order_id, { id: `pi_${r.order_id}` }])))
  expect(await bindExistingPasses({ ...w, apply: true, log: () => {} })).toMatchObject({ passes: 501, bound: 501 })
})
