// ============================================================
// KATEDRA — dohvat otvorenog punog teksta (OA) i ekstrakcija odlomaka
//
// Samo zakonito otvoren pristup (Unpaywall, OpenAlex, Europe PMC, CORE). Adresu ne bira klijent:
// prima se samo DOI, a OA adresa se ponovno dobiva iz registara. Odlomci se vracaju klijentu,
// koji ih sprema kroz postojeci evidence store (nema server-side pohrane i nema nove tablice).
// ============================================================
import { createClient } from '@/lib/supabase/server'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { readJsonBody, JSON_BODY_LIMITS } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { ingestOpenFullText } from '@/lib/server/sources/fulltext'
import { parseFetchRequest } from '@/lib/server/sources/request'
import { reserveSourceRequest } from '@/lib/server/sources/rate-limit'

export const maxDuration = 60
const FETCH_DEADLINE_MS = 40_000

export async function POST(req) {
  const requestId = getRequestId(req)
  return withRequestId(await handle(req), requestId)
}

async function handle(req) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return privateJson({ error: origin.error }, { status: origin.status })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return privateJson({ error: 'Prijavi se.' }, { status: 401 })

  const body = await readJsonBody(req, JSON_BODY_LIMITS.account)
  if (!body.ok) return privateJson({ error: body.error }, { status: body.status })
  const parsed = parseFetchRequest(body.value)
  if (!parsed.ok) return privateJson({ error: parsed.error }, { status: 400 })

  const lookup = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId: parsed.value.projectId })
  if (!lookup.ok) return privateJson({ error: 'Projekt trenutačno nije moguće provjeriti.' }, { status: 503 })
  if (!lookup.value) return privateJson({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })

  const reservation = reserveSourceRequest('fetch', user.id)
  if (!reservation.allowed) {
    return privateJson({ error: reservation.reason === 'rate' ? 'Previše dohvata — pričekaj minutu.' : reservation.reason === 'busy' ? 'Poslužitelj je trenutačno zauzet — pokušaj za minutu.' : 'Dohvat je već u tijeku.' }, { status: 429 })
  }
  try {
    // Zajednicki rok za sve DOI-je: maxDuration je 60 s, a ekstrakcija u niti traje do 12 s nakon roka.
    const deadline = Date.now() + FETCH_DEADLINE_MS
    const results = []
    for (const doi of parsed.value.dois) {
      const got = await ingestOpenFullText({ doi, oaPdfUrl: null, title: '' }, { trustCandidateUrl: false, deadline })
      if (got.ok) {
        results.push({
          doi, ok: true, record: got.record, retrievedAt: got.retrievedAt,
          openAccess: { via: got.location.via, license: got.location.license, oaStatus: got.location.oaStatus, version: got.location.version, pagination: got.pagination },
        })
      } else {
        results.push({ doi, ok: false, code: got.code })
      }
    }
    return privateJson({ projectId: lookup.value.projectId, results })
  } catch {
    return privateJson({ error: 'Dohvat punog teksta trenutačno nije dostupan.' }, { status: 502 })
  } finally {
    reservation.release()
  }
}
