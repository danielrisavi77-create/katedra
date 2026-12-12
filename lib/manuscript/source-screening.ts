/**
 * Probir izvora modelom (uloga "checks") i prijedlog pojmova teme: oblik podataka i strogo parsiranje odgovora, zajedno
 * za klijent (korak izvora u autopilotu) i server (/api/chat, benchmark). Ovdje nema teksta uputa modelu: uputu gradi
 * server (lib/server/sources/screen-prompt.ts). Model nikad ne dodaje izvor ni metapodatak: vrijede samo ocjene za DANE
 * id-ove, a u rad ide samo izvor koji je relevantan po pojmovima teme (presuda registra) I koji model prihvati s razlogom.
 */

export type ScreenVerdictKind = 'yes' | 'maybe' | 'no'
export interface ScreenAnswerRow { id: string; verdict: ScreenVerdictKind; reason: string }
export interface ProposedConceptRow { hr: string; en: string; strong: boolean }

const VERDICT: Readonly<Record<string, ScreenVerdictKind>> = { da: 'yes', mozda: 'maybe', 'možda': 'maybe', ne: 'no' }

/** JSON objekt iz odgovora (i u ogradi ```), ili null. */
function jsonObject(text: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = (fenced ? fenced[1] : text).trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const raw = JSON.parse(body.slice(start, end + 1)) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null
  } catch { return null }
}

/**
 * Cijeli retci iz odrezanog odgovora (granica izlaza ili granica walleta presijece JSON): samo potpuni ravni objekti
 * nakon kljuca "ocjene", svaki parsiran zasebno. Odrezan zadnji redak nije objekt pa ispada (kandidat ostaje bez ocjene,
 * dakle "mozda"); placeni probir tako ne propada cijeli zbog jednog presjecenog retka.
 */
function salvageRows(text: string): unknown[] {
  const at = text.indexOf('"ocjene"')
  if (at < 0) return []
  const rows: unknown[] = []
  for (const match of text.slice(at).matchAll(/\{[^{}]*\}/g)) {
    try { rows.push(JSON.parse(match[0]) as unknown) } catch { /* nepotpun ili neispravan redak ispada */ }
  }
  return rows
}

/** Strogo parsiranje probira: samo poznate ocjene; sve ostalo se odbacuje (kandidat ostaje bez ocjene). */
export function parseScreenAnswer(text: string): ScreenAnswerRow[] {
  const raw = jsonObject(text)
  const list = raw ? (Array.isArray(raw.ocjene) ? raw.ocjene : []) : salvageRows(text)
  const out: ScreenAnswerRow[] = []
  for (const entry of list) {
    const e = (entry ?? {}) as Record<string, unknown>
    const verdict = typeof e.ocjena === 'string' ? VERDICT[e.ocjena.trim().toLowerCase()] : undefined
    if (typeof e.id !== 'string' || !verdict) continue
    const reason = typeof e.razlog === 'string' ? e.razlog.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    out.push({ id: e.id, verdict: downgradeAgeOnlyNo(verdict, reason), reason })
  }
  return out
}

/** Razlog "ne" koji govori o starosti ili vremenskom prozoru (npr. "izvan vremenskog prozora", "prestar"). */
const AGE_REASON = /vremensk\w*\s+prozor|izvan\s+(?:zadanog\s+)?(?:razdoblja|prozora)|zastarj|prestar|prije\s+(?:1[89]|20)\d\d|starije\s+od|starost|stariji\s+rad|older\s+than|outdated/i
/** Razlog koji govori o nerelevantnosti ili neprovjerljivosti: takav "ne" ostaje "ne" (vlasnicko pravilo: 0 % nerelevantnih). */
const IRRELEVANT_REASON = /druga\s+tema|drugu\s+temu|nerelevant|irelevant|nije\s+relevant|ne\s+odnosi|ne\s+obra[đd]uje|izvan\s+teme|samo\s+op[ćc]a|bez\s+autora|nema\s+autora|ne\s+mo[žz]e\s+se\s+(?:otvoriti|provjeriti)|neprovjer|enciklopedij|off[- ]topic|unrelated/i

