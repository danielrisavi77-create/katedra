import { describe, expect, it } from 'vitest'

import { AGENT_IDS } from '../../agents/contracts'
import { WRITING_TASK_KINDS } from '../../manuscript/ai-task-contract'
import { getModelSpec } from './model-registry'
import { AGENT_ROLE, providerApiKey, resolveModelChain, reviewIndependence, ROLE_DEFAULT_CHAINS, roleForTask, TASK_ROLE } from './model-router'

const ALL_KEYS = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }
const ids = (env: Record<string, string | undefined>, role: Parameters<typeof resolveModelChain>[0]) =>
  resolveModelChain(role, env).models.map((model) => model.id)

describe('task role mapping', () => {
  it('maps every writing task kind to the owner-decided role', () => {
    expect(Object.keys(TASK_ROLE).sort()).toEqual([...WRITING_TASK_KINDS].sort())
    for (const kind of ['chapter_draft', 'expand', 'improve', 'plan', 'plan_revision', 'summary', 'summary_en', 'ai_statement']) {
      expect(roleForTask(kind)).toBe('writing')
    }
    for (const kind of ['citation_check', 'shorten', 'question', 'next', 'coach', 'mentor', 'review_section']) {
      expect(roleForTask(kind)).toBe('checks')
    }
    expect(roleForTask('final_review')).toBe('final_review')
  })

  it('sends the legacy free-question shape and unknown kinds to the cheapest role', () => {
    expect(roleForTask(undefined)).toBe('checks')
    expect(roleForTask('toString')).toBe('checks')
    expect(roleForTask('nepoznato')).toBe('checks')
  })

  it('maps every agent of the worker to a role', () => {
    expect(Object.keys(AGENT_ROLE).sort()).toEqual([...AGENT_IDS].sort())
  })
})

describe('resolveModelChain', () => {
  it('uses the default chains when every provider key is present', () => {
    expect(ids(ALL_KEYS, 'writing')).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-6.2-sol'])
    expect(ids(ALL_KEYS, 'checks')).toEqual(['claude-haiku-5-5', 'gemini-3.8-flash', 'claude-sonnet-5-5'])
    // Recenzenti drugog providera imaju prednost; drugi Claude model ide tek na kraj lanca.
    expect(ids(ALL_KEYS, 'final_review')).toEqual(['gemini-4-carbon', 'gpt-6.2-sol', 'claude-sonnet-5-5'])
  })

  it('skips models whose provider key is missing or still a placeholder', () => {
    const chain = resolveModelChain('checks', { ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'REPLACE_IN_DEPLOYMENT_SECRET_STORE' })
    expect(chain.models.map((model) => model.id)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5'])
    expect(chain.skipped).toEqual([{ id: 'gemini-3.8-flash', reason: 'missing_provider_key' }])
    expect(ids({ OPENAI_API_KEY: 'o' }, 'writing')).toEqual(['gpt-6.2-sol'])
    expect(ids({}, 'writing')).toEqual([])
  })

  it('lets env override the primary model and replace the fallbacks', () => {
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'claude-sonnet-5-5' }, 'writing')).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5', 'gpt-6.2-sol'])
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_CHECKS: 'gemini-3.8-flash', KATEDRA_MODEL_CHECKS_FALLBACKS: ' claude-haiku-5-5 , ' }, 'checks'))
      .toEqual(['gemini-3.8-flash', 'claude-haiku-5-5'])
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_REVIEW_FALLBACKS: 'gemini-4-hydrogen' }, 'final_review')).toEqual(['gemini-4-carbon', 'gemini-4-hydrogen', 'claude-sonnet-5-5'])
  })

  it('skips an unknown or non-approved model id to the next fallback', () => {
    const chain = resolveModelChain('writing', { ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'claude-sonnet-5', KATEDRA_MODEL_WRITING_FALLBACKS: 'mistral-large,claude-sonnet-5-5,claude-sonnet-5-5' })
    expect(chain.models.map((model) => model.id)).toEqual(['claude-sonnet-5-5'])
    expect(chain.skipped).toEqual([
      { id: 'claude-sonnet-5', reason: 'unknown_model' },
      { id: 'mistral-large', reason: 'unknown_model' },
      { id: 'claude-sonnet-5-5', reason: 'duplicate' },
    ])
  })

  it('keeps the final reviewer on a different provider than the writer', () => {
    // Pisac na Geminiju: Gemini recenzent ide iza OpenAI-ja, kao drugi Gemini model.
    const chain = resolveModelChain('final_review', { ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'gemini-4-carbon' })
    expect(chain.writerProvider).toBe('google')
    expect(chain.writerModel).toBe('gemini-4-carbon')
    expect(chain.models.map((model) => model.id)).toEqual(['gpt-6.2-sol', 'gemini-4-hydrogen'])
    expect(chain.skipped).toContainEqual({ id: 'gemini-4-carbon', reason: 'same_provider_as_writer' })
    // Pisac na OpenAI-ju (nema Anthropic kljuca): Gemini prvi, drugi OpenAI model zadnji.
    expect(ids({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }, 'final_review')).toEqual(['gemini-4-carbon', 'gpt-6.2-astra'])
    // Konfigurirani recenzent istog providera ima prednost pred ugradenom listom; pisac nikad.
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'gpt-6.2-sol', KATEDRA_MODEL_REVIEW: 'gpt-6.2-astra', KATEDRA_MODEL_REVIEW_FALLBACKS: 'gpt-6.2-sol' }, 'final_review')).toEqual(['gpt-6.2-astra'])
  })

  it('falls back to a different Claude model when only the Anthropic key exists (owner decision 2026-12-11)', () => {
    const chain = resolveModelChain('final_review', { ANTHROPIC_API_KEY: 'a' })
    expect(chain.models.map((model) => model.id)).toEqual(['claude-sonnet-5-5'])
    expect(chain.writerModel).toBe('claude-opus-5-5')
    expect(chain.skipped.map((item) => item.id)).not.toContain('claude-sonnet-5-5')
    expect(reviewIndependence(chain, chain.models[0])).toBe('same-provider')
    // Pisac Sonnet -> recenzent Opus; recenzent nikad nije model pisca.
    const sonnetWriter = resolveModelChain('final_review', { ANTHROPIC_API_KEY: 'a', KATEDRA_MODEL_WRITING: 'claude-sonnet-5-5' })
    expect(sonnetWriter.models.map((model) => model.id)).toEqual(['claude-opus-5-5'])
    // Negativna kontrola: bez ijednog kljuca nema ni pisca ni recenzenta.
    expect(ids({}, 'final_review')).toEqual([])
  })

  it('reports review independence only for final_review', () => {
    const chain = resolveModelChain('final_review', ALL_KEYS)
    expect(reviewIndependence(chain, getModelSpec('gemini-4-carbon')!)).toBe('cross-provider')
    expect(reviewIndependence(chain, getModelSpec('claude-sonnet-5-5')!)).toBe('same-provider')
    expect(reviewIndependence(resolveModelChain('writing', ALL_KEYS), getModelSpec('claude-opus-5-5')!)).toBeNull()
  })

  it('hands adapters a trimmed key and treats placeholders as missing', () => {
    expect(providerApiKey('anthropic', { ANTHROPIC_API_KEY: ' sk-test\n' })).toBe('sk-test')
    expect(providerApiKey('openai', { OPENAI_API_KEY: 'REPLACE_IN_DEPLOYMENT_SECRET_STORE' })).toBe('')
    expect(providerApiKey('google', {})).toBe('')
  })

  it('keeps every default chain inside the registry', () => {
    for (const role of Object.keys(ROLE_DEFAULT_CHAINS) as Array<keyof typeof ROLE_DEFAULT_CHAINS>) {
      expect(resolveModelChain(role, ALL_KEYS).skipped).toEqual([])
      expect(ROLE_DEFAULT_CHAINS[role].length).toBeGreaterThan(1)
    }
  })
})

