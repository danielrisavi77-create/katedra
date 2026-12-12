// Validacijski poduzorak (E5, odluka vlasnika 14.1, točka 3): student slijepo kodira nasumični poduzorak od 10 posto
// jedinica, najmanje 50 (ili sve kad ih je manje), PRIJE nego vidi kodove modela. Obvezan za završni i diplomski rad, za
// seminarski nije. Računa se alfa student naspram konsenzusa modela; ispod 0,667 glavno kodiranje se ne koristi i rad
// se vraća na kodnu knjigu (E4).
//
// Konsenzus modela je slaganje kodera ili odluka arbitra. Ćelija koju je riješio sam student nije konsenzus modela i ne
// ulazi u usporedbu (inače bi student validirao sam sebe); zapisano u odlukama.
import { ledgerEntry, type StatsLedgerEntry } from '../ledger'
import { ALPHA_THRESHOLDS, krippendorffAlpha, type Code } from '../stats/reliability'
import { codeInVariable, UNDETERMINED_CODE, type Codebook, type CodebookVariable } from './codebook'
import type { ResolvedCell } from './arbitration'
import { sha256Canonical } from './hash'
import { deriveSeed, isValidSeed, seededShuffle } from './random'

export const VALIDATION_SHARE = 0.1
export const VALIDATION_MIN_UNITS = 50

export type WorkType = 'seminarski' | 'zavrsni' | 'diplomski'

/** Obveznost po vrsti rada. Nepoznata vrsta je obvezna (zatvoreno pri nejasnoći). */
export function validationRequired(workType: string | null | undefined): boolean {
  return workType !== 'seminarski'
}

/** 10 posto jedinica, najmanje 50, nikad više od svih. */
export function validationSampleSize(totalUnits: number): number {
  if (!Number.isInteger(totalUnits) || totalUnits < 0) throw new RangeError('validacija: broj jedinica mora biti nenegativan cijeli broj')
  return Math.min(totalUnits, Math.max(VALIDATION_MIN_UNITS, Math.ceil(totalUnits * VALIDATION_SHARE)))
}

/** Poduzorak iz zapisanog sjemena: isti skup jedinica i isto sjeme, isti poduzorak (redoslijed ulaza nije bitan). */
export function drawValidationSample(unitIds: readonly string[], seed: string): string[] {
  const unique = [...new Set(unitIds)].sort()
  return seededShuffle(unique, deriveSeed(seed, 'validacija')).slice(0, validationSampleSize(unique.length))
}

/** Je li poduzorak sesije točno onaj koji daje zapisano sjeme nad skupom jedinica (nema ručnog biranja jedinica). */
export function sessionMatchesSeed(session: Pick<ValidationSession, 'seed' | 'unitIds'>, allUnitIds: readonly string[]): boolean {
  const expected = drawValidationSample(allUnitIds, session.seed)
  return expected.length === session.unitIds.length && expected.every((id, index) => session.unitIds[index] === id)
}

/** Stanje validacije (sprema ruta, T1): kada je poduzorak izvučen i jesu li studentu već prikazani kodovi modela. */
export interface ValidationSession {
  seed: string
  unitIds: string[]
  /** Serversko vrijeme prvog prikaza kodova modela studentu; null dok ih nije vidio. */
  modelCodesShownAt: string | null
}

export type StudentValidationCodes = Record<string, Record<string, string>>

export type ValidationSubmissionCheck =
  | { ok: true }
  | { ok: false; reason: 'model_codes_shown' | 'unit_not_in_sample' | 'unknown_variable' | 'unknown_code' | 'incomplete' }

/**
 * Slijepo kodiranje: studentovi kodovi prihvaćaju se samo dok mu kodovi modela nisu prikazani, samo za jedinice
 * poduzorka i samo kao kodovi iz knjige; svaka jedinica poduzorka ima kod za svaku varijablu.
 */
export function checkStudentValidation(session: ValidationSession, codebook: Codebook, codes: StudentValidationCodes): ValidationSubmissionCheck {
  if (session.modelCodesShownAt !== null) return { ok: false, reason: 'model_codes_shown' }
  const sample = new Set(session.unitIds)
  for (const unitId of Object.keys(codes)) if (!sample.has(unitId)) return { ok: false, reason: 'unit_not_in_sample' }
  for (const unitId of session.unitIds) {
    const row = codes[unitId]
    if (!row) return { ok: false, reason: 'incomplete' }
    for (const key of Object.keys(row)) if (!codebook.variables.some((variable) => variable.id === key)) return { ok: false, reason: 'unknown_variable' }
    for (const variable of codebook.variables) {
      if (!(variable.id in row)) return { ok: false, reason: 'incomplete' }
      if (!codeInVariable(variable, row[variable.id])) return { ok: false, reason: 'unknown_code' }
    }
  }
  return { ok: true }
}

