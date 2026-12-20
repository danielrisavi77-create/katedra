import { createClient } from '@/lib/supabase/server'
import { admitSources, refusalMessage, screeningKey } from '@/lib/server/sources/verdict-token'
import { createAdminClient } from '@/lib/supabase/admin'
import { readProjectLock, validateLockedProjectMutation } from '@/lib/academic-suite/project-lock'
import { lookupActiveProjectPassForProduct } from '@/lib/academic-suite/repositories/entitlements'
import { validateAgentRunContext } from '@/lib/agents/run-context'
import { storeAgentRunContext } from '@/lib/agents/run-context-storage'
import { productTierForWorkType } from '@/lib/product/lifecycle'
import { canEditAgentRunContext } from '@/lib/agents/run-context-policy'
import { loadActiveRunContextSnapshot } from '@/lib/agents/run-context-access'
import { createSupabaseRunPayloadManifestStore } from '@/lib/agents/run-context-loader'
import { classifyAgentRunFlow } from '@/lib/agents/autopilot-flow'
import { privateJson } from '@/lib/observability/private-response.js'
import { logOperationalEvent } from '@/lib/observability/operational-events'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'

const ENABLED = process.env.KATEDRA_AGENT_RUNS_ENABLED === 'true'
const BUCKET = process.env.KATEDRA_TEMP_MATERIALS_BUCKET || 'katedra-temporary-materials'

export async function POST(req, { params }) {
  return withRequestId(await handlePost(req, { params }), getRequestId(req))
}

