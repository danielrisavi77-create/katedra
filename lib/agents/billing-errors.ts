export class AgentBillingReconciliationError extends Error {
  readonly billingState: 'released' | 'pending_reconciliation'

  /** Kanonski status izvodenja kad ga je baza izricito vratila (npr. 'unresolved': poceto, bez spremljenog odgovora). */
  readonly executionStatus?: string

  /** Trenutak kanonskog pokretanja (ms) i razlog odbijene naplate, kad su poznati iz baze. */
  readonly startedAt?: number
  readonly insufficientBalance: boolean
  /** Korak je stao namjerno, izmedu dva placena dijela, jer sljedeci ne stane u lease. Pad modela ili pravila nije planirana stanka. */
  readonly plannedPause: boolean = false

  constructor(message: string, billingState: 'released' | 'pending_reconciliation', executionStatus?: string, facts: { startedAt?: number; insufficientBalance?: boolean } = {}) {
    super(message)
    this.name = 'AgentBillingReconciliationError'
    this.billingState = billingState
    this.executionStatus = executionStatus
    this.startedAt = facts.startedAt
    this.insufficientBalance = facts.insufficientBalance === true
  }
}

/**
 * Ulaz uputa (profil fakulteta iz paketa) trenutno nije citljiv. Upute su dio identiteta izvodenja
 * (ulazni otisak), pa pad ne smije tiho dati upute bez profila: oporavak istog pokusaja s ucitanim
 * profilom dao bi drugi otisak, sukob identiteta i zaglavljen placeni odgovor. Worker ga vodi kao
 * reconciliation_pending: ISTI pokusaj ponovno se claima nakon isteka leasea, bez rezervacije,
 * starta i placeholdera. Novi pokusaj (Retryable) ili zavrsna blokada ne bi bili sigurni: raniji
 * claim istog pokusaja mozda je vec pokrenuo placeni poziv, a bez profila se njegov otisak ne moze
 * izracunati ni provjeriti, pa bi blokada sirocila placeni original.
 * Ovdje zivi (ne u provider-worker.ts) da ga stroj za pisanje (resolveEngineProfile) baca bez
 * uvoza workera.
 */
export class AgentInputUnavailableError extends AgentBillingReconciliationError {
  constructor(message = 'Profil fakulteta trenutno nije moguće učitati; isti pokušaj nastavlja se kasnije.') {
    super(message, 'released')
    this.name = 'AgentInputUnavailableError'
  }
}
