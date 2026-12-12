// Kodna knjiga (docs/product/EMPIRIJSKI_MODUL.md, E4). Model (zadatak empirical_codebook, uloga writing) PREDLAŽE knjigu iz
// operacionalizacije i teorije s izvorima; kod je provjerava: varijabla, definicija, pravila odlučivanja, primjer i
// protuprimjer, vrijednosti i "ne može se odrediti" kao izričita vrijednost svake varijable. Izvor varijable mora biti
// izvor iz studentova popisa (model ne smije uvesti izvor kojeg nema); nepotvrđena stranica ostaje null.
//
// Verzija knjige je SHA-256 kanonskog JSON-a; kodiranje se uvijek veže na verziju, a glavno kodiranje traži studentovo
// odobrenje točno te verzije. Pilot: dva kodera kodiraju 30 do 50 jedinica, najviše dva kruga izmjena.
import type { AlphaMetric } from '../stats/reliability'
import { sha256Canonical, SHA256_HEX } from './hash'

export const CODEBOOK_SCHEMA = 'katedra-codebook-v1' as const
/** Izričita vrijednost "ne može se odrediti" (E4); postoji u svakoj varijabli i nije na ljestvici ordinalnih i intervalnih. */
export const UNDETERMINED_CODE = 'ne_moze_se_odrediti' as const

export type CodingDesignId = 'D1' | 'D3' | 'D4'
export const CODING_DESIGNS: readonly CodingDesignId[] = ['D1', 'D3', 'D4']

export interface CodebookValue {
  code: string
  label: string
  /** Samo intervalna varijabla: brojčana vrijednost koda (alfa računa razlike). */
  numeric?: number
}

export interface CodebookVariable {
  id: string
  label: string
  definition: string
  /** Teorija s izvorom: id izvora iz studentova popisa i stranica (null dok nije potvrđena). */
  source: { sourceId: string; page: string | null }
  decisionRules: string[]
  example: string
  counterExample: string
  level: AlphaMetric
  /** Varijabla na kojoj se temelji zaključak: traži alfu najmanje 0,800 (inače samo oprezni zaključak ili ništa). */
  conclusion: boolean
  /** Redoslijed je ljestvica ordinalne varijable. Uključuje UNDETERMINED_CODE. */
  values: CodebookValue[]
}

export interface Codebook {
  schema: typeof CODEBOOK_SCHEMA
  design: CodingDesignId
  unitDefinition: string
  variables: CodebookVariable[]
}

export const CODEBOOK_LIMITS = {
  variables: 30,
  values: 20,
  decisionRules: 12,
  labelChars: 120,
  textChars: 2_000,
  ruleChars: 500,
} as const

const ID_RE = /^[a-z][a-z0-9_]{0,39}$/
const PAGE_RE = /^[\p{L}\p{N}.,\- ]{1,20}$/u

export type CodebookValidation = { ok: true; codebook: Codebook } | { ok: false; problems: string[] }

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function unknownKeys(record: Record<string, unknown>, allowed: readonly string[], where: string, out: string[]): void {
  for (const key of Object.keys(record)) if (!allowed.includes(key)) out.push(`${where}: nepoznato polje "${key}"`)
}

function text(value: unknown, max: number, where: string, out: string[]): string {
  if (typeof value !== 'string' || !value.trim()) { out.push(`${where}: prazno`); return '' }
  if (value.length > max) out.push(`${where}: dulje od ${max} znakova`)
  return value.trim()
}

/**
 * Provjera kodne knjige (prijedlog modela ili studentova izmjena). `knownSourceIds`: id-ovi izvora iz studentova popisa;
 * izvor varijable mora biti među njima. Vraća normaliziranu knjigu (rubni razmaci odrezani) ili sve probleme odjednom.
 */
