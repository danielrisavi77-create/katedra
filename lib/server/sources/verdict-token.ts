/**
 * Potpis presude probira relevantnosti (samo server). Odluka vlasnika 2026-12-12: "Nerelevantnih izvora mora biti uvijek
 * 0 %". Server jedini daje presudu (/api/chat, source_screen, nakon naplate) i jedini je provjerava wherever se izvori
 * koriste (svi zadaci pisanja u /api/chat i zamrzavanje runa u /api/agent-runs). Bez sheme baze: presuda živi u zapisu
 * izvora u rukopisu (lib/manuscript/source-verdict.ts), a vrijedi samo uz valjan HMAC.
 *
 * Potpis (HMAC-SHA256) pokriva: korisnika, kanonski projekt, normaliziranu temu (naslov rada), identitet izvora (id,
 * naslov, godina), porijeklo (registar ili student) te podatke tokena (presuda, model, vrijeme). Korisnik i projekt nisu
 * zapisani u tokenu (nema identifikatora u izvozu rukopisa), nego ulaze u potpis iz sesije i projekta zahtjeva.
 *
 * Ključ: izveden iz postojeće tajne SUPABASE_SERVICE_ROLE_KEY (obvezna u produkciji, samo server); nova tajna nije
 * potrebna. Bez nje probir i svaki zadatak s izvorima staju (503), nikad prolaz bez provjere. Rotacija tog ključa
 * poništava sve presude (izvori se ponovno provjeravaju, naplaćeno).
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

import {
  OVERRIDE_MIN_CHARS, SCREENING_REASON_CHARS, SCREENING_TOKEN_CHARS, SCREENING_TOKEN_PREFIX, VERDICT_FRAME_TYPE,
  sourceIdentity, sourceOrigin, topicKey, topicNormal,
  type ScreenVerdict, type SignedVerdictRow, type VerdictFrame,
} from '../../manuscript/source-verdict'
import type { ScreenCandidateSnapshot } from '../../manuscript/ai-task-contract'
import { parseScreenAnswer, SCREEN_REASON_MIN } from '../../manuscript/source-screening'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import type { SourceProvenance } from '../../manuscript/source-provenance'

const KEY_LABEL = 'katedra/source-screening/v1'
const VERDICTS: ReadonlySet<string> = new Set(['yes', 'maybe', 'no'])

/** Ključ potpisa ili null kad tajna nije postavljena (pozivatelj tada odbija: 503). */
export function screeningKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const secret = env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!secret || secret.startsWith('REPLACE_')) return null
  return createHmac('sha256', secret).update(KEY_LABEL).digest()
}

export interface VerdictBinding {
  userId: string
  projectId: string
  /** Naslov rada; potpis veže normaliziranu temu (topicNormal). */
  title: string
}

interface TokenPayload { d: ScreenVerdict; m: string; at: string }

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url')

function mac(key: Buffer, binding: VerdictBinding, identity: string, origin: SourceProvenance, payload: string): Buffer {
  return createHmac('sha256', key).update(JSON.stringify([SCREENING_TOKEN_PREFIX, binding.userId, binding.projectId, topicNormal(binding.title), identity, origin, payload])).digest()
}

export function signVerdict(key: Buffer, binding: VerdictBinding, source: { id: string; title: string; year?: string | number | null; origin: SourceProvenance }, verdict: ScreenVerdict, model: string, at: string): string {
  const payload = b64(JSON.stringify({ d: verdict, m: model.slice(0, 80), at } satisfies TokenPayload))
  return `${SCREENING_TOKEN_PREFIX}.${payload}.${b64(mac(key, binding, sourceIdentity(source), source.origin, payload))}`
}

