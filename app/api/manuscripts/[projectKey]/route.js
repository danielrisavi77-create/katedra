// Opt-in sinkronizacija rukopisa za jedan projekt: čitanje, upis s optimističnom
// konkurentnošću (Lekta RPC katedra_put_manuscript) i brisanje kopije s računa.
// Iza KATEDRA_MANUSCRIPT_SYNC_ENABLED; bez zastavice odgovor je 404 { code: 'disabled' }.
import { createClient } from '@/lib/supabase/server'
import { deleteSyncedManuscript, readSyncedManuscript, syncAccessError, writeSyncedManuscript } from '@/lib/manuscript/cloud-sync-server'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { getRequestId, withRequestId } from '../../../../lib/observability/request-id.js'

async function context(params) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user, projectKey: String((await params).projectKey || '').trim() }
}

function respond(req, result) {
  return withRequestId(privateJson(result.body, { status: result.status }), getRequestId(req))
}

function originCheck(req) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  return origin.ok ? null : respond(req, { status: origin.status, body: { error: origin.error } })
}

export async function GET(req, { params }) {
  const { supabase, user, projectKey } = await context(params)
  return respond(req, await readSyncedManuscript(supabase, user, projectKey))
}

export async function PUT(req, { params }) {
  const rejected = originCheck(req)
  if (rejected) return rejected
  const { supabase, user, projectKey } = await context(params)
  // Zastavica i račun prije čitanja (do 6 MB) tijela zahtjeva.
  const blocked = syncAccessError(user)
  if (blocked) return respond(req, blocked)
  const parsed = await readJsonBody(req, JSON_BODY_LIMITS.manuscriptSync)
  if (!parsed.ok) return respond(req, { status: parsed.status, body: { error: parsed.error } })
  return respond(req, await writeSyncedManuscript(supabase, user, projectKey, parsed.value))
}

export async function DELETE(req, { params }) {
  const rejected = originCheck(req)
  if (rejected) return rejected
  const { supabase, user, projectKey } = await context(params)
  return respond(req, await deleteSyncedManuscript(supabase, user, projectKey))
}
