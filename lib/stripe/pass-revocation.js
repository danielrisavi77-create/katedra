// Puni povrat ili spor gasi Pass. Događaji povrata i spora nose PaymentIntent, a entitlements.order_id je
// Checkout sesija, pa se sesija traži u Stripeu: tako se gase i Passovi kupljeni prije uvođenja veze u bazi.
import { logOperationalEvent } from '../observability/operational-events'
import { KATEDRA_PASS_PRODUCT_IDS, katedraPassProductFilter } from '../katedra-pass-catalog.js'
import { revokePass } from './pass-contract.js'

const REASONS = { 'charge.refunded': 'refund', 'charge.dispute.created': 'dispute', 'charge.dispute.funds_withdrawn': 'dispute' }
/** Novac je ostao ili se vratio nama, a Pass je možda već ugašen. Sam se ne vraća: odlučuje vlasnik. */
const KEPT = {
  'charge.dispute.closed': (object) => object?.status === 'won' || object?.status === 'warning_closed',
  'refund.failed': () => true,
}
const REQUEST_OPTIONS = { timeout: 10_000, maxNetworkRetries: 0 }
const answer = (text, status = 200) => ({ text, status })

export function isPassRevocationEvent(event) {
  return Object.hasOwn(REASONS, event?.type) || Object.hasOwn(KEPT, event?.type)
}

/** @returns {Promise<{ text: string, status: number }>} ne-2xx znači da Stripe mora ponoviti */
export async function handlePassRevocation({ event, stripe, createDb }) {
  const reason = REASONS[event.type]
  const object = event.data?.object
  // Djelomičan povrat ne gasi Pass (npr. dogovoreni popust).
  if (reason === 'refund' && object?.refunded !== true) return answer('partial refund ignored')
  // Upit banke (warning_*) još nije spor i novac nije povučen; ako prijeđe u spor, stiže funds_withdrawn.
  if (event.type === 'charge.dispute.created' && String(object?.status ?? '').startsWith('warning_')) return answer('dispute inquiry ignored')
  if (KEPT[event.type] && !KEPT[event.type](object)) return answer('ignored')
  const paymentIntentId = typeof object?.payment_intent === 'string' ? object.payment_intent : object?.payment_intent?.id
  if (!paymentIntentId) return answer('ignored')

  let session
  try {
    const listed = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 }, REQUEST_OPTIONS)
    if (!Array.isArray(listed?.data)) return answer('payment lookup unavailable', 500)
    session = listed.data[0]
  } catch (error) {
    logOperationalEvent({ eventName: 'pass_revocation_lookup_failed', reason, error }, 'error')
    return answer('payment lookup unavailable', 500)
  }
  // Isti Stripe račun može nositi i Lektine uplate; one nisu Katedrin Pass.
  if (!session?.id || !KATEDRA_PASS_PRODUCT_IDS.includes(session.metadata?.product_id)) return answer('ignored')
  if (KEPT[event.type]) {
    logOperationalEvent({ eventName: 'pass_payment_kept', outcome: 'manual_review_required', reason: event.type, sessionId: session.id }, 'error')
    return answer('ok')
  }

  let db
  try {
    db = createDb()
  } catch (error) {
    logOperationalEvent({ eventName: 'webhook_admin_client_unavailable', sessionId: session.id, error }, 'error')
    return answer('billing storage unavailable', 503)
  }
  const outcome = await revokePass(db, { sessionId: session.id, paymentIntentId, reason })
  if (outcome === 'unavailable') return answer('pass revocation failed', 500)
  if (outcome !== 'missing') {
    logOperationalEvent({ eventName: 'project_pass_revoked', sessionId: session.id, reason, outcome })
    return answer('ok')
  }

  // Baza bez Lekta 0227: ugasi postojeći Pass izravno po sesiji.
  const { data, error } = await db.from('entitlements')
    .update({ status: 'refunded' })
    .eq('provider', 'stripe')
    .eq('order_id', session.id)
    .or(katedraPassProductFilter())
    .select('id')
  if (error || !Array.isArray(data)) {
    logOperationalEvent({ eventName: 'pass_revocation_failed', sessionId: session.id, reason, error }, 'error')
    return answer('pass revocation failed', 500)
  }
  // Povrat prije dodjele webhook ionako vidi u povijesti povrata. Spor ne vidi, a stara ga baza ne može
  // zapamtiti: neka Stripe ponovi događaj dok Pass ne nastane.
  if (!data.length && reason === 'dispute') return answer('pass not granted yet', 500)
  logOperationalEvent({ eventName: 'project_pass_revoked', sessionId: session.id, reason, outcome: data.length ? 'revoked_without_contract' : 'no_pass' })
  return answer('ok')
}