describe('simulated provider "simulacija" (staging, owner decision 2026-12-11)', () => {
  const STAGING = { KATEDRA_AI_SIMULATION: 'true', KATEDRA_ENV: 'staging', NEXT_PUBLIC_SUPABASE_URL: 'https://bnyemcnsphlitjradrst.supabase.co' }

  it('serves the default registry chains without any provider key, marked as simulated', () => {
    for (const role of ['writing', 'checks'] as const) {
      const chain = resolveModelChain(role, STAGING)
      expect(chain.models.map((model) => model.id)).toEqual([...ROLE_DEFAULT_CHAINS[role]])
      expect(chain.simulation).toMatchObject({ mode: 'active' })
    }
    const review = resolveModelChain('final_review', STAGING)
    expect(review.models[0].id).toBe('gemini-4-carbon')
    expect(reviewIndependence(review, review.models[0])).toBe('cross-provider')
    expect(providerApiKey('anthropic', STAGING)).toBe('simulacija-bez-kljuca')
  })

  it('wins over real keys on staging: no request may reach a paid provider', () => {
    expect(resolveModelChain('writing', { ...STAGING, ...ALL_KEYS }).simulation).toMatchObject({ mode: 'active' })
    expect(providerApiKey('anthropic', { ...STAGING, ...ALL_KEYS })).toBe('simulacija-bez-kljuca')
  })

  it('fails closed in production: empty chain and no key even when real keys exist', () => {
    const production = { ...STAGING, ...ALL_KEYS, CONTEXT: 'production' }
    for (const role of ['writing', 'checks', 'final_review'] as const) {
      const chain = resolveModelChain(role, production)
      expect(chain.models).toEqual([])
      expect(chain.simulation).toMatchObject({ mode: 'refused', reason: 'production_context' })
    }
    expect(providerApiKey('anthropic', production)).toBe('')
  })

  it('negative control: without the flag the same keys route to real providers', () => {
    const chain = resolveModelChain('writing', { ...ALL_KEYS, CONTEXT: 'production' })
    expect(chain.models[0].id).toBe('claude-opus-5-5')
    expect(chain.simulation).toBeUndefined()
    expect(providerApiKey('anthropic', ALL_KEYS)).toBe('a')
  })
})
