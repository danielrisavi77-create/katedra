import { describe, expect, it } from 'vitest'

import {
  WITHDRAWAL_WAIVER_COPY,
  WITHDRAWAL_WAIVER_COPY_VERSION,
  readWithdrawalWaiverMetadata,
  validateWithdrawalWaiver,
  withdrawalWaiverMetadata,
} from './withdrawal-waiver'

describe('validateWithdrawalWaiver', () => {
  it('accepts only a literal true with the current copy version', () => {
    expect(validateWithdrawalWaiver({ withdrawalWaiver: true, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION })).toEqual({ ok: true })
  })

  it.each([undefined, false, 'true', 1, null])('rejects withdrawalWaiver=%s', (value) => {
    expect(validateWithdrawalWaiver({ withdrawalWaiver: value, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION }))
      .toMatchObject({ ok: false, status: 400, code: 'withdrawal_waiver_required' })
  })

  it('rejects a stale or missing copy version', () => {
    expect(validateWithdrawalWaiver({ withdrawalWaiver: true, withdrawalWaiverVersion: 'old' })).toMatchObject({ ok: false, status: 400 })
    expect(validateWithdrawalWaiver({ withdrawalWaiver: true })).toMatchObject({ ok: false, status: 400 })
    expect(validateWithdrawalWaiver()).toMatchObject({ ok: false, status: 400 })
  })
})

describe('readWithdrawalWaiverMetadata', () => {
  it('accepts the metadata written by checkout and returns the accepted copy', () => {
    const metadata = withdrawalWaiverMetadata(new Date('2026-11-29T10:00:00.000Z'))
    expect(readWithdrawalWaiverMetadata(metadata)).toEqual({
      ok: true,
      version: WITHDRAWAL_WAIVER_COPY_VERSION,
      copy: WITHDRAWAL_WAIVER_COPY,
      acceptedAt: '2026-11-29T10:00:00.000Z',
    })
  })

  it.each([
    [undefined, 'waiver_ack_missing'],
    [{}, 'waiver_ack_missing'],
    [{ withdrawal_waiver_ack: 'false', withdrawal_waiver_version: WITHDRAWAL_WAIVER_COPY_VERSION }, 'waiver_ack_missing'],
    [{ withdrawal_waiver_ack: true, withdrawal_waiver_version: WITHDRAWAL_WAIVER_COPY_VERSION }, 'waiver_ack_missing'],
    [{ withdrawal_waiver_ack: 'true' }, 'waiver_version_unknown'],
    [{ withdrawal_waiver_ack: 'true', withdrawal_waiver_version: 'stara-verzija' }, 'waiver_version_unknown'],
    [{ withdrawal_waiver_ack: 'true', withdrawal_waiver_version: 'toString' }, 'waiver_version_unknown'],
  ])('rejects %o', (metadata, reason) => {
    expect(readWithdrawalWaiverMetadata(metadata)).toEqual({ ok: false, reason })
  })
})

describe('withdrawalWaiverMetadata', () => {
  it('returns string-only Stripe metadata with a server ISO timestamp and copy version', () => {
    expect(withdrawalWaiverMetadata(new Date('2026-11-29T10:00:00.000Z'))).toEqual({
      withdrawal_waiver_ack: 'true',
      withdrawal_waiver_at: '2026-11-29T10:00:00.000Z',
      withdrawal_waiver_version: WITHDRAWAL_WAIVER_COPY_VERSION,
    })
  })

  it('names the loss of the withdrawal right in the Croatian copy', () => {
    expect(WITHDRAWAL_WAIVER_COPY).toMatch(/odmah/)
    expect(WITHDRAWAL_WAIVER_COPY).toMatch(/gubim pravo na jednostrani raskid ugovora/)
  })
})
