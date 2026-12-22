// Lekta 0227: kupnja, veza i gašenje Passa. Baza možda još nema te funkcije, pa je 'missing' zaseban
// ishod: pozivatelj tada ostaje na dosadašnjem ponašanju, a operater u logu vidi točan uzrok.
import { logOperationalEvent } from '../observability/operational-events'

// PGRST202: PostgREST nema funkciju s tim argumentima; 42883: Postgres undefined_function.
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883'])

async function callContract(db, name, params, statuses, context) {
  let result
  try {
    result = await db.rpc(name, params)
  } catch (error) {
    result = { error }
  }
  if (result?.error) {
    const missing = MISSING_FUNCTION_CODES.has(String(result.error?.code || ''))
    logOperationalEvent({ eventName: missing ? 'pass_contract_missing' : 'pass_contract_failed', reason: name, ...context, error: result.error }, 'error')
    return missing ? 'missing' : 'unavailable'
  }
  const status = result?.data?.status
  if (statuses.includes(status)) return status
  logOperationalEvent({ eventName: 'pass_contract_failed', reason: `${name}:unknown_status`, ...context }, 'error')
  return 'unavailable'
}

/** @returns {Promise<'none' | 'active' | 'spent' | 'missing' | 'unavailable'>} */
export function readPassPurchaseState(db, { userId, projectId }) {
  return callContract(db, 'katedra_pass_purchase_state', { p_user_id: userId, p_project_id: projectId },
    ['none', 'active', 'spent'], { userId, projectId })
}

/** @returns {Promise<'bound' | 'revoked' | 'already_revoked' | 'recorded' | 'missing' | 'unavailable'>} */
export function bindPassPayment(db, { sessionId, paymentIntentId }) {
  return callContract(db, 'katedra_bind_pass_payment', { p_session_id: sessionId, p_payment_intent_id: paymentIntentId },
    ['bound', 'revoked', 'already_revoked', 'recorded'], { sessionId })
}

/** @returns {Promise<'revoked' | 'already_revoked' | 'recorded' | 'missing' | 'unavailable'>} */
export function revokePass(db, { sessionId, paymentIntentId, reason }) {
  return callContract(db, 'katedra_revoke_pass', { p_session_id: sessionId, p_payment_intent_id: paymentIntentId, p_reason: reason },
    ['revoked', 'already_revoked', 'recorded'], { sessionId })
}

/** Je li uplata koja drži bravu projekta već vraćena; nepoznato znači da nije. */
export async function isRefundedPayment(db, sessionId) {
  try {
    const { data, error } = await db.rpc('read_katedra_pass_refund', { p_session_id: sessionId })
    return !error && data?.session_id === sessionId && data.status === 'succeeded'
  } catch {
    return false
  }
}