export function validateCodebook(raw: unknown, options: { knownSourceIds: ReadonlySet<string> }): CodebookValidation {
  const problems: string[] = []
  if (!isRecord(raw)) return { ok: false, problems: ['kodna knjiga mora biti objekt'] }
  unknownKeys(raw, ['schema', 'design', 'unitDefinition', 'variables'], 'kodna knjiga', problems)
  if (raw.schema !== CODEBOOK_SCHEMA) problems.push(`schema mora biti "${CODEBOOK_SCHEMA}"`)
  if (!CODING_DESIGNS.includes(raw.design as CodingDesignId)) problems.push('design mora biti D1, D3 ili D4')
  const unitDefinition = text(raw.unitDefinition, CODEBOOK_LIMITS.textChars, 'unitDefinition', problems)
  const variables: CodebookVariable[] = []
  if (!Array.isArray(raw.variables) || raw.variables.length === 0) problems.push('variables: barem jedna varijabla')
  else if (raw.variables.length > CODEBOOK_LIMITS.variables) problems.push(`variables: najviše ${CODEBOOK_LIMITS.variables}`)
  const seenIds = new Set<string>()
  for (const [index, item] of (Array.isArray(raw.variables) ? raw.variables : []).entries()) {
    const where = `varijabla ${index + 1}`
    if (!isRecord(item)) { problems.push(`${where}: mora biti objekt`); continue }
    unknownKeys(item, ['id', 'label', 'definition', 'source', 'decisionRules', 'example', 'counterExample', 'level', 'conclusion', 'values'], where, problems)
    const id = typeof item.id === 'string' ? item.id : ''
    if (!ID_RE.test(id)) problems.push(`${where}: id mora biti malim slovima, znamenkama i "_" (do 40 znakova)`)
    else if (seenIds.has(id)) problems.push(`${where}: dvostruki id "${id}"`)
    seenIds.add(id)
    const at = id ? `varijabla "${id}"` : where
    const level = item.level
    if (level !== 'nominal' && level !== 'ordinal' && level !== 'interval') problems.push(`${at}: level mora biti nominal, ordinal ili interval`)
    if (typeof item.conclusion !== 'boolean') problems.push(`${at}: conclusion mora biti true ili false`)
    let source: CodebookVariable['source'] = { sourceId: '', page: null }
    if (!isRecord(item.source)) problems.push(`${at}: source mora navesti izvor iz popisa (sourceId, page)`)
    else {
      unknownKeys(item.source, ['sourceId', 'page'], `${at}.source`, problems)
      const sourceId = typeof item.source.sourceId === 'string' ? item.source.sourceId.trim() : ''
      if (!sourceId) problems.push(`${at}: source.sourceId je prazan`)
      else if (!options.knownSourceIds.has(sourceId)) problems.push(`${at}: izvor "${sourceId}" nije na studentovu popisu izvora`)
      const page = item.source.page
      if (page !== null && !(typeof page === 'string' && PAGE_RE.test(page.trim()))) problems.push(`${at}: source.page je null ili kratka oznaka stranice`)
      source = { sourceId, page: typeof page === 'string' ? page.trim() : null }
    }
    const rules: string[] = []
    if (!Array.isArray(item.decisionRules) || item.decisionRules.length === 0) problems.push(`${at}: barem jedno pravilo odlučivanja`)
    else if (item.decisionRules.length > CODEBOOK_LIMITS.decisionRules) problems.push(`${at}: najviše ${CODEBOOK_LIMITS.decisionRules} pravila odlučivanja`)
    for (const [k, rule] of (Array.isArray(item.decisionRules) ? item.decisionRules : []).entries()) rules.push(text(rule, CODEBOOK_LIMITS.ruleChars, `${at}: pravilo ${k + 1}`, problems))
    const values: CodebookValue[] = []
    const codes = new Set<string>()
    if (!Array.isArray(item.values)) problems.push(`${at}: values mora biti popis`)
    else if (item.values.length > CODEBOOK_LIMITS.values) problems.push(`${at}: najviše ${CODEBOOK_LIMITS.values} vrijednosti`)
    for (const [k, value] of (Array.isArray(item.values) ? item.values : []).entries()) {
      const vw = `${at}: vrijednost ${k + 1}`
      if (!isRecord(value)) { problems.push(`${vw}: mora biti objekt`); continue }
      unknownKeys(value, ['code', 'label', 'numeric'], vw, problems)
      const code = typeof value.code === 'string' ? value.code : ''
      if (!ID_RE.test(code)) problems.push(`${vw}: kod mora biti malim slovima, znamenkama i "_"`)
      else if (codes.has(code)) problems.push(`${vw}: dvostruki kod "${code}"`)
      codes.add(code)
      const out: CodebookValue = { code, label: text(value.label, CODEBOOK_LIMITS.labelChars, `${vw}: label`, problems) }
      if (code === UNDETERMINED_CODE) {
        if (value.numeric !== undefined) problems.push(`${vw}: "${UNDETERMINED_CODE}" nema brojčanu vrijednost (nije na ljestvici)`)
      } else if (level === 'interval') {
        if (typeof value.numeric !== 'number' || !Number.isFinite(value.numeric)) problems.push(`${vw}: intervalna varijabla traži brojčanu vrijednost (numeric)`)
        else out.numeric = value.numeric
      } else if (value.numeric !== undefined) problems.push(`${vw}: numeric samo za intervalnu varijablu`)
      values.push(out)
    }
    if (!codes.has(UNDETERMINED_CODE)) problems.push(`${at}: nedostaje izričita vrijednost "${UNDETERMINED_CODE}"`)
    const substantive = values.filter((value) => value.code !== UNDETERMINED_CODE)
    if (substantive.length < 2) problems.push(`${at}: barem dvije sadržajne vrijednosti uz "${UNDETERMINED_CODE}"`)
    if (level === 'interval') {
      const numbers = substantive.map((value) => value.numeric).filter((n): n is number => typeof n === 'number')
      if (new Set(numbers).size !== numbers.length) problems.push(`${at}: brojčane vrijednosti se ponavljaju`)
    }
    variables.push({
      id,
      label: text(item.label, CODEBOOK_LIMITS.labelChars, `${at}: label`, problems),
      definition: text(item.definition, CODEBOOK_LIMITS.textChars, `${at}: definition`, problems),
      source,
      decisionRules: rules,
      example: text(item.example, CODEBOOK_LIMITS.textChars, `${at}: example`, problems),
      counterExample: text(item.counterExample, CODEBOOK_LIMITS.textChars, `${at}: counterExample`, problems),
      level: level as AlphaMetric,
      conclusion: item.conclusion === true,
      values,
    })
  }
  if (problems.length) return { ok: false, problems }
  return { ok: true, codebook: { schema: CODEBOOK_SCHEMA, design: raw.design as CodingDesignId, unitDefinition, variables } }
}