/** Presuda iz tokena ako je potpis valjan za ovaj izvor, korisnika, projekt i temu; inače null. */
export function verifyVerdict(key: Buffer, binding: VerdictBinding, source: ManuscriptSourceV1, token: string | undefined): TokenPayload | null {
  if (typeof token !== 'string' || token.length > SCREENING_TOKEN_CHARS) return null
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== SCREENING_TOKEN_PREFIX || !parts[1] || !parts[2]) return null
  const expected = mac(key, binding, sourceIdentity(source), sourceOrigin(source), parts[1])
  const given = Buffer.from(parts[2], 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof payload.d !== 'string' || !VERDICTS.has(payload.d) || typeof payload.m !== 'string' || typeof payload.at !== 'string') return null
    return { d: payload.d as ScreenVerdict, m: payload.m, at: payload.at }
  } catch { return null }
}

export type RefusalCode = 'unscreened' | 'invalid' | 'stale_topic' | 'not_relevant'

export interface SourceRefusal { id: string; title: string; code: RefusalCode }
export interface SourceOverride { id: string; title: string; verdict: ScreenVerdict; justification: string }

export type AdmissionResult =
  | { ok: true; overrides: SourceOverride[] }
  | { ok: false; reason: 'unavailable' }
  | { ok: false; reason: 'refused'; refused: SourceRefusal[] }

/**
 * Smije li server koristiti izvore rukopisa: svaki izvor mora imati valjan potpisan "da" za ovu temu, ili (samo
 * studentov izvor) valjanu presudu uz studentovo pisano obrazloženje. Izvor iz registra bez "da" nikad ne prolazi.
 */
export function admitSources(manuscript: Pick<ManuscriptV1, 'title' | 'sources'>, binding: Omit<VerdictBinding, 'title'>, key: Buffer | null): AdmissionResult {
  const sources = Array.isArray(manuscript.sources) ? manuscript.sources : []
  if (!sources.length) return { ok: true, overrides: [] }
  if (!key) return { ok: false, reason: 'unavailable' }
  const full: VerdictBinding = { ...binding, title: manuscript.title }
  const currentKey = topicKey(manuscript.title)
  const refused: SourceRefusal[] = []
  const overrides: SourceOverride[] = []
  for (const source of sources) {
    const token = source.screening?.token
    const title = source.title.slice(0, 200)
    if (!token) { refused.push({ id: source.id, title, code: 'unscreened' }); continue }
    const payload = verifyVerdict(key, full, source, token)
    if (!payload) {
      // Ključ teme iz zapisa (prikaz) služi samo jasnijoj poruci; odluku donosi potpis.
      const stale = typeof source.screening?.topicKey === 'string' && source.screening.topicKey !== '' && source.screening.topicKey !== currentKey
      refused.push({ id: source.id, title, code: stale ? 'stale_topic' : 'invalid' })
      continue
    }
    if (payload.d === 'yes') continue
    const justification = source.screening?.override?.justification.trim() ?? ''
    if (sourceOrigin(source) === 'student' && justification.length >= OVERRIDE_MIN_CHARS) {
      overrides.push({ id: source.id, title, verdict: payload.d, justification })
      continue
    }
    refused.push({ id: source.id, title, code: 'not_relevant' })
  }
  return refused.length ? { ok: false, reason: 'refused', refused } : { ok: true, overrides }
}

/** Poruka studentu za odbijen zahtjev (hrvatski, bez teksta rukopisa). */
export function refusalMessage(refused: readonly SourceRefusal[]): string {
  const n = refused.length
  const word = n === 1 ? 'izvor nema' : n >= 2 && n <= 4 ? 'izvora nemaju' : 'izvora nema'
  return `${n} ${word} valjanu provjeru relevantnosti za temu rada (nikad provjereni, promijenjen naslov rada ili izmijenjen izvor). Katedra koristi samo izvore relevantne za temu: u Literaturi pokreni "Provjeri relevantnost izvora" (ili "Ponovno provjeri sve izvore" kad nijedan izvor nije označen kao neprovjeren) pa pokušaj ponovno.`
}

