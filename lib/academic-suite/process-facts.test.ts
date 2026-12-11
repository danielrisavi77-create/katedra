import { describe, expect, it, vi } from 'vitest'
import {
  applyMentorAcknowledgement, MENTOR_UNLOCKABLE_CAPABILITIES, primaryProcessFactForUnit, resolveCapability,
  type ProcessFact, type ProcessFactPack,
} from './process-facts'

const now = new Date('2026-09-07T12:00:00Z')
const fact: ProcessFact = {
  id: 'policy-1', unitId: 'unit-1', scope: 'faculty', label: 'Synthetic policy',
  aiPolicy: 'allowed', status: 'verified', verifiedDate: '2026-09-01',
  source: { t: 'Synthetic source', u: 'https://example.test/policy' },
}
function pack(overrides: Partial<ProcessFact>): ProcessFactPack {
  return { schemaVersion: '0.1', generatedAt: now.toISOString(), entries: [{ ...fact, ...overrides }] }
}

describe('institutional capability evidence', () => {
  it.each([
    { status: 'unverified' }, { status: 'partial' }, { source: undefined },
    { source: { t: 'Source', u: 'javascript:alert(1)' } },
    { verifiedDate: undefined }, { verifiedDate: 'not-a-date' },
    { verifiedDate: '2026-02-30' }, { verifiedDate: '2026-09-08' },
    { effectiveDate: '2026-09-08' }, { effectiveDate: 'invalid' },
    { scope: 'course', scopeLabel: 'Unknown course' },
    { scope: 'program', scopeLabel: 'Unknown program' },
  ] satisfies Partial<ProcessFact>[])('treats unresolved evidence as unspecified, allowed and named as unverified: %j', (overrides) => {
    // Owner decision 2026-12-11: an unverified or narrow fact neither blocks
    // nor unlocks; it is reported so the UI can mention it.
    const answer = resolveCapability(pack({ aiPolicy: 'banned', ...overrides }), 'unit-1', 'generate_large_sections', now)
    expect(answer).toEqual({
      capability: 'generate_large_sections', stance: 'unspecified', effective: 'allowed',
      sourceFactId: 'policy-1', sourceStatus: 'unverified',
    })
    expect(applyMentorAcknowledgement(answer, { factId: 'policy-1' })).toEqual({
      effective: 'allowed', mentorUnlockable: false, mentorUnlocked: false,
    })
  })

  it('lets a verified faculty block win over an unverified narrower fact', () => {
    const verifiedBan: ProcessFact = { ...fact, id: 'faculty-ban', aiPolicy: 'banned' }
    const unverifiedCourse: ProcessFact = { ...fact, id: 'course-allow', scope: 'course', aiPolicy: 'allowed', status: 'unverified' }
    const answer = resolveCapability({ schemaVersion: '0.1', generatedAt: now.toISOString(), entries: [unverifiedCourse, verifiedBan] }, 'unit-1', 'generate_large_sections', now)
    expect(answer).toMatchObject({ effective: 'blocked', stance: 'banned', sourceFactId: 'faculty-ban', sourceStatus: 'verified' })
  })

  it('uses a sourced, verified, applicable faculty fact', () => {
    expect(resolveCapability(pack({}), 'unit-1', 'generate_large_sections', now)).toMatchObject({
      effective: 'allowed', sourceFactId: 'policy-1', sourceStatus: 'verified',
    })
  })

  it.each(MENTOR_UNLOCKABLE_CAPABILITIES)('allows %s when the faculty has no AI rule at all', (capability) => {
    expect(resolveCapability(null, 'unit-1', capability, now)).toEqual({ capability, stance: 'unspecified', effective: 'allowed' })
    expect(resolveCapability(pack({ aiPolicy: 'unspecified' }), 'unit-1', capability, now).effective).toBe('allowed')
  })

  it.each([
    { aiPolicy: 'banned' as const, stance: 'banned' },
    { aiPolicy: 'restricted' as const, stance: 'conditional' },
    { aiPolicy: 'disclosure-required' as const, stance: 'conditional' },
  ])('keeps a verified $aiPolicy fact blocked until the mentor confirmation matches it', ({ aiPolicy, stance }) => {
    const answer = resolveCapability(pack({ aiPolicy }), 'unit-1', 'generate_large_sections', now)
    expect(answer).toMatchObject({ effective: 'blocked', stance, sourceFactId: 'policy-1', sourceStatus: 'verified' })
    expect(applyMentorAcknowledgement(answer, undefined)).toEqual({ effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false })
    expect(applyMentorAcknowledgement(answer, { factId: 'policy-1', at: '2026-12-11T10:00:00.000Z', statementVersion: 'mentor-ai-v1' }))
      .toEqual({ effective: 'allowed', mentorUnlockable: true, mentorUnlocked: true })
  })

  it('requires a fresh confirmation once the faculty rule changes', () => {
    const answer = resolveCapability(pack({ id: 'policy-2', aiPolicy: 'banned' }), 'unit-1', 'generate_submission_text', now)
    for (const stale of [{ factId: 'policy-1' }, { factId: ['policy-2'] }, 'policy-2', null, ['policy-2']]) {
      expect(applyMentorAcknowledgement(answer, stale)).toEqual({ effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false })
    }
  })

  it('unlocks only with the server-written confirmation shape, never a legacy client-written ack', () => {
    const answer = resolveCapability(pack({ aiPolicy: 'banned' }), 'unit-1', 'generate_large_sections', now)
    for (const notServerRecorded of [
      { factId: 'policy-1' },
      { factId: 'policy-1', ackedAt: 1_765_000_000_000 },
      { factId: 'policy-1', at: '2026-12-11T10:00:00.000Z' },
      { factId: 'policy-1', at: '2026-12-11T10:00:00.000Z', statementVersion: 'mentor-ai-v0' },
      { factId: 'policy-1', at: 'jucer', statementVersion: 'mentor-ai-v1' },
      { factId: 'policy-1', statementVersion: 'mentor-ai-v1' },
    ]) {
      expect(applyMentorAcknowledgement(answer, notServerRecorded)).toEqual({ effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false })
    }
  })

  it('never offers a mentor unlock for a non-generation capability', () => {
    const answer = resolveCapability(pack({ aiCapabilities: { research_discovery: { stance: 'banned' } } }), 'unit-1', 'research_discovery', now)
    expect(answer.effective).toBe('blocked')
    expect(applyMentorAcknowledgement(answer, { factId: 'policy-1' })).toEqual({ effective: 'blocked', mentorUnlockable: false, mentorUnlocked: false })
  })

  it('does not show missing evidence as verified in the compact badge', () => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    try {
      expect(primaryProcessFactForUnit(pack({ source: undefined }), 'unit-1')?.status).toBe('unverified')
      expect(primaryProcessFactForUnit(pack({}), 'unit-1')?.status).toBe('verified')
    } finally { vi.useRealTimers() }
  })

  it('keeps missing-policy defaults and supersession behavior', () => {
    expect(resolveCapability(null, 'unit-1', 'language_editing', now)).toEqual({ capability: 'language_editing', stance: 'unspecified', effective: 'allowed' })
    expect(resolveCapability(pack({ aiPolicy: 'banned' }), 'unit-1', 'generate_large_sections', now).effective).toBe('blocked')
    expect(resolveCapability(pack({ aiPolicy: 'banned', supersededBy: 'policy-2' }), 'unit-1', 'generate_large_sections', now)).toEqual({
      capability: 'generate_large_sections', stance: 'unspecified', effective: 'allowed',
    })
  })
})
