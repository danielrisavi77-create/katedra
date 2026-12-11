import { describe, expect, it } from 'vitest'

import { ALLOWED_PROVIDERS, costUsd, getModelSpec, listModels, priceTierAt } from './model-registry'

const spec = (id: string) => {
  const model = getModelSpec(id)
  if (!model) throw new Error(`missing ${id}`)
  return model
}

describe('model registry', () => {
  it('holds only the three owner-approved providers, each model with a source and verification date', () => {
    expect([...ALLOWED_PROVIDERS].sort()).toEqual(['anthropic', 'google', 'openai'])
    for (const model of listModels()) {
      expect(ALLOWED_PROVIDERS).toContain(model.provider)
      expect(model.source.url).toMatch(/^https:\/\/(platform\.claude\.com|developers\.openai\.com|aistudio\.google\.com)\//)
      expect(model.source.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(model.prices.length).toBeGreaterThan(0)
    }
    expect(getModelSpec('claude-sonnet-5')).toBeNull()
    expect(getModelSpec(undefined)).toBeNull()
  })

  it('switches gemini-3.8-flash from the promo price to the regular price on 2027-01-01 (UTC)', () => {
    const flash = spec('gemini-3.8-flash')
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 }
    expect(costUsd(flash, usage, new Date('2026-12-31T23:59:59Z'))).toBeCloseTo(0.75 + 3.75, 10)
    expect(costUsd(flash, usage, new Date('2027-01-01T00:00:00Z'))).toBeCloseTo(1.5 + 7.5, 10)
    expect(costUsd(flash, usage, new Date('2026-12-11T12:00:00Z'))).toBeCloseTo(4.5, 10)
  })

  it('prices a Haiku prompt above 100k tokens (cache included) entirely at the higher tier', () => {
    const haiku = spec('claude-haiku-5-5')
    const at = new Date('2026-12-11T12:00:00Z')
    expect(priceTierAt(haiku, at, 100_000).inputPerM).toBe(0.1)
    expect(priceTierAt(haiku, at, 100_001).inputPerM).toBe(0.5)
    // 80k ulaz + 30k iz cachea = 110k upita: visi tier za sve, ukljucujuci izlaz.
    const cost = costUsd(haiku, { inputTokens: 110_000, cachedInputTokens: 30_000, outputTokens: 1_000 }, at)
    expect(cost).toBeCloseTo((80_000 * 0.5 + 30_000 * 0.05 + 1_000 * 2.5) / 1_000_000, 12)
  })

  it('charges cache reads and Anthropic cache writes at their own rates', () => {
    const opus = spec('claude-opus-5-5')
    const cost = costUsd(opus, { inputTokens: 10_000, cachedInputTokens: 6_000, cacheWriteInputTokens: 2_000, outputTokens: 1_000 })
    expect(cost).toBeCloseTo((2_000 * 4 + 6_000 * 0.2 + 2_000 * 5 + 1_000 * 20) / 1_000_000, 12)
    const sol = spec('gpt-6.2-sol')
    expect(costUsd(sol, { inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(0.1, 10)
  })

  it('never lets cached or negative counts produce a negative or inflated cost', () => {
    const opus = spec('claude-opus-5-5')
    expect(costUsd(opus, { inputTokens: 100, cachedInputTokens: 500, outputTokens: -5 })).toBeCloseTo(100 * 0.2 / 1_000_000, 12)
    expect(costUsd(opus, { inputTokens: Number.NaN, outputTokens: 0 })).toBe(0)
  })
})
