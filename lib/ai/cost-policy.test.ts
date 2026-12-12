import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { TOKENS_PER_WORD as MEASURED_TOKENS_PER_WORD } from '../server/writing-engine/output-cap'
import { chargeUnitsForUsage, estimateChatCharge, legacyChargeUnits, maxAffordableOutputTokens, registryChargeUnits, reservationInputTokens, validateCostCeiling } from './cost-policy'

const base = {
  balance: 10_000,
  minimumBalance: 100,
  estimatedCharge: 500,
  dailyUsed: 1_000,
  dailyCeiling: 100_000,
  activeStreams: 0,
  maxActiveStreams: 2,
  inputChars: 2_000,
  maxInputChars: 20_000,
}

describe('validateCostCeiling', () => {
  it('accepts a request inside every configured ceiling', () => {
    expect(validateCostCeiling(base)).toEqual({ ok: true })
  })

  it('rejects an oversized input before provider streaming', () => {
    expect(validateCostCeiling({ ...base, inputChars: 20_001 })).toEqual({
      ok: false,
      reason: 'request_too_large',
      status: 413,
    })
  })

  it('counts attachment payload toward the input ceiling', () => {
    expect(validateCostCeiling({ ...base, attachmentChars: 28_000_001 })).toEqual({
      ok: false,
      reason: 'request_too_large',
      status: 413,
    })
  })

  it('rejects a request that would cross the daily user ceiling', () => {
    expect(validateCostCeiling({ ...base, dailyUsed: 99_600, estimatedCharge: 500 })).toEqual({
      ok: false,
      reason: 'daily_ceiling',
      status: 429,
    })
  })

  it('rejects a request that cannot fit the remaining wallet safety balance', () => {
    expect(validateCostCeiling({ ...base, balance: 400, estimatedCharge: 350 })).toEqual({
      ok: false,
      reason: 'insufficient_balance',
      status: 402,
    })
  })

  it('rejects a third active stream', () => {
    expect(validateCostCeiling({ ...base, activeStreams: 2 })).toEqual({
      ok: false,
      reason: 'concurrency',
      status: 429,
    })
  })
})

describe('estimateChatCharge', () => {
  const at = new Date('2026-12-11T12:00:00Z')
  // 3.000 znakova = 1.000 tokena procjene (RESERVATION_CHARS_PER_TOKEN).

  it('keeps today\'s charge (input + 5 x output) for a model outside the registry', () => {
    expect(estimateChatCharge({ inputChars: 3_000, attachmentChars: 0, model: 'claude-sonnet-5', maxOutputTokens: 2_000, outputWeight: 5, at })).toBe(11_000)
  })

  it('prices a cheaper registry model below today\'s charge and never above it', () => {
    // haiku: (1.000 x 0,10 + 2.000 x 0,50) / 1M USD = 0,0011 USD = 366,67 jedinica
    expect(estimateChatCharge({ inputChars: 3_000, model: 'claude-haiku-5-5', maxOutputTokens: 2_000, outputWeight: 5, at })).toBe(367)
    // opus 5.5 (4/20) je skuplji od kalibracije (3/15): naplata ostaje danasnja
    expect(estimateChatCharge({ inputChars: 3_000, model: 'claude-opus-5-5', maxOutputTokens: 2_000, outputWeight: 5, at })).toBe(11_000)
    expect(estimateChatCharge({ inputChars: 3_000, model: 'gpt-6.2-astra', maxOutputTokens: 2_000, outputWeight: 5, at })).toBe(11_000)
  })

  it('reserves for the most expensive model of a failover chain', () => {
    const one = (model: string) => estimateChatCharge({ inputChars: 3_000, model, maxOutputTokens: 2_000, outputWeight: 5, at })
    expect(estimateChatCharge({ inputChars: 3_000, model: ['claude-haiku-5-5', 'gemini-3.8-flash', 'claude-sonnet-5-5'], maxOutputTokens: 2_000, outputWeight: 5, at }))
      .toBe(Math.max(one('claude-haiku-5-5'), one('gemini-3.8-flash'), one('claude-sonnet-5-5')))
    expect(one('claude-sonnet-5-5')).toBe(7_334)
  })
})

