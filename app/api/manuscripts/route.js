// Opt-in sinkronizacija rukopisa: popis sinkroniziranih radova (bez sadržaja rukopisa).
// Iza KATEDRA_MANUSCRIPT_SYNC_ENABLED; bez zastavice odgovor je 404 { code: 'disabled' }.
import { createClient } from '@/lib/supabase/server'
import { listSyncedManuscripts } from '@/lib/manuscript/cloud-sync-server'
import { privateJson } from '@/lib/observability/private-response.js'
import { getRequestId, withRequestId } from '../../../lib/observability/request-id.js'

export async function GET(req) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const result = await listSyncedManuscripts(supabase, user)
  return withRequestId(privateJson(result.body, { status: result.status }), getRequestId(req))
}
