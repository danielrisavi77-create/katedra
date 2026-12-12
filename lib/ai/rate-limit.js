import { logOperationalEvent } from '../observability/operational-events'

const WINDOW_MS = 60_000
const MAX_REQUESTS_PER_WINDOW = 8
const MAX_ACTIVE_STREAMS = 2
const reservations = new Map()

export function isDistributedRateLimitConfigured(runtime = process.env) {
  return runtime?.KATEDRA_RATE_LIMIT_STORE === 'supabase'
}

// Lekta 0215 (ugovor v3) vraca stanje proracuna Passa ili dnevnog stropa projekta bez Passa.
function readBudget(data) {
  if (!data || (data.scope !== 'pass' && data.scope !== 'daily')) return null
  const total = Number(data.budget)
  const spent = Number(data.spent)
  const remaining = Number(data.remaining)
  if (![total, spent, remaining].every((value) => Number.isFinite(value) && value >= 0)) return null
  return {
    scope: data.scope,
    total,
    spent,
    remaining,
    ...(typeof data.workType === 'string' ? { workType: data.workType } : {}),
  }
}

// PGRST202: PostgREST nema funkciju s tim imenovanim argumentima; 42883: Postgres undefined_function.
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883'])

const DENIAL_REASONS = {
  concurrency: 'concurrency',
  rate: 'rate',
  budget: 'budget',
  daily_ceiling: 'daily_ceiling',
}

/**
 * @typedef {{ scope: 'pass' | 'daily', total: number, spent: number, remaining: number, workType?: string }} ReservationBudget
 * @typedef {{ allowed: true, release: () => Promise<void>, budget?: ReservationBudget }
 *   | { allowed: false, reason: 'concurrency' | 'rate' | 'budget' | 'daily_ceiling' | 'unavailable', budget?: ReservationBudget }} DistributedReservation
 */

/**
 * Atomicna rezervacija u Lekti. S `passBudget` (KATEDRA_BILLING_RPC_CONTRACT=v3) i projektom ide
 * na v3 potpis s p_project_id: potrosnja tada tereti proracun placenog Passa projekta ('budget'),
 * a 'rate' znaci samo minutno ogranicenje brzine. Bez toga ostaje v2 potpis s dnevnim stropom.
 * @returns {Promise<DistributedReservation>}
 */
export async function reserveDistributedRequest(db, { userId, requestId, estimatedCharge = 0, projectId = null, passBudget = false }) {
  const usePassBudget = Boolean(passBudget && projectId)
  let result
  try {
    result = await db.rpc('katedra_reserve_request', {
      p_user: userId,
      p_request_id: requestId,
      p_estimated_charge: estimatedCharge,
      ...(usePassBudget ? { p_project_id: projectId } : {}),
    })
  } catch (error) {
    logOperationalEvent({ eventName: 'rate_limit_reservation_failed', userId, requestId, error }, 'error')
    return { allowed: false, reason: 'unavailable' }
  }

  if (result?.error) {
    // v3 bez Lekta 0215: PostgREST ne nalazi potpis s p_project_id. Zatvoreno (nema besplatnog
    // zahtjeva), a operater u logu vidi tocan uzrok umjesto opceg kvara rezervacije.
    const contractMissing = usePassBudget && MISSING_FUNCTION_CODES.has(String(result.error?.code || ''))
    logOperationalEvent({
      eventName: contractMissing ? 'pass_budget_contract_missing' : 'rate_limit_reservation_failed',
      userId, requestId, reason: usePassBudget ? 'billing_contract_v3' : 'billing_contract_v2', error: result.error,
    }, 'error')
    return { allowed: false, reason: 'unavailable' }
  }

  const status = result?.data?.status
  const budget = usePassBudget ? readBudget(result?.data) : null
  if (status === 'released') {
    // Agent retries reuse the same request id so katedra_consume can return
    // already_settled after a worker crash. The reservation was already
    // released by the previous attempt, so this replay must not reserve or
    // release a second time.
    return { allowed: true, release: () => Promise.resolve() }
  }
  if (status !== 'reserved') {
    // 'budget' i 'daily_ceiling' postoje samo u v3; isti status iz v2 poziva nije ocekivan.
    const reason = Object.hasOwn(DENIAL_REASONS, status) && (usePassBudget || status === 'concurrency' || status === 'rate')
      ? DENIAL_REASONS[status]
      : 'unavailable'
    return { allowed: false, reason, ...(budget && reason !== 'unavailable' ? { budget } : {}) }
  }

  let releasePromise = null
  return {
    allowed: true,
    ...(budget ? { budget } : {}),
    release() {
      if (releasePromise) return releasePromise
      releasePromise = Promise.resolve().then(() => db.rpc('katedra_release_request', {
        p_user: userId,
        p_request_id: requestId,
      })).then((releaseResult) => {
        if (releaseResult?.error) throw releaseResult.error
        if (releaseResult?.data?.status !== 'released') throw new Error('Missing release confirmation from canonical rate-limit RPC.')
      }).catch((error) => {
        releasePromise = null
        throw error
      })
      return releasePromise
    },
  }
}

export async function releaseRateLimitReservation(reservation, onError) {
  try {
    await reservation.release()
    return true
  } catch (firstError) {
    onError?.(firstError, 1)
    try {
      await reservation.release()
      return true
    } catch (secondError) {
      onError?.(secondError, 2)
      return false
    }
  }
}

export function reserveUserRequest(userId, now = Date.now()) {
  const current = reservations.get(userId)
  const bucket = !current || now - current.windowStartedAt >= WINDOW_MS
    ? { windowStartedAt: now, count: 0, active: 0 }
    : current

  if (bucket.count >= MAX_REQUESTS_PER_WINDOW) {
    reservations.set(userId, bucket)
    return { allowed: false, reason: 'rate' }
  }
  if (bucket.active >= MAX_ACTIVE_STREAMS) {
    reservations.set(userId, bucket)
    return { allowed: false, reason: 'concurrency' }
  }

  bucket.count += 1
  bucket.active += 1
  reservations.set(userId, bucket)

  let released = false
  return {
    allowed: true,
    release() {
      if (released) return
      released = true
      bucket.active = Math.max(0, bucket.active - 1)
    },
  }
}

export function resetRateLimiterForTests() {
  reservations.clear()
}

export const RATE_LIMITS = {
  windowMs: WINDOW_MS,
  maxRequestsPerWindow: MAX_REQUESTS_PER_WINDOW,
  maxActiveStreams: MAX_ACTIVE_STREAMS,
}
