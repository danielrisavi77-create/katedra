import { describe, expect, it, vi } from 'vitest'

import { MENTOR_ACK_STATEMENT_VERSION, parseAcademicPolicyBlock, saveMentorPermission } from './mentor-permission-client'

describe('parseAcademicPolicyBlock', () => {
  it('reads the /api/chat 403 policy body', () => {
    expect(parseAcademicPolicyBlock({
      error: 'x', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_submission_text', stance: 'banned',
      sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true,
    })).toEqual({
      error: 'x', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_submission_text', stance: 'banned',
      sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true,
    })
  })

  it.each([
    null, 'ACADEMIC_POLICY_BLOCK', { reason: 'no-pass' },
    { reason: 'ACADEMIC_POLICY_BLOCK', capability: 'research_discovery', mentorUnlockable: true, sourceFactId: 'f' },
  ])('ignores a body that is not a generation policy block: %j', (body) => {
    expect(parseAcademicPolicyBlock(body)).toBeNull()
  })

  it('never offers an unlock without a fact id', () => {
    expect(parseAcademicPolicyBlock({ reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', mentorUnlockable: true, sourceFactId: null })?.mentorUnlockable).toBe(false)
  })
})

describe('saveMentorPermission', () => {
  const input = { projectId: 'project-1', capability: 'generate_large_sections' as const, factId: 'fpzg-ai-2026', confirmed: true }

  it('posts the confirmation with the current statement version and reads the server timestamp', async () => {
    const fetcher = vi.fn(async () => Response.json({ ok: true, at: '2026-12-11T10:00:00.000Z', acknowledged: ['generate_large_sections', 'bogus'] }))

    await expect(saveMentorPermission(input, fetcher)).resolves.toEqual({
      status: 'saved', at: '2026-12-11T10:00:00.000Z', acknowledged: ['generate_large_sections'],
    })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/projects/ai-ack')
    expect(JSON.parse(String(init.body))).toEqual({
      projectId: 'project-1', capability: 'generate_large_sections', factId: 'fpzg-ai-2026',
      statementVersion: MENTOR_ACK_STATEMENT_VERSION, confirmed: true,
    })
  })

  it('does not call the server without a ticked confirmation', async () => {
    const fetcher = vi.fn()
    await expect(saveMentorPermission({ ...input, confirmed: false }, fetcher)).resolves.toMatchObject({ status: 'failed' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([
    [409, { reason: 'POLICY_CHANGED', sourceFactId: 'fpzg-ai-2027' }, { status: 'policy-changed', sourceFactId: 'fpzg-ai-2027' }],
    [409, { reason: 'ACK_NOT_REQUIRED' }, { status: 'not-required' }],
    [409, { reason: 'STATEMENT_OUTDATED' }, { status: 'statement-outdated' }],
    [500, { error: 'Spremanje potvrde nije uspjelo.' }, { status: 'failed', responseStatus: 500, error: 'Spremanje potvrde nije uspjelo.' }],
  ])('maps a %i response', async (status, body, expected) => {
    const fetcher = vi.fn(async () => Response.json(body, { status }))
    await expect(saveMentorPermission(input, fetcher)).resolves.toEqual(expected)
  })
})
