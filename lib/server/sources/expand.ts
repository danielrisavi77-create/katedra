// Sirenje upita modelom (uloga "checks", Haiku): model vraca samo kratke hrvatske i engleske kljucne upite kao JSON.
// Tema je ograda podataka (nikad uputa), izlaz je malen, a odgovor se strogo parsira i filtrira u expandQueries.
// Model nikad ne dodaje izvore; bez modela ostaje deterministicki graditelj (queries.ts).
// Poziv modela dolazi izvana (CompleteFn): ruta /api/sources/discover nema put naplate ni model, pa je ovo
// namjerno izbirno iza kuke `expand` (ExpandFn) dok se ne odluci o naplati; datoteke-nacin ga koristi izravno.
import { fenceData, DATA_RULE } from '../writing-engine/fence'
import type { PaperSpec } from '../writing-engine/paper-spec'
import type { ExpandFn } from './screen'

/** Granica izlaza: samo nekoliko kratkih upita. */
export const EXPAND_MAX_OUTPUT_TOKENS = 300
export const EXPAND_ROLE = 'checks' as const

export interface ExpandMessage { role: 'user'; content: string }
export interface ExpandPrompt { system: string; messages: ExpandMessage[]; maxOutputTokens: number }

export function buildExpandPrompt(input: { topic: string; researchQuestion?: string; seeds?: string[] }): ExpandPrompt {
  const system = [
    'Ti si pomocnik za pretrazivanje znanstvenih baza (OpenAlex, Crossref, Hrcak). Ne pises tekst rada i ne predlazes izvore.',
    DATA_RULE,
    'Zadatak: iz teme (i istrazivackog pitanja) predlozi kratke kljucne upite za trazilice znanstvenih radova.',
    'Pravila: svaki upit ima 2 do 5 pojmova, bez recenica, navodnika, operatora i adresa; pojmovi u osnovnom obliku.',
    'Daj najvise 4 hrvatska i 4 engleska upita; ukljuci temeljne pojmove struke (npr. autore i teorijske nazive pojmova) kad ih znas.',
    'Odgovori ISKLJUCIVO JSON-om oblika {"hr":["..."],"en":["..."]}, bez ikakvog drugog teksta.',
  ].join('\n')
  const parts = [fenceData('tema', input.topic)]
  if (input.researchQuestion?.trim()) parts.push(fenceData('istrazivacko pitanje', input.researchQuestion))
  if (input.seeds?.length) parts.push(fenceData('vec postojeci upiti', input.seeds.join('\n')))
  return { system, messages: [{ role: 'user', content: parts.join('\n\n') }], maxOutputTokens: EXPAND_MAX_OUTPUT_TOKENS }
}

/** Strogo parsiranje odgovora modela: JSON (i u ogradi ```), samo nizovi tekstova; sve ostalo je prazno. */
export function parseExpandAnswer(text: string): { hr: string[]; en: string[] } {
  const empty = { hr: [] as string[], en: [] as string[] }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = (fenced ? fenced[1] : text).trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return empty
  let raw: unknown
  try { raw = JSON.parse(body.slice(start, end + 1)) } catch { return empty }
  const pick = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return { hr: pick(o.hr), en: pick(o.en) }
}

/** Hrvatski i engleski upiti naizmjence (oba jezika dobiju mjesto i kad ih se uzme samo nekoliko). */
export function interleaveAnswer(answer: { hr: string[]; en: string[] }): string[] {
  const out: string[] = []
  for (let i = 0; i < Math.max(answer.hr.length, answer.en.length); i += 1) { if (answer.hr[i]) out.push(answer.hr[i]); if (answer.en[i]) out.push(answer.en[i]) }
  return out
}

/** Funkcija koja posalje poruke modelu uloge "checks" i vrati tekst odgovora. */
export type CompleteFn = (prompt: ExpandPrompt) => Promise<string>

export function createModelExpand(complete: CompleteFn, extra: { researchQuestion?: string } = {}): ExpandFn {
  return async ({ topic, seeds }) => {
    const answer = parseExpandAnswer(await complete(buildExpandPrompt({ topic, seeds, researchQuestion: extra.researchQuestion })))
    return interleaveAnswer(answer)
  }
}

/** Upiti iz odgovora modela idu na pocetak popisa upita u specifikaciji (prikaz u uputi za plan); najvise 6 po jeziku. */
export function withModelQueries(spec: PaperSpec, answer: { hr: string[]; en: string[] }): PaperSpec {
  const merge = (model: string[], own: string[]) => [...new Set([...model.map((q) => q.trim()).filter((q) => q.length >= 3 && q.length <= 160 && !/https?:\/\//i.test(q)), ...own])].slice(0, 6)
  return { ...spec, researchPlan: { ...spec.researchPlan, queries: { hr: merge(answer.hr, spec.researchPlan.queries.hr), en: merge(answer.en, spec.researchPlan.queries.en) } } }
}
