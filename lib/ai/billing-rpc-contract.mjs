// @ts-check
// Ugovor Lektinih billing RPC-ova koji Katedra smije koristiti (KATEDRA_BILLING_RPC_CONTRACT).
//   v2: katedra_consume po projektu i zahtjevu, katedra_reserve_request(p_user, p_request_id,
//       p_estimated_charge) s dnevnim stropom korisnika.
//   v3: sve iz v2 i katedra_reserve_request(..., p_project_id) iz Lekta 0215: AI potrosnja ide na
//       proracun placenog Passa projekta ('budget'), 'rate' ostaje samo minutno ogranicenje brzine.
// v3 se ukljucuje tek kad je 0215 primijenjena u bazi (supabase db push iz Lekte).

/** @typedef {'v2' | 'v3'} BillingRpcContract */

/**
 * @param {Record<string, unknown> | undefined} [env]
 * @returns {BillingRpcContract | null}
 */
export function billingRpcContract(env = process.env) {
  const value = env?.KATEDRA_BILLING_RPC_CONTRACT
  return value === 'v2' || value === 'v3' ? value : null
}

/**
 * Naplata kroz Lektine projektne RPC-ove je ukljucena (v2 ili v3).
 * @param {Record<string, unknown> | undefined} [env] */
export function isBillingRpcContractEnabled(env = process.env) {
  return billingRpcContract(env) !== null
}

/**
 * Rezervacija ide na proracun Passa (Lekta 0215).
 * @param {Record<string, unknown> | undefined} [env] */
export function hasPassBudgetContract(env = process.env) {
  return billingRpcContract(env) === 'v3'
}
