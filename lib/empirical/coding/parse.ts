// Parseri odgovora modela za empirijski modul (E3 do E5). Model PREDLAŽE; kod odlučuje što vrijedi:
// - kod mora biti vrijednost iz kodne knjige te varijable (nepoznat kod je nevažeći),
// - navod mora biti doslovni podniz jedinice (text.ts), inače je kod nevažeći,
// - jedinica i varijabla moraju biti iz poslane serije i knjige; dvostruka dodjela iste ćelije poništava obje.
// Svaka ćelija (jedinica x varijabla) serije završi kao "kodirano" ili "nekodirano" s razlogom; ništa se ne ispušta tiho.
import { codeInVariable, UNDETERMINED_CODE, validateCodebook, variableById, type Codebook, type CodebookValidation } from './codebook'
import { hasExactKeys, parseStrictJson, type StrictJsonFailure } from './strict-json'
import { locateVerbatim, normalizeWithMap, type VerbatimFailure, type VerbatimSpan } from './text'
import type { UnitProposal } from './units'

export type CoderRole = 'A' | 'B'

/** Jedinica u seriji: kratka oznaka (u1, u2, ...) umjesto hasha, da model ne može kodirati jedinicu izvan serije. */
export interface CodingBatchUnit {
  ref: string
  unitId: string
  text: string
}

export type CodeRejectionReason = 'unknown_unit' | 'unknown_variable' | 'unknown_code' | VerbatimFailure | 'duplicate_assignment' | 'invalid_entry'
export type UncodedReason = 'parse_error' | 'missing' | Exclude<CodeRejectionReason, 'unknown_unit' | 'unknown_variable'>

export type CellCode =
  | { status: 'coded'; value: string; quote: string | null; quoteSpan: VerbatimSpan | null }
  | { status: 'uncoded'; reason: UncodedReason }

/** Kodovi jednog kodera za jednu jedinicu, vezani uz verziju knjige i model koji je STVARNO kodirao. */
export interface UnitCodes {
  unitId: string
  codebookVersion: string
  coder: CoderRole
  model: string
  provider: string
  cells: Record<string, CellCode>
}

export interface RejectedEntry {
  index: number
  unitRef: string | null
  variable: string | null
  reason: CodeRejectionReason
}

export interface CodingParseResult {
  /** Cijeli odgovor je odbijen (sve ćelije serije su 'parse_error'). */
  fatal: StrictJsonFailure | 'schema' | null
  units: UnitCodes[]
  rejected: RejectedEntry[]
}

export const MAX_RESPONSE_ENTRIES = 1_000

