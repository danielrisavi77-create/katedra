import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TRADER_IDENTITY, buildPurchaseConfirmationEmail, sendPurchaseConfirmation } from './purchase-confirmation'
import { WITHDRAWAL_WAIVER_COPY, WITHDRAWAL_WAIVER_COPY_VERSION } from './withdrawal-waiver'

const input = {
  sessionId: 'cs_1', passName: 'Katedra Završni Pass', amountTotal: 7990, currency: 'eur',
  paidAt: new Date('2026-11-29T10:00:00.000Z'), windowDays: 270,
  waiver: { version: WITHDRAWAL_WAIVER_COPY_VERSION, copy: WITHDRAWAL_WAIVER_COPY, acceptedAt: '2026-11-29T09:59:00.000Z' },
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('buildPurchaseConfirmationEmail', () => {
  it('contains the Pass, price, date, trader identity, waiver text and version, and the terms link', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '')
    const { subject, text } = buildPurchaseConfirmationEmail(input)
    expect(subject).toContain('Katedra Završni Pass')
    expect(text).toContain('79,90')
    expect(text).toContain('2026')
    expect(text).toContain(TRADER_IDENTITY.name)
    expect(text).toContain(TRADER_IDENTITY.oib)
    expect(text).toContain(TRADER_IDENTITY.address)
    expect(text).toContain(WITHDRAWAL_WAIVER_COPY)
    expect(text).toContain(WITHDRAWAL_WAIVER_COPY_VERSION)
    expect(text).toContain('https://katedra.hr/uvjeti')
    expect(text).toContain('cs_1')
  })

  it('is deterministic for the same session so provider idempotency holds', () => {
    expect(buildPurchaseConfirmationEmail(input)).toEqual(buildPurchaseConfirmationEmail(input))
  })

  it('keeps the trader placeholders in sync with /uvjeti', () => {
    const page = readFileSync(new URL('../../app/uvjeti/page.jsx', import.meta.url), 'utf8')
    expect(page).toContain(TRADER_IDENTITY.name + ', OIB ' + TRADER_IDENTITY.oib + ', ' + TRADER_IDENTITY.address)
    expect(page).toContain(TRADER_IDENTITY.email)
  })
})

describe('sendPurchaseConfirmation', () => {
  it('refuses the Resend test sender in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('RESEND_API_KEY', 'k')
    vi.stubEnv('KATEDRA_PURCHASE_FROM_EMAIL', 'onboarding@resend.dev')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await sendPurchaseConfirmation({ ...input, to: 'a@b.hr' })).toEqual({ status: 'skipped', reason: 'not_configured' })
  })

  it('skips without a recipient', async () => {
    vi.stubEnv('RESEND_API_KEY', 'k')
    vi.stubEnv('KATEDRA_PURCHASE_FROM_EMAIL', 'kupnja@katedra.example')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await sendPurchaseConfirmation({ ...input, to: null })).toEqual({ status: 'skipped', reason: 'recipient_missing' })
  })
})
