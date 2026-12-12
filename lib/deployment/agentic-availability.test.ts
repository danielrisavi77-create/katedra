import { describe, expect, it } from 'vitest'

import {
  isAgenticWorkspaceAvailable,
  isAgentVerifierProviderAvailable,
  isAgentWebResearchAvailable,
  isServerAutopilotAvailable,
} from './agentic-availability'

const completeEnvironment = {
  KATEDRA_AGENT_RUNS_ENABLED: 'true',
  KATEDRA_PROJECT_LOCKS_ENABLED: 'true',
  KATEDRA_MATERIALS_ENABLED: 'true',
  KATEDRA_MATERIAL_DELETE_RPC_CONTRACT: 'v1',
  KATEDRA_AGENT_MODEL: 'claude-sonnet-4-5',
  KATEDRA_BILLING_RPC_CONTRACT: 'v2',
  KATEDRA_RATE_LIMIT_STORE: 'supabase',
  KATEDRA_WORKER_APP_URL: 'https://worker.example.test',
  KATEDRA_AGENT_WORKER_TOKEN: 'worker-token',
  KATEDRA_AGENT_WORKER_CRON_SECRET: 'cron-secret',
  ANTHROPIC_API_KEY: 'sk-test',
  KATEDRA_VERIFIER_POLICY_APPROVED: 'true',
  KATEDRA_VERIFIER_PROVIDER_URL: 'https://verifier.example.test/run',
  KATEDRA_VERIFIER_PROVIDER_KEY: 'gateway-secret',
  KATEDRA_VERIFIER_PROVIDER_MODEL: 'verifier-model',
}

describe('agentic workspace availability', () => {
  it('requires the complete server-side workflow, not only feature flags', () => {
    expect(isAgenticWorkspaceAvailable(completeEnvironment)).toBe(true)
    expect(isAgenticWorkspaceAvailable({ ...completeEnvironment, KATEDRA_WORKER_APP_URL: 'http://localhost:3000' })).toBe(false)
    expect(isAgenticWorkspaceAvailable({ ...completeEnvironment, KATEDRA_AGENT_WORKER_TOKEN: '' })).toBe(false)
    expect(isAgenticWorkspaceAvailable({ ...completeEnvironment, KATEDRA_MATERIALS_ENABLED: 'false' })).toBe(false)
  })

  it('does not advertise the workspace before canonical material deletion is ready', () => {
    expect(isAgenticWorkspaceAvailable({
      ...completeEnvironment,
      KATEDRA_MATERIAL_DELETE_RPC_CONTRACT: '',
    })).toBe(false)
    expect(isAgenticWorkspaceAvailable({
      ...completeEnvironment,
      KATEDRA_MATERIAL_DELETE_RPC_CONTRACT: 'legacy',
    })).toBe(false)
  })

  it('keeps web research unavailable until its policy and provider adapters exist', () => {
    expect(isAgentWebResearchAvailable(completeEnvironment)).toBe(false)
  })

  it('advertises web research only for an approved HTTPS gateway', () => {
    const configured = {
      ...completeEnvironment,
      KATEDRA_RESEARCH_POLICY_APPROVED: 'true',
      KATEDRA_RESEARCH_PROVIDER_URL: 'https://research.example.test/run',
      KATEDRA_RESEARCH_PROVIDER_KEY: 'gateway-secret',
      KATEDRA_RESEARCH_PROVIDER_MODEL: 'research-model',
    }
    expect(isAgentWebResearchAvailable(configured)).toBe(true)
    expect(isAgentWebResearchAvailable({ ...configured, KATEDRA_RESEARCH_PROVIDER_URL: 'http://localhost:4000' })).toBe(false)
    expect(isAgentWebResearchAvailable({ ...configured, KATEDRA_RESEARCH_POLICY_APPROVED: 'false' })).toBe(false)
  })

  it('keeps the independent verifier provider fail-closed until separately approved', () => {
    expect(isAgentVerifierProviderAvailable(completeEnvironment)).toBe(true)

    const configured = {
      ...completeEnvironment,
      KATEDRA_VERIFIER_POLICY_APPROVED: 'false',
    }

    expect(isAgenticWorkspaceAvailable(configured)).toBe(false)
    expect(isAgentVerifierProviderAvailable(configured)).toBe(false)
    expect(isAgentVerifierProviderAvailable({ ...completeEnvironment, KATEDRA_VERIFIER_POLICY_APPROVED: 'false' })).toBe(false)
    expect(isAgentVerifierProviderAvailable({ ...configured, KATEDRA_VERIFIER_PROVIDER_URL: 'http://localhost:4000' })).toBe(false)
    expect(isAgentVerifierProviderAvailable({ ...completeEnvironment, KATEDRA_VERIFIER_PROVIDER_KEY: 'REPLACE_IN_DEPLOYMENT_SECRET_STORE' })).toBe(false)
  })
})

