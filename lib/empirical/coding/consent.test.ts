import { describe, expect, it } from 'vitest'

import { checkMentorCodingAck, EMPIRICAL_CODING_ACK_KEY, EMPIRICAL_CODING_ACK_STATEMENT_VERSION, empiricalCodingGate } from './consent'

const NOW = new Date('2026-12-12T12:00:00Z')
const ON = { KATEDRA_EMPIRICAL_MODULE: 'true' }
const ack = (record: unknown) => ({ aiAck: { [EMPIRICAL_CODING_ACK_KEY]: record } })
const VALID = ack({ at: '2026-12-12T11:00:00Z', statementVersion: EMPIRICAL_CODING_ACK_STATEMENT_VERSION })

describe('mentor confirmation for LLM coding (owner decision 14.1, point 4)', () => {
  it('accepts only the server-stamped shape with the current statement', () => {
    expect(checkMentorCodingAck(VALID, NOW)).toEqual({ ok: true, at: '2026-12-12T11:00:00Z' })
    expect(checkMentorCodingAck({}, NOW)).toEqual({ ok: false, reason: 'missing' })
    expect(checkMentorCodingAck(ack({ ackedAt: 1, statementVersion: EMPIRICAL_CODING_ACK_STATEMENT_VERSION }), NOW)).toEqual({ ok: false, reason: 'invalid_timestamp' })
    expect(checkMentorCodingAck(ack({ at: '2026-12-12T11:00:00Z', statementVersion: 'mentor-ai-v1' }), NOW)).toEqual({ ok: false, reason: 'statement_version' })
    expect(checkMentorCodingAck(ack({ at: '2027-01-01T00:00:00Z', statementVersion: EMPIRICAL_CODING_ACK_STATEMENT_VERSION }), NOW)).toEqual({ ok: false, reason: 'invalid_timestamp' })
    // Postojeća potvrda za pisanje (generate_large_sections) nije potvrda za kodiranje.
    expect(checkMentorCodingAck({ aiAck: { generate_large_sections: { factId: 'f', at: '2026-12-12T11:00:00Z', statementVersion: 'mentor-ai-v1' } } }, NOW).ok).toBe(false)
  })

  it('gate: module flag, faculty rule (failure is never permission) and the mentor confirmation must all allow coding', () => {
    expect(empiricalCodingGate({ env: ON, facultyPolicy: 'allowed', gen: VALID, now: NOW })).toEqual({ allowed: true })
    expect(empiricalCodingGate({ env: {}, facultyPolicy: 'allowed', gen: VALID, now: NOW })).toEqual({ allowed: false, reason: 'module_off' })
    expect(empiricalCodingGate({ env: { KATEDRA_EMPIRICAL_MODULE: '1' }, facultyPolicy: 'allowed', gen: VALID, now: NOW })).toEqual({ allowed: false, reason: 'module_off' })
    expect(empiricalCodingGate({ env: ON, facultyPolicy: 'unavailable', gen: VALID, now: NOW })).toEqual({ allowed: false, reason: 'policy_unavailable' })
    expect(empiricalCodingGate({ env: ON, facultyPolicy: 'blocked', gen: VALID, now: NOW })).toEqual({ allowed: false, reason: 'academic_policy_block' })
    expect(empiricalCodingGate({ env: ON, facultyPolicy: 'allowed', gen: {}, now: NOW })).toEqual({ allowed: false, reason: 'mentor_confirmation_required' })
  })
})
