import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { readProjectLock, validateLockedProjectMutation } from '@/lib/academic-suite/project-lock'
import { activateAgentRun, cancelAgentRun, cleanupStaleInitializingAgentRun, createAgentRun } from '@/lib/agents/backend-contract'
import { parseAgentRunRequest, validateAgentRunSectionSelection } from '@/lib/agents/run-request'
import { validateAgentRunContext } from '@/lib/agents/run-context'
import { storeAgentRunContext } from '@/lib/agents/run-context-storage'
import { hasSnapshotConsent, recordSnapshotConsent } from '@/lib/agents/snapshot-consent'
import { autopilotRunMode } from '@/lib/product/capabilities'
import { resolveCanonicalProjectPass, resolveProjectCapability } from '@/lib/product/server-capabilities'
import { privateJson } from '@/lib/observability/private-response.js'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { isAgentWebResearchAvailable, isAgenticWorkspaceAvailable, isServerAutopilotAvailable } from '@/lib/deployment/agentic-availability'
import { prepareAutopilotSpec } from '@/lib/agents/autopilot-run'
import { wholePaperAvailable } from '@/lib/server/writing-agent/availability'
import { evaluateAgentGenerationPolicy } from '@/lib/agents/policy-gate'
import { loadProcessFactsFromDisk } from '@/lib/academic-suite/process-facts.server'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { logOperationalEvent } from '@/lib/observability/operational-events'
import { admitSources, refusalMessage, screeningKey } from '@/lib/server/sources/verdict-token'

const ENABLED = process.env.KATEDRA_AGENT_RUNS_ENABLED === 'true'
const BUCKET = process.env.KATEDRA_TEMP_MATERIALS_BUCKET || 'katedra-temporary-materials'

export async function POST(req) {
  return withRequestId(await handlePost(req), getRequestId(req))
}