/**
 * Potpisane presude iz odgovora modela, istim pravilima kao applyModelScreening: "da" vrijedi samo uz razlog od bar
 * SCREEN_REASON_MIN znakova (inače "možda"); id koji nije dan, nepoznata ocjena i dvostruka ocjena istog id-a ne dobivaju
 * presudu (izvor ostaje neprovjeren).
 */
export function signScreenAnswer(input: {
  key: Buffer
  binding: VerdictBinding
  candidates: readonly ScreenCandidateSnapshot[]
  answer: string
  model: string
  at: string
}): VerdictFrame {
  const rows = parseScreenAnswer(input.answer)
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  const verdicts: SignedVerdictRow[] = []
  for (const candidate of input.candidates) {
    if (counts.get(candidate.id) !== 1) continue
    const row = rows.find((item) => item.id === candidate.id)
    if (!row) continue
    const reason = row.reason.trim().slice(0, SCREENING_REASON_CHARS)
    const verdict: ScreenVerdict = row.verdict === 'yes' && reason.length < SCREEN_REASON_MIN ? 'maybe' : row.verdict
    const origin: SourceProvenance = candidate.origin === 'student' ? 'student' : 'registry'
    verdicts.push({ id: candidate.id, verdict, reason, token: signVerdict(input.key, input.binding, { id: candidate.id, title: candidate.title, year: candidate.year ?? null, origin }, verdict, input.model, input.at) })
  }
  return { type: VERDICT_FRAME_TYPE, topicKey: topicKey(input.binding.title), model: input.model, at: input.at, verdicts }
}

export function encodeVerdictFrame(frame: VerdictFrame): string {
  return `event: ${VERDICT_FRAME_TYPE}\ndata: ${JSON.stringify(frame)}\n\n`
}

/**
 * Obrazloženja iz rukopisa zamrznutog uz run na serveru (lib/agents/autopilot-run). Prikazna presuda u zapisu nije
 * potpisana, pa joj se ne vjeruje: izostavlja se samo izvor čiji potpis (kad je ključ dostupan) potvrdi "da"; svaki
 * drugi studentov izvor s obrazloženjem ide u izjavu (više objave nikad ne šteti, manje bi sakrilo obrazloženje).
 */
export function frozenOverrides(manuscript: Pick<ManuscriptV1, 'title' | 'sources'>, binding: Omit<VerdictBinding, 'title'>, key: Buffer | null = screeningKey()): SourceOverride[] {
  return (Array.isArray(manuscript.sources) ? manuscript.sources : []).flatMap((source) => {
    const justification = source.screening?.override?.justification.trim() ?? ''
    if (sourceOrigin(source) !== 'student' || justification.length < OVERRIDE_MIN_CHARS) return []
    const verified = key ? verifyVerdict(key, { ...binding, title: manuscript.title }, source, source.screening?.token) : null
    if (verified?.d === 'yes') return []
    return [{ id: source.id, title: source.title.slice(0, 200), verdict: verified?.d === 'no' ? 'no' as const : 'maybe' as const, justification }]
  })
}

/**
 * Odlomak za izjavu o korištenju AI-ja: studentovi izvori zadržani unatoč probiru, s njegovim obrazloženjem. Server ga
 * dodaje iza teksta modela, pa izjava uvijek sadrži odluku i obrazloženje (model ga ne može izostaviti).
 */
export function overrideStatement(overrides: readonly SourceOverride[]): string {
  if (!overrides.length) return ''
  const lines = overrides.map((item) => `- „${item.title}" (probir relevantnosti: ${item.verdict === 'no' ? 'nije relevantan za temu' : 'relevantnost nije potvrđena'}). Moje obrazloženje: ${item.justification}`)
  return ['', '', 'Izvori koje sam zadržao unatoč probiru relevantnosti (Katedrin AI probir nije potvrdio njihovu relevantnost za temu; odluka i obrazloženje su moji):', ...lines].join('\n')
}