/** Starost sama nikad nije razlog za "ne": takav "ne" postaje "mozda" (razlog ostaje vidljiv studentu). */
export function downgradeAgeOnlyNo(verdict: ScreenAnswerRow['verdict'], reason: string): ScreenAnswerRow['verdict'] {
  return verdict === 'no' && AGE_REASON.test(reason) && !IRRELEVANT_REASON.test(reason) ? 'maybe' : verdict
}

/** Najvise pojmova koje model smije predloziti i najdulji oblik (znakova). Server ih jos provjerava (concepts.ts). */
export const CONCEPT_PROPOSAL_MAX = 8
export const CONCEPT_FORM_CHARS = 80

/** Strogo parsiranje prijedloga pojmova: {"pojmovi":[{"hr":"...","en":"...","jak":true}]}. */
export function parseConceptAnswer(text: string): ProposedConceptRow[] {
  const raw = jsonObject(text)
  const list = raw && Array.isArray(raw.pojmovi) ? raw.pojmovi : []
  const out: ProposedConceptRow[] = []
  for (const entry of list) {
    const e = (entry ?? {}) as Record<string, unknown>
    const hr = typeof e.hr === 'string' ? e.hr.replace(/\s+/g, ' ').trim() : ''
    const en = typeof e.en === 'string' ? e.en.replace(/\s+/g, ' ').trim() : ''
    if (!hr || !en || hr.length > CONCEPT_FORM_CHARS || en.length > CONCEPT_FORM_CHARS) continue
    out.push({ hr, en, strong: e.jak === true })
    if (out.length >= CONCEPT_PROPOSAL_MAX) break
  }
  return out
}

/** Najmanje znakova razloga modela da "da" vrijedi (prazan ili simbolican razlog nije razlog). */
export const SCREEN_REASON_MIN = 8

export interface ScreenableCandidate { id: string; relevanceReason?: string }

/**
 * Odluka o ulasku u rad nakon probira. `candidates` (odabir registra) i `reserve` (ostali izvori koji pogadaju jezgru
 * teme) su vec relevantni po pojmovima; od njih u rad ide samo onaj kojem je model dao "da" s razlogom, redom:
 * najprije odabir registra, zatim pricuva, najvise `limit`. Bez ocjene, "mozda" i "da" bez razloga idu na "mozda";
 * "ne" ispada. Dvostruka ili proturjecna ocjena istog id-a vrijedi kao da ocjene nema. Nikad se ne dopunjuje.
 */
export function applyModelScreening<T extends ScreenableCandidate>(input: { candidates: readonly T[]; reserve?: readonly T[]; answer: readonly ScreenAnswerRow[]; limit: number }): { accepted: T[]; maybe: T[]; rejected: T[] } {
  const byId = new Map<string, ScreenAnswerRow | null>()
  for (const row of input.answer) byId.set(row.id, byId.has(row.id) ? null : row)
  const accepted: T[] = []
  const maybe: T[] = []
  const rejected: T[] = []
  const seen = new Set<string>()
  for (const c of [...input.candidates, ...(input.reserve ?? [])]) {
    if (seen.has(c.id)) continue
    seen.add(c.id)
    const row = byId.get(c.id) ?? null
    const reason = row?.reason.trim() ?? ''
    if (row?.verdict === 'no') { rejected.push(withReason(c, row.reason)); continue }
    if (row?.verdict === 'yes' && reason.length >= SCREEN_REASON_MIN && accepted.length < input.limit) { accepted.push(withReason(c, reason)); continue }
    maybe.push(withReason(c, row ? reason : 'Nije ocijenjeno.'))
  }
  return { accepted, maybe, rejected }
}

function withReason<T extends ScreenableCandidate>(c: T, reason: string): T {
  if (!reason) return c
  return { ...c, relevanceReason: `${c.relevanceReason ?? ''} Probir: ${reason}`.trim() }
}
