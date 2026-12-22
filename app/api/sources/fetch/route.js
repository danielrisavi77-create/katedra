// ============================================================
// KATEDRA — dohvat otvorenog punog teksta (OA) i ekstrakcija odlomaka
//
// Samo zakonito otvoren pristup (Unpaywall, OpenAlex, Europe PMC, CORE). Adresu za DOI ne bira klijent:
// za DOI i OpenAlex ID se OA adresa ponovno dobiva iz registara. Adresa koju posalje klijent prima se u dva slucaja:
//   - `pdfs`: PDF bez potpisa, samo s https domene sluzbenog tijela ili iz Hrcka (web-pdf-policy.ts);
//   - `links`: poveznica koju je nasla nasa pretraga, s potpisom posluzitelja (source-link.ts; odluka vlasnika 2026-12-22):
//     stranica ili PDF na bilo kojem javnom https hostu. Bez valjanog potpisa za ovog korisnika i projekt nema zahtjeva.
// Na svakom skoku vrijede javna adresa, robots.txt, granica velicine i politika izvora, a tekst mora pripadati djelu (fulltext.ts).
// Izvori iz zahtjeva citaju se usporedno; isti host dobiva zahtjeve redom s razmakom (http.ts, perHost). Odlomci se vracaju
// klijentu, koji ih sprema kroz postojeci evidence store (nema server-side pohrane i nema nove tablice).
// ============================================================
import { createClient } from '@/lib/supabase/server'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { readJsonBody, JSON_BODY_LIMITS } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { getRequestId, withRequestId } from '@/lib/observability/request-id.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { ingestOpenFullText } from '@/lib/server/sources/fulltext'
import { parseFetchRequest } from '@/lib/server/sources/request'
import { CLIENT_PDF_MESSAGE, isClientPdfAllowed } from '@/lib/server/sources/web-pdf-policy'
import { reserveSourceRequest } from '@/lib/server/sources/rate-limit'
import { linkKey, verifyLink } from '@/lib/server/sources/source-link'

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
    const read = async (key, candidate, options = {}) => {
      const got = await ingestOpenFullText({ oaPdfUrl: null, ...candidate }, { trustCandidateUrl: false, ...options, deadline })
      if (!got.ok) return { ...key, ok: false, code: got.code }
      return {
        ...key, ok: true, record: got.record, retrievedAt: got.retrievedAt,
        openAccess: { via: got.location.via, license: got.location.license, oaStatus: got.location.oaStatus, version: got.location.version, pagination: got.pagination },
      }
    }
    const signingKey = linkKey()
    const binding = { userId: user.id, projectId: lookup.value.projectId }
    const { dois, works, pdfs, links } = parsed.value
    const results = await Promise.all([
      ...dois.map((doi) => read({ doi }, { doi, title: '' })),
      // Djelo bez DOI-ja: klijent salje samo OpenAlex ID, a lokaciju, naslov i autore daje registar.
      ...works.map((openalexId) => read({ openalex: openalexId }, { doi: null, openalexId, title: '' })),
      ...pdfs.map(({ url, title, type }) => (isClientPdfAllowed(url)
        ? read({ url }, { doi: null, title, type, webPdfUrl: url }, { clientWebPdf: true })
        : { url, ok: false, code: 'forbidden_url', error: CLIENT_PDF_MESSAGE })),
      ...links.map(({ url, title, type, doi, openalex, token }) => (verifyLink(signingKey, 'read', binding, { url, title, type, doi, openalex }, token)
        ? read({ url }, { doi, openalexId: openalex, title, type, webPdfUrl: url }, { signedLink: true })
        : { url, ok: false, code: 'unproven_link' })),
    ])
    return privateJson({ projectId: lookup.value.projectId, results })
  } catch {
    return privateJson({ error: 'Dohvat punog teksta trenutačno nije dostupan.' }, { status: 502 })
  } finally {
    reservation.release()
  }
}
