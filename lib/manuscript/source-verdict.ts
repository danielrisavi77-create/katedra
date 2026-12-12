/**
 * Presuda probira relevantnosti uz izvor rada (odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora). Zajedničko za
 * klijent i server, bez tajni i bez uputa modelu: oblik zapisa, normalizacija teme i identiteta izvora i stanje izvora.
 *
 * Presudu daje i potpisuje samo server (/api/chat, zadatak source_screen; potpis u lib/server/sources/verdict-token.ts).
 * Potpis veže korisnika, projekt, temu rada (naslov), identitet izvora (id, naslov, godina), porijeklo, presudu, model i
 * vrijeme. Klijent ne može provjeriti potpis; `verdict`, `reason` i `topicKey` u zapisu su samo prikaz i ključ
 * zastarjelosti, a server vjeruje jedino tokenu. Promjena naslova rada mijenja temu, pa sve presude zastarijevaju.
 */

import { sourceProvenance } from './source-provenance'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export type ScreenVerdict = 'yes' | 'maybe' | 'no'

/** Studentovo pisano obrazloženje za korištenje vlastitog izvora kojem probir nije dao "da"; ide u izjavu o AI-ju. */
export interface SourceScreeningOverrideV1 {
  justification: string
  at: string
}

export interface ManuscriptSourceScreeningV1 {
  /** Potpis servera (`ks1.<podaci>.<potpis>`); jedino on vrijedi na serveru. */
  token: string
  /** Prikaz: presuda iz istog odgovora servera. */
  verdict: ScreenVerdict
  /** Prikaz: razlog modela. */
  reason: string
  /** Ključ teme (naslova) za koju je presuda dana; druga tema znači neprovjeren izvor. */
  topicKey: string
  model?: string
  at: string
  override?: SourceScreeningOverrideV1
}

export const SCREENING_TOKEN_PREFIX = 'ks1'
export const SCREENING_TOKEN_CHARS = 400
export const SCREENING_REASON_CHARS = 300
/** Najkraće obrazloženje za zadržavanje izvora unatoč probiru (jedna puna rečenica, ne "jer mi treba"). */
export const OVERRIDE_MIN_CHARS = 40
export const OVERRIDE_MAX_CHARS = 1_000
/** Gornja procjena cijene jednog naplaćenog probira (do 40 izvora u jednom pozivu, Haiku; MODELI_I_TROSAK.md). */
export const SCREEN_CALL_COST_LABEL = 'oko 0,003 USD'
/** Najviše izvora u jednom pozivu probira (WRITING_TASK_LIMITS.screenCandidates). */
export const SCREEN_BATCH = 40

/** Ime SSE okvira kojim /api/chat nakon naplate šalje potpisane presude probira. */
export const VERDICT_FRAME_TYPE = 'katedra_source_verdicts'

export interface SignedVerdictRow {
  id: string
  verdict: ScreenVerdict
  reason: string
  token: string
}

export interface VerdictFrame {
  type: typeof VERDICT_FRAME_TYPE
  topicKey: string
  model: string
  at: string
  verdicts: SignedVerdictRow[]
}

