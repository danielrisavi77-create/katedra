// ============================================================
// KATEDRA — otkrivanje izvora (bez LLM-a, bez naplate)
//
// Kandidati dolaze iskljucivo iz odgovora stvarnih registara (OpenAlex, Crossref, ...).
// Upiti: deterministicki graditelj (lib/server/sources/queries.ts) uvijek radi. Sirenje upita modelom (`expand`, uloga
// "checks", lib/server/sources/expand.ts) NIJE ukljuceno: ova ruta nema put naplate pa ne zove model; kuka ostaje
// izbirna dok se ne odluci o naplati. Benchmark (--provider=datoteke) je koristi izravno.
// Relevantnost je stroga i deterministicka (lib/server/sources/concepts.ts): `candidates` su samo izvori koji pogadaju
// jezgru teme, svaki s `relevanceReason`; djelomicni pogoci su u `maybe` i ne ulaze u rad bez studenta.
// Ocjena modelom (`screen`) ovdje nije ukljucena iz istog razloga kao `expand` (nema puta naplate). Probir modelom ide
// naplaceno kroz /api/chat (zadaci source_concepts i source_screen) u koraku izvora autopilota: ruta zato vraca i
// `reserve` (ostali izvori koji pogadaju jezgru teme) koje klijent smije uzeti samo uz "da" modela s razlogom, a prima
// `concepts` (prijedlog pojmova modela) koje provjerava deterministicki (lib/server/sources/concepts.ts).
// Web pretraga modelom (odluka vlasnika 2026-12-12) je PRVI put do izvora: klijent prije ove rute placa zadatak
// source_web_search kroz /api/chat (poveznice provjerene prema stvarnim rezultatima alata) i salje pogotke u `web`. Ruta
// ih potvrduje u registrima (lib/server/sources/web-resolve.ts), daje im prednost u poretku, a registri dopunjuju popis
// i sami nose pretragu kad web pogodaka nema. Svaki kandidat prolazi isti filtar relevantnosti i kasnije probir modelom.
// Ruta ne sprema nista: vraca kandidate i zapis pretrage; klijent odabire sto ide u rad.
// ============================================================
import { createClient } from '@/lib/supabase/server'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { readJsonBody, JSON_BODY_LIMITS } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { discoverSources } from '@/lib/server/sources'
import { parseDiscoverRequest } from '@/lib/server/sources/request'
import { reserveSourceRequest } from '@/lib/server/sources/rate-limit'
import { linkKey, provenHits, withReadLink } from '@/lib/server/sources/source-link'
import { resolveEngineProfile, specFromProfile } from '@/lib/server/writing-engine'

export const maxDuration = 60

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

  const body = await readJsonBody(req, JSON_BODY_LIMITS.sourcesDiscover)
  if (!body.ok) return privateJson({ error: body.error }, { status: body.status })
  const parsed = parseDiscoverRequest(body.value)
  if (!parsed.ok) return privateJson({ error: parsed.error }, { status: 400 })
  const input = parsed.value

  const lookup = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId: input.projectId })
  if (!lookup.ok) return privateJson({ error: 'Projekt trenutačno nije moguće provjeriti.' }, { status: 503 })
  if (!lookup.value) return privateJson({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })

  // Profil fakulteta kao u engineu (RP11): prolazni pad paketa je 503 prije rezervacije, nikad tiha pretraga bez profila.
  let resolved
  try {
    resolved = await resolveEngineProfile({ profileId: input.profileId, unitId: input.unitId })
  } catch {
    return privateJson({ error: 'Profil fakulteta trenutno nije moguće učitati. Pokušaj ponovno za trenutak.' }, { status: 503 })
  }
  const { profile, overlay } = resolved

  const reservation = reserveSourceRequest('discover', user.id)
  if (!reservation.allowed) {
    return privateJson({ error: reservation.reason === 'rate' ? 'Previše pretraga — pričekaj minutu.' : reservation.reason === 'busy' ? 'Poslužitelj je trenutačno zauzet — pokušaj za minutu.' : 'Pretraga je već u tijeku.' }, { status: 429 })
  }
  try {
    const spec = specFromProfile({ profile, overlay, discipline: input.discipline, workType: input.workType, topic: input.topic })
    // Jezik studija (study-language.ts) iz oznake profila, njegova id-a i programa; bez poznatog profila ostaje kao prije.
    const studyText = profile ? [input.profileId, profile.label, input.program].filter(Boolean).join(' ') : undefined
    const result = await discoverSources({ spec, topic: input.topic, researchQuestion: input.researchQuestion, extraQueries: input.extraQueries, proposedConcepts: input.concepts, studyText, web: input.web, limit: input.limit, deadlineMs: 40_000 })
    // minSources: prag struke za vrstu rada; autopilot ne pise s manje izvora (profil fakulteta i sloj kao u engineu; bez profila: zadano struke).
    // Poveznica za citanje (readLink) samo za kandidate iz pogodaka koje je potpisao /api/chat; bez kljuca ostaje dosadasnje ponasanje.
    const key = linkKey()
    const binding = { userId: user.id, projectId: lookup.value.projectId }
    const proven = provenHits(input.web ?? [], binding, key)
    const linked = (list) => (Array.isArray(list) ? list.map((candidate) => withReadLink(candidate, proven, binding, key)) : list)
    const lists = { candidates: linked(result.candidates), ...(result.reserve ? { reserve: linked(result.reserve) } : {}), ...(result.maybe ? { maybe: linked(result.maybe) } : {}) }
    return privateJson({ ...result, ...lists, minSources: spec.minSources.total, projectId: lookup.value.projectId })
  } catch {
    return privateJson({ error: 'Pretraga izvora trenutno nije dostupna.' }, { status: 502 })
  } finally {
    reservation.release()
  }
}
