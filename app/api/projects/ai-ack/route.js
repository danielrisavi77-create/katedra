// ============================================================
// KATEDRA — potvrda mentorova dopuštenja za AI pisanje
//
// Odluka vlasnika 2026-12-11: kad verificirano pravilo fakulteta blokira ili
// uvjetuje generiranje teksta, student ga otključava potvrdom da mu je
// mentor dopustio korištenje AI-ja. Ova ruta je JEDINI put kojim Katedra
// sprema takvu potvrdu:
// - same-origin + prijava, projekt mora pripadati korisniku;
// - factId mora biti upravo ono pravilo koje server sada primjenjuje
//   (promijenjeno pravilo traži novu potvrdu);
// - vrijeme potvrde stavlja server, nikad klijent;
// - piše se samo gen.aiAck, ostatak gen ostaje kakav jest.
// /api/chat potvrdu čita iz spremljenog retka, nikad iz tijela zahtjeva.
// ============================================================
import { createClient } from '@/lib/supabase/server'
import {
  isMentorUnlockable,
  MENTOR_ACK_STATEMENT_VERSION,
  MENTOR_UNLOCKABLE_CAPABILITIES,
  resolveCapability,
} from '@/lib/academic-suite/process-facts'
import { loadProcessFactsFromDisk } from '@/lib/academic-suite/process-facts.server'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { getRequestId, withRequestId } from '../../../../lib/observability/request-id.js'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'

const FACT_ID_PATTERN = /^[\x21-\x7e]{1,120}$/u

export async function POST(req) {
  const requestId = getRequestId(req)
  return withRequestId(await handlePOST(req, requestId), requestId)
}