/** Tekst za ključeve: NFKC, mala slova, sve osim slova i brojki postaje razmak. Interpunkcija ne mijenja temu ni izvor. */
export function normalizeForKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** Tema probira: naslov rada kako ga klijent šalje u `sourceScreen.topic` (isto skraćivanje kao source-discovery). */
export function screenTopic(title: string): string {
  return title.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Normalizirana tema na koju se veže potpis. */
export function topicNormal(title: string): string {
  return normalizeForKey(screenTopic(title))
}

/** FNV-1a, 64 bita (dva 32-bitna dijela): ključ zastarjelosti za prikaz, ne sigurnost (to je potpis servera). */
function fnv64(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0xcbf29ce4
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x01000197) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

export function topicKey(title: string): string {
  return fnv64(topicNormal(title))
}

/** Godina iz zapisa izvora ("2019", "2019a", 2019); bez godine prazno. */
export function yearKey(year: string | number | null | undefined): string {
  if (year === null || year === undefined) return ''
  const match = /(1\d{3}|20\d{2}|2100)/.exec(String(year))
  return match ? match[1] : ''
}

/**
 * Identitet izvora za potpis: id, normaliziran naslov (prvih 200 znakova) i godina. Izmjena naslova ili godine nakon
 * probira poništava presudu; premještanje tokena na drugi izvor ne prolazi.
 */
export function sourceIdentity(source: { id: string; title: string; year?: string | number | null }): string {
  return JSON.stringify([source.id.trim(), normalizeForKey(source.title).slice(0, 200), yearKey(source.year)])
}

/**
 * Porijeklo za potpis i odluke probira: izvor koji je pronašla Katedra (registar ili web pretraga modelom) ili studentov.
 * Web pogodak bez potvrde registra vrijedi kao Katedrin nalaz: bez "da" izlazi iz rada i nema studentova obrazloženja.
 */
export type ScreeningOrigin = 'registry' | 'student'

export function sourceOrigin(source: Pick<ManuscriptSourceV1, 'id' | 'origin'>): ScreeningOrigin {
  return sourceProvenance(source) === 'student' ? 'student' : 'registry'
}

/**
 * Stanje izvora za temu rada, kako ga vidi klijent (potpis provjerava samo server):
 * - `unscreened`: nema presude za ovu temu (nikad provjeren, promijenjen naslov rada ili oštećen zapis); ne koristi se.
 * - `admitted`: probir je dao "da" s razlogom; izvor se koristi.
 * - `override`: studentov izvor bez "da", a student je pisano obrazložio zašto ga koristi (ide u izjavu o AI-ju).
 * - `blocked`: probir nije dao "da"; izvor se ne koristi (registar ga uklanja, studentov ostaje vidljivo blokiran).
 */
export type SourceScreeningState = 'unscreened' | 'admitted' | 'override' | 'blocked'

export function screeningState(source: ManuscriptSourceV1, title: string): SourceScreeningState {
  const screening = source.screening
  if (!screening || !screening.token || screening.topicKey !== topicKey(title)) return 'unscreened'
  if (screening.verdict === 'yes') return 'admitted'
  if (sourceOrigin(source) === 'student' && (screening.override?.justification.trim().length ?? 0) >= OVERRIDE_MIN_CHARS) return 'override'
  return 'blocked'
}

/** Izvori koje Katedra smije koristiti (šalju se uz AI zadatke i run na serveru): samo `admitted` i `override`. */
export function sourcesForAi(manuscript: Pick<ManuscriptV1, 'title' | 'sources'>): ManuscriptSourceV1[] {
  return manuscript.sources.filter((source) => {
    const state = screeningState(source, manuscript.title)
    return state === 'admitted' || state === 'override'
  })
}

/** Izvori koje treba (ponovno) provjeriti za sadašnju temu. */
export function sourcesToScreen(manuscript: Pick<ManuscriptV1, 'title' | 'sources'>): ManuscriptSourceV1[] {
  return manuscript.sources.filter((source) => screeningState(source, manuscript.title) === 'unscreened')
}

/** Zapis presude za izvor iz retka okvira servera. */
export function screeningFromRow(row: SignedVerdictRow, frame: Pick<VerdictFrame, 'topicKey' | 'model' | 'at'>): ManuscriptSourceScreeningV1 {
  return { token: row.token, verdict: row.verdict, reason: row.reason, topicKey: frame.topicKey, ...(frame.model ? { model: frame.model } : {}), at: frame.at }
}

const VERDICTS: ReadonlySet<string> = new Set(['yes', 'maybe', 'no'])

/** Strogo čitanje okvira presuda iz SSE odgovora; sve neispravno ispada (izvor tada ostaje neprovjeren). */
export function parseVerdictFrame(raw: unknown): VerdictFrame | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (value.type !== VERDICT_FRAME_TYPE || typeof value.topicKey !== 'string' || !Array.isArray(value.verdicts)) return null
  const verdicts: SignedVerdictRow[] = []
  for (const item of value.verdicts) {
    const row = (item ?? {}) as Record<string, unknown>
    if (typeof row.id !== 'string' || typeof row.token !== 'string' || typeof row.verdict !== 'string' || !VERDICTS.has(row.verdict)) continue
    if (!row.token.startsWith(`${SCREENING_TOKEN_PREFIX}.`) || row.token.length > SCREENING_TOKEN_CHARS) continue
    verdicts.push({ id: row.id, verdict: row.verdict as ScreenVerdict, reason: typeof row.reason === 'string' ? row.reason.slice(0, SCREENING_REASON_CHARS) : '', token: row.token })
  }
  return {
    type: VERDICT_FRAME_TYPE,
    topicKey: value.topicKey,
    model: typeof value.model === 'string' ? value.model.slice(0, 120) : '',
    at: typeof value.at === 'string' ? value.at.slice(0, 40) : '',
    verdicts,
  }
}

/** Valjan oblik zapisa presude u pohranjenom rukopisu (backup, IndexedDB, sinkronizacija); inače se zapis odbacuje. */
export function validScreening(value: unknown): value is ManuscriptSourceScreeningV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const s = value as Record<string, unknown>
  const short = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
  if (!short(s.token, SCREENING_TOKEN_CHARS) || !(s.token as string).startsWith(`${SCREENING_TOKEN_PREFIX}.`)) return false
  if (typeof s.verdict !== 'string' || !VERDICTS.has(s.verdict)) return false
  if (!short(s.reason, SCREENING_REASON_CHARS) || !short(s.topicKey, 40) || !short(s.at, 40)) return false
  if (s.model !== undefined && !short(s.model, 120)) return false
  if (s.override !== undefined) {
    const o = s.override as Record<string, unknown> | null
    if (!o || typeof o !== 'object' || !short(o.justification, OVERRIDE_MAX_CHARS) || !short(o.at, 40)) return false
  }
  return true
}

/** Promjena popisa izvora nakon probira: nove presude po id-u i izvori koje treba ukloniti iz rada. */
export interface SourceScreeningUpdate {
  screenings: Record<string, ManuscriptSourceScreeningV1>
  remove: string[]
}

export function applyScreeningUpdate(sources: readonly ManuscriptSourceV1[], update: SourceScreeningUpdate): ManuscriptSourceV1[] {
  const remove = new Set(update.remove)
  return sources.filter((source) => !remove.has(source.id)).map((source) => {
    const screening = update.screenings[source.id]
    return screening ? { ...source, screening } : source
  })
}

/** Studentovo obrazloženje za izvor bez "da" (samo studentov izvor s presudom za ovu temu). */
export function withOverride(source: ManuscriptSourceV1, justification: string, at: string): ManuscriptSourceV1 | null {
  const text = justification.replace(/\s+/g, ' ').trim().slice(0, OVERRIDE_MAX_CHARS)
  if (!source.screening || sourceOrigin(source) !== 'student' || source.screening.verdict === 'yes' || text.length < OVERRIDE_MIN_CHARS) return null
  return { ...source, screening: { ...source.screening, override: { justification: text, at } } }
}

export const VERDICT_LABEL: Readonly<Record<ScreenVerdict, string>> = {
  yes: 'relevantan za temu',
  maybe: 'relevantnost nije potvrđena',
  no: 'nije relevantan za temu',
}
