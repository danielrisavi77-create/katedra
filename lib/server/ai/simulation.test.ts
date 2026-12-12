import { describe, expect, it } from 'vitest'

import { DEFAULT_SIMULATION_LATENCY_MS, PRODUCTION_SUPABASE_REF, resolveAiSimulation } from './simulation'

const STAGING = {
  KATEDRA_AI_SIMULATION: 'true',
  KATEDRA_ENV: 'staging',
  CONTEXT: 'branch-deploy',
  NEXT_PUBLIC_SUPABASE_URL: 'https://bnyemcnsphlitjradrst.supabase.co',
}

describe('resolveAiSimulation', () => {
  it('is off unless explicitly requested', () => {
    expect(resolveAiSimulation({})).toEqual({ mode: 'off' })
    expect(resolveAiSimulation({ ...STAGING, KATEDRA_AI_SIMULATION: 'false' })).toEqual({ mode: 'off' })
    expect(resolveAiSimulation({ ...STAGING, KATEDRA_AI_SIMULATION: '' })).toEqual({ mode: 'off' })
  })

  it('activates only on staging with a non-production Supabase project', () => {
    expect(resolveAiSimulation(STAGING)).toEqual({ mode: 'active', latencyMs: DEFAULT_SIMULATION_LATENCY_MS })
    // Lokalni Supabase je dopusten (dev bez Netlifyja), uz izricit KATEDRA_ENV=staging.
    expect(resolveAiSimulation({ KATEDRA_AI_SIMULATION: 'true', KATEDRA_ENV: 'staging', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }).mode).toBe('active')
  })

  it('reads build-time values when the runtime has none (Netlify functions do not see netlify.toml)', () => {
    expect(resolveAiSimulation({}, { simulation: 'true', env: 'staging', context: 'branch-deploy', supabaseUrl: STAGING.NEXT_PUBLIC_SUPABASE_URL }).mode).toBe('active')
  })

  it('clamps the configured latency', () => {
    expect(resolveAiSimulation({ ...STAGING, KATEDRA_AI_SIMULATION_LATENCY_MS: '0' })).toEqual({ mode: 'active', latencyMs: 0 })
    expect(resolveAiSimulation({ ...STAGING, KATEDRA_AI_SIMULATION_LATENCY_MS: '999999' })).toEqual({ mode: 'active', latencyMs: 2_000 })
    expect(resolveAiSimulation({ ...STAGING, KATEDRA_AI_SIMULATION_LATENCY_MS: 'brzo' })).toEqual({ mode: 'active', latencyMs: DEFAULT_SIMULATION_LATENCY_MS })
  })

  it.each([
    ['runtime production context', { ...STAGING, CONTEXT: 'production' }, {}, 'production_context'],
    ['build production context', STAGING, { context: 'production' }, 'production_context'],
    ['baked production context in runtime env', { ...STAGING, KATEDRA_BUILD_CONTEXT: 'production' }, {}, 'production_context'],
    ['missing KATEDRA_ENV', { ...STAGING, KATEDRA_ENV: undefined }, {}, 'not_staging_env'],
    ['KATEDRA_ENV=production', { ...STAGING, KATEDRA_ENV: 'production' }, {}, 'not_staging_env'],
    ['runtime and build disagree on KATEDRA_ENV', STAGING, { env: 'production' }, 'not_staging_env'],
    ['production Supabase URL', { ...STAGING, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co` }, {}, 'production_supabase'],
    ['production Supabase URL baked in the build', STAGING, { supabaseUrl: `https://${PRODUCTION_SUPABASE_REF}.supabase.co` }, 'production_supabase'],
    ['missing Supabase URL', { ...STAGING, NEXT_PUBLIC_SUPABASE_URL: undefined }, {}, 'missing_supabase_url'],
    ['an unrecognised Supabase URL next to a valid one (custom production domain)', { ...STAGING, SUPABASE_URL: 'https://baza.katedra.hr' }, {}, 'missing_supabase_url'],
    ['an unrecognised Supabase URL baked in the build', STAGING, { supabaseUrl: 'https://baza.katedra.hr' }, 'missing_supabase_url'],
    ['unexpected flag value', { ...STAGING, KATEDRA_AI_SIMULATION: 'yes' }, {}, 'invalid_flag'],
    ['runtime off but build on', { ...STAGING, KATEDRA_AI_SIMULATION: 'false' }, { simulation: 'true' }, 'invalid_flag'],
  ])('refuses (fail closed) on %s', (_name, env, build, reason) => {
    const mode = resolveAiSimulation(env as Record<string, string | undefined>, build)
    expect(mode).toMatchObject({ mode: 'refused', reason })
    if (mode.mode === 'refused') expect(mode.message).toMatch(/AI je isključen/)
  })
})