async function handlePOST(req, requestId) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return privateJson({ error: origin.error }, { status: origin.status })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return privateJson({ error: 'Prijavi se.' }, { status: 401 })

  const parsed = await readJsonBody(req, JSON_BODY_LIMITS.account)
  if (!parsed.ok) return privateJson({ error: parsed.error }, { status: parsed.status })
  const body = parsed.value
  if (body == null || typeof body !== 'object' || Array.isArray(body)) {
    return privateJson({ error: 'Neispravan zahtjev.' }, { status: 400 })
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
  const capability = typeof body.capability === 'string' ? body.capability : ''
  const factId = typeof body.factId === 'string' ? body.factId : ''
  if (!projectId || projectId.length > 200) return privateJson({ error: 'Nedostaje ID projekta.' }, { status: 400 })
  if (!MENTOR_UNLOCKABLE_CAPABILITIES.includes(capability)) {
    return privateJson({ error: 'Ova AI mogućnost ne traži potvrdu mentora.' }, { status: 400 })
  }
  if (!FACT_ID_PATTERN.test(factId)) return privateJson({ error: 'Neispravno pravilo fakulteta.' }, { status: 400 })
  if (body.statementVersion !== MENTOR_ACK_STATEMENT_VERSION) {
    return privateJson({ error: 'Tekst potvrde je zastario. Osvježi stranicu.', reason: 'STATEMENT_OUTDATED' }, { status: 409 })
  }
  // The checkbox itself: an ack is never recorded implicitly.
  if (body.confirmed !== true) return privateJson({ error: 'Potvrda nije označena.' }, { status: 400 })

  const projectLookup = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId })
  if (!projectLookup.ok) return privateJson({ error: 'Provjera projekta nije uspjela.' }, { status: 503 })
  const project = projectLookup.value
  if (!project) return privateJson({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })

  const facts = await loadProcessFactsFromDisk()
  if (!facts) return privateJson({ error: 'Pravila fakulteta trenutno nije moguće provjeriti.' }, { status: 503 })

  // gen is one jsonb column that /api/state also rewrites whole. Write only
  // if the row is still the one we read (updated_at is bumped by the
  // katedra_projects_shared_sync trigger on every write), so a concurrent
  // state sync is never overwritten with stale gen; re-read and retry once.
  let outcome = null
  for (let attempt = 0; attempt < 2 && !outcome; attempt += 1) {
    const { data: row, error: readError } = await supabase
      .from('katedra_projects')
      .select('unit_id, gen, updated_at')
      .eq('user_id', user.id)
      .eq('project_id', project.projectId)
      .maybeSingle()
    if (readError) return privateJson({ error: 'Učitavanje projekta nije uspjelo.' }, { status: 503 })
    if (!row) return privateJson({ error: 'Stanje projekta nije pronađeno.' }, { status: 404 })
    if (typeof row.updated_at !== 'string' || !row.updated_at) {
      return privateJson({ error: 'Učitavanje projekta nije uspjelo.' }, { status: 503 })
    }

    const unitId = typeof row.unit_id === 'string' ? row.unit_id : ''
    const requested = resolveCapability(facts, unitId, capability)
    if (!isMentorUnlockable(requested)) {
      return privateJson({ error: 'Za ovu AI mogućnost potvrda mentora nije potrebna.', reason: 'ACK_NOT_REQUIRED' }, { status: 409 })
    }
    if (requested.sourceFactId !== factId) {
      return privateJson({
        error: 'Pravilo fakulteta se promijenilo. Pročitaj ga ponovno i potvrdi.',
        reason: 'POLICY_CHANGED',
        sourceFactId: requested.sourceFactId,
      }, { status: 409 })
    }

    // One confirmation per rule: every generation capability gated by this
    // same verified fact is acknowledged together.
    const at = new Date().toISOString()
    const acknowledged = []
    const stances = {}
    const gen = row.gen && typeof row.gen === 'object' && !Array.isArray(row.gen) ? row.gen : {}
    const existingAcks = gen.aiAck && typeof gen.aiAck === 'object' && !Array.isArray(gen.aiAck) ? gen.aiAck : {}
    const nextAcks = { ...existingAcks }
    for (const candidate of MENTOR_UNLOCKABLE_CAPABILITIES) {
      const resolved = candidate === capability ? requested : resolveCapability(facts, unitId, candidate)
      if (!isMentorUnlockable(resolved) || resolved.sourceFactId !== factId) continue
      nextAcks[candidate] = { factId, at, statementVersion: MENTOR_ACK_STATEMENT_VERSION }
      acknowledged.push(candidate)
      stances[candidate] = resolved.stance
    }

    if (!acknowledged.length) return privateJson({ error: 'Spremanje potvrde nije uspjelo.' }, { status: 500 })
    // Lekta 0214: potvrdu upisuje samo SECURITY DEFINER RPC (vrijeme s poslužitelja baze, okidač
    // odbija izravne izmjene aiAck). Dok migracija nije objavljena, RPC ne postoji i koristi se
    // stari uvjetni upis; nakon objave stari put pada na okidaču, pa ga RPC potpuno zamjenjuje.
    const rpc = await supabase.rpc('katedra_set_ai_ack', {
      p_project_id: project.projectId,
      p_fact_id: factId,
      p_capabilities: acknowledged,
      p_statement_version: MENTOR_ACK_STATEMENT_VERSION,
    })
    if (!rpc.error) {
      const stored = rpc.data?.aiAck?.[capability]?.at
      outcome = { at: typeof stored === 'string' ? stored : at, acknowledged, stances }
      break
    }
    if (!isMissingRpc(rpc.error)) {
      return privateJson({ error: 'Spremanje potvrde nije uspjelo.' }, { status: rpc.error.code === 'P0002' ? 404 : 500 })
    }
    const { data: written, error: writeError } = await supabase
      .from('katedra_projects')
      .update({ gen: { ...gen, aiAck: nextAcks } })
      .eq('user_id', user.id)
      .eq('project_id', project.projectId)
      .eq('updated_at', row.updated_at)
      .select('project_id')
      .maybeSingle()
    if (writeError) return privateJson({ error: 'Spremanje potvrde nije uspjelo.' }, { status: 500 })
    // No returned row: the row changed since the read (or RLS refused it).
    // Never report success for a write that did not happen.
    if (written) outcome = { at, acknowledged, stances }
  }
  if (!outcome) return privateJson({ error: 'Spremanje potvrde nije uspjelo. Pokušaj ponovno.' }, { status: 409 })
  const { at, acknowledged, stances } = outcome

  console.info(JSON.stringify({
    eventName: 'academic_policy_mentor_ack', requestId, userId: user.id, projectId: project.projectId,
    factId, stances, acknowledged, at, statementVersion: MENTOR_ACK_STATEMENT_VERSION,
  }))
  return privateJson({ ok: true, factId, at, statementVersion: MENTOR_ACK_STATEMENT_VERSION, acknowledged })
}

/** RPC još nije objavljen (PostgREST PGRST202 ili Postgres 42883). */
function isMissingRpc(error) {
  return error?.code === 'PGRST202' || error?.code === '42883'
}
