// Hrvatski odgovor na odbijenu rezervaciju AI zahtjeva (lib/ai/rate-limit.js). Jedno mjesto za
// /api/chat: proracun Passa ('budget') nije ogranicenje brzine i ne smije reci "pricekaj minutu".

export const BUDGET_EXHAUSTED_MESSAGE = 'Iskorišten je proračun ovog paketa za AI pisanje. Ono što je napisano ostaje spremljeno; za nastavak dokupi Pass za ovaj projekt ili se javi podršci.'
export const DAILY_CEILING_MESSAGE = 'Dnevni AI limit bez Passa je iskorišten. Aktiviraj Pass za ovaj projekt ili pokušaj ponovno sutra.'
export const RATE_MESSAGE = 'Previše zahtjeva, pričekaj minutu.'
export const CONCURRENCY_MESSAGE = 'Već obrađujem dva odgovora, pričekaj da jedan završi.'
export const RESERVATION_UNAVAILABLE_MESSAGE = 'Ograničavanje zahtjeva trenutno nije dostupno.'

/** Javni dio stanja proracuna: samo brojevi koje studio prikazuje. */
export function publicBudget(budget) {
  if (!budget) return null
  return { scope: budget.scope, total: budget.total, remaining: budget.remaining }
}

/** @returns {{ status: number, body: Record<string, unknown> }} */
export function reservationDenialResponse(reservation) {
  const budget = publicBudget(reservation?.budget)
  switch (reservation?.reason) {
    case 'budget':
      return { status: 402, body: { error: BUDGET_EXHAUSTED_MESSAGE, reason: 'budget', ...(budget ? { budget } : {}) } }
    case 'daily_ceiling':
      return { status: 429, body: { error: DAILY_CEILING_MESSAGE, reason: 'daily_ceiling', ...(budget ? { budget } : {}) } }
    case 'concurrency':
      return { status: 429, body: { error: CONCURRENCY_MESSAGE, reason: 'concurrency' } }
    case 'rate':
      return { status: 429, body: { error: RATE_MESSAGE, reason: 'rate' } }
    default:
      return { status: 503, body: { error: RESERVATION_UNAVAILABLE_MESSAGE } }
  }
}

/** Zaglavlja uspjesnog odgovora s preostalim proracunom (studio ih cita). */
export function budgetHeaders(budget) {
  const visible = publicBudget(budget)
  if (!visible) return {}
  return {
    'x-katedra-budget-scope': visible.scope,
    'x-katedra-budget-total': String(visible.total),
    'x-katedra-budget-remaining': String(visible.remaining),
  }
}