export function batchUnits(units: ReadonlyArray<{ unitId: string; text: string }>): CodingBatchUnit[] {
  return units.map((unit, index) => ({ ref: `u${index + 1}`, unitId: unit.unitId, text: unit.text }))
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Provjera koda i navoda za jednu ćeliju; `allowed` sužava vrijednosti (arbitraža). */
function checkCode(unitText: string, variableCodes: { has: (code: string) => boolean }, value: unknown, quote: unknown): { ok: true; value: string; quote: string | null; quoteSpan: VerbatimSpan | null } | { ok: false; reason: Exclude<CodeRejectionReason, 'unknown_unit' | 'unknown_variable' | 'duplicate_assignment'> } {
  if (typeof value !== 'string') return { ok: false, reason: 'invalid_entry' }
  if (!variableCodes.has(value)) return { ok: false, reason: 'unknown_code' }
  if (quote === null && value === UNDETERMINED_CODE) return { ok: true, value, quote: null, quoteSpan: null }
  const found = locateVerbatim(normalizeWithMap(unitText), quote)
  if (found.ok === false) return { ok: false, reason: found.reason }
  return { ok: true, value, quote: unitText.slice(found.span.offset, found.span.offset + found.span.length), quoteSpan: found.span }
}

/**
 * Odgovor kodera: `{"codes":[{"unit":"u1","variable":"...","value":"...","quote":"..."}]}`. Navod se sprema kao isječak
 * jedinice (doslovno iz arhive), ne kao tekst modela.
 */
export function parseCodingResponse(text: unknown, context: { batch: readonly CodingBatchUnit[]; codebook: Codebook; codebookVersion: string; coder: CoderRole; model: string; provider: string }): CodingParseResult {
  const { batch, codebook } = context
  const cells = new Map<string, Map<string, CellCode>>()
  for (const unit of batch) cells.set(unit.ref, new Map())
  const finish = (fatal: CodingParseResult['fatal'], rejected: RejectedEntry[]): CodingParseResult => ({
    fatal,
    rejected,
    units: batch.map((unit) => {
      const known = cells.get(unit.ref) as Map<string, CellCode>
      const out: Record<string, CellCode> = {}
      for (const variable of codebook.variables) out[variable.id] = fatal ? { status: 'uncoded', reason: 'parse_error' } : known.get(variable.id) ?? { status: 'uncoded', reason: 'missing' }
      return { unitId: unit.unitId, codebookVersion: context.codebookVersion, coder: context.coder, model: context.model, provider: context.provider, cells: out }
    }),
  })
  const parsed = parseStrictJson(text)
  if (parsed.ok === false) return finish(parsed.reason, [])
  if (!hasExactKeys(parsed.value, ['codes']) || !Array.isArray(parsed.value.codes) || parsed.value.codes.length > MAX_RESPONSE_ENTRIES) return finish('schema', [])
  const entries = parsed.value.codes as unknown[]
  const byRef = new Map(batch.map((unit) => [unit.ref, unit]))
  const rejected: RejectedEntry[] = []
  const counts = new Map<string, number>()
  const cellKey = (ref: string, variable: string) => `${ref}\u0000${variable}`
  // Prvi prolaz: koliko unosa cilja svaku ćeliju (dvostruka dodjela poništava sve unose te ćelije).
  for (const entry of entries) {
    if (isRecord(entry) && typeof entry.unit === 'string' && typeof entry.variable === 'string' && byRef.has(entry.unit) && variableById(codebook, entry.variable)) {
      const key = cellKey(entry.unit, entry.variable)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  entries.forEach((entry, index) => {
    const unitRef = isRecord(entry) && typeof entry.unit === 'string' ? entry.unit : null
    const variableId = isRecord(entry) && typeof entry.variable === 'string' ? entry.variable : null
    const unit = unitRef ? byRef.get(unitRef) : undefined
    const variable = variableId ? variableById(codebook, variableId) : undefined
    const reject = (reason: CodeRejectionReason) => {
      rejected.push({ index, unitRef, variable: variableId, reason })
      // Ćelija s odbijenim unosom je nekodirana s tim razlogom (ćelija ima najviše jedan unos; više unosa su sva dvostruka).
      if (unit && variable && reason !== 'unknown_unit' && reason !== 'unknown_variable') (cells.get(unit.ref) as Map<string, CellCode>).set(variable.id, { status: 'uncoded', reason })
    }
    if (!unit) return reject(unitRef === null ? 'invalid_entry' : 'unknown_unit')
    if (!variable) return reject(variableId === null ? 'invalid_entry' : 'unknown_variable')
    if (!isRecord(entry) || !hasExactKeys(entry, ['unit', 'variable', 'value', 'quote']) || !(entry.quote === null || typeof entry.quote === 'string')) return reject('invalid_entry')
    if ((counts.get(cellKey(unit.ref, variable.id)) ?? 0) > 1) return reject('duplicate_assignment')
    const codes = new Set(variable.values.map((value) => value.code))
    const checked = checkCode(unit.text, codes, entry.value, entry.quote)
    if (checked.ok === false) return reject(checked.reason)
    ;(cells.get(unit.ref) as Map<string, CellCode>).set(variable.id, { status: 'coded', value: checked.value, quote: checked.quote, quoteSpan: checked.quoteSpan })
  })
  return finish(null, rejected)
}

// ---------- arbitraža ----------

/** Neslaganje dvaju kodera za jednu ćeliju, s oznakom (d1, d2, ...) za upute arbitru. */
export interface ArbitrationItem {
  ref: string
  unitId: string
  variable: string
  unitText: string
  a: { value: string; quote: string | null }
  b: { value: string; quote: string | null }
}

export interface ArbitrationDecision {
  ref: string
  unitId: string
  variable: string
  value: string
  quote: string | null
  quoteSpan: VerbatimSpan | null
}

export interface ArbitrationParseResult {
  fatal: StrictJsonFailure | 'schema' | null
  decisions: ArbitrationDecision[]
  /** Neslaganja koja arbitar nije valjano razriješio: idu studentu (nikad tiho ne nestaju). */
  unresolved: Array<{ ref: string; reason: UncodedReason | 'unknown_ref' }>
}

/**
 * Odgovor arbitra: `{"decisions":[{"item":"d1","value":"...","quote":"..."}]}`. Vrijednost mora biti kod kodera A, kod
 * kodera B ili "ne može se odrediti"; navod doslovni podniz jedinice.
 */
export function parseArbitrationResponse(text: unknown, context: { items: readonly ArbitrationItem[]; codebook: Codebook }): ArbitrationParseResult {
  const parsed = parseStrictJson(text)
  const all = (reason: UncodedReason) => context.items.map((item) => ({ ref: item.ref, reason }))
  if (parsed.ok === false) return { fatal: parsed.reason, decisions: [], unresolved: all('parse_error') }
  if (!hasExactKeys(parsed.value, ['decisions']) || !Array.isArray(parsed.value.decisions) || parsed.value.decisions.length > MAX_RESPONSE_ENTRIES) return { fatal: 'schema', decisions: [], unresolved: all('parse_error') }
  const byRef = new Map(context.items.map((item) => [item.ref, item]))
  const entries = parsed.value.decisions as unknown[]
  const counts = new Map<string, number>()
  for (const entry of entries) if (isRecord(entry) && typeof entry.item === 'string') counts.set(entry.item, (counts.get(entry.item) ?? 0) + 1)
  const decided = new Map<string, ArbitrationDecision>()
  const failed = new Map<string, UncodedReason>()
  for (const entry of entries) {
    const ref = isRecord(entry) && typeof entry.item === 'string' ? entry.item : null
    const item = ref ? byRef.get(ref) : undefined
    if (!item) continue
    const variable = variableById(context.codebook, item.variable)
    if (!isRecord(entry) || !hasExactKeys(entry, ['item', 'value', 'quote']) || !(entry.quote === null || typeof entry.quote === 'string') || !variable) { failed.set(item.ref, 'invalid_entry'); continue }
    if ((counts.get(item.ref) ?? 0) > 1) { failed.set(item.ref, 'duplicate_assignment'); continue }
    const allowed = new Set([item.a.value, item.b.value, UNDETERMINED_CODE].filter((code) => codeInVariable(variable, code)))
    const checked = checkCode(item.unitText, allowed, entry.value, entry.quote)
    if (checked.ok === false) { failed.set(item.ref, checked.reason); continue }
    decided.set(item.ref, { ref: item.ref, unitId: item.unitId, variable: item.variable, value: checked.value, quote: checked.quote, quoteSpan: checked.quoteSpan })
  }
  const decisions: ArbitrationDecision[] = []
  const unresolved: ArbitrationParseResult['unresolved'] = []
  for (const item of context.items) {
    const decision = decided.get(item.ref)
    if (decision) decisions.push(decision)
    else unresolved.push({ ref: item.ref, reason: failed.get(item.ref) ?? 'missing' })
  }
  return { fatal: null, decisions, unresolved }
}

// ---------- izdvajanje jedinica i kodna knjiga ----------

export interface ExtractParseResult {
  fatal: StrictJsonFailure | 'schema' | null
  proposals: UnitProposal[]
  /** Redni brojevi unosa koji nisu oblika {quote, offset}. */
  invalid: number[]
}

/** Odgovor izdvajanja (empirical_extract): `{"units":[{"quote":"...","offset":123}]}`; doslovnost provjerava units.ts. */
export function parseExtractResponse(text: unknown): ExtractParseResult {
  const parsed = parseStrictJson(text)
  if (parsed.ok === false) return { fatal: parsed.reason, proposals: [], invalid: [] }
  if (!hasExactKeys(parsed.value, ['units']) || !Array.isArray(parsed.value.units) || parsed.value.units.length > MAX_RESPONSE_ENTRIES) return { fatal: 'schema', proposals: [], invalid: [] }
  const proposals: UnitProposal[] = []
  const invalid: number[] = []
  ;(parsed.value.units as unknown[]).forEach((entry, index) => {
    const ok = isRecord(entry) && hasExactKeys(entry, ['quote', 'offset']) && typeof entry.quote === 'string' && (entry.offset === null || (Number.isInteger(entry.offset) && (entry.offset as number) >= 0))
    if (!ok) { invalid.push(index); return }
    proposals.push({ quote: entry.quote as string, offset: entry.offset as number | null })
  })
  return { fatal: null, proposals, invalid }
}

/** Odgovor prijedloga kodne knjige: strogi JSON koji je sama knjiga, zatim provjera knjige. */
export function parseCodebookResponse(text: unknown, options: { knownSourceIds: ReadonlySet<string> }): CodebookValidation | { ok: false; problems: string[]; fatal: StrictJsonFailure } {
  const parsed = parseStrictJson(text)
  if (parsed.ok === false) return { ok: false, problems: [`odgovor nije strogi JSON (${parsed.reason})`], fatal: parsed.reason }
  return validateCodebook(parsed.value, options)
}
