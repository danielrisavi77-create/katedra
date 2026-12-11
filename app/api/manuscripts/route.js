// Opt-in sinkronizacija rukopisa: popis sinkroniziranih radova (bez sadržaja rukopisa) i
// brisanje svih kopija s računa. Iza KATEDRA_MANUSCRIPT_SYNC_ENABLED; bez zastavice 404 { code: 'disabled' }.
import { createClient } from '@/lib/supabase/server'
import { deleteAllSyncedManuscripts, listSyncedManuscripts } from '@/lib/manuscript/cloud-sync-server'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { getRequestId, withRequestId } from '../../../lib/observability/request-id.js'

function respond(req, result) {
  return withRequestId(privateJson(result.body, { status: result.status }), getRequestId(req))
}

export async function GET(req) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return respond(req, await listSyncedManuscripts(supabase, user))
}

export async function DELETE(req) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return respond(req, { status: origin.status, body: { error: origin.error } })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return respond(req, await deleteAllSyncedManuscripts(supabase, user))
}
