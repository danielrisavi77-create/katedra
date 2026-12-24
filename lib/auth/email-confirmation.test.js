import { describe, expect, it, vi } from 'vitest'

import { buildConfirmationRedirect, callbackNotice, callbackOutcome, isEmailConfirmation, resendConfirmation } from './email-confirmation'

const notice = (query, hash) => callbackNotice(new URLSearchParams(query), hash)

describe('ishod poveznice iz e-maila', () => {
  it('potvrda na drugom uređaju je uspjela potvrda; Google bez sesije nije', () => {
    expect(callbackOutcome({ confirmation: true, code: true })).toBe('confirmed_elsewhere')
    expect(callbackOutcome({ confirmation: false, code: true })).toBe('auth_callback_failed')
    expect(notice('error=confirmed_elsewhere')).toMatchObject({ tone: 'ok' })
    expect(notice('error=auth_callback_failed').text).not.toMatch(/potvrđen/)
  })
  it('iskorištena ili istekla poveznica ne tvrdi da je e-mail potvrđen', () => {
    expect(callbackOutcome({ confirmation: true, code: false, errorCode: 'otp_expired' })).toBe('confirmation_used')
    expect(notice('error=confirmation_used')).toMatchObject({ tone: 'error' })
    expect(callbackOutcome({ confirmation: true, code: true, errorCode: 'server_error' })).toBe('auth_callback_failed')
  })
  it('nova lozinka u drugom pregledniku nudi novu poveznicu', () => {
    expect(callbackOutcome({ reset: true, code: true })).toBe('reset_elsewhere')
    expect(notice('error=reset_elsewhere')).toMatchObject({ reset: true })
  })
  it('bez koda se potvrda javlja samo uz token u adresi', () => {
    expect(callbackOutcome({ confirmation: true })).toBe('confirmation_unclear')
    expect(notice('error=confirmation_unclear', '#access_token=x').tone).toBe('ok')
    expect(notice('error=confirmation_unclear', '').tone).toBe('error')
  })
  it('poveznica nosi povod i mjesto povratka', () => {
    const url = new URL(buildConfirmationRedirect('https://k.example', '/pisi?projectId=1'))
    expect(url.searchParams.get('redirect')).toBe('/pisi?projectId=1')
    expect(isEmailConfirmation(url.searchParams)).toBe(true)
  })
  it('ponovno slanje: uspjeh bez poruke, ograničenje s uputom, bez teksta providera', async () => {
    const resend = vi.fn().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { status: 429 } }).mockResolvedValueOnce({ error: { status: 500, message: 'private' } })
    const send = () => resendConfirmation({ auth: { resend } }, { email: 'a@b.hr', origin: 'https://k.example', redirect: '/pisi' })
    expect(await send()).toBeNull()
    expect(resend.mock.calls[0][0]).toMatchObject({ type: 'signup', email: 'a@b.hr' })
    expect(await send()).toMatch(/Pričekaj/)
    expect(await send()).not.toMatch(/private/)
  })
})