async function handlePost(req, { params }) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return Response.json({ error: origin.error }, { status: origin.status })
  if (!ENABLED) return Response.json({ error: 'Agenticni run ugovor još nije aktivan u backendu.' }, { status: 503 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Prijavi se.' }, { status: 401 })

  const runId = String((await params).runId || '').trim()
  if (!runId) return Response.json({ error: 'Nedostaje ID runa.' }, { status: 400 })

  const { data: run, error: runError } = await supabase
    .from('agent_runs')
    .select('run_id, project_id, status')
    .eq('run_id', runId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (runError) return Response.json({ error: 'Run nije moguće učitati.' }, { status: 503 })
  if (!run) return Response.json({ error: 'Run nije pronađen.' }, { status: 404 })
  if (!canEditAgentRunContext(run.status)) return Response.json({ error: 'Kontekst se može mijenjati samo tijekom pauzirane intervencije.' }, { status: 409 })
  // Autopilot na serveru ima zamrznut plan i sekcije u kontekstu; zamjena konteksta bi ga tiho
  // pretvorila u drugi tijek. Promjena ide zaustavljanjem i novim pokretanjem iz studija.
  // Nepoznata vrsta runa je zatvoreno: zamjena bi autopilot (provjeren samo za full_generation)
  // pretvorila u obican autonomni run bez provjere mogucnosti autonomous_run.
  const flow = await agentRunFlow(supabase, { runId, projectId: run.project_id, userId: user.id })
  if (flow === 'autopilot') {
    return Response.json({ error: 'Pisanje na serveru ima zaključan plan. Zaustavi ga i pokreni ponovno iz studija.' }, { status: 409 })
  }
  if (flow !== 'regular') return Response.json({ error: 'Vrstu runa trenutno nije moguće provjeriti. Pokušaj ponovno.' }, { status: 503 })

  const lock = await readProjectLock(supabase, { userId: user.id, projectId: run.project_id })
  if (!lock.ok) return Response.json({ error: 'Provjera Passa nije uspjela.' }, { status: 503 })
  if (!lock.lock) return Response.json({ error: 'Aktivan Pass za ovaj projekt je potreban.' }, { status: 402 })
  const productKey = normalizeProductKey(lock.lock.productKey)
  if (!productKey || productTierForWorkType(lock.lock.workType) !== productKey) {
    return Response.json({ error: 'Zaključani projekt ima neispravan proizvodni opseg.' }, { status: 503 })
  }
  const passLookup = await lookupActiveProjectPassForProduct(supabase, { userId: user.id, projectId: run.project_id, productId: `katedra_pass_${productKey}` })
  if (!passLookup.ok) {
    logOperationalEvent({ eventName: 'agent_run_context_pass_lookup_unavailable', userId: user.id, projectId: run.project_id, runId, error: passLookup.error }, 'error')
    return Response.json({ error: 'Status Passa trenutno nije moguće provjeriti.' }, { status: 503 })
  }
  if (!passLookup.active) return Response.json({ error: 'Aktivan Pass za ovaj projekt je potreban.' }, { status: 402 })

  const parsedBody = await readJsonBody(req, JSON_BODY_LIMITS.agentRun)
  if (!parsedBody.ok) return Response.json({ error: parsedBody.error }, { status: parsedBody.status })
  const body = parsedBody.value
  const validatedContext = validateAgentRunContext({ manuscript: body?.manuscript }, run.project_id)
  if (!validatedContext.ok) {
    const status = validatedContext.reason === 'project_mismatch' ? 403 : validatedContext.reason === 'too_large' ? 413 : 400
    return Response.json({ error: validatedContext.error }, { status })
  }
  // Zamjena konteksta ne smije unijeti izvor bez potpisane presude probira za temu (verdict-token.ts), isto kao start runa.
  const admission = admitSources(validatedContext.manuscript, { userId: user.id, projectId: run.project_id }, screeningKey())
  if (!admission.ok && admission.reason === 'unavailable') {
    return Response.json({ error: 'Provjera relevantnosti izvora trenutno nije konfigurirana, pa Katedra ne koristi izvore.', reason: 'source_screening_unavailable' }, { status: 503 })
  }
  if (!admission.ok) {
    return Response.json({ error: refusalMessage(admission.refused), reason: 'source_screening_required', sources: admission.refused.map((item) => ({ id: item.id, code: item.code })) }, { status: 409 })
  }
  const lockValidation = validateLockedProjectMutation(lock.lock, {
    topic: validatedContext.manuscript.title,
    workType: validatedContext.manuscript.workType,
  })
  if (!lockValidation.ok) return Response.json({ error: lockValidation.error }, { status: lockValidation.status })
  const materialIds = body?.materialIds === undefined ? [] : body.materialIds
  if (!Array.isArray(materialIds) || materialIds.length > 100 || materialIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    return Response.json({ error: 'Popis materijala nije valjan.' }, { status: 400 })
  }

  const stored = await storeAgentRunContext(supabase, {
    userId: user.id,
    projectId: run.project_id,
    runId,
    manuscript: validatedContext.manuscript,
    materialIds: [...new Set(materialIds)],
    bucket: BUCKET,
  }, createAdminClient)
  if (!stored.ok) return Response.json({ error: stored.error }, { status: stored.status })

  return privateJson({ runId, manifestId: stored.value.manifestId, expiresAt: stored.value.expiresAt, attachedMaterialIds: [...new Set(materialIds)] })
}

async function agentRunFlow(supabase, scope) {
  return classifyAgentRunFlow({
    readContextAutopilot: async () => {
      const payloadStorage = {
        async download(path) {
          const downloaded = await supabase.storage.from(BUCKET).download(path)
          if (downloaded.error || !downloaded.data) throw new Error('Privatni kontekst nije moguće učitati.')
          return downloaded.data.arrayBuffer()
        },
      }
      const snapshot = await loadActiveRunContextSnapshot(createSupabaseRunPayloadManifestStore(supabase), payloadStorage, { ...scope, bucket: BUCKET })
      return snapshot.autopilot
    },
    readIntakeProvider: async () => {
      const { data, error } = await supabase.from('agent_steps').select('provider')
        .eq('run_id', scope.runId).eq('agent', 'intake').maybeSingle()
      if (error) throw new Error('Koraci runa nisu čitljivi.')
      return typeof data?.provider === 'string' ? data.provider : null
    },
  })
}

function normalizeProductKey(value) {
  if (value === 'seminarski' || value === 'zavrsni' || value === 'diplomski' || value === 'specijalisticki' || value === 'doktorski') return value
  if (value === 'katedra_pass_seminarski' || value === 'katedra_pass_zavrsni' || value === 'katedra_pass_diplomski' || value === 'katedra_pass_specijalisticki' || value === 'katedra_pass_doktorski') return value.replace('katedra_pass_', '')
  return null
}
