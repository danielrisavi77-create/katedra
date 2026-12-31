// ============================================================
// KATEDRA — streaming proxy prema Anthropic API-ju
// Ključ živi SAMO ovdje (env). Klijent šalje postojeću Supabase
// sesiju (cookie) — ista app, isti origin.
//
// Audit 4: primarni gate je Project Pass ENTITLEMENT (postoji li aktivan
// academic-pass/academic-pass-plus za ovaj projekt), ne wallet balance.
// Wallet ostaje SEKUNDARNI interni spend-guard/hard cap — i jedini gate za
// korisnike bez Passa (mali free-tier starter budžet, v. app/api/webhook i
// Faza 4 plana). Tok: auth → entitlement/wallet provjera → izbor modela po ulozi
// zadatka (lib/server/ai/model-router; klijent nikad ne bira model) → stream uz failover
// samo prije prvog bajta → naplata stvarne potrošnje po cijeni iz registra, ograničena
// današnjom naplatom input + 5×output (lib/ai/cost-policy).
// ============================================================
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { MIN_BALANCE } from '@/lib/limits'
import { ensureFreeStarterGrant } from '@/lib/katedra-free-starter'
import { applyMentorAcknowledgement, resolveCapability } from '@/lib/academic-suite/process-facts'
import { loadProcessFactsFromDisk } from '@/lib/academic-suite/process-facts.server'
import { lookupActiveProjectPass } from '@/lib/academic-suite/repositories/entitlements'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { buildBillingConsumeParams, buildBillingPendingParams, resolveBillingOutcome } from '@/lib/ai/billing-contract'
import { authorizeProjectAiRequest } from '@/lib/ai/project-access'
import { isAdminOverrideUser } from '@/lib/auth/admin-access'
import { isDistributedRateLimitConfigured, releaseRateLimitReservation, reserveDistributedRequest, reserveUserRequest } from '@/lib/ai/rate-limit'
import { budgetHeaders, reservationDenialResponse } from '@/lib/ai/reservation-denial'
import { hasPassBudgetContract, isBillingRpcContractEnabled } from '@/lib/ai/billing-rpc-contract.mjs'
import { AI_COST_LIMITS, chargeUnitsForUsage, estimateChatCharge, maxAffordableOutputTokens, validateCostCeiling } from '@/lib/ai/cost-policy'
import { providerApiKey, effortForTask, resolveModelChain, reviewIndependence, roleForTask } from '@/lib/server/ai/model-router'
import { encodeStopFrame, encodeTextDeltaFrame, encodeTruncatedFrame, openModelStream } from '@/lib/server/ai/providers'
import { SIMULATION_HEADER } from '@/lib/server/ai/simulation'
import { countChatAttachmentChars, countChatInputChars, validateChatRequest } from '@/lib/chat/validation'
import { MENTOR_PHOTO_TASK, mentorPhotoReservationChars, withMentorPhoto } from '@/lib/server/writing-engine/mentor-photo'
import { getRequestId, withRequestId } from '../../../lib/observability/request-id.js'
import { logAiEvent, safeErrorCode } from '@/lib/observability/ai-events'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { ACADEMIC_POLICY_GUARD, KATEDRA_SYSTEM_BOUNDARY, MAX_SYSTEM_PROMPT_CHARS } from '@/lib/server/writing-engine/system-boundary'
import { admitSources, encodeVerdictFrame, overrideStatement, refusalMessage, screeningKey, signScreenAnswer } from '@/lib/server/sources/verdict-token'
import { topicNormal } from '@/lib/manuscript/source-verdict'
import { signWebAnswer } from '@/lib/server/sources/source-link'
import { enqueueWeb } from '@/lib/server/sources/shared-library'
import { createWebSearchCollector, estimateWebSearchCharge, webSearchAnswer, webSearchCharge, webSearchTool, WEB_SEARCH_TASK } from '@/lib/server/sources/web-search'
import { buildTaskMessages, capabilityForTask, researchKindFor, minSourcesFor, chainOutputCeiling, isWritingTaskBody, parseWritingTaskRequest, resolveEngineProfile, taskOutputTokens, withThinkingReserve, WritingTaskInputError } from '@/lib/server/writing-engine'

// Zadana granica izlaza (slobodna pitanja i zadaci osim nacrta poglavlja). Nacrt poglavlja dobiva
// granicu po opsegu dijela (taskOutputTokens), nikad manju od ove ni vecu od izlaza modela lanca.
const MAX_TOKENS = 8192
// Provider naplaćuje i system, a granica ulaza (AI_COST_LIMITS.maxInputChars) broji sve što model dobije. Provjera 413,
// procjena za rezervaciju i granica izlaza po walletu zato porukama dodaju najdulji system koji ruta šalje (granica
// proizvoda i čuvar politike); stvarni system odlučuje se tek nakon rezervacije i nikad nije dulji.
const RESERVATION_SYSTEM_CHARS = MAX_SYSTEM_PROMPT_CHARS
const MIN_OUTPUT_TOKENS = 128
// Plan zavrsnog rada traje oko 90 s (izmjereno 92 s), pa stara granica od 90 s prekida gotov plan. Isto kao agent worker.
const UPSTREAM_TIMEOUT_MS = 150_000
// Težina izlaza u današnjoj (gornjoj) naplati: interna jedinica = ulazni token naslijeđenog
// zadanog modela, izlaz = 5 jedinica; paketi (app/api/checkout) kalibrirani su na tu jedinicu.
const OUTPUT_WEIGHT = 5

const POLICY_GATED_CHAT_CAPABILITIES = new Set([
  'paraphrase_for_submission',
  'generate_submission_text',
  'generate_large_sections',
])

export async function POST(req) {
  // The incoming ID is useful for tracing, but it is client-controlled and
  // must never become the idempotency key for a billable AI attempt.
  const traceRequestId = getRequestId(req)
  const billingRequestId = crypto.randomUUID()
  return withRequestId(await handlePOST(req, { traceRequestId, billingRequestId }), traceRequestId)
}

