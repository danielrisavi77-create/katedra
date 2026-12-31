import { timingSafeEqual } from 'node:crypto'

import { createAdminClient } from '@/lib/supabase/admin'
import { createAnthropicAgentProvider } from '@/lib/agents/anthropic-provider'
import { createModelAgentProvider } from '@/lib/agents/model-agent-provider'
import { AGENT_ROLE, aiSimulationFor, providerApiKey, resolveModelChain } from '@/lib/server/ai/model-router'
import { createGatewayAgentProvider } from '@/lib/agents/provider-gateway'
import { createProviderRouter } from '@/lib/agents/provider-router'
import { createProviderBackedExecutor } from '@/lib/agents/provider-worker'
import { packProfileHint } from '@/lib/agents/pack-profile.server'
import { evaluateAgentGenerationPolicy } from '@/lib/agents/policy-gate'
import { createAutopilotExecutor, readAutopilotSpec, verifyAutopilotResult } from '@/lib/agents/autopilot-run'
import { resolveEngineProfile } from '@/lib/server/writing-engine'
import { wholePaperEnabled, wholePaperModel } from '@/lib/server/writing-agent/availability'
import { createSourceReader } from '@/lib/server/writing-agent/read-source'
import { loadProcessFactsFromDisk } from '@/lib/academic-suite/process-facts.server'
import { runAgentWorkerLoop } from '@/lib/agents/worker-loop'
import { createSupabaseRunPayloadManifestStore, loadRunMaterialContexts } from '@/lib/agents/run-context-loader'
import { loadActiveRunContextSnapshot } from '@/lib/agents/run-context-access'
import { AGENT_IDS } from '@/lib/agents/contracts'
import { resolveAgentWorkerConfiguration } from '@/lib/agents/worker-config'
import { createGateBackedVerifier, resolveGateVerifierConfig, GATE_PHASE_FOR_AGENT } from '@/lib/agents/gate-verifier'
import { buildPlanReview, isPlanApprovalCurrent, PlanApprovalRequiredError } from '@/lib/agents/plan-approval'
import { selectVerifiedAgentArtifacts } from '@/lib/agents/artifact-chain'
import { verifyAgentResult } from '@/lib/agents/verifier'
import { createIndependentCitationVerifier } from '@/lib/agents/source-verification'
import { createGatewayPassageVerifier, executeBilledPassageVerification } from '@/lib/agents/passage-verification'
import { loadAgentRunResults, storeAgentStepResult } from '@/lib/agents/run-result-storage'
import { isAgentVerifierProviderAvailable } from '@/lib/deployment/agentic-availability'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { logAiEvent, safeErrorCode } from '@/lib/observability/ai-events'

export const runtime = 'nodejs'

const ENABLED = process.env.KATEDRA_AGENT_RUNS_ENABLED === 'true'
const BUCKET = process.env.KATEDRA_TEMP_MATERIALS_BUCKET || 'katedra-temporary-materials'
const WORKER_TOKEN = process.env.KATEDRA_AGENT_WORKER_TOKEN || ''

export async function POST(req) {
  const requestId = getRequestId(req)
  try {
    return withRequestId(await handlePost(req, requestId), requestId)
  } catch (error) {
    console.error(JSON.stringify({
      eventName: 'agent_worker_execution_failed',
      requestId,
      error: error instanceof Error ? error.name : 'unknown',
    }))
    return withRequestId(privateJson({ error: 'Agent worker trenutno nije mogao obraditi korak.' }, { status: 503 }), requestId)
  }
}

