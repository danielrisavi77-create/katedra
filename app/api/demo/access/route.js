// Gard demo nacina rada (lib/auth/demo-access.ts) kao API: stranica /demo ga pita neposredno prije
// stvaranja demo projekta, pa promjena postavke ili istekla sesija zaustavljaju demo i usred
// prezentacije. Odgovor ne otkriva popis racuna ni razlog odbijanja osim statusa.
import { createClient } from '@/lib/supabase/server'
import { getDemoAccess, isDemoModeEnabled } from '@/lib/auth/demo-access'
import { privateJson } from '@/lib/observability/private-response.js'

const DENIED_MESSAGES = {
  401: 'Prijavi se.',
  403: 'Demo pristup nije dopušten za ovaj račun.',
  404: 'Nije pronađeno.',
}

export async function GET() {
  // Iskljucen demo odgovara 404 prije bilo kakvog upita o sesiji.
  if (!isDemoModeEnabled()) return privateJson({ error: DENIED_MESSAGES[404] }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const access = getDemoAccess(user)
  if (!access.allowed) return privateJson({ error: DENIED_MESSAGES[access.status] }, { status: access.status })
  return privateJson({ demo: true })
}
