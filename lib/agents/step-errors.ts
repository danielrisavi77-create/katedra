import type { AgentResultV1, VerificationIssue } from './contracts'

/**
 * Korak koji se ne smije izvesti (pravilo fakulteta, prevelik ulaz). Worker ga zakljucuje kao
 * `blocked` s ovim kodom i porukom, bez poziva providera i bez naplate.
 */
export class AgentStepBlockedError extends Error {
  readonly code: VerificationIssue['code']
  /** Potrosnja koju je korak vec platio prije blokade; bez teksta. Bez polja korak nije nista platio. */
  billed?: Omit<AgentResultV1, 'agent'>

  constructor(code: VerificationIssue['code'], message: string) {
    super(message)
    this.name = 'AgentStepBlockedError'
    this.code = code
  }
}

/**
 * Model je stao na granici izlaza: korak staje vidljivo, odrezan tekst ne ulazi u rad. Poziv je ipak namiren, pa greska
 * nosi providera i potrosnju (nikad tekst), da se placeni korak ne prikaze kao besplatan.
 */
export class TruncatedAnswerError extends AgentStepBlockedError {
  declare billed: Omit<AgentResultV1, 'agent'>

  constructor(result: Pick<AgentResultV1, 'provider' | 'usage' | 'billingState'>) {
    super('invalid_output', 'AI odgovor je odrezan jer je dosegnuo najveću duljinu, pa nije prihvaćen kao dovršen.')
    this.name = 'TruncatedAnswerError'
    this.billed = { output: '', citations: [], provider: result.provider, usage: result.usage, ...(result.billingState ? { billingState: result.billingState } : {}) }
  }
}