async function handlePost(req) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return Response.json({ error: origin.error }, { status: origin.status })
  if (!ENABLED) return Response.json({ error: 'Agenticni run ugovor još nije aktivan u backendu.' }, { status: 503 })
  if (!isAgenticWorkspaceAvailable()) return Response.json({ error: 'Agenticni workflow još nije konfiguriran za siguran rad.' }, { status: 503 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Prijavi se.' }, { status: 401 })

  const projectId = new URL(req.url).searchParams.get('projectId')?.trim() || ''
  if (!projectId) return Response.json({ error: 'Nedostaje projekt.' }, { status: 400 })
  const projectResult = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId })
  if ('error' in projectResult) {
    logOperationalEvent({ eventName: 'agent_run_project_lookup_failed', userId: user.id, projectId, error: projectResult.error }, 'error')
    return Response.json({ error: 'Projekt trenutačno nije moguće provjeriti.' }, { status: 503 })
  }
  const project = projectResult.value
  if (!project) return Response.json({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })

  const body = await readJsonBody(req, JSON_BODY_LIMITS.agentRun)
  if (!body.ok) return Response.json({ error: body.error }, { status: body.status })
  const parsed = parseAgentRunRequest(body.value)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status })
  if (parsed.value.sourcePolicy === 'web_research' && !isAgentWebResearchAvailable()) {
    return Response.json({ error: 'Web istraživački workflow još nije dostupan.' }, { status: 503 })
  }
  if (parsed.value.manuscript === undefined) return Response.json({ error: 'Snapshot rukopisa je obavezan za agenticni run.' }, { status: 400 })
  const autopilotRequested = parsed.value.autopilot !== undefined
  if (autopilotRequested && !isServerAutopilotAvailable()) {
    return Response.json({ error: 'Pisanje na serveru još nije uključeno.', reason: 'server_autopilot_unavailable' }, { status: 503 })
  }

  const validatedContext = validateAgentRunContext({ manuscript: parsed.value.manuscript }, project.projectId)
  if (!validatedContext.ok) {
    const status = validatedContext.reason === 'project_mismatch' ? 403 : validatedContext.reason === 'too_large' ? 413 : 400
    return Response.json({ error: validatedContext.error }, { status })
  }
  // Zamrzavanje runa: izvori koje run koristi moraju imati potpisanu presudu probira za ovu temu (verdict-token.ts),
  // isto kao /api/chat; run nikad ne pise iz izvora koji nije provjeren za temu. Prije Passa i bez naplate.
  const admission = admitSources(validatedContext.manuscript, { userId: user.id, projectId: project.projectId }, screeningKey())
  if (!admission.ok && admission.reason === 'unavailable') {
    return Response.json({ error: 'Provjera relevantnosti izvora trenutno nije konfigurirana, pa Katedra ne koristi izvore.', reason: 'source_screening_unavailable' }, { status: 503 })
  }
  if (!admission.ok) {
    return Response.json({ error: refusalMessage(admission.refused), reason: 'source_screening_required', sources: admission.refused.map((item) => ({ id: item.id, code: item.code })) }, { status: 409 })
  }
  const lock = await readProjectLock(supabase, { userId: user.id, projectId: project.projectId })
  if (!lock.ok) return Response.json({ error: 'Provjera zaključavanja projekta nije uspjela.' }, { status: 503 })
  if (!lock.lock) return Response.json({ error: 'Aktivan Pass za ovaj projekt je potreban.' }, { status: 402 })
  const lockValidation = validateLockedProjectMutation(lock.lock, {
    topic: validatedContext.manuscript.title,
    workType: validatedContext.manuscript.workType,
  })
  if (!lockValidation.ok) return Response.json({ error: lockValidation.error }, { status: lockValidation.status })
  const canonicalPass = await resolveCanonicalProjectPass(supabase, {
    userId: user.id,
    projectId: project.projectId,
  })
  if (!canonicalPass.allowed) {
    return Response.json({ error: canonicalPass.code === 'pass_required' ? 'Aktivan Pass za ovaj projekt je potreban.' : 'Canonical status Pasa trenutno nije moguće provjeriti.' }, {
      status: canonicalPass.code === 'pass_required' ? 402 : 503,
    })
  }
  const sectionSelection = validateAgentRunSectionSelection(parsed.value.sectionIds, validatedContext.manuscript)
  if (!sectionSelection.ok) return Response.json({ error: sectionSelection.error }, { status: 400 })
  // Autopilot: sekcije, reviziju plana i redoslijed racuna server iz rukopisa (lib/agents/autopilot-run).
  let autopilotSpec = null
  if (autopilotRequested) {
    const prepared = prepareAutopilotSpec(parsed.value.autopilot.plan, validatedContext.manuscript, { excludeSectionIds: parsed.value.autopilot.excludeSectionIds, evidence: parsed.value.autopilot.evidence, wholePaper: wholePaperAvailable() ? { startedAt: new Date().toISOString() } : null })
    if (!prepared.ok) return Response.json({ error: prepared.error }, { status: prepared.status })
    autopilotSpec = prepared.spec
  }

  // Autopilot pise isti tekst kao studio kroz /api/chat, pa trazi istu mogucnost Passa (full_generation).
  const capability = autopilotRequested ? 'full_generation' : parsed.value.mode === 'autonomous'
    ? 'autonomous_run'
    : parsed.value.sourcePolicy === 'web_research'
      ? 'web_research'
      : parsed.value.sourcePolicy === 'uploaded_plus_suggestions'
        ? 'source_suggestions'
        : 'section_writing'
  const decision = await resolveProjectCapability(supabase, {
    userId: user.id,
    projectId: project.projectId,
    capability,
  })
  if (!decision.allowed) {
    const status = decision.code === 'pass_required' ? 402
      : decision.code === 'project_not_owned' ? 404
        : decision.code === 'unauthenticated' ? 401
          : decision.code === 'capability_unavailable' ? 503 : 403
    return Response.json({ error: decision.code === 'policy_unverified'
      ? 'Institucijska pravila za web istraživanje još nisu verificirana.'
      : 'Ova agenticna mogućnost nije dostupna za ovaj projekt.' }, { status })
  }

  if (autopilotSpec) {
    const policyResponse = await autopilotPolicyResponse({ userId: user.id, projectId: project.projectId, manuscript: validatedContext.manuscript })
    if (policyResponse) return policyResponse
  }

  if (!hasSnapshotConsent(body.value.snapshotConsent)) {
    return Response.json({ error: 'Za ovaj tijek potreban je izričit pristanak na privremenu pohranu sadržaja.' }, { status: 400 })
  }

  const recovered = await cleanupStaleInitializingAgentRun(supabase, {
    userId: user.id,
    projectId: project.projectId,
  })
  if (!recovered.ok) {
    logOperationalEvent({ eventName: 'cleanup_stale_agent_run_failed', userId: user.id, projectId: project.projectId, error: recovered.error }, 'error')
    return Response.json({ error: 'Prethodni agent run trenutno nije moguće sigurno zatvoriti.' }, { status: 503 })
  }

  const created = await createAgentRun(supabase, {
    userId: user.id,
    projectId: project.projectId,
    mode: autopilotRequested ? autopilotRunMode(decision.tier) : parsed.value.mode,
    sourcePolicy: parsed.value.sourcePolicy,
    sectionIds: autopilotSpec ? autopilotSpec.sectionIds : sectionSelection.value,
  })
  if (!created.ok) {
    logOperationalEvent({ eventName: 'create_agent_run_failed', userId: user.id, projectId: project.projectId, error: created.error }, 'error')
    return Response.json({ error: 'Pokretanje agenta trenutno nije dostupno.' }, { status: 503 })
  }

  const consentRecorded = await recordSnapshotConsent(supabase, {
    userId: user.id, projectId: project.projectId, runId: created.runId,
  })
  if (!consentRecorded) {
    await cancelFailedSetupRun(supabase, { userId: user.id, runId: created.runId }, 'Pristanak nije moguće zabilježiti.')
    return Response.json({ error: 'Pristanak nije moguće zabilježiti. Sadržaj nije pohranjen.' }, { status: 503 })
  }

  const context = await storeAgentRunContext(supabase, {
    userId: user.id,
    projectId: project.projectId,
    runId: created.runId,
    manuscript: validatedContext.manuscript,
    materialIds: parsed.value.materialIds ?? [],
    bucket: BUCKET,
    ...(autopilotSpec ? { autopilot: autopilotSpec } : {}),
  }, createAdminClient)
  if (!context.ok) {
    await cancelFailedSetupRun(supabase, { userId: user.id, runId: created.runId }, context.error)
    return Response.json({ error: context.error }, { status: context.status })
  }

  // Context and materials were committed together while the run was initializing.

  const activated = await activateAgentRun(supabase, { userId: user.id, runId: created.runId })
  if (!activated.ok) {
    await cancelFailedSetupRun(supabase, { userId: user.id, runId: created.runId }, activated.error)
    return Response.json({ error: 'Agent run nije moguće aktivirati.' }, { status: 503 })
  }

  const { data: run, error: runError } = await supabase.from('agent_runs')
    .select('run_id, project_id, mode, source_policy, status, created_at, updated_at')
    .eq('run_id', created.runId)
    .eq('user_id', user.id)
    .maybeSingle()
  // Run je aktiviran: autopilot ga studio prati po runId-u, pa neuspjelo citanje stanja ne smije
  // izgledati kao "run nije pokrenut" (studio bi tada pisao i iz preglednika, uz drugu naplatu).
  if ((runError || !run) && autopilotSpec) return privateJson({ runId: created.runId, projectId: project.projectId, run: null, steps: [], autopilot: true })
  if (runError || !run) return Response.json({ error: 'Stanje pokrenutog agenta nije moguće učitati.' }, { status: 503 })
  const { data: steps, error: stepsError } = await supabase.from('agent_steps')
    .select('step_id, agent, verifier, section_id, step_order, attempt, status, provider, usage, last_verification')
    .eq('run_id', created.runId)
    .order('step_order', { ascending: true })
  if (stepsError && autopilotSpec) return privateJson({ runId: created.runId, projectId: project.projectId, run, steps: [], autopilot: true })
  if (stepsError) return Response.json({ error: 'Koraci pokrenutog agenta nisu moguće učitati.' }, { status: 503 })

  return privateJson({ runId: created.runId, projectId: project.projectId, run, steps: steps || [], ...(autopilotSpec ? { autopilot: true } : {}) })
}

