import { describe, expect, it } from 'vitest'

import { getDemoAccess, isDemoModeEnabled } from './demo-access'

const presenter = {
  id: 'user-presenter',
  email: 'prezentator@example.com',
  email_confirmed_at: '2026-12-01T10:00:00.000Z',
}

const on = { KATEDRA_DEMO_MODE: 'true', KATEDRA_DEMO_ACCOUNTS: 'prezentator@example.com' }

describe('demo access gate', () => {
  it('grants 200 only to a confirmed allowlisted presenter while demo mode is on', () => {
    expect(getDemoAccess(presenter, on)).toEqual({ allowed: true, status: 200, reason: 'allowlisted_confirmed_email' })
  })

  it('is off by default and answers 404 to everyone, including the allowlisted presenter', () => {
    expect(isDemoModeEnabled({})).toBe(false)
    expect(getDemoAccess(presenter, { KATEDRA_DEMO_ACCOUNTS: on.KATEDRA_DEMO_ACCOUNTS })).toMatchObject({ allowed: false, status: 404, reason: 'demo_mode_disabled' })
    expect(getDemoAccess(null, {})).toMatchObject({ status: 404 })
  })

  it('accepts only the exact string true as the switch', () => {
    for (const value of ['1', 'TRUE', 'yes', ' true', 'on', '']) {
      expect(getDemoAccess(presenter, { ...on, KATEDRA_DEMO_MODE: value }).status).toBe(404)
    }
  })

  it('answers 401 without a session once demo mode is on', () => {
    expect(getDemoAccess(null, on)).toMatchObject({ allowed: false, status: 401, reason: 'unauthenticated' })
    expect(getDemoAccess(undefined, on)).toMatchObject({ status: 401 })
  })

  it('answers 403 for a signed-in account that is not allowlisted', () => {
    expect(getDemoAccess({ ...presenter, email: 'student@example.com' }, on)).toMatchObject({ allowed: false, status: 403, reason: 'email_not_allowlisted' })
    expect(getDemoAccess({ ...presenter, email: 'prezentator+alias@example.com' }, on).status).toBe(403)
    expect(getDemoAccess(presenter, { ...on, KATEDRA_DEMO_ACCOUNTS: '' }).status).toBe(403)
  })

  it('requires a confirmed email and does not trust confirmed_at or metadata', () => {
    expect(getDemoAccess({ ...presenter, email_confirmed_at: null }, on)).toMatchObject({ status: 403, reason: 'email_unconfirmed' })
    const spoof = { email: presenter.email, email_confirmed_at: null, confirmed_at: '2026-12-01T10:00:00.000Z', user_metadata: { demo: true } }
    expect(getDemoAccess(spoof, on).allowed).toBe(false)
    expect(getDemoAccess({ ...presenter, email: '' }, on)).toMatchObject({ status: 403, reason: 'email_missing' })
  })

  it('compares normalised emails on both sides', () => {
    expect(getDemoAccess({ ...presenter, email: '  PREZENTATOR@Example.COM ' }, { ...on, KATEDRA_DEMO_ACCOUNTS: ' other@example.com , Prezentator@example.com ' }).allowed).toBe(true)
  })

  it('negative control: the same presenter loses access when removed from the list', () => {
    expect(getDemoAccess(presenter, on).allowed).toBe(true)
    expect(getDemoAccess(presenter, { ...on, KATEDRA_DEMO_ACCOUNTS: 'other@example.com' }).allowed).toBe(false)
  })
})