describe('chargeUnitsForUsage', () => {
  it('bills the actual usage at the served model price, capped by today\'s charge, at least 1 unit', () => {
    const usage = { inputTokens: 12, outputTokens: 4 }
    expect(legacyChargeUnits(usage)).toBe(32)
    expect(chargeUnitsForUsage('claude-sonnet-5-5', usage)).toBe(22)
    expect(chargeUnitsForUsage('claude-haiku-5-5', usage)).toBe(2)
    expect(chargeUnitsForUsage('claude-opus-5-5', usage)).toBe(32)
    expect(chargeUnitsForUsage('unknown-model', usage)).toBe(32)
    expect(chargeUnitsForUsage('claude-haiku-5-5', { inputTokens: 1, outputTokens: 0 })).toBe(1)
    expect(chargeUnitsForUsage('claude-haiku-5-5', { inputTokens: 0, outputTokens: 0 })).toBe(0)
  })

  it('passes cache-read discounts on actual usage through to the charge', () => {
    const full = chargeUnitsForUsage('claude-sonnet-5-5', { inputTokens: 30_000, outputTokens: 100 })
    const cached = chargeUnitsForUsage('claude-sonnet-5-5', { inputTokens: 30_000, cachedInputTokens: 29_000, outputTokens: 100 })
    expect(full).toBe(20_334)
    expect(cached).toBe(1_967)
  })

  it('follows the dated price switch of gemini-3.8-flash', () => {
    const usage = { inputTokens: 10, outputTokens: 20 }
    expect(registryChargeUnits('gemini-3.8-flash', usage, new Date('2026-12-31T12:00:00Z'))).toBeCloseTo(27.5, 10)
    expect(chargeUnitsForUsage('gemini-3.8-flash', usage, new Date('2026-12-31T12:00:00Z'))).toBe(28)
    expect(chargeUnitsForUsage('gemini-3.8-flash', usage, new Date('2027-01-01T00:00:00Z'))).toBe(55)
  })
})

describe('maxAffordableOutputTokens', () => {
  it('keeps a small starter wallet usable without exceeding its safety floor', () => {
    expect(maxAffordableOutputTokens({
      balance: 5_000,
      minimumBalance: 2_000,
      inputChars: 75,
      model: 'claude-sonnet-5',
      outputWeight: 5,
      maxOutputTokens: 8_192,
    })).toBe(595)
  })

  it('caps a large wallet at the provider maximum', () => {
    expect(maxAffordableOutputTokens({
      balance: 1_500_000,
      minimumBalance: 2_000,
      inputChars: 75,
      model: 'claude-sonnet-5',
      outputWeight: 5,
      maxOutputTokens: 8_192,
    })).toBe(8_192)
  })

  it('lets a cheaper model use more of the same budget and binds a chain to its strictest model', () => {
    const base = { balance: 5_000, minimumBalance: 2_000, inputChars: 75, outputWeight: 5, maxOutputTokens: 8_192, at: new Date('2026-12-11T12:00:00Z') }
    const sonnet = maxAffordableOutputTokens({ ...base, model: 'claude-sonnet-5-5' })
    expect(sonnet).toBe(895)
    expect(maxAffordableOutputTokens({ ...base, model: 'claude-haiku-5-5' })).toBe(8_192)
    expect(maxAffordableOutputTokens({ ...base, model: ['claude-haiku-5-5', 'claude-sonnet-5-5'] })).toBe(sonnet)
    expect(estimateChatCharge({ ...base, model: 'claude-sonnet-5-5', maxOutputTokens: sonnet })).toBeLessThanOrEqual(3_000)
    expect(estimateChatCharge({ ...base, model: 'claude-sonnet-5-5', maxOutputTokens: sonnet + 1 })).toBeGreaterThan(3_000)
  })
})

// Rezervacija mora pokriti naplatu i kad izlaz dosegne granicu: tada razliku nosi samo procjena ulaza. Naplata
// broji stvarne tokene providera; za hrvatski je izmjereno oko 2,1 tokena po riječi (konzervativno 2,2,
// lib/server/writing-engine/output-cap.ts). Stara procjena (4 znaka po tokenu) bila je na stvarnom poglavlju
// oko četvrtinu ispod toga.
describe('reservation input estimate for Croatian text', () => {
  const chapter = readFileSync(path.join(__dirname, '../quality/style/fixtures/poglavlje-02.txt'), 'utf8').replace(/\r\n?/g, '\n')
  const words = chapter.match(/\S+/g)?.length ?? 0

  it('never estimates fewer input tokens than the measured Croatian rate on a real chapter', () => {
    expect(words).toBeGreaterThan(4_000)
    const billed = Math.ceil(words * MEASURED_TOKENS_PER_WORD)
    expect(reservationInputTokens(chapter.length)).toBeGreaterThanOrEqual(billed)
    // Negativna kontrola: 4 znaka po tokenu (procjena prije) ostaje ispod naplate.
    expect(Math.ceil(chapter.length / 4)).toBeLessThan(billed)
  })

  it('keeps reservation >= settlement when the output reaches its cap', () => {
    const at = new Date('2026-12-12T12:00:00Z')
    const maxOutputTokens = 4_096
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6.2-sol', 'unknown-model']) {
      const reserved = estimateChatCharge({ inputChars: chapter.length, model, maxOutputTokens, outputWeight: 5, at })
      const settled = chargeUnitsForUsage(model, { inputTokens: Math.ceil(words * MEASURED_TOKENS_PER_WORD), outputTokens: maxOutputTokens }, at)
      expect(reserved, model).toBeGreaterThanOrEqual(settled)
    }
  })
})