/** Verzija kodne knjige: SHA-256 kanonskog JSON-a valjane knjige. */
export function codebookVersion(codebook: Codebook): Promise<string> {
  return sha256Canonical(codebook)
}

export function variableById(codebook: Codebook, id: string): CodebookVariable | undefined {
  return codebook.variables.find((variable) => variable.id === id)
}

export function codeInVariable(variable: CodebookVariable, code: unknown): code is string {
  return typeof code === 'string' && variable.values.some((value) => value.code === code)
}

// ---------- pilot i odobrenje ----------

export const PILOT_UNITS = { min: 30, max: 50 } as const
export const PILOT_MAX_ROUNDS = 2

/** Broj jedinica pilota: 10 posto u granicama 30 do 50, ili sve kad ih je manje od 30. */
export function pilotSize(totalUnits: number): number {
  if (!Number.isInteger(totalUnits) || totalUnits < 0) throw new RangeError('pilotSize: broj jedinica mora biti nenegativan cijeli broj')
  return Math.min(totalUnits, Math.max(PILOT_UNITS.min, Math.min(PILOT_UNITS.max, Math.ceil(totalUnits * 0.1))))
}

/** Studentovo odobrenje verzije kodne knjige (sprema ga ruta, T1, sa serverskim vremenom). */
export interface CodebookApproval {
  version: string
  approvedAt: string
  /** Broj odrađenih krugova pilota prije odobrenja (0 do 2). */
  pilotRounds: number
}

export type CodebookApprovalCheck = { ok: true } | { ok: false; reason: 'not_approved' | 'version_mismatch' | 'invalid_approval' | 'too_many_pilot_rounds' }

/** Vrata E4: glavno kodiranje samo uz odobrenje točno ove verzije. */
export async function checkCodebookApproval(codebook: Codebook, approval: CodebookApproval | null | undefined): Promise<CodebookApprovalCheck> {
  if (!approval) return { ok: false, reason: 'not_approved' }
  if (typeof approval.version !== 'string' || !SHA256_HEX.test(approval.version) || typeof approval.approvedAt !== 'string' || !Number.isFinite(Date.parse(approval.approvedAt)) || !Number.isInteger(approval.pilotRounds) || approval.pilotRounds < 0) {
    return { ok: false, reason: 'invalid_approval' }
  }
  if (approval.pilotRounds > PILOT_MAX_ROUNDS) return { ok: false, reason: 'too_many_pilot_rounds' }
  if (approval.version !== (await codebookVersion(codebook))) return { ok: false, reason: 'version_mismatch' }
  return { ok: true }
}

/** Smije li se pokrenuti još jedan krug pilota (najviše dva). */
export function canRunPilotRound(roundsDone: number): boolean {
  return Number.isInteger(roundsDone) && roundsDone >= 0 && roundsDone < PILOT_MAX_ROUNDS
}
