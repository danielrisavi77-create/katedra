import { buildAiEnv, resolveAiSimulation } from '../server/ai/simulation'
import { isBillingRpcContractEnabled } from '../ai/billing-rpc-contract.mjs'

type RuntimeEnvironment = Record<string, unknown>

/**
 * Staging sa simuliranim AI-jem (lib/server/ai/simulation.ts) nema AI kljuceva ni neovisnog
 * verifikatora: tada ANTHROPIC_API_KEY i verifikator gateway nisu uvjet dostupnosti. Agentni tijek
 * izvan autopilota u simulaciji staje na provjeri odlomaka (verifikator se ne simulira), zatvoreno.
 */
function aiSimulationMode(env: RuntimeEnvironment): 'off' | 'active' | 'refused' {
  const text: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(env)) if (typeof value === 'string') text[key] = value
  return resolveAiSimulation(text, buildAiEnv()).mode
}

function isAiSimulationActive(env: RuntimeEnvironment): boolean {
  return aiSimulationMode(env) === 'active'
}

const REQUIRED_TRUE_FLAGS = [
  'KATEDRA_AGENT_RUNS_ENABLED',
  'KATEDRA_PROJECT_LOCKS_ENABLED',
  'KATEDRA_MATERIALS_ENABLED',
] as const

const REQUIRED_CONFIG = [
  'KATEDRA_AGENT_MODEL',
  'KATEDRA_BILLING_RPC_CONTRACT',
  'KATEDRA_RATE_LIMIT_STORE',
  'KATEDRA_WORKER_APP_URL',
  'KATEDRA_AGENT_WORKER_TOKEN',
  'KATEDRA_AGENT_WORKER_CRON_SECRET',
  'ANTHROPIC_API_KEY',
] as const

/**
 * The browser-facing availability bit must mean that the complete workflow
 * can actually start. Feature flags alone are not enough: otherwise the UI
 * offers autonomous work while the worker, billing contract, or private
 * material path is still missing and the first click only produces a 503.
 */
export function isAgenticWorkspaceAvailable(env: RuntimeEnvironment = process.env): boolean {
  if (REQUIRED_TRUE_FLAGS.some((key) => env[key] !== 'true')) return false
  if (!isBillingRpcContractEnabled(env)) return false
  if (env.KATEDRA_RATE_LIMIT_STORE !== 'supabase') return false
  if (env.KATEDRA_MATERIAL_DELETE_RPC_CONTRACT !== 'v1') return false
  const simulation = aiSimulationMode(env)
  // Zatrazena a odbijena simulacija: agent worker odgovara 503 na svaki korak, pa run ne smije ni
  // nastati (inace ostaje aktivan run sa spremljenim snapshotom koji nikad ne napreduje).
  if (simulation === 'refused') return false
  const simulated = simulation === 'active'
  if (REQUIRED_CONFIG.some((key) => !(simulated && key === 'ANTHROPIC_API_KEY') && !isConfigured(env[key]))) return false

  try {
    if (new URL(String(env.KATEDRA_WORKER_APP_URL)).protocol !== 'https:') return false
  } catch {
    return false
  }

  // The worker now fails closed unless every claim passage has been assessed
  // by the separately configured verifier. Do not advertise a run that can
  // only reach a blocked checkpoint in production.
  if (simulated) return true
  return isApprovedGatewayConfigured(env, {
    approvalKey: 'KATEDRA_VERIFIER_POLICY_APPROVED',
    urlKey: 'KATEDRA_VERIFIER_PROVIDER_URL',
    keyKey: 'KATEDRA_VERIFIER_PROVIDER_KEY',
    modelKey: 'KATEDRA_VERIFIER_PROVIDER_MODEL',
  })
}

/**
 * Web research is advertised only when the server-side gateway, model and
 * explicit policy approval are all configured. The browser never receives the
 * gateway key or routing details.
 */
export function isAgentWebResearchAvailable(env: RuntimeEnvironment = process.env): boolean {
  return isApprovedGatewayAvailable(env, {
    approvalKey: 'KATEDRA_RESEARCH_POLICY_APPROVED',
    urlKey: 'KATEDRA_RESEARCH_PROVIDER_URL',
    keyKey: 'KATEDRA_RESEARCH_PROVIDER_KEY',
    modelKey: 'KATEDRA_RESEARCH_PROVIDER_MODEL',
  })
}

/**
 * The independent verifier adapter is required for an active agentic run, but
 * remains separately exposed so the worker can decide its routing explicitly.
 */
export function isAgentVerifierProviderAvailable(env: RuntimeEnvironment = process.env): boolean {
  return isAgenticWorkspaceAvailable(env) && isApprovedGatewayConfigured(env, {
    approvalKey: 'KATEDRA_VERIFIER_POLICY_APPROVED',
    urlKey: 'KATEDRA_VERIFIER_PROVIDER_URL',
    keyKey: 'KATEDRA_VERIFIER_PROVIDER_KEY',
    modelKey: 'KATEDRA_VERIFIER_PROVIDER_MODEL',
  })
}

function isApprovedGatewayAvailable(
  env: RuntimeEnvironment,
  config: { approvalKey: string, urlKey: string, keyKey: string, modelKey: string },
): boolean {
  if (!isAgenticWorkspaceAvailable(env)) return false
  // Simulacija ne zove vanjske gatewaye (agent worker), pa ih ni ne nudi.
  if (isAiSimulationActive(env)) return false
  return isApprovedGatewayConfigured(env, config)
}

function isApprovedGatewayConfigured(
  env: RuntimeEnvironment,
  config: { approvalKey: string, urlKey: string, keyKey: string, modelKey: string },
): boolean {
  if (env[config.approvalKey] !== 'true') return false
  if (!isConfigured(env[config.keyKey]) || !isConfigured(env[config.modelKey])) return false
  try {
    return new URL(String(env[config.urlKey])).protocol === 'https:'
  } catch {
    return false
  }
}

function isConfigured(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !value.trim().startsWith('REPLACE_')
}

/**
 * Autopilot na serveru (val 8) ide tamno: bez izricitog KATEDRA_SERVER_AUTOPILOT=true studio
 * pise iz preglednika kao i dosad. Zastavica sama nije dovoljna; treba i cijeli agentni tijek
 * (worker, naplata, lock, privremena pohrana) jer autopilot koristi istu infrastrukturu.
 */
export function isServerAutopilotAvailable(env: RuntimeEnvironment = process.env): boolean {
  return env.KATEDRA_SERVER_AUTOPILOT === 'true' && isAgenticWorkspaceAvailable(env)
}