// Isto kao /api/chat (korak 6): fakultet i mentorova potvrda iz spremljenog retka projekta, nikad iz
// tijela zahtjeva. Blokada vraca isti 403 oblik pa studio nudi isti dijalog mentorove potvrde;
// kvar citanja je 503, nikad tiho dopustenje. Worker isto provjerava prije svakog koraka.
async function autopilotPolicyResponse({ userId, projectId, manuscript }) {
  let admin
  try {
    admin = createAdminClient()
  } catch {
    return Response.json({ error: 'Pravila fakulteta za ovaj projekt trenutno nije moguće provjeriti.' }, { status: 503 })
  }
  const evaluation = await evaluateAgentGenerationPolicy({
    loadFacts: loadProcessFactsFromDisk,
    loadProjectRow: async () => {
      const { data, error } = await admin.from('katedra_projects').select('unit_id, gen')
        .eq('user_id', userId).eq('project_id', projectId).maybeSingle()
      if (error) throw new Error('Pravila projekta nije moguće učitati.')
      return data
    },
    fallbackUnitId: manuscript.meta?.unitId || '',
  })
  if (evaluation.state === 'allowed') return null
  if (evaluation.state === 'unavailable' || !evaluation.resolved || !evaluation.decision) {
    return Response.json({ error: 'Pravila fakulteta za ovaj projekt trenutno nije moguće provjeriti.' }, { status: 503 })
  }
  return Response.json({
    error: evaluation.decision.mentorUnlockable
      ? 'Tvoj fakultet ima pravilo o korištenju AI-ja za tekst rada. Ako ti je mentor dopustio korištenje AI-ja, potvrdi to i Katedra će pisati.'
      : 'Pravila tvog fakulteta ne dopuštaju ovu AI radnju. Katedra ti umjesto toga može pomoći pitanjima i strukturom.',
    reason: 'ACADEMIC_POLICY_BLOCK',
    capability: 'generate_large_sections',
    stance: evaluation.resolved.stance,
    sourceFactId: evaluation.resolved.sourceFactId ?? null,
    mentorUnlockable: evaluation.decision.mentorUnlockable,
  }, { status: 403 })
}

