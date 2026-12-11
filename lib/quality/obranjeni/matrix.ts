// Matrica pokrivenosti: ćelija = profil Lekte (fakultet × program × vrsta rada). Cilj: 5 obranjenih parova po ćeliji.
import type { Who } from './pairwise'

export const TARGET_PAIRS_PER_CELL = 5

export interface PackProfile { id: string; unitId: string; label: string; status: string; workTypes?: string[] }
export interface PairOutcome {
  caseId: string
  measured: boolean
  hardOk: boolean
  similarityFlagged: boolean
  pairwiseOk: boolean
  tally: { win: number; tie: number; loss: number }
  lostCriteria: string[]
  tiedCriteria: string[]
}
export type CellStatus = 'spremno' | 'nije spremno' | 'nema podataka'
export interface CellReport { profileId: string; label: string; profileStatus: string; cases: number; measured: number; status: CellStatus; reasons: string[]; lostCriteria: string[] }

export const MATRIX_WORK_TYPES = ['final', 'graduate'] as const

export const matrixProfiles = (profiles: readonly PackProfile[], statuses?: readonly string[]): PackProfile[] =>
  profiles.filter((p) => (p.workTypes ?? []).some((t) => (MATRIX_WORK_TYPES as readonly string[]).includes(t)) && (!statuses || statuses.includes(p.status)))

/** Ishod jednog para: Katedra "pobjeđuje" kad je kriterija s pobjedom više nego s porazom i nijedan uvjet ne pada. */
export function pairPassed(o: PairOutcome): boolean {
  return o.measured && o.hardOk && !o.similarityFlagged && o.pairwiseOk && o.tally.win > o.tally.loss
}

export function cellReport(profile: PackProfile, outcomes: readonly PairOutcome[], target = TARGET_PAIRS_PER_CELL): CellReport {
  const measured = outcomes.filter((o) => o.measured)
  const reasons: string[] = []
  const lost = new Set<string>()
  let failing = 0
  for (const o of measured) {
    if (pairPassed(o)) continue
    failing += 1
    if (!o.hardOk) reasons.push(`${o.caseId}: tvrde provjere nisu prošle`)
    if (o.similarityFlagged) reasons.push(`${o.caseId}: sličnost s izvornikom iznad praga`)
    if (!o.pairwiseOk) reasons.push(`${o.caseId}: sudac nije dao valjan izlaz`)
    else if (o.tally.win <= o.tally.loss) reasons.push(`${o.caseId}: ${o.tally.win > o.tally.loss ? 'pobjeda' : o.tally.win === o.tally.loss ? 'neriješeno' : 'poraz'} (${o.tally.win}/${o.tally.tie}/${o.tally.loss})`)
    o.lostCriteria.forEach((c) => lost.add(c))
  }
  let status: CellStatus
  if (failing > 0) status = 'nije spremno'
  else if (outcomes.length < target) { status = 'nema podataka'; reasons.push(`obranjenih radova: ${outcomes.length} od ${target}`) }
  else if (measured.length < target) { status = 'nema podataka'; reasons.push(`izmjereno ${measured.length} od ${target} parova`) }
  else status = 'spremno'
  return { profileId: profile.id, label: profile.label, profileStatus: profile.status, cases: outcomes.length, measured: measured.length, status, reasons, lostCriteria: [...lost] }
}

export interface MatrixReport {
  cellsTotal: number
  cellsWithTarget: number
  cellsMissingTheses: number
  byStatus: Record<CellStatus, number>
  cells: CellReport[]
}

/** Verificirani profili idu prvi (konfigurabilno kroz `priority`). */
export function matrixReport(profiles: readonly PackProfile[], outcomesByProfile: ReadonlyMap<string, readonly PairOutcome[]>, options: { priority?: readonly string[]; target?: number } = {}): MatrixReport {
  const priority = options.priority ?? ['verified']
  const rank = (p: PackProfile) => { const i = priority.indexOf(p.status); return i === -1 ? priority.length : i }
  const sorted = [...profiles].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
  const target = options.target ?? TARGET_PAIRS_PER_CELL
  const cells = sorted.map((p) => cellReport(p, outcomesByProfile.get(p.id) ?? [], target))
  const byStatus: Record<CellStatus, number> = { spremno: 0, 'nije spremno': 0, 'nema podataka': 0 }
  for (const c of cells) byStatus[c.status] += 1
  return {
    cellsTotal: cells.length,
    cellsWithTarget: cells.filter((c) => c.cases >= target).length,
    cellsMissingTheses: cells.filter((c) => c.cases < target).length,
    byStatus, cells,
  }
}

export const whoLabel = (w: Who): string => (w === 'katedra' ? 'Katedra' : w === 'original' ? 'original' : 'neriješeno')

export interface CoverageReport { cellsTotal: number; cellsWithTarget: number; cellsMissingTheses: number; cells: Array<{ profileId: string; profileStatus: string; found: number; missing: number }> }

/** Pokrivenost podacima: koliko obranjenih radova je pronađeno po ćeliji (prije ikakvog mjerenja). */
export function coverageFromCounts(profiles: readonly PackProfile[], counts: Readonly<Record<string, number>>, options: { priority?: readonly string[]; target?: number } = {}): CoverageReport {
  const priority = options.priority ?? ['verified']
  const target = options.target ?? TARGET_PAIRS_PER_CELL
  const rank = (p: PackProfile) => { const i = priority.indexOf(p.status); return i === -1 ? priority.length : i }
  const cells = [...profiles].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).map((p) => { const found = counts[p.id] ?? 0; return { profileId: p.id, profileStatus: p.status, found, missing: Math.max(0, target - found) } })
  return { cellsTotal: cells.length, cellsWithTarget: cells.filter((c) => c.found >= target).length, cellsMissingTheses: cells.filter((c) => c.found < target).length, cells }
}