describe('server autopilot availability', () => {
  it('stays dark unless the explicit flag and the complete agentic workflow are both present', async () => {
    const { isServerAutopilotAvailable } = await import('./agentic-availability')
    expect(isServerAutopilotAvailable({ ...completeEnvironment, KATEDRA_SERVER_AUTOPILOT: 'true' })).toBe(true)
    expect(isServerAutopilotAvailable(completeEnvironment)).toBe(false)
    expect(isServerAutopilotAvailable({ ...completeEnvironment, KATEDRA_SERVER_AUTOPILOT: '1' })).toBe(false)
    expect(isServerAutopilotAvailable({ KATEDRA_SERVER_AUTOPILOT: 'true' })).toBe(false)
  })
})

describe('agentic availability with the simulated AI provider (staging)', () => {
  const RESEARCH = {
    KATEDRA_RESEARCH_POLICY_APPROVED: 'true',
    KATEDRA_RESEARCH_PROVIDER_URL: 'https://research.example.test/run',
    KATEDRA_RESEARCH_PROVIDER_KEY: 'research-secret',
    KATEDRA_RESEARCH_PROVIDER_MODEL: 'research-model',
  }
  const withoutAiKeys = {
    ...completeEnvironment,
    ANTHROPIC_API_KEY: '',
    KATEDRA_VERIFIER_POLICY_APPROVED: '',
    KATEDRA_VERIFIER_PROVIDER_URL: '',
    KATEDRA_VERIFIER_PROVIDER_KEY: '',
    KATEDRA_VERIFIER_PROVIDER_MODEL: '',
  }
  const staging = { KATEDRA_AI_SIMULATION: 'true', KATEDRA_ENV: 'staging', NEXT_PUBLIC_SUPABASE_URL: 'https://bnyemcnsphlitjradrst.supabase.co' }

  it('is available on staging without AI keys or verifier gateway, and never offers web research', () => {
    expect(isAgenticWorkspaceAvailable({ ...withoutAiKeys, ...staging })).toBe(true)
    expect(isServerAutopilotAvailable({ ...withoutAiKeys, ...staging, KATEDRA_SERVER_AUTOPILOT: 'true' })).toBe(true)
    expect(isAgentWebResearchAvailable({ ...completeEnvironment, ...RESEARCH, ...staging })).toBe(false)
  })

  it('negative controls: without simulation, or with simulation refused in production, AI keys stay required', () => {
    expect(isAgenticWorkspaceAvailable(withoutAiKeys)).toBe(false)
    expect(isAgenticWorkspaceAvailable({ ...withoutAiKeys, ...staging, CONTEXT: 'production' })).toBe(false)
    expect(isAgentWebResearchAvailable({ ...completeEnvironment, ...RESEARCH })).toBe(true)
  })

  it('refused simulation closes the workflow even with every real key, so no run is created that the worker refuses', () => {
    expect(isAgenticWorkspaceAvailable(completeEnvironment)).toBe(true)
    for (const refused of [{ ...staging, CONTEXT: 'production' }, { KATEDRA_AI_SIMULATION: 'true' }, { ...staging, KATEDRA_AI_SIMULATION: 'yes' }]) {
      expect(isAgenticWorkspaceAvailable({ ...completeEnvironment, ...refused })).toBe(false)
      expect(isServerAutopilotAvailable({ ...completeEnvironment, ...refused, KATEDRA_SERVER_AUTOPILOT: 'true' })).toBe(false)
    }
  })
})
