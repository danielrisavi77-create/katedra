const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000
const REFUND_STATES = new Set(['pending', 'requires_action', 'succeeded', 'failed', 'canceled'])
const DEAD_REFUND_STATES = new Set(['failed', 'canceled'])
const REQUEST_OPTIONS = { timeout: 10_000, maxNetworkRetries: 0 }
const providerId = (value) => typeof value === 'string' ? value : value?.id

export async function refundDuplicateProjectPass(stripe, input, db) {
  const paymentIntentId = providerId(input.paymentIntent)
  if (!input.sessionId || !paymentIntentId) return { ok: false, reason: 'missing_payment_intent' }
  if (!db?.rpc || !input.userId || !input.projectId || !Number.isSafeInteger(input.amount) || input.amount <= 0
    || !/^[a-z]{3}$/.test(input.currency || '')) return { ok: false, reason: 'refund_ledger_unavailable' }
  let entry
  try {
    const claimed = await db.rpc('claim_katedra_pass_refund', {
      p_user_id: input.userId, p_project_id: input.projectId, p_session_id: input.sessionId,
      p_payment_intent_id: paymentIntentId, p_amount: input.amount, p_currency: input.currency,
    })
    if (claimed.error) return { ok: false, reason: 'refund_ledger_unavailable' }
    entry = claimed.data
    if (!entry) return { ok: false, reason: 'refund_in_progress' }
    if (entry.session_id !== input.sessionId || entry.payment_intent_id !== paymentIntentId
      || Number(entry.amount) !== input.amount || entry.currency !== input.currency) return { ok: false, reason: 'refund_identity_conflict' }
    if (entry.status === 'succeeded' && /^re_[A-Za-z0-9_]+$/.test(entry.refund_id || '')) return { ok: true, refundId: entry.refund_id }
    if (!entry.lease_token) return { ok: false, reason: 'refund_ledger_unavailable' }
  } catch { return { ok: false, reason: 'refund_ledger_unavailable' } }

  async function persist(status, refundId, errorCode = null) {
    try {
      const result = await db.rpc('record_katedra_pass_refund', {
        p_session_id: input.sessionId, p_lease_token: entry.lease_token,
        p_refund_id: refundId || null, p_status: status, p_error_code: errorCode,
      })
      return !result.error
    } catch { return false }
  }
  let unresolvedStatus = 'needs_review'
  async function unresolved(reason) {
    const recorded = await persist(unresolvedStatus, entry.refund_id, reason)
    return { ok: false, reason: recorded ? reason : 'refund_ledger_unavailable' }
  }
  const matchesPayment = (refund) => typeof refund?.id === 'string' && /^re_[A-Za-z0-9_]+$/.test(refund.id)
    && providerId(refund.payment_intent) === paymentIntentId && refund.amount === input.amount && refund.currency === input.currency
  const listRefunds = () => stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 }, REQUEST_OPTIONS)
  try {
    let refund
    let expectedId = entry.refund_id
    if (entry.refund_id) {
      refund = await stripe.refunds.retrieve(entry.refund_id, REQUEST_OPTIONS)
      // A dead refund never revives; the owner may have issued another one in Stripe. The ledger accepts a replacement
      // only once it already holds the dead status, so a freshly dead refund is recorded first and replaced next run.
      if (DEAD_REFUND_STATES.has(refund?.status) && DEAD_REFUND_STATES.has(entry.status)
        && refund.id === entry.refund_id && matchesPayment(refund)) {
        // Unresolved outcomes keep the dead status; needs_review would block the replacement for another run.
        unresolvedStatus = refund.status
        const listed = await listRefunds()
        if (!Array.isArray(listed?.data) || typeof listed.has_more !== 'boolean') return unresolved('invalid_provider_response')
        const replaced = new Set([entry.refund_id, ...(entry.previous_refund_ids || [])])
        const live = listed.data.filter((item) => !DEAD_REFUND_STATES.has(item?.status) && !replaced.has(item?.id))
        if (listed.has_more || live.length > 1) return unresolved('refund_history_ambiguous')
        if (live.length === 1) {
          refund = live[0]
          expectedId = refund?.id
        }
      }
    } else {
      // Recover creates whose response was lost, including refunds predating this ledger.
      const listed = await listRefunds()
      if (!Array.isArray(listed?.data) || typeof listed.has_more !== 'boolean') return unresolved('invalid_provider_response')
      // A single live refund among dead ones is the real one. More than one live refund is ambiguous and pagination
      // cannot make it safe. After any history, even an all-dead one, the idempotency key may be spent: never create then.
      const live = listed.data.filter((item) => !DEAD_REFUND_STATES.has(item?.status))
      if (listed.has_more || live.length > 1 || (live.length === 0 && listed.data.length > 1)) return unresolved('refund_history_ambiguous')
      refund = live[0] || listed.data[0]
      if (!refund) {
        const attemptedAt = entry.creation_attempted_at ? Date.parse(entry.creation_attempted_at) : null
        if (attemptedAt !== null && (!Number.isFinite(attemptedAt) || Date.now() - attemptedAt >= RETRY_WINDOW_MS)) {
          return unresolved('creation_window_expired')
        }
        const marked = await db.rpc('mark_katedra_refund_attempt', { p_session_id: input.sessionId, p_lease_token: entry.lease_token })
        if (marked.error) return { ok: false, reason: 'refund_ledger_unavailable' }
        // Preserve the existing key AND parameters for retries crossing the rollout.
        refund = await stripe.refunds.create({ payment_intent: paymentIntentId }, { ...REQUEST_OPTIONS, idempotencyKey: `katedra-duplicate-pass-${input.sessionId}` })
      }
    }
    if (!matchesPayment(refund) || (expectedId && refund.id !== expectedId)) {
      return unresolved('refund_identity_conflict')
    }
    if (!REFUND_STATES.has(refund.status)) return unresolved('invalid_provider_response')
    if (!await persist(refund.status, refund.id)) return { ok: false, reason: 'refund_ledger_unavailable' }
    if (refund.status === 'succeeded') return { ok: true, refundId: refund.id }
    return { ok: false, reason: refund.status === 'pending' ? 'refund_pending' : refund.status === 'requires_action' ? 'refund_requires_action' : 'refund_failed', refundId: refund.id }
  } catch {
    // No provider text, object paths or secrets are written into reconciliation state.
    return unresolved('provider_unavailable')
  }
}
