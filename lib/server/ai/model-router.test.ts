import { describe, expect, it } from 'vitest'

import { AGENT_IDS } from '../../agents/contracts'
import { WRITING_TASK_KINDS } from '../../manuscript/ai-task-contract'
import { AGENT_ROLE, resolveModelChain, ROLE_DEFAULT_CHAINS, roleForTask, TASK_ROLE } from './model-router'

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
    expect(ids(ALL_KEYS, 'final_review')).toEqual(['gemini-4-carbon', 'gpt-6.2-sol'])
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
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_REVIEW_FALLBACKS: 'gemini-4-hydrogen' }, 'final_review')).toEqual(['gemini-4-carbon', 'gemini-4-hydrogen'])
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
    // Pisac na Geminiju: Gemini recenzent se preskace, ostaje OpenAI.
    const chain = resolveModelChain('final_review', { ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'gemini-4-carbon' })
    expect(chain.writerProvider).toBe('google')
    expect(chain.models.map((model) => model.id)).toEqual(['gpt-6.2-sol'])
    expect(chain.skipped).toContainEqual({ id: 'gemini-4-carbon', reason: 'same_provider_as_writer' })
    // Pisac na OpenAI-ju (nema Anthropic kljuca): ostaje samo Gemini.
    expect(ids({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }, 'final_review')).toEqual(['gemini-4-carbon'])
    // Nijedan nezavisni recenzent: prazno (ruta odbija), nikad pisac sam sebi.
    expect(ids({ ...ALL_KEYS, KATEDRA_MODEL_WRITING: 'gpt-6.2-sol', KATEDRA_MODEL_REVIEW: 'gpt-6.2-astra', KATEDRA_MODEL_REVIEW_FALLBACKS: 'gpt-6.2-sol' }, 'final_review')).toEqual([])
  })

  it('keeps every default chain inside the registry', () => {
    for (const role of Object.keys(ROLE_DEFAULT_CHAINS) as Array<keyof typeof ROLE_DEFAULT_CHAINS>) {
      expect(resolveModelChain(role, ALL_KEYS).skipped).toEqual([])
      expect(ROLE_DEFAULT_CHAINS[role].length).toBeGreaterThan(1)
    }
  })
})