async function handlePost(req, requestId) {
  if (!ENABLED) return privateJson({ error: 'Agenticni worker još nije aktivan u backendu.' }, { status: 503 })
  if (process.env.KATEDRA_PROJECT_LOCKS_ENABLED !== 'true') {
    return privateJson({ error: 'Agenticni worker nije aktivan bez server-side project lock ugovora.' }, { status: 503 })
  }
  if (!isAuthorized(req.headers.get('x-katedra-agent-worker-token'), WORKER_TOKEN)) {
    return privateJson({ error: 'Neovlašteni worker.' }, { status: 401 })
  }
  // Simulacija AI-ja (lib/server/ai/simulation.ts): odbijena znaci 503 bez ijednog poziva providera;
  // aktivna znaci da staging radi bez AI kljuceva, a odgovore daje simulirani provider.
  const simulation = aiSimulationFor(process.env)
  if (simulation.mode === 'refused') return privateJson({ error: simulation.message, code: 'ai_simulation_refused' }, { status: 503 })
  const simulated = simulation.mode === 'active'
  if (!simulated && !process.env.ANTHROPIC_API_KEY) return privateJson({ error: 'AI provider nije konfiguriran.' }, { status: 503 })
  const workerConfig = resolveAgentWorkerConfiguration(process.env)
  if (!workerConfig.ok) {
    console.error('agent worker safety configuration unavailable', {
      missing: workerConfig.missing,
      invalid: workerConfig.invalid,
    })
    return privateJson({ error: 'Agent worker još nije konfiguriran za sigurnu naplatu.' }, { status: 503 })
  }

  const parsed = await readJsonBody(req, JSON_BODY_LIMITS.worker)
  if (!parsed.ok) return privateJson({ error: parsed.error }, { status: parsed.status })
  const body = parsed.value
  const runId = typeof body?.runId === 'string' ? body.runId.trim() : ''
  if (!runId || runId.length > 200) return privateJson({ error: 'Nedostaje run.' }, { status: 400 })

  let db
  try {
    db = createAdminClient()
  } catch (error) {
    logAiEvent({ eventName: 'agent_worker_admin_client_unavailable', requestId, userId: 'unknown', projectId: 'unknown', runId, errorCode: safeErrorCode(error), outcome: 'failed' }, 'error')
    return privateJson({ error: 'Agent worker storage trenutno nije konfiguriran.' }, { status: 503 })
  }
  const { data: run, error: runError } = await db.from('agent_runs')
    .select('run_id, user_id, project_id, mode, source_policy, status')
    .eq('run_id', runId)
    .maybeSingle()
  if (runError) return privateJson({ error: 'Run nije moguće učitati.' }, { status: 503 })
  if (!run) return privateJson({ error: 'Run nije pronađen.' }, { status: 404 })
  if (['completed', 'blocked', 'failed', 'cancelled'].includes(run.status)) return privateJson({ status: run.status, stepsProcessed: 0 })

  if (run.status === 'initializing') return privateJson({ status: run.status, stepsProcessed: 0 }, { status: 409 })
  if (run.status === 'paused') return privateJson({ status: run.status, stepsProcessed: 0 })
  if (!['pending', 'running'].includes(run.status)) return privateJson({ status: run.status, stepsProcessed: 0 }, { status: 409 })

  // Model po ulozi agenta bira isti router kao /api/chat (prvi upotrebljivi model lanca; bez
  // failovera unutar koraka jer je model dio identiteta naplate koraka). KATEDRA_AGENT_MODEL
  // ostaje obvezni release gate workera, ali vise ne bira model.
  const roleProviders = {}
  for (const role of ['writing', 'checks', 'final_review']) {
    const spec = resolveModelChain(role, process.env).models[0]
    if (!spec) continue
    const id = role === 'writing' && spec.provider === 'anthropic' ? 'anthropic' : `${spec.provider}-${role}`
    const apiKey = providerApiKey(spec.provider, process.env)
    const enableVision = process.env.KATEDRA_ANTHROPIC_VISION_ENABLED === 'true'
    roleProviders[role] = spec.provider === 'anthropic'
      ? createAnthropicAgentProvider({ id, apiKey, model: spec.id, timeoutMs: 150_000, enableVision })
      : createModelAgentProvider({ id, model: spec, apiKey, timeoutMs: 150_000 })
  }
  // Recenzent nikad ne pada tiho na pisca: final_review lanac vec nosi drugi model istog providera
  // kad drugi provider nema kljuc (odluka vlasnika 2026-12-11), pa prazan znaci da nema recenzenta.
  if (!roleProviders.writing || !roleProviders.final_review) return privateJson({ error: 'AI provider nije konfiguriran.' }, { status: 503 })
  const providers = [...new Set(Object.values(roleProviders))]
  const assignments = Object.fromEntries(AGENT_IDS.map((agent) => [agent, (roleProviders[AGENT_ROLE[agent]] || roleProviders.writing).id]))
  // Skenovi u intakeu traze vision, a odobren je samo Anthropic vision put. Kad checks model nije
  // Anthropic (npr. KATEDRA_MODEL_CHECKS=gemini-3.8-flash), intake ide na prvi Anthropic model iz
  // lanca checks, pa writing, umjesto da korak padne na ProviderCapabilityError.
  const visionEnabled = process.env.KATEDRA_ANTHROPIC_VISION_ENABLED === 'true'
  const intakeProvider = providers.find((provider) => provider.id === assignments.intake)
  if (visionEnabled && !intakeProvider?.capabilities?.includes('vision')) {
    const visionSpec = [...resolveModelChain('checks', process.env).models, ...resolveModelChain('writing', process.env).models]
      .find((spec) => spec.provider === 'anthropic')
    if (visionSpec) {
      const visionProvider = createAnthropicAgentProvider({
        id: 'anthropic-vision', apiKey: providerApiKey('anthropic', process.env), model: visionSpec.id, timeoutMs: 150_000, enableVision: true,
      })
      providers.push(visionProvider)
      assignments.intake = visionProvider.id
    }
  }
  // U simulaciji se vanjski gatewayi (istrazivanje, neovisni verifikator) ne zovu: to bi bili pravi
  // placeni pozivi izvan simuliranog providera.
  const verifierAvailable = !simulated && isAgentVerifierProviderAvailable(process.env)
  if (!simulated && run.source_policy === 'web_research' && isResearchGatewayConfigured(process.env)) {
    const researchProvider = createGatewayAgentProvider({
      id: 'configured-research-gateway',
      endpoint: process.env.KATEDRA_RESEARCH_PROVIDER_URL,
      apiKey: process.env.KATEDRA_RESEARCH_PROVIDER_KEY,
      model: process.env.KATEDRA_RESEARCH_PROVIDER_MODEL,
      capabilities: ['text', 'web_research'],
      timeoutMs: 150_000,
    })
    providers.push(researchProvider)
    assignments.sources = researchProvider.id
  }
  if (verifierAvailable) {
    const verifierProvider = createGatewayAgentProvider({
      id: 'configured-verifier-gateway',
      endpoint: process.env.KATEDRA_VERIFIER_PROVIDER_URL,
      apiKey: process.env.KATEDRA_VERIFIER_PROVIDER_KEY,
      model: process.env.KATEDRA_VERIFIER_PROVIDER_MODEL,
      capabilities: ['text'],
      timeoutMs: 150_000,
    })
    providers.push(verifierProvider)
    assignments.citation = verifierProvider.id
    assignments.review = verifierProvider.id
  }
  const router = createProviderRouter({
    providers,
    assignments,
  })
  const citationVerifier = createIndependentCitationVerifier()
  const passageVerifier = verifierAvailable
    ? createGatewayPassageVerifier({
      endpoint: process.env.KATEDRA_VERIFIER_PROVIDER_URL,
      apiKey: process.env.KATEDRA_VERIFIER_PROVIDER_KEY,
      model: process.env.KATEDRA_VERIFIER_PROVIDER_MODEL,
      timeoutMs: 30_000,
    })
    : undefined
  const storage = db.storage.from(BUCKET)
  const payloadStorage = {
    async download(path) {
      const downloaded = await storage.download(path)
      if (downloaded.error || !downloaded.data) throw new Error('Privatni agent payload nije moguće učitati.')
      return downloaded.data.arrayBuffer()
    },
  }
  const manifestStore = createSupabaseRunPayloadManifestStore(db)
  // Isto kao /api/chat: fakultet i mentorova potvrda dolaze iz spremljenog
  // retka projekta; svaki kvar ostaje blokirano (lib/agents/policy-gate).
  const policyGateInput = (manuscript) => ({
    loadFacts: loadProcessFactsFromDisk,
    loadProjectRow: async () => {
      const { data, error } = await db.from('katedra_projects')
        .select('unit_id, gen')
        .eq('user_id', run.user_id)
        .eq('project_id', run.project_id)
        .maybeSingle()
      if (error) throw new Error('Pravila projekta nije moguće učitati.')
      return data
    },
    fallbackUnitId: manuscript.meta?.unitId || '',
  })
  const executorOptions = {
    projectId: run.project_id,
    runId,
    sourcePolicy: run.source_policy,
    loadProfileHint: (manuscript) => packProfileHint(manuscript.meta?.profileId),
    // Puna evaluacija: blokada koraka pisanja nosi pravilo da studio otvori mentorov dijalog.
    loadGenerationPolicy: (manuscript) => evaluateAgentGenerationPolicy(policyGateInput(manuscript)),
    runMode: run.mode,
    loadMaterials: () => loadRunMaterialContexts(manifestStore, payloadStorage, { runId, projectId: run.project_id, userId: run.user_id, bucket: BUCKET }),
    loadResults: () => loadAgentRunResults(manifestStore, payloadStorage, { runId, projectId: run.project_id, userId: run.user_id, bucket: BUCKET }),
    verifyCitations: citationVerifier.verify,
    verifyPassages: passageVerifier
      ? ({ projectId, runId: currentRunId, claims, citations, requestId: passageRequestId, agent, attempt, execution }) => executeBilledPassageVerification(db, {
        verifier: passageVerifier,
        provider: 'configured-verifier-gateway',
        model: process.env.KATEDRA_VERIFIER_PROVIDER_MODEL,
        userId: run.user_id,
        projectId,
        runId: currentRunId,
        requestId: passageRequestId,
        agent,
        attempt,
        execution,
        claims,
        citations,
      })
      : undefined,
    router,
    billing: { db, userId: run.user_id, model: workerConfig.model },
  }
  const storeResult = ({ step, result, verification }) => storeAgentStepResult(db, {
    userId: run.user_id,
    projectId: run.project_id,
    runId,
    step,
    result,
    verification,
    bucket: BUCKET,
  }).then((stored) => {
    if (!stored.ok) throw new Error(stored.error)
    return { manifestId: stored.value.manifestId }
  })
  const gateConfig = resolveGateVerifierConfig(process.env)
  const loadGateContext = async ({ step }) => {
    const { manuscript, planApproval, contextRevision, autopilot } = await loadActiveRunContextSnapshot(manifestStore, payloadStorage, {
      runId, projectId: run.project_id, userId: run.user_id, bucket: BUCKET,
    })
    // The current attempt is not a dependency; its partially uploaded result is
    // completed by recovery below. Prior artifacts retain strict read checks.
    const results = await loadAgentRunResults(manifestStore, payloadStorage, { runId, projectId: run.project_id, userId: run.user_id, bucket: BUCKET, excludeStepId: step.id })
    const artifacts = selectVerifiedAgentArtifacts(results, { order: step.order, projectId: run.project_id, runId })
    return { manuscript, artifacts, planApproval, results, contextRevision, autopilot }
  }
  const gateVerify = createGateBackedVerifier({
    config: gateConfig, runId, userId: run.user_id,
    baseVerify: (agentResult) => verifyAgentResult(agentResult, { requireIndependentSourceVerification: true, requireIndependentPassageVerification: true }),
    loadContext: loadGateContext,
    loadProfileHint: (manuscript) => packProfileHint(manuscript.meta?.profileId),
    onGateResult: (summary) => logAiEvent({
      eventName: 'agent_gate_verified', requestId: getRequestId(req), runId,
      userId: run.user_id, projectId: run.project_id, gate: summary,
    }),
  })
  // Autopilot na serveru (lib/agents/autopilot-run): run cija zamrznuta verzija konteksta nosi spec
  // autopilota pise upute iz stroja za pisanje. Plan je student potvrdio pokretanjem; worker samo
  // provjerava da je plan iz konteksta onaj s kojim je run pokrenut (revizija plana).
  let autopilotExecutor = null
  const wholePaperWriter = wholePaperModel()
  const executeWithApproval = async (step) => {
    const { manuscript, artifacts, planApproval, results, contextRevision, autopilot } = await loadGateContext({ step })
    const spec = readAutopilotSpec(autopilot, manuscript)
    if (spec) {
      // Ciljana revizija: raniji pokusaji ovog koraka (spremljeni rezultati); tekuci pokusaj se ne cita.
      const previousAttempts = step.attempt > 1
        ? await loadAgentRunResults(manifestStore, payloadStorage, { runId, projectId: run.project_id, userId: run.user_id, bucket: BUCKET, stepAttempts: { stepId: step.id, before: step.attempt } })
        : []
      // Zastavica je i prekidac: kad je vlasnik iskljuci, runovi koji vec teku ne pokrecu novi poziv
      // providera i ne naplacuju; korak se zakljucuje kao blokiran, a studio nudi pisanje iz
      // preglednika. Prekidac se provjerava tek nakon kanonskog claima izvodenja (u izvrsitelju), pa
      // se odgovor koji je ovaj pokusaj vec platio isporucuje umjesto da se odbaci.
      autopilotExecutor = createAutopilotExecutor({
        projectId: run.project_id, runId, userId: run.user_id, contextRevision, manuscript, spec, results,
        providerForRole: (role) => roleProviders[role] || (role === 'checks' ? roleProviders.writing : undefined),
        loadEngineProfile: (current) => resolveEngineProfile({ profileId: current.meta?.profileId, unitId: current.meta?.unitId }),
        // Puna evaluacija: blokada nosi pravilo i verziju izjave da studio otvori mentorov dijalog.
        loadGenerationPolicy: () => evaluateAgentGenerationPolicy(policyGateInput(manuscript)),
        billing: { db },
        serverWritingEnabled: () => process.env.KATEDRA_SERVER_AUTOPILOT === 'true',
        previousAttempts,
        // Model se rješava i kad je zastavica isključena: plaćeni odsječci tada se predaju, a novi se ne pokreću.
        wholePaper: wholePaperWriter ? { ...wholePaperWriter, read: createSourceReader(), enabled: () => wholePaperEnabled() } : null,
      })
      return autopilotExecutor.execute(step)
    }
    if (GATE_PHASE_FOR_AGENT[step.agent] !== 'plan') {
      const review = buildPlanReview(manuscript, artifacts)
      if (!review.ready || !isPlanApprovalCurrent(planApproval, {
        userId: run.user_id, projectId: run.project_id, runId, planRevision: review.planRevision,
      })) throw new PlanApprovalRequiredError()
    }
    // Bind every start to this same approved/plan snapshot. The canonical start
    // rejects a context replacement between this read and the provider call.
    return createProviderBackedExecutor({
      ...executorOptions,
      contextRevision,
      loadContext: async () => manuscript,
      loadResults: async () => results,
    })(step)
  }
  const result = await runAgentWorkerLoop(
    { db, workerId: process.env.KATEDRA_AGENT_WORKER_ID || 'katedra-web-worker', runId, storeResult },
    {
      execute: executeWithApproval,
      verify: (agentResult, context) => autopilotExecutor ? verifyAutopilotResult(agentResult, context) : gateVerify(agentResult, context),
      allowUnbilledVerified: (step, agentResult) => Boolean(autopilotExecutor?.allowUnbilledVerified(step, agentResult)),
    },
    { maxSteps: 1 },
  )
  if (result.error) return privateJson({ error: 'Agent worker trenutno nije mogao obraditi korak.' }, { status: 503 })
  return privateJson({ runId, ...result })
}

function isAuthorized(actual, expected) {
  if (!actual || !expected) return false
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function isResearchGatewayConfigured(env) {
  if (env.KATEDRA_RESEARCH_POLICY_APPROVED !== 'true') return false
  if (!isHttpsUrl(env.KATEDRA_RESEARCH_PROVIDER_URL)) return false
  return isConfigured(env.KATEDRA_RESEARCH_PROVIDER_KEY) && isConfigured(env.KATEDRA_RESEARCH_PROVIDER_MODEL)
}

function isConfigured(value) {
  return typeof value === 'string' && Boolean(value.trim()) && !value.trim().startsWith('REPLACE_')
}

function isHttpsUrl(value) {
  try {
    return new URL(String(value)).protocol === 'https:'
  } catch {
    return false
  }
}
