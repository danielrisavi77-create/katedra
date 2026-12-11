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
