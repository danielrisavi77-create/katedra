// Ocjena relevantnosti kandidata modelom (uloga "checks", Haiku). Kandidati, tema i pitanje su ograda podataka
// (nikad uputa); odgovor je strogi JSON s ocjenom i razlogom po id-u. Model ne dodaje izvore: id koji nije dan
// odbacuje screenCandidates. Bez modela vrijedi stroga deterministicka presuda (concepts.ts).
// Poziv modela dolazi izvana (CompleteFn); ruta /api/sources/discover nema put naplate i ne zove model.
import { fenceData, DATA_RULE } from '../writing-engine/fence'
import type { ScreenFn, ScreenRequest } from './screen'

export const SCREEN_ROLE = 'checks' as const
export const SCREEN_STEP = 'probir'
/** Sazetak po kandidatu (znakova): dovoljno za presudu, malo za trosak. */
export const SCREEN_ABSTRACT_CHARS = 500
/** Po kandidatu oko 40 tokena izlaza (id, ocjena, kratak razlog). */
export function screenMaxOutputTokens(items: number): number { return Math.min(8000, 200 + items * 60) }

export interface ScreenPrompt { system: string; messages: Array<{ role: 'user'; content: string }>; maxOutputTokens: number }

export function buildScreenPrompt(request: ScreenRequest): ScreenPrompt {
  const system = [
    'Ti si pomoćnik za probir literature za akademski rad. Ne pišeš tekst rada i ne predlažeš nove izvore.',
    DATA_RULE,
    'Zadatak: za SVAKI dani kandidat (id) odluči je li relevantan za temu i istraživačko pitanje rada.',
    '"da": izvor izravno nosi dio rada (teorijski okvir, pojam teme, slučaj ili pravni okvir koji tema imenuje). "mozda": dodiruje temu, ali nije jasno nosi li ijedan dio rada. "ne": druga tema ili samo opća riječ iz teme.',
    'Budi strog: kad nisi siguran, odgovori "mozda". Rad o drugoj politici, zemlji ili pojavi koji samo spominje pojam teme je "ne".',
    'Razlog (najviše 20 riječi, hrvatski) imenuje dio rada koji izvor nosi, jednim od zadanih pojmova teme ili dijelom pitanja, npr. "teorijski okvir: intergovernmentalizam" ili "pravni okvir: odlučivanje u ZVSP-u".',
    'Odgovori ISKLJUČIVO JSON-om oblika {"ocjene":[{"id":"...","ocjena":"da|mozda|ne","razlog":"..."}]}, bez ikakvog drugog teksta.',
  ].join('\n')
  const items = request.items.map((i) => JSON.stringify({ id: i.id, naslov: i.title, godina: i.year, sazetak: (i.abstract ?? '').slice(0, SCREEN_ABSTRACT_CHARS) || null })).join('\n')
  const parts = [fenceData('tema', request.topic)]
  if (request.researchQuestion?.trim()) parts.push(fenceData('istrazivacko pitanje', request.researchQuestion))
  if (request.aspects?.length) parts.push(fenceData('pojmovi teme', request.aspects.join('\n')))
  if (request.inclusion.length) parts.push(fenceData('ukljuci', request.inclusion.join('\n')))
  if (request.exclusion.length) parts.push(fenceData('iskljuci', request.exclusion.join('\n')))
  parts.push(fenceData('kandidati (jedan JSON po retku)', items))
  return { system, messages: [{ role: 'user', content: parts.join('\n\n') }], maxOutputTokens: screenMaxOutputTokens(request.items.length) }
}

const VERDICT: Readonly<Record<string, 'yes' | 'maybe' | 'no'>> = { da: 'yes', mozda: 'maybe', 'možda': 'maybe', ne: 'no' }

/** Strogo parsiranje: JSON (i u ogradi ```), samo poznate ocjene; sve ostalo se odbacuje (kandidat ostaje bez ocjene). */
export function parseScreenAnswer(text: string): Array<{ id: string; verdict: 'yes' | 'maybe' | 'no'; reason: string }> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = (fenced ? fenced[1] : text).trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  let raw: unknown
  try { raw = JSON.parse(body.slice(start, end + 1)) } catch { return [] }
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { ocjene?: unknown }).ocjene) ? (raw as { ocjene: unknown[] }).ocjene : []
  const out: Array<{ id: string; verdict: 'yes' | 'maybe' | 'no'; reason: string }> = []
  for (const entry of list) {
    const e = (entry ?? {}) as Record<string, unknown>
    const verdict = typeof e.ocjena === 'string' ? VERDICT[e.ocjena.trim().toLowerCase()] : undefined
    if (typeof e.id !== 'string' || !verdict) continue
    out.push({ id: e.id, verdict, reason: typeof e.razlog === 'string' ? e.razlog : '' })
  }
  return out
}

export type ScreenCompleteFn = (prompt: ScreenPrompt) => Promise<string>

/** ScreenFn za discoverSources iz funkcije koja zove model uloge "checks" (usmjerivac modela). */
export function createModelScreen(complete: ScreenCompleteFn): ScreenFn {
  return async (request) => parseScreenAnswer(await complete(buildScreenPrompt(request)))
}
