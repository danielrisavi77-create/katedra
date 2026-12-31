import type { VerificationIssue } from './contracts'

/**
 * Korak koji se ne smije izvesti (pravilo fakulteta, prevelik ulaz). Worker ga zakljucuje kao
 * `blocked` s ovim kodom i porukom, bez poziva providera i bez naplate.
 */
export class AgentStepBlockedError extends Error {
  readonly code: VerificationIssue['code']

  constructor(code: VerificationIssue['code'], message: string) {
    super(message)
    this.name = 'AgentStepBlockedError'
    this.code = code
  }
}

/** Model je stao na granici izlaza: korak staje vidljivo, odrezan tekst ne ulazi u rad. */
export class TruncatedAnswerError extends AgentStepBlockedError {
  constructor() {
    super('invalid_output', 'AI odgovor je odrezan jer je dosegnuo najveću duljinu, pa nije prihvaćen kao dovršen.')
    this.name = 'TruncatedAnswerError'
  }
}
