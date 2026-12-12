// Neslaganja kodera (E5, odluka vlasnika 14.1, točka 2): treći model rješava neslaganja IZNAD praga, ostatak rješava
// student. Prag je broj neslaganja koje student rješava sam; koja neslaganja idu studentu bira se sjemenom (ne po redu
// jedinica ni po težini), pa izbor ne iskrivljuje uzorak i ponovljiv je iz zapisa. Iznos praga je odluka vlasnika i
// ulazi kao parametar; ovdje nema zadane vrijednosti.
//
// Arbitar je treći model: nikad isti model kao ijedan koder (vrata u applyResolutions). Metodologija mora navesti
// koliko je neslaganja riješio model, a koliko student (odjeljak 7, točka 6).
import { codeInVariable, variableById, type Codebook } from './codebook'
import type { Disagreement, ReliabilityReport } from './agreement'
import { CodingIntegrityError } from './agreement'
import type { ArbitrationDecision, ArbitrationItem } from './parse'
import { deriveSeed, seededShuffle } from './random'

export const cellId = (unitId: string, variable: string): string => `${unitId}:${variable}`

export interface DisagreementSplit {
  threshold: number
  seed: string
  student: Disagreement[]
  arbiter: Disagreement[]
}

/** Podjela neslaganja: do `threshold` ide studentu (izbor sjemenom), ostatak arbitru. */
export function splitDisagreements(disagreements: readonly Disagreement[], options: { threshold: number; seed: string }): DisagreementSplit {
  if (!Number.isInteger(options.threshold) || options.threshold < 0) throw new RangeError('prag neslaganja mora biti nenegativan cijeli broj (odluka vlasnika)')
  const sorted = [...disagreements].sort((x, y) => (cellId(x.unitId, x.variable) < cellId(y.unitId, y.variable) ? -1 : 1))
  const ids = sorted.map((item) => cellId(item.unitId, item.variable))
  if (new Set(ids).size !== ids.length) throw new RangeError('neslaganja: dvostruka ćelija')
  if (sorted.length <= options.threshold) return { threshold: options.threshold, seed: options.seed, student: sorted, arbiter: [] }
  const order = seededShuffle(sorted, deriveSeed(options.seed, 'neslaganja'))
  const byId = (list: Disagreement[]) => list.sort((x, y) => (cellId(x.unitId, x.variable) < cellId(y.unitId, y.variable) ? -1 : 1))
  return { threshold: options.threshold, seed: options.seed, student: byId(order.slice(0, options.threshold)), arbiter: byId(order.slice(options.threshold)) }
}

/** Stavke za upute arbitru (oznake d1, d2, ... unutar serije). */
export function arbitrationItems(disagreements: readonly Disagreement[], unitText: (unitId: string) => string | undefined): ArbitrationItem[] {
  return disagreements.map((item, index) => {
    const text = unitText(item.unitId)
    if (text === undefined) throw new RangeError(`arbitraža: nema teksta jedinice ${item.unitId.slice(0, 12)}`)
    return { ref: `d${index + 1}`, unitId: item.unitId, variable: item.variable, unitText: text, a: item.a, b: item.b }
  })
}

export type Resolution = 'agreement' | 'arbiter' | 'student'

export interface ResolvedCell {
  unitId: string
  variable: string
  value: string
  resolution: Resolution
}

export interface StudentResolution {
  unitId: string
  variable: string
  value: string
}

export interface ResolvedCoding {
  cells: ResolvedCell[]
  /** Ćelije bez konačne vrijednosti, s razlogom (tablica "isključeno"). */
  excluded: Array<{ unitId: string; variable: string; reason: string }>
  counts: { agreement: number; arbiter: number; student: number; excluded: number }
  arbiterModel: string | null
}

/**
 * Konačne vrijednosti: slaganje kodera, odluka arbitra ili studentova odluka; sve ostalo je "isključeno" s razlogom.
 * Arbitar smije riješiti samo ćeliju iz svog dijela podjele; student svoj dio i ono što arbitar nije valjano riješio
 * (vraćeno studentu). Studentova odluka mora biti kod iz kodne knjige. Arbitar nikad nije model kodera.
 */
export function applyResolutions(input: {
  codebook: Codebook
  report: ReliabilityReport
  split: DisagreementSplit
  arbiter: { model: string; decisions: readonly ArbitrationDecision[] } | null
  student: readonly StudentResolution[]
}): ResolvedCoding {
  const { codebook, report, split } = input
  const coderModels = new Set([...report.coderModels.A, ...report.coderModels.B])
  if (input.arbiter && coderModels.has(input.arbiter.model)) throw new CodingIntegrityError('same_model', `arbitar ne smije biti model kodera (${input.arbiter.model})`)
  const reported = new Set(report.disagreements.map((item) => cellId(item.unitId, item.variable)))
  const toArbiter = new Set(split.arbiter.map((item) => cellId(item.unitId, item.variable)))
  const toStudent = new Set(split.student.map((item) => cellId(item.unitId, item.variable)))
  for (const id of [...toArbiter, ...toStudent]) if (!reported.has(id)) throw new RangeError('podjela neslaganja ne odgovara izvješću pouzdanosti')
  if (toArbiter.size + toStudent.size !== reported.size) throw new RangeError('podjela neslaganja ne pokriva sva neslaganja')
  const arbiterDecisions = new Map<string, ArbitrationDecision>()
  for (const decision of input.arbiter?.decisions ?? []) {
    const id = cellId(decision.unitId, decision.variable)
    if (!toArbiter.has(id)) throw new RangeError('arbitar je odlučio o ćeliji koja mu nije dodijeljena')
    arbiterDecisions.set(id, decision)
  }
  const studentDecisions = new Map<string, StudentResolution>()
  for (const decision of input.student) {
    const id = cellId(decision.unitId, decision.variable)
    const variable = variableById(codebook, decision.variable)
    if (!variable || !codeInVariable(variable, decision.value)) throw new RangeError(`studentova odluka nije kod iz kodne knjige (${decision.variable})`)
    if (!toStudent.has(id) && !(toArbiter.has(id) && !arbiterDecisions.has(id))) throw new RangeError('studentova odluka za ćeliju koja mu nije dodijeljena')
    studentDecisions.set(id, decision)
  }
  const cells: ResolvedCell[] = report.agreements.map((item) => ({ ...item, resolution: 'agreement' as const }))
  const excluded: ResolvedCoding['excluded'] = report.excluded.map((item) => ({ ...item }))
  const counts = { agreement: cells.length, arbiter: 0, student: 0, excluded: 0 }
  for (const item of report.disagreements) {
    const id = cellId(item.unitId, item.variable)
    const student = studentDecisions.get(id)
    const arbiter = arbiterDecisions.get(id)
    if (student) { cells.push({ unitId: item.unitId, variable: item.variable, value: student.value, resolution: 'student' }); counts.student++ }
    else if (arbiter) { cells.push({ unitId: item.unitId, variable: item.variable, value: arbiter.value, resolution: 'arbiter' }); counts.arbiter++ }
    else excluded.push({ unitId: item.unitId, variable: item.variable, reason: toArbiter.has(id) ? 'neslaganje: arbitar nije valjano odlučio, čeka studenta' : 'neslaganje: čeka studentovu odluku' })
  }
  counts.excluded = excluded.length
  return { cells, excluded, counts, arbiterModel: input.arbiter?.model ?? null }
}
