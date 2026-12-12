import { describe, expect, it, vi } from 'vitest'

import { billingRpcContract, hasPassBudgetContract, isBillingRpcContractEnabled } from './billing-rpc-contract.mjs'
import { reserveDistributedRequest } from './rate-limit'
import { budgetHeaders, reservationDenialResponse, BUDGET_EXHAUSTED_MESSAGE, RATE_MESSAGE } from './reservation-denial'

// Lekta 0215 (ugovor v3): AI potrosnja ide na proracun placenog Passa, 'rate' je samo minutni limit.

function dbReturning(data) {
  const calls = []
  return {
    calls,
    async rpc(name, params) {
      calls.push([name, params])
      return { data: name === 'katedra_reserve_request' ? data : { status: 'released' }, error: null }
    },
  }
}

describe('KATEDRA_BILLING_RPC_CONTRACT', () => {
  it('v2 i v3 ukljucuju naplatu, samo v3 proracun Passa', () => {
    expect(billingRpcContract({ KATEDRA_BILLING_RPC_CONTRACT: 'v2' })).toBe('v2')
    expect(isBillingRpcContractEnabled({ KATEDRA_BILLING_RPC_CONTRACT: 'v3' })).toBe(true)
    expect(hasPassBudgetContract({ KATEDRA_BILLING_RPC_CONTRACT: 'v3' })).toBe(true)
    expect(hasPassBudgetContract({ KATEDRA_BILLING_RPC_CONTRACT: 'v2' })).toBe(false)
  })

  it('negativna kontrola: nepoznata ili prazna vrijednost ne ukljucuje nista', () => {
    for (const value of [undefined, '', 'legacy', 'V3', 'v4']) {
      expect(isBillingRpcContractEnabled({ KATEDRA_BILLING_RPC_CONTRACT: value })).toBe(false)
      expect(hasPassBudgetContract({ KATEDRA_BILLING_RPC_CONTRACT: value })).toBe(false)
    }
  })
})

describe('reserveDistributedRequest s proracunom Passa', () => {
  it('v3 salje p_project_id i vraca preostali proracun uz rezervaciju', async () => {
    const db = dbReturning({ status: 'reserved', scope: 'pass', workType: 'seminarski', budget: 1_000_000, spent: 137_000, remaining: 863_000 })
    const reservation = await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', estimatedCharge: 77_000, projectId: 'p', passBudget: true })
    expect(db.calls[0]).toEqual(['katedra_reserve_request', { p_user: 'u', p_request_id: 'r', p_estimated_charge: 77_000, p_project_id: 'p' }])
    expect(reservation).toMatchObject({ allowed: true, budget: { scope: 'pass', total: 1_000_000, remaining: 863_000, workType: 'seminarski' } })
  })

  it('iscrpljen proracun je razlog budget, ne rate', async () => {
    const db = dbReturning({ status: 'budget', scope: 'pass', budget: 200_000, spent: 137_000, remaining: 63_000 })
    const reservation = await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', estimatedCharge: 77_000, projectId: 'p', passBudget: true })
    expect(reservation).toMatchObject({ allowed: false, reason: 'budget', budget: { remaining: 63_000 } })
  })

  it('projekt bez Passa: daily_ceiling; minutni limit ostaje rate', async () => {
    const daily = await reserveDistributedRequest(dbReturning({ status: 'daily_ceiling', scope: 'daily', budget: 100_000, spent: 90_000, remaining: 10_000 }), { userId: 'u', requestId: 'r', projectId: 'p', passBudget: true })
    expect(daily).toMatchObject({ allowed: false, reason: 'daily_ceiling' })
    const rate = await reserveDistributedRequest(dbReturning({ status: 'rate' }), { userId: 'u', requestId: 'r', projectId: 'p', passBudget: true })
    expect(rate).toEqual({ allowed: false, reason: 'rate' })
  })

  it('negativna kontrola: bez v3 ostaje stari potpis i budget status iz v2 nije prihvacen', async () => {
    const db = dbReturning({ status: 'budget' })
    const reservation = await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', estimatedCharge: 5, projectId: 'p', passBudget: false })
    expect(db.calls[0]).toEqual(['katedra_reserve_request', { p_user: 'u', p_request_id: 'r', p_estimated_charge: 5 }])
    expect(reservation).toEqual({ allowed: false, reason: 'unavailable' })
  })

  it('v3 nad bazom bez 0215: zatvoreno (nema rezervacije) i jasan dogadaj u logu', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const db = { async rpc() { return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } } }
      const reservation = await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', estimatedCharge: 5, projectId: 'p', passBudget: true })
      expect(reservation).toEqual({ allowed: false, reason: 'unavailable' })
      expect(reservationDenialResponse(reservation).status).toBe(503)
      const line = JSON.parse(String(error.mock.calls[0][0]))
      expect(line).toMatchObject({ eventName: 'pass_budget_contract_missing', reason: 'billing_contract_v3', errorCode: 'PGRST202' })
      expect(JSON.stringify(line)).not.toContain('Could not find')
    } finally { error.mockRestore() }
  })

  it('negativna kontrola: isti kvar u v2 ostaje opci kvar rezervacije', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const db = { async rpc() { return { data: null, error: { code: 'PGRST202', message: 'x' } } } }
      await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', estimatedCharge: 5, projectId: 'p', passBudget: false })
      expect(JSON.parse(String(error.mock.calls[0][0]))).toMatchObject({ eventName: 'rate_limit_reservation_failed', reason: 'billing_contract_v2' })
    } finally { error.mockRestore() }
  })

  it('negativna kontrola: v3 bez projekta ne salje p_project_id', async () => {
    const db = dbReturning({ status: 'reserved' })
    await reserveDistributedRequest(db, { userId: 'u', requestId: 'r', passBudget: true })
    expect(db.calls[0][1]).not.toHaveProperty('p_project_id')
  })
})

describe('reservationDenialResponse', () => {
  it('budget: 402 s porukom o proracunu paketa, bez "pricekaj minutu"', () => {
    const denial = reservationDenialResponse({ allowed: false, reason: 'budget', budget: { scope: 'pass', total: 200_000, spent: 137_000, remaining: 63_000 } })
    expect(denial.status).toBe(402)
    expect(denial.body).toEqual({ error: BUDGET_EXHAUSTED_MESSAGE, reason: 'budget', budget: { scope: 'pass', total: 200_000, remaining: 63_000 } })
    expect(String(denial.body.error)).toMatch(/^Iskorišten je proračun ovog paketa/)
    expect(String(denial.body.error)).not.toMatch(/minut/i)
  })

  it('rate i concurrency ostaju 429 s porukom o cekanju', () => {
    expect(reservationDenialResponse({ reason: 'rate' })).toEqual({ status: 429, body: { error: RATE_MESSAGE, reason: 'rate' } })
    expect(reservationDenialResponse({ reason: 'concurrency' }).status).toBe(429)
    expect(reservationDenialResponse({ reason: 'daily_ceiling' }).body.reason).toBe('daily_ceiling')
    expect(reservationDenialResponse({ reason: 'unavailable' }).status).toBe(503)
  })

  it('zaglavlja proracuna samo kad ga posluzitelj javi', () => {
    expect(budgetHeaders({ scope: 'pass', total: 10, spent: 4, remaining: 6 })).toEqual({
      'x-katedra-budget-scope': 'pass', 'x-katedra-budget-total': '10', 'x-katedra-budget-remaining': '6',
    })
    expect(budgetHeaders(undefined)).toEqual({})
  })
})