export async function GET(req) {
  return withRequestId(await handleGet(req), getRequestId(req))
}

async function handleGet(req) {
  if (!ENABLED) return Response.json({ error: 'Agenticni run ugovor još nije aktivan u backendu.' }, { status: 503 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Prijavi se.' }, { status: 401 })
  const projectId = new URL(req.url).searchParams.get('projectId')?.trim() || ''
  if (!projectId) return Response.json({ error: 'Nedostaje projekt.' }, { status: 400 })
  const projectResult = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId })
  if ('error' in projectResult) {
    logOperationalEvent({ eventName: 'agent_run_list_project_lookup_failed', userId: user.id, projectId, error: projectResult.error }, 'error')
    return Response.json({ error: 'Projekt trenutačno nije moguće provjeriti.' }, { status: 503 })
  }
  const project = projectResult.value
  if (!project) return Response.json({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })
  const { data, error } = await supabase
    .from('agent_runs')
    .select('run_id, project_id, mode, source_policy, status, created_at, updated_at')
    .eq('user_id', user.id)
    .eq('project_id', project.projectId)
    .order('created_at', { ascending: false })
  if (error) return Response.json({ error: 'Učitavanje agent runova nije uspjelo.' }, { status: 503 })
  return privateJson({ runs: data || [] })
}

async function cancelFailedSetupRun(db, input, reason) {
  const cancelled = await cancelAgentRun(db, input)
  if (!cancelled.ok) {
    logOperationalEvent({ eventName: 'cancel_agent_run_failed_after_setup', userId: input.userId, runId: input.runId, reason, error: cancelled.error }, 'error')
  }
}