async function handlePOST(req, requestContext = {}) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return json(origin.status, { error: origin.error })
  const requestId = requestContext.traceRequestId || crypto.randomUUID()
  const billingRequestId = requestContext.billingRequestId || crypto.randomUUID()
  // ---------- 1. AUTH ----------
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json(401, { error: 'Prijavi se za korištenje Katedre.' })
  const userId = user.id
  const adminOverride = isAdminOverrideUser(user) && process.env.NODE_ENV !== 'production'
  // The allowlisted local admin account is intentionally free during local
  // development, where the canonical Lekta billing RPC is not available yet.
  // Production must still use the real settlement contract below.
  const localAdminBillingBypass = adminOverride && process.env.NODE_ENV !== 'production'

  const parsedBody = await readJsonBody(req, JSON_BODY_LIMITS.chat)
  if (!parsedBody.ok) return json(parsedBody.status, { error: parsedBody.error })

  if (process.env.NODE_ENV === 'production' && process.env.KATEDRA_PROJECT_LOCKS_ENABLED !== 'true') {
    console.error(JSON.stringify({ eventName: 'project_lock_enforcement_unavailable', userId }))
    return json(503, { error: 'AI usluga još nije konfigurirana za siguran projektni pristup.' })
  }

  // ---------- 2. INPUT ----------
  // Dva oblika tijela:
  // - zadatak `{ projectId, task: { kind, ... }, context: { ... } }`: upute modelu sastavlja
  //   server (lib/server/writing-engine), a capability se izvodi iz vrste zadatka;
  // - NASLIJEĐENO (deprecated) `{ messages, capability }`: samo za slobodna pitanja bez doktrine.
  //   Mogućnosti koje pišu tekst za predaju tim putem se odbijaju (reason: task_required).
  const body = parsedBody.value
  const taskShaped = isWritingTaskBody(body)
  let taskRequest = null
  if (taskShaped) {
    const parsedTask = parseWritingTaskRequest(body)
    if (!parsedTask.ok) return json(parsedTask.status, { error: parsedTask.error })
    taskRequest = parsedTask.value
  } else {
    const validation = validateChatRequest(body)
    if (!validation.ok) return json(validation.status, { error: validation.error })
  }
  let messages = taskRequest ? null : body.messages
  // body.model se namjerno ignorira: model bira server po ulozi zadatka (odluka vlasnika 2026-12-11).
  const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : ''
  if (!projectId) return json(400, { error: 'Nedostaje projekt.' })

  let db
  try {
    db = createAdminClient()
  } catch (error) {
    console.error(JSON.stringify({
      eventName: 'chat_admin_client_unavailable',
      requestId,
      userId,
      projectId,
      errorCode: safeErrorCode(error),
    }))
    return json(503, { error: 'AI pristup trenutno nije konfiguriran za siguran rad.' })
  }

  const projectResult = await resolveOwnedProjectResult(db, { userId, projectId, ...(taskRequest ? { withUnit: true } : {}) })
  if ('error' in projectResult) {
    logAiEvent({ eventName: 'chat_project_lookup_failed', requestId, userId, projectId, errorCode: safeErrorCode(projectResult.error), outcome: 'failed' }, 'error')
    return json(503, { error: 'Projekt trenutačno nije moguće provjeriti.' })
  }
  const project = projectResult.value
  if (!project) return json(404, { error: 'Projekt nije pronađen za ovaj račun.' })

  // ---------- 1b. IZVORI: samo potpisano relevantni (odluka vlasnika 2026-12-12, lib/server/sources/verdict-token) ----------
  // Prije rezervacije i bez naplate. Probir (source_screen) traži ključ potpisa i temu jednaku naslovu rada; svaki drugi
  // zadatak (osim prijedloga pojmova, web pretrage izvora i čitanja primjedbi sa slike, koji izvore rada ne koriste) odbija rukopis s izvorom bez valjane
  // presude: 0 % nerelevantnih izvora.
  let screeningSigningKey = null
  let sourceOverrides = []
  if (taskRequest) {
    const kind = taskRequest.task.kind
    screeningSigningKey = screeningKey()
    if (kind === 'source_screen') {
      if (!screeningSigningKey) return json(503, { error: 'Provjera relevantnosti izvora trenutno nije konfigurirana.', reason: 'source_screening_unavailable' })
      const titleTopic = topicNormal(taskRequest.manuscript.title)
      if (titleTopic.length < 3 || topicNormal(taskRequest.sourceScreen?.topic ?? '') !== titleTopic) {
        return json(400, { error: 'Relevantnost izvora provjerava se za naslov rada. Upiši naslov rada pa pokušaj ponovno.', reason: 'source_screening_topic' })
      }
    } else if (kind !== 'source_concepts' && kind !== 'source_web_search' && kind !== MENTOR_PHOTO_TASK) {
      const admission = admitSources(taskRequest.manuscript, { userId, projectId: project.projectId }, screeningSigningKey)
      if (!admission.ok && admission.reason === 'unavailable') {
        return json(503, { error: 'Provjera relevantnosti izvora trenutno nije konfigurirana, pa Katedra ne koristi izvore.', reason: 'source_screening_unavailable' })
      }
      if (!admission.ok) {
        logAiEvent({ eventName: 'source_screening_refused', requestId, userId, projectId: project.projectId, reason: admission.refused.map((item) => item.code).join(',').slice(0, 120), outcome: 'failed' })
        return json(409, {
          error: refusalMessage(admission.refused),
          reason: 'source_screening_required',
          sources: admission.refused.map((item) => ({ id: item.id, code: item.code })),
        })
      }
      sourceOverrides = admission.overrides
    }
  }
  // Za zadatak se capability iz tijela ignorira: server ga izvodi iz vrste zadatka.
  const capability = taskRequest
    ? capabilityForTask(taskRequest.task.kind)
    : typeof body?.capability === 'string' ? body.capability.trim() : ''
  if (!taskRequest && POLICY_GATED_CHAT_CAPABILITIES.has(capability)) {
    return json(400, { error: 'Pisanje teksta rada ide kroz zadatak. Osvježi stranicu i pokušaj ponovno.', reason: 'task_required' })
  }
  const paidCapability = projectCapabilityForChat(capability)
  if (process.env.KATEDRA_PROJECT_LOCKS_ENABLED === 'true' && !paidCapability) {
    return json(400, { error: 'Nedostaje ili nije podržana AI mogućnost.' })
  }
  if (process.env.KATEDRA_PROJECT_LOCKS_ENABLED === 'true' && paidCapability) {
    const { resolveProjectCapability } = await import('@/lib/product/server-capabilities')
    const decision = await resolveProjectCapability(supabase, { userId, projectId: project?.projectId || projectId, capability: paidCapability })
    if (!decision.allowed) {
      const status = decision.code === 'pass_required' ? 402 : decision.code === 'policy_unverified' ? 403 : decision.code === 'project_not_owned' ? 404 : 503
      return json(status, { error: decision.code === 'policy_unverified' ? 'Institucijska pravila za ovu AI mogućnost još nisu verificirana.' : 'Ova AI mogućnost nije otključana za ovaj projekt.', reason: decision.code })
    }
  }
  let engineContext = null
  if (taskRequest) {
    let resolved
    try {
      resolved = await resolveEngineProfile({
        profileId: taskRequest.manuscript.meta.profileId,
        unitId: taskRequest.manuscript.meta.unitId,
      })
    } catch {
      // Prolazni pad paketa profila (RP11): ne pisi upute bez profila fakulteta; prije rezervacije, bez naplate.
      return json(503, { error: 'Profil fakulteta trenutno nije moguće učitati. Pokušaj ponovno za trenutak.' })
    }
    const { profile, overlay } = resolved
    try {
      engineContext = { ...taskRequest, profile, overlay, projectUnitId: project.unitId || null }
      messages = buildTaskMessages(taskRequest.task, engineContext)
      if (taskRequest.photo) messages = withMentorPhoto(messages, taskRequest.photo)
    } catch (taskError) {
      // Vlastite hrvatske poruke stroja (npr. nema poglavlja za sažetak), nikad tekst iznimke treće strane.
      if (taskError instanceof WritingTaskInputError) return json(400, { error: taskError.message, ...(taskError.reason ? { reason: taskError.reason } : {}) })
      throw taskError
    }
    const built = validateChatRequest({ messages })
    if (!built.ok) return json(built.status, { error: built.error })
  }
  const useDistributedRateLimit = isDistributedRateLimitConfigured()
  if (process.env.NODE_ENV === 'production' && !useDistributedRateLimit) {
    console.error(JSON.stringify({ eventName: 'rate_limit_store_unavailable', userId }))
    return json(503, { error: 'AI usluga još nije konfigurirana za sigurno ograničavanje zahtjeva.' })
  }

  const inputChars = countChatInputChars(messages)
  // Slika se naplaćuje po dimenzijama, ne po duljini base64 zapisa.
  const attachmentChars = taskRequest?.photo ? mentorPhotoReservationChars(taskRequest.photo) : countChatAttachmentChars(messages)
  // Sve što model dobije kao tekst: poruke i najdulji system (granica ulaza, rezervacija, granica izlaza po walletu).
  const billedInputChars = inputChars + RESERVATION_SYSTEM_CHARS
  const inputPolicy = validateCostCeiling({
    balance: Number.MAX_SAFE_INTEGER,
    minimumBalance: 0,
    estimatedCharge: 1,
    dailyUsed: 0,
    dailyCeiling: Number.MAX_SAFE_INTEGER,
    activeStreams: 0,
    inputChars: billedInputChars,
    attachmentChars,
  })
  if (!inputPolicy.ok) return json(inputPolicy.status, { error: 'Zahtjev je prevelik.', reason: inputPolicy.reason })

  // ---------- 3. MODEL (server-side, po ulozi zadatka) ----------
  // Naslijeđeni oblik bez vrste zadatka ide u ulogu 'checks'. Lanac sadrži samo poznate modele
  // čiji provider ima ključ; procjene ispod vrijede za najskuplji model lanca (failover).
  const modelRole = roleForTask(taskRequest?.task.kind)
  const modelChain = resolveModelChain(modelRole, process.env)
  // Simulacija AI-ja zatrazena izvan stagingu (lib/server/ai/simulation.ts): jasan 503, bez
  // rezervacije i bez ijednog poziva providera, ni pravog.
  if (modelChain.simulation?.mode === 'refused') {
    logAiEvent({
      eventName: 'ai_simulation_refused', requestId, userId, projectId: project.projectId || projectId,
      reason: modelChain.simulation.reason, outcome: 'failed',
    }, 'error')
    return json(503, { error: modelChain.simulation.message, code: 'ai_simulation_refused' })
  }
  // Web pretraga modelom (source_web_search): samo prvi Anthropic model lanca uloge checks (alat web_search postoji samo
  // ondje; bez prelaska na skuplji model jer rezervacija pretraga i tokena vrijedi za najskuplji model lanca).
  const webSearch = taskRequest?.task.kind === WEB_SEARCH_TASK
  const servingModels = webSearch ? modelChain.models.filter((spec) => spec.provider === 'anthropic').slice(0, 1) : modelChain.models
  if (webSearch && modelChain.models.length && !servingModels.length) {
    logAiEvent({ eventName: 'ai_model_chain_unavailable', requestId, userId, projectId: project.projectId || projectId, reason: 'web_search_requires_anthropic', outcome: 'failed' }, 'error')
    return json(503, { error: 'Web pretraga izvora trenutno nije dostupna.' })
  }
  if (!modelChain.models.length) {
    logAiEvent({
      eventName: 'ai_model_chain_unavailable', requestId, userId, projectId: project.projectId || projectId,
      reason: modelChain.skipped.map((item) => `${item.id}:${item.reason}`).join(',').slice(0, 120), outcome: 'failed',
    }, 'error')
    return json(503, { error: 'AI usluga trenutno nije konfigurirana za ovu vrstu zadatka.' })
  }
  const chainModelIds = servingModels.map((spec) => spec.id)
  // Jedna granica izlaza za rezervaciju, granicu po walletu i max_tokens prema provideru: naplata po
  // stvarnom izlazu zato nikad ne prelazi rezervaciju. Lanac moze prijeci na drugi model, pa vrijedi
  // najmanji provjereni izlaz u lancu.
  const outputCap = taskRequest && engineContext
    ? taskOutputTokens(taskRequest.task, engineContext, { base: MAX_TOKENS, ceiling: chainOutputCeiling(servingModels), inputChars: billedInputChars + attachmentChars })
    : withThinkingReserve(MAX_TOKENS, { ceiling: chainOutputCeiling(servingModels), inputChars: billedInputChars + attachmentChars })
  // Cijena vrijedi za trenutak zahtjeva: rezervacija, granica izlaza i naplata koriste isti dan
  // (npr. Gemini promjena cijene u ponoc UTC ne smije podici naplatu iznad rezervacije).
  const pricedAt = new Date()

  // Reserve the full permitted output before wallet/starter side effects.
  // The later wallet limit can only reduce provider output. Reserving a
  // smaller baseline would understate the atomic cross-instance daily cap
  // and the pending-reconciliation estimate when usage is unavailable.
  // Web pretraga: rezervacija pokriva tokene svih koraka modela (rezultati pretraga ostaju u kontekstu) i naknadu za
  // svaku dopustenu pretragu (max_uses); naplata stvarne potrosnje nikad je ne prelazi (webSearchCharge).
  const reservationEstimatedCharge = webSearch
    ? estimateWebSearchCharge({ inputChars: billedInputChars, model: chainModelIds, maxOutputTokens: outputCap, at: pricedAt })
    : estimateChatCharge({
      inputChars: billedInputChars,
      model: chainModelIds,
      attachmentChars,
      maxOutputTokens: outputCap,
      outputWeight: OUTPUT_WEIGHT,
      at: pricedAt,
    })
  const billingContractEnabled = isBillingRpcContractEnabled()
  if (process.env.NODE_ENV === 'production' && !billingContractEnabled) {
    return json(503, { error: 'Naplate AI usluga još nije konfigurirana za siguran rad.' })
  }
  // v3 (Lekta 0219): rezervacija tereti proracun placenog Passa projekta, ne dnevni strop korisnika.
  const reservation = useDistributedRateLimit
    ? await reserveDistributedRequest(db, {
      userId,
      requestId: billingRequestId,
      estimatedCharge: reservationEstimatedCharge,
      projectId: project.projectId || null,
      passBudget: hasPassBudgetContract(),
    })
    : reserveUserRequest(userId)
  if (!reservation.allowed) {
    const denial = reservationDenialResponse(reservation)
    return json(denial.status, denial.body)
  }
  const releaseReservation = async () => {
    await releaseRateLimitReservation(reservation, (error, attempt) => {
      logAiEvent({ eventName: 'rate_limit_release_failed', attempt, requestId, billingRequestId, userId, projectId: project.projectId || projectId, errorCode: safeErrorCode(error), outcome: 'pending_reconciliation' }, 'error')
    })
  }

  // ---------- 4. PASS ENTITLEMENT (primarni gate) ----------
  const canonicalProjectId = project.projectId
  let hasPass = false
  if (!adminOverride) {
    const passLookup = await lookupActiveProjectPass(db, { userId, projectId: canonicalProjectId })
    if (!passLookup.ok) {
      logAiEvent({ eventName: 'project_pass_lookup_unavailable', requestId, userId, projectId: canonicalProjectId, errorCode: safeErrorCode(passLookup.error), outcome: 'failed' }, 'error')
      await releaseReservation()
      return json(503, { error: 'Status Passa trenutno nije moguće provjeriti.' })
    }
    hasPass = passLookup.active
  }
  let projectAccess = null

  // A user-global wallet cannot authorize a no-Pass project. Once the v2
  // billing contract is enabled, the Lekta-side project access RPC becomes
  // the authority for the project-scoped starter grant and remaining budget.
  if (!adminOverride && !hasPass && billingContractEnabled) {
    projectAccess = await authorizeProjectAiRequest(db, {
      userId,
      projectId: canonicalProjectId,
      hasPass,
    })
    if (!projectAccess.allowed) {
      await releaseReservation()
      if (projectAccess.reason === 'unavailable') {
        return json(503, { error: 'Projektni AI pristup trenutno nije moguće provjeriti.' })
      }
      return json(402, {
        error: 'Aktiviraj Pass za ovaj projekt.',
        reason: 'no-pass',
        balance: projectAccess.balance ?? 0,
      })
    }
    if (!Number.isFinite(projectAccess.balance)) {
      console.error(JSON.stringify({
        eventName: 'project_ai_balance_unavailable',
        requestId,
        userId,
        projectId: canonicalProjectId,
      }))
      await releaseReservation()
      return json(503, { error: 'Projektni wallet trenutno nije moguće provjeriti.' })
    }
  }

  // ---------- 5. WALLET — interni spend-guard / free-tier starter budžet ----------
  // Isti helper kao /api/balance (v. lib/katedra-free-starter.js) — mora ostati
  // identičan mehanizam na oba mjesta, inače se proaktivna provjera i stvarni
  // gate opet mogu razići (v. napomena u balance/route.js).
  if (!hasPass && !billingContractEnabled) {
    await ensureFreeStarterGrant(db, userId, canonicalProjectId)
  }

  // In billing v2, an allowed no-Pass project is authorized by the
  // project-scoped RPC above. Do not make that path depend on the legacy
  // user-global wallet row; the RPC's balance is the canonical starter grant
  // for this project. Pass users and legacy development mode still use the
  // global wallet as the secondary spend guard.
  let wallet = null
  let walletError = null
  if (!adminOverride && !projectAccess?.allowed) {
    ({ data: wallet, error: walletError } = await db
      .from('katedra_wallets')
      .select('balance')
      .eq('user_id', userId)
      .maybeSingle())
  }
  if (walletError) {
    logAiEvent({ eventName: 'wallet_lookup_failed', requestId, userId, projectId: canonicalProjectId, errorCode: safeErrorCode(walletError), outcome: 'failed' }, 'error')
    await releaseReservation()
    return json(503, { error: 'Stanje walleta trenutno nije dostupno.' })
  }
  const balance = adminOverride ? Number.MAX_SAFE_INTEGER : projectAccess?.balance ?? wallet?.balance ?? 0
  // Web pretraga ne smanjuje izlaz po walletu: naknada za pretrage je fiksna, pa zahtjev koji ne stane cijeli ide na 402.
  const requestMaxOutputTokens = webSearch ? outputCap : maxAffordableOutputTokens({
    balance,
    minimumBalance: MIN_BALANCE,
    inputChars: billedInputChars,
    attachmentChars,
    model: chainModelIds,
    outputWeight: OUTPUT_WEIGHT,
    maxOutputTokens: outputCap,
    at: pricedAt,
  })
  const estimatedCharge = webSearch ? reservationEstimatedCharge : estimateChatCharge({
    inputChars: billedInputChars,
    attachmentChars,
    model: chainModelIds,
    maxOutputTokens: requestMaxOutputTokens,
    outputWeight: OUTPUT_WEIGHT,
    at: pricedAt,
  })

  // The reservation RPC enforces the cross-instance daily ceiling atomically.
  // This local check covers the per-request wallet fit and bounded input
  // estimate; it deliberately does not pretend that dailyUsed=0 is a live
  // usage total.
  const costPolicy = validateCostCeiling({
    balance,
    minimumBalance: MIN_BALANCE,
    estimatedCharge,
    dailyUsed: 0,
    dailyCeiling: AI_COST_LIMITS.maxDailyCharge,
    activeStreams: 0,
    inputChars: billedInputChars,
    attachmentChars,
  })
  if (!adminOverride && (!costPolicy.ok || requestMaxOutputTokens < MIN_OUTPUT_TOKENS)) {
    await releaseReservation()
    const rejectionStatus = requestMaxOutputTokens < MIN_OUTPUT_TOKENS ? 402 : costPolicy.status
    return json(rejectionStatus, {
      error: requestMaxOutputTokens < MIN_OUTPUT_TOKENS || costPolicy.reason === 'insufficient_balance'
        ? 'Ovaj zahtjev ne stane u preostali AI budžet projekta.'
        : costPolicy.reason === 'daily_ceiling'
          ? 'Dosegnut je dnevni AI limit.'
          : costPolicy.reason === 'concurrency'
            ? 'Već obrađujem dva odgovora — pričekaj da jedan završi.'
            : 'Zahtjev je prevelik.',
      reason: costPolicy.reason,
      balance,
    })
  }

  if (!adminOverride && balance < MIN_BALANCE) {
    if (!hasPass) {
      // Bez Passa i bez (preostalog) free-tier budžeta — usmjeri na kupnju
      // Passa za OVAJ projekt, ne na generičko "dokupi kredite".
      await releaseReservation()
      return json(402, { error: 'Aktiviraj Pass za ovaj projekt.', reason: 'no-pass', balance })
    }
    // Korisnik ima aktivan Pass, ali je dosegnuo interni safety cap. Ne nudimo
    // automatski "kupi još" — Audit 4 §21-22: prvih mjeseci ovo ide na ručni
    // pregled, ne na tihi upsell.
      console.log(JSON.stringify({
        eventName: 'internal_spend_cap_reached', occurredAt: new Date().toISOString(),
        userId, projectId: canonicalProjectId, balance,
      }))
    await releaseReservation()
    return json(402, { error: 'Dosegnut je interni sigurnosni limit za ovaj projekt. Javi se podršci.', reason: 'cap-reached', balance })
  }

  // ---------- 6. ACADEMIC AI-POLICY CAPABILITY GATE (Audit 5) ----------
  // unitId comes from the project's OWN row in the database, never from the
  // client body — a stale/modified client cannot claim a friendlier
  // faculty than the one actually saved for this project. Mirrors the
  // KATEDRA_SYSTEM_BOUNDARY pattern above (server authority, not just
  // client-side prompt shaping — server-side capability remains authoritative.
  //
  // Owner decision 2026-12-11: only a VERIFIED faculty/university rule blocks
  // generation (no rule, or an unverified one, means allowed). A verified
  // block is unlocked by the student's mentor confirmation saved on THIS
  // project row (gen.aiAck[capability].factId === sourceFactId), never by a
  // claim in the request body; a changed rule needs a fresh confirmation.
  let policyBlocked = false
  // Defense in depth for a client that omits or misreports `capability`
  // (e.g. sends contextual_ai and asks for a whole chapter): when this
  // project's generation is blocked and not mentor-unlocked, a non-generation
  // request still streams, but with ACADEMIC_POLICY_GUARD in the system prompt.
  let policyGuard = false
  let policyHeaders = {}
  const policyCapability = POLICY_GATED_CHAT_CAPABILITIES.has(capability) ? capability : null
  if (!policyCapability && projectId && !adminOverride) {
    policyGuard = await isGenerationGuardNeeded(db, { userId, canonicalProjectId, guestProjectId: project.guestProjectId })
  }
  if (policyCapability && projectId && !adminOverride) {
    let row = null
    let rowReadFailed = false
    try {
      const byProject = await db
        .from('katedra_projects')
        .select('unit_id, gen')
        .eq('user_id', userId)
        .eq('project_id', canonicalProjectId)
        .maybeSingle()
      if (byProject.error) rowReadFailed = true
      row = byProject.data
      if (!row && !rowReadFailed) {
        const byGuest = await db
          .from('katedra_projects')
          .select('unit_id, gen')
          .eq('user_id', userId)
          .eq('guest_project_id', project.guestProjectId)
          .maybeSingle()
        if (byGuest.error) rowReadFailed = true
        row = byGuest.data
      }
    } catch {
      rowReadFailed = true
    }
    if (rowReadFailed) {
      // Without the row we cannot know the faculty, so the "no rule means
      // allowed" default must not apply: fail closed, temporarily.
      await releaseReservation()
      return json(503, { error: 'Pravila fakulteta za ovaj projekt trenutno nije moguće provjeriti.' })
    }
    const unitId = row?.unit_id || ''
    const facts = await loadProcessFactsFromDisk()
    if (!facts) {
      // An unreadable policy pack would otherwise look like "no rule" and
      // silently allow generation past a verified faculty block.
      await releaseReservation()
      return json(503, { error: 'Pravila fakulteta za ovaj projekt trenutno nije moguće provjeriti.' })
    }
    const resolved = resolveCapability(facts, unitId, policyCapability)
    const ack = row?.gen?.aiAck?.[policyCapability]
    const decision = applyMentorAcknowledgement(resolved, ack)
    policyBlocked = decision.effective === 'blocked'
    if (policyBlocked) {
      await releaseReservation()
      return json(403, {
        error: decision.mentorUnlockable
          ? 'Tvoj fakultet ima pravilo o korištenju AI-ja za tekst rada. Ako ti je mentor dopustio korištenje AI-ja, potvrdi to i Katedra će pisati.'
          : 'Pravila tvog fakulteta ne dopuštaju ovu AI radnju. Katedra ti umjesto toga može pomoći pitanjima i strukturom.',
        reason: 'ACADEMIC_POLICY_BLOCK',
        capability: policyCapability,
        stance: resolved.stance,
        sourceFactId: resolved.sourceFactId ?? null,
        mentorUnlockable: decision.mentorUnlockable,
      })
    }
    policyHeaders = policyAuditHeaders(resolved, decision)
    if (decision.mentorUnlocked) {
      console.info(JSON.stringify({
        eventName: 'academic_policy_mentor_unlock', requestId, userId, projectId: canonicalProjectId,
        capability: policyCapability, stance: resolved.stance, sourceFactId: resolved.sourceFactId,
        ackAt: typeof ack?.at === 'string' ? ack.at : null,
        statementVersion: typeof ack?.statementVersion === 'string' ? ack.statementVersion : null,
      }))
    }
  }

  // A legacy RPC cannot prove idempotent settlement. Fail closed before
  // calling the provider until the Lekta-side contract is deployed.
  if (!billingContractEnabled && !localAdminBillingBypass) {
    console.error(JSON.stringify({
      eventName: 'billing_contract_unavailable', requestId, billingRequestId, userId, projectId: canonicalProjectId,
    }))
    await releaseReservation()
    return json(503, { error: 'Naplate AI usluga još nije konfigurirana za siguran rad.' })
  }

  // ---------- 7. PROVIDER STREAM (failover samo prije prvog bajta) ----------
  // Sljedeći model iz lanca pokušava se samo dok klijentu nije poslan nijedan bajt: kvar
  // mreže, ne-2xx odgovor ili odgovor bez tijela. Čim tok krene, nema prebacivanja.
  const upstreamController = new AbortController()
  const upstreamTimeout = setTimeout(() => upstreamController.abort(), UPSTREAM_TIMEOUT_MS)
  // Isti tekst kao routeSystemPrompt (system-boundary.ts), čija duljina s čuvarom je MAX_SYSTEM_PROMPT_CHARS.
  const system = policyBlocked || policyGuard ? KATEDRA_SYSTEM_BOUNDARY + '\n\n' + ACADEMIC_POLICY_GUARD : KATEDRA_SYSTEM_BOUNDARY
  let upstream = null
  // Stvarni rezultati alata web_search i broj pretraga (naplata) iz toka providera; samo za web pretragu.
  const webCollector = webSearch ? createWebSearchCollector() : null
  for (const [index, spec] of servingModels.entries()) {
    const opened = await openModelStream({
      model: spec,
      apiKey: providerApiKey(spec.provider, process.env),
      system,
      messages,
      maxOutputTokens: requestMaxOutputTokens,
      signal: upstreamController.signal,
      cacheSystemPrompt: true,
      effort: effortForTask(taskRequest?.task.kind),
      ...(webCollector ? { tools: [webSearchTool()], onEvent: webCollector.onEvent } : {}),
    })
    if (opened.ok) {
      upstream = opened
      break
    }
    logAiEvent({
      eventName: 'ai_provider_attempt_failed', requestId, userId, projectId: canonicalProjectId,
      provider: spec.provider, model: spec.id, attempt: index + 1, status: opened.status ?? undefined,
      errorCode: opened.code, outcome: index + 1 < servingModels.length ? 'failover' : 'failed',
    }, 'error')
    if (opened.code === 'aborted') break
  }
  if (!upstream) {
    clearTimeout(upstreamTimeout)
    await releaseReservation()
    return json(502, { error: 'AI servis nije dostupan.' })
  }
  const servedModel = upstream.model.id
  const independence = reviewIndependence(modelChain, upstream.model)

  // ---------- 8. PIPE + brojanje tokena + naplata na kraju (i kod prekida) ----------
  let finalizationPromise = null

  const consume = async () => {
    if (finalizationPromise) return finalizationPromise
    finalizationPromise = (async () => {
      if (localAdminBillingBypass) {
        console.log(JSON.stringify({
          eventName: 'billing_local_admin_bypass', requestId, billingRequestId, userId, projectId: canonicalProjectId,
        }))
        return
      }
      const usage = upstream.usage()
      const { inputTokens, outputTokens } = usage
      if (inputTokens <= 0 && outputTokens <= 0) {
        logAiEvent({
          eventName: 'billing_usage_unavailable', requestId, billingRequestId, userId, projectId: canonicalProjectId,
          model: servedModel, inputTokens: 0, outputTokens: 0, billingState: 'pending_reconciliation', outcome: 'pending_reconciliation',
        }, 'error')
        let pending
        try {
          pending = await db.rpc('katedra_mark_pending', buildBillingPendingParams({
            requestId: billingRequestId,
            userId,
            projectId: canonicalProjectId,
            model: servedModel,
            inputTokens: 0,
            outputTokens: 0,
            estimatedCharge: reservationEstimatedCharge,
          }))
        } catch (pendingError) {
          pending = { error: pendingError }
        }
        if (pending?.error || pending?.data?.status !== 'pending_reconciliation') {
          logAiEvent({
            eventName: 'billing_pending_marker_failed', requestId, billingRequestId, userId, projectId: canonicalProjectId,
            errorCode: pending?.error ? safeErrorCode(pending.error) : 'pending_marker_rejected', outcome: 'pending_reconciliation',
          }, 'error')
        }
        throw new Error('Billing usage unavailable')
      }
      // Stvarna potrošnja × cijena stvarnog modela iz registra, nikad više od današnje naplate. Web pretraga: tokeni i
      // naknada po stvarnoj pretrazi (usage.server_tool_use.web_search_requests), nikad više od rezervacije.
      const webBilling = webCollector && !adminOverride
        ? webSearchCharge({ model: servedModel, usage, searches: webCollector.searches(), reserved: reservationEstimatedCharge, at: pricedAt })
        : null
      if (webBilling?.clamped) {
        logAiEvent({
          eventName: 'web_search_usage_over_reservation', requestId, billingRequestId, userId, projectId: canonicalProjectId,
          model: servedModel, inputTokens, outputTokens, estimatedCharge: reservationEstimatedCharge, charged: webBilling.tokenUnits + webBilling.feeUnits,
          webSearchRequests: webCollector.searches(), outcome: 'clamped_to_reservation',
        }, 'error')
      }
      const charged = adminOverride ? 0 : webBilling ? webBilling.charged : chargeUnitsForUsage(servedModel, usage, pricedAt, OUTPUT_WEIGHT)
      let data
      let error
      try {
        ({ data, error } = await db.rpc('katedra_consume', buildBillingConsumeParams({
          requestId: billingRequestId,
          userId,
          projectId: canonicalProjectId,
          charged,
          model: servedModel,
          inputTokens,
          outputTokens,
        })))
      } catch (rpcError) {
        error = rpcError
      }
      if (error) {
        let pending
        try {
          pending = await db.rpc('katedra_mark_pending', buildBillingPendingParams({
            requestId: billingRequestId,
            userId,
            projectId: canonicalProjectId,
            charged,
            model: servedModel,
            inputTokens,
            outputTokens,
          }))
        } catch (pendingError) {
          pending = { error: pendingError }
        }
        logAiEvent({
          eventName: 'billing_pending_reconciliation', requestId, billingRequestId, userId, projectId: canonicalProjectId,
          model: servedModel, inputTokens, outputTokens, charged, billingState: 'pending_reconciliation', errorCode: safeErrorCode(error), outcome: 'pending_reconciliation',
        }, 'error')
        throw new Error('Billing finalization failed')
      }
      const outcome = resolveBillingOutcome({
        provider: 'completed',
        usage: { inputTokens, outputTokens },
        rpc: data?.status === 'already_settled' ? 'already_settled' : data?.status === 'settled' ? 'settled' : 'unknown',
      })
      if (outcome.state !== 'settled') {
        let pending
        try {
          pending = await db.rpc('katedra_mark_pending', buildBillingPendingParams({
            requestId: billingRequestId,
            userId,
            projectId: canonicalProjectId,
            charged,
            model: servedModel,
            inputTokens,
            outputTokens,
          }))
        } catch (pendingError) {
          pending = { error: pendingError }
        }
        logAiEvent({
          eventName: 'billing_pending_reconciliation', requestId, billingRequestId, userId, projectId: canonicalProjectId,
          model: servedModel, inputTokens, outputTokens, charged, billingState: 'pending_reconciliation', reason: outcome.reason, errorCode: pending?.error ? safeErrorCode(pending.error) : undefined, outcome: 'pending_reconciliation',
        }, 'error')
        throw new Error('Billing finalization pending reconciliation')
      }
      logAiEvent({
        eventName: 'billing_settled', requestId, billingRequestId, userId, projectId: canonicalProjectId,
        model: servedModel, provider: upstream.model.provider, inputTokens, outputTokens, charged, billingState: 'settled', outcome: 'settled',
        ...(webCollector ? { webSearchRequests: webCollector.searches() } : {}),
      })
    })().finally(async () => {
      clearTimeout(upstreamTimeout)
      await releaseReservation()
    })
    return finalizationPromise
  }

  // Svaki provider se ponovno kodira u isti Anthropic-kompatibilni SSE okvir koji klijent
  // već čita (lib/manuscript/client-sse): content_block_delta/text_delta i message_stop.
  const encoder = new TextEncoder()
  const logFinalizationFailure = (billingError) => {
    logAiEvent({
      eventName: 'billing_finalization_failed', requestId, billingRequestId, userId, projectId: canonicalProjectId,
      errorCode: safeErrorCode(billingError), outcome: 'pending_reconciliation',
    }, 'error')
  }
  const counted = new ReadableStream({
    async start(controller) {
      // Web pretraga: tekst modela se ne prosljeduje (mogao bi nositi poveznicu koje nema u rezultatima). Ruta ga skuplja,
      // provjerava prema stvarnim rezultatima alata i salje JEDAN okvir s provjerenim JSON-om; dok traje, SSE komentar
      // drzi vezu otvorenom (klijent cita samo `data:` retke).
      const ping = webCollector ? setInterval(() => { try { controller.enqueue(encoder.encode(': ping\n\n')) } catch { /* zatvoreno */ } }, 10_000) : null
      try {
        const screenTask = taskRequest?.task.kind === 'source_screen'
        let collected = ''
        let answer = ''
        for await (const text of upstream.text) {
          if (webCollector) collected += text
          else {
            if (screenTask) answer += text
            controller.enqueue(encoder.encode(encodeTextDeltaFrame(text)))
          }
        }
        if (ping) clearInterval(ping)
        // Odrezan odgovor: bez message_stop, presuda i web rezultata. Potrosnja se naplacuje kao i inace.
        if (upstream.truncated()) {
          controller.enqueue(encoder.encode(encodeTruncatedFrame()))
          await consume()
          controller.close()
          return
        }
        if (webCollector) {
          const answer = signWebAnswer(webSearchAnswer(collected, webCollector), { userId, projectId: canonicalProjectId })
          enqueueWeb(answer.hits)
          controller.enqueue(encoder.encode(encodeTextDeltaFrame(JSON.stringify(answer))))
        }
        if (screenTask) {
          // Potpisane presude tek nakon uspjesne naplate: pad naplate znaci da nema presude (fail closed, izvor ne ulazi).
          await consume()
          controller.enqueue(encoder.encode(encodeVerdictFrame(signScreenAnswer({
            key: screeningSigningKey,
            binding: { userId, projectId: canonicalProjectId, title: taskRequest.manuscript.title },
            candidates: taskRequest.sourceScreen?.candidates ?? [],
            answer,
            model: servedModel,
            at: new Date().toISOString(),
          }))))
          controller.enqueue(encoder.encode(encodeStopFrame()))
          controller.close()
          return
        }
        // Izjava o AI-ju: studentovi izvori zadrzani unatoc probiru i njegovo obrazlozenje, deterministicki iza teksta modela.
        const statementTail = taskRequest?.task.kind === 'ai_statement' ? overrideStatement(sourceOverrides) : ''
        if (statementTail) controller.enqueue(encoder.encode(encodeTextDeltaFrame(statementTail)))
        controller.enqueue(encoder.encode(encodeStopFrame()))
        await consume()
        controller.close()
      } catch (error) {
        if (ping) clearInterval(ping)
        await consume().catch(logFinalizationFailure)
        try { controller.error(error) } catch { /* client already cancelled */ }
      }
    },
    async cancel() {
      upstreamController.abort()
      await consume().catch(logFinalizationFailure)
      await upstream.cancel()
    }, // klijent prekinuo stream — naplata svejedno prođe
  })

  // Plan se gradi za jednu vrstu istraživanja; student je vidi i potvrđuje uz plan (lib/manuscript/chat-stream readResearchHeaders).
  const researchHeaders = taskRequest && engineContext && (taskRequest.task.kind === 'plan' || taskRequest.task.kind === 'plan_revision')
    ? { ...researchHeadersFor(researchKindFor(engineContext)), 'x-katedra-min-sources': String(minSourcesFor(engineContext)) }
    : {}
  return new Response(counted, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-katedra-balance-before': adminOverride ? 'unlimited' : String(balance),
      // Model bira server (uloga zadatka + failover) — ovo javlja koji je STVARNO
      // odgovorio, za lokalni AI ledger; klijent ga nikad ne bira ni ne pogađa.
      'x-katedra-model': servedModel,
      // Preostali proracun Passa (v3), za prikaz u studiju; bez v3 nema zaglavlja.
      ...budgetHeaders(reservation.budget),
      // final_review: 'cross-provider' (prednost) ili 'same-provider' (drugi model istog providera
      // kad drugi provider nema kljuc ili nije dostupan; odluka vlasnika 2026-12-11).
      ...(independence ? { 'x-katedra-review-independence': independence } : {}),
      'x-katedra-request-id': requestId,
      // Staging: odgovor je dao simulirani provider, ne pravi AI (provjera scripts/staging/provjera.mjs).
      ...(modelChain.simulation?.mode === 'active' ? { [SIMULATION_HEADER]: 'active' } : {}),
      ...(taskRequest ? { 'x-katedra-task': taskRequest.task.kind } : { 'x-katedra-deprecated': 'messages' }),
      ...researchHeaders,
      ...policyHeaders,
    },
  })
}