export interface VariableValidation {
  variable: string
  alpha: number | null
  passed: boolean
  /** Jedinice poduzorka koje su ušle u alfu: obje vrijednosti na ljestvici (student i konsenzus modela). */
  compared: number
  decisions: string[]
}

export interface ValidationReport {
  required: boolean
  sampleSize: number
  variables: VariableValidation[]
  /** Barem jedna varijabla ispod 0,667 (ili nedefinirana alfa): glavno kodiranje se ne koristi, natrag na E4. */
  returnToCodebook: boolean
  datasetHash: string
}

function scale(variable: CodebookVariable, code: string | undefined): Code {
  if (code === undefined) return null
  if (variable.level === 'nominal') return code
  if (code === UNDETERMINED_CODE) return null
  const substantive = variable.values.filter((value) => value.code !== UNDETERMINED_CODE)
  const index = substantive.findIndex((value) => value.code === code)
  if (index < 0) return null
  return variable.level === 'ordinal' ? index : (substantive[index].numeric as number)
}

/** Alfa student naspram konsenzusa modela po varijabli. Nedefinirana alfa ne prolazi (nema dokaza o valjanosti). */
export async function computeValidation(input: { codebook: Codebook; workType: string | null | undefined; session: ValidationSession; student: StudentValidationCodes; resolved: readonly ResolvedCell[]; /** Sve jedinice glavnog kodiranja: poduzorak mora biti točno onaj iz zapisanog sjemena. */ allUnitIds: readonly string[] }): Promise<ValidationReport> {
  if (!isValidSeed(input.session.seed) || !sessionMatchesSeed(input.session, input.allUnitIds)) throw new RangeError('validacija: poduzorak nije onaj iz zapisanog sjemena (ručno birane jedinice ne validiraju kodiranje)')
  const check = checkStudentValidation({ ...input.session, modelCodesShownAt: null }, input.codebook, input.student)
  if (check.ok === false) throw new RangeError(`validacija: studentovi kodovi nisu valjani (${check.reason})`)
  const consensus = new Map<string, string>()
  for (const cell of input.resolved) if (cell.resolution !== 'student') consensus.set(`${cell.unitId}:${cell.variable}`, cell.value)
  const variables = input.codebook.variables.map((variable): VariableValidation => {
    const studentRow: Code[] = []
    const modelRow: Code[] = []
    for (const unitId of input.session.unitIds) {
      const model = consensus.get(`${unitId}:${variable.id}`)
      studentRow.push(scale(variable, input.student[unitId]?.[variable.id]))
      modelRow.push(scale(variable, model))
    }
    const levels = variable.level === 'nominal'
      ? variable.values.map((value) => value.code)
      : variable.level === 'ordinal'
        ? variable.values.filter((value) => value.code !== UNDETERMINED_CODE).map((_, index) => index)
        : variable.values.filter((value) => value.code !== UNDETERMINED_CODE).map((value) => value.numeric as number).sort((x, y) => x - y)
    const result = krippendorffAlpha([studentRow, modelRow], { metric: variable.level, levels })
    const passed = result.alpha !== null && result.alpha >= ALPHA_THRESHOLDS.tentative
    return {
      variable: variable.id,
      alpha: result.alpha,
      passed,
      // Samo parovi koji su stvarno ušli u alfu (na ordinalnoj i intervalnoj ljestvici "ne može se odrediti" ispada).
      compared: result.unitsUsed,
      decisions: [
        'konsenzus modela: slaganje kodera ili odluka arbitra; ćelije koje je riješio student ne ulaze',
        `prag ${ALPHA_THRESHOLDS.tentative}; nedefinirana alfa ne prolazi`,
        ...result.decisions,
      ],
    }
  })
  return {
    required: validationRequired(input.workType),
    sampleSize: input.session.unitIds.length,
    variables,
    returnToCodebook: variables.some((variable) => !variable.passed),
    datasetHash: await sha256Canonical({ sample: input.session.unitIds, student: input.student, consensus: [...consensus].filter(([key]) => input.session.unitIds.some((id) => key.startsWith(`${id}:`))).sort() }),
  }
}

/** Redci knjige izračuna za validaciju (alfa student naspram konsenzusa modela). */
export function validationLedgerEntries(report: ValidationReport, prefix = 'V'): StatsLedgerEntry[] {
  return report.variables.filter((variable) => variable.alpha !== null).map((variable) => ledgerEntry({
    id: `${prefix}.alpha.${variable.variable}`,
    method: 'krippendorff_alpha',
    inputs: { datasetHash: report.datasetHash, variables: [variable.variable], filter: 'validacijski poduzorak', weights: null },
    decisions: variable.decisions,
    value: variable.alpha as number,
    unit: null,
    n: variable.compared,
  }, { kind: 'number', decimals: 3 }))
}
