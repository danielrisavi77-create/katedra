// @ts-check
import { resolveAiSimulation } from '../server/ai/simulation-policy.mjs'
import { isBillingRpcContractEnabled } from '../ai/billing-rpc-contract.mjs'

export const REQUIRED_AGENTIC_STAGING_ENV = [
  'KATEDRA_WORKER_APP_URL',
  'KATEDRA_AGENT_WORKER_TOKEN',
  'KATEDRA_AGENT_WORKER_CRON_SECRET',
  'KATEDRA_AGENT_MODEL',
  'KATEDRA_AGENT_RUNS_ENABLED',
  'KATEDRA_PROJECT_LOCKS_ENABLED',
  'KATEDRA_MATERIALS_ENABLED',
  'KATEDRA_MATERIAL_DELETE_RPC_CONTRACT',
  'ANTHROPIC_API_KEY',
  'KATEDRA_BILLING_RPC_CONTRACT',
  'KATEDRA_RATE_LIMIT_STORE',
  'KATEDRA_VERIFIER_PROVIDER_URL',
  'KATEDRA_VERIFIER_PROVIDER_KEY',
  'KATEDRA_VERIFIER_PROVIDER_MODEL',
  'KATEDRA_VERIFIER_POLICY_APPROVED',
]

/** @param {unknown} value @returns {value is string} */
function isConfigured(value) {
  return typeof value === 'string' && Boolean(value.trim()) && !value.trim().startsWith('REPLACE_')
}

/**
 * AI kljuc i neovisni verifikator (placeni gateway). U simulaciji ih agent worker ne zove
 * (lib/deployment/agentic-availability.ts ih tada ne trazi), pa ih ni preflight ne trazi.
 */
const AI_PROVIDER_ENV = new Set([
  'ANTHROPIC_API_KEY',
  'KATEDRA_VERIFIER_PROVIDER_URL',
  'KATEDRA_VERIFIER_PROVIDER_KEY',
  'KATEDRA_VERIFIER_PROVIDER_MODEL',
  'KATEDRA_VERIFIER_POLICY_APPROVED',
])

/** @param {Record<string, unknown>} env */
export function evaluateAgenticStagingEnvironment(env = process.env) {
  // Simulacija vrijedi samo pod istim uvjetima kao u aplikaciji (lib/server/ai/simulation-policy.mjs).
  const aiSimulation = resolveAiSimulation(env).mode
  const missing = REQUIRED_AGENTIC_STAGING_ENV
    .filter((key) => !(aiSimulation === 'active' && AI_PROVIDER_ENV.has(key)))
    .filter((key) => !isConfigured(env[key]))
  /** @type {string[]} */
  const invalid = []
  if (aiSimulation === 'refused') invalid.push('KATEDRA_AI_SIMULATION')

  if (isConfigured(env.KATEDRA_MATERIAL_DELETE_RPC_CONTRACT) && env.KATEDRA_MATERIAL_DELETE_RPC_CONTRACT !== 'v1') {
    invalid.push('KATEDRA_MATERIAL_DELETE_RPC_CONTRACT')
  }
  if (isConfigured(env.KATEDRA_MATERIALS_ENABLED) && env.KATEDRA_MATERIALS_ENABLED !== 'true') {
    invalid.push('KATEDRA_MATERIALS_ENABLED')
  }

  if (isConfigured(env.KATEDRA_WORKER_APP_URL)) {
    try {
      if (new URL(env.KATEDRA_WORKER_APP_URL).protocol !== 'https:') invalid.push('KATEDRA_WORKER_APP_URL')
    } catch {
      invalid.push('KATEDRA_WORKER_APP_URL')
    }
  }
  if (isConfigured(env.KATEDRA_AGENT_RUNS_ENABLED) && env.KATEDRA_AGENT_RUNS_ENABLED !== 'true') {
    invalid.push('KATEDRA_AGENT_RUNS_ENABLED')
  }
  if (isConfigured(env.KATEDRA_PROJECT_LOCKS_ENABLED) && env.KATEDRA_PROJECT_LOCKS_ENABLED !== 'true') {
    invalid.push('KATEDRA_PROJECT_LOCKS_ENABLED')
  }
  if (isConfigured(env.KATEDRA_BILLING_RPC_CONTRACT) && !isBillingRpcContractEnabled(env)) {
    invalid.push('KATEDRA_BILLING_RPC_CONTRACT')
  }
  if (isConfigured(env.KATEDRA_RATE_LIMIT_STORE) && env.KATEDRA_RATE_LIMIT_STORE !== 'supabase') {
    invalid.push('KATEDRA_RATE_LIMIT_STORE')
  }
  if (isConfigured(env.KATEDRA_VERIFIER_POLICY_APPROVED) && env.KATEDRA_VERIFIER_POLICY_APPROVED !== 'true') {
    invalid.push('KATEDRA_VERIFIER_POLICY_APPROVED')
  }
  if (isConfigured(env.KATEDRA_VERIFIER_PROVIDER_URL)) {
    try {
      if (new URL(env.KATEDRA_VERIFIER_PROVIDER_URL).protocol !== 'https:') invalid.push('KATEDRA_VERIFIER_PROVIDER_URL')
    } catch {
      invalid.push('KATEDRA_VERIFIER_PROVIDER_URL')
    }
  }

  return {
    ok: missing.length === 0 && invalid.length === 0,
    missing: [...new Set(missing)],
    invalid: [...new Set(invalid)],
  }
}