// True when generation is blocked for this project (verified faculty rule,
// no matching saved mentor confirmation). Any read failure answers true: the
// guard only narrows what the model may write, it never refuses the request.
async function isGenerationGuardNeeded(db, { userId, canonicalProjectId, guestProjectId }) {
  try {
    const facts = await loadProcessFactsFromDisk()
    if (!facts) return true
    const byProject = await db.from('katedra_projects').select('unit_id, gen')
      .eq('user_id', userId).eq('project_id', canonicalProjectId).maybeSingle()
    if (byProject.error) return true
    let row = byProject.data
    if (!row && guestProjectId) {
      const byGuest = await db.from('katedra_projects').select('unit_id, gen')
        .eq('user_id', userId).eq('guest_project_id', guestProjectId).maybeSingle()
      if (byGuest.error) return true
      row = byGuest.data
    }
    const resolved = resolveCapability(facts, row?.unit_id || '', 'generate_large_sections')
    return applyMentorAcknowledgement(resolved, row?.gen?.aiAck?.generate_large_sections).effective === 'blocked'
  } catch {
    return true
  }
}

// Auditable record of WHY a gated generation request was allowed: the
// stance stays visible even when a mentor confirmation unlocked a verified
// block. Fact ids come from the public process-facts pack, never user input.
function policyAuditHeaders(resolved, decision) {
  const headers = {
    'x-katedra-ai-policy': decision.mentorUnlocked ? 'mentor-unlocked' : resolved.stance === 'unspecified' ? 'unspecified' : 'allowed',
    'x-katedra-ai-policy-stance': resolved.stance,
  }
  if (typeof resolved.sourceFactId === 'string' && /^[\x21-\x7e]{1,120}$/u.test(resolved.sourceFactId)) {
    headers['x-katedra-ai-policy-fact'] = resolved.sourceFactId
  }
  if (resolved.sourceStatus) headers['x-katedra-ai-policy-source-status'] = resolved.sourceStatus
  return headers
}

function projectCapabilityForChat(capability) {
  if (capability === 'generate_large_sections' || capability === 'generate_submission_text') return 'full_generation'
  if (capability === 'paraphrase_for_submission') return 'section_writing'
  if (capability === 'contextual_ai') return 'contextual_ai'
  if (capability === 'methodology') return 'methodology'
  if (capability === 'source_suggestions') return 'source_suggestions'
  return null
}

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Zaglavlja s vrstom istraživanja plana; obrazloženje je kodirano jer sadrži hrvatska slova. */
function researchHeadersFor(research) {
  if (!research) return {}
  return { 'x-katedra-research-kind': research.kind, 'x-katedra-research-basis': encodeURIComponent(research.basis).slice(0, 600) }
}
