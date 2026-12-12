// Serije kodiranja, ključevi naplate i predmemorija kodova (E5 i odjeljak 8 dizajna; obrazac agentnog izvođenja iz
// docs/architecture/AGENT_EXECUTION_RECOVERY.md).
//
// Plan prolaza (koder A, koder B, arbitraža, pilot) nastaje JEDNOM i zamrzava se uz pokretanje: jedinice koje predmemorija
// već ima za tu verziju knjige i tog kodera ne ulaze u plan, ostale se miješaju sjemenom prolaza i dijele u serije po 10.
// Ključ naplate serije (requestId) ovisi samo o pokretanju, prolazu, verziji knjige, rednom broju serije, točnom popisu
// jedinica serije i pokušaju. Oporavak nakon pada, isteka leasea ili ponestanka salda zato čita ZAMRZNUTI plan i dobiva
// isti ključ i isti ulaz, pa izvođač vraća izvorni odgovor bez nove naplate. Plan se nikad ne preračunava iz trenutnog
// stanja predmemorije (to bi promijenilo serije i ključeve i ostavilo plaćene odgovore bez vlasnika).
//
// Ključ ne nosi model: identitet izvođenja (Lekta 0114) veže provider, model i hash ulaza uz requestId. Prelazak na drugi
// model lanca nakon neuspjelog poziva je novi pokušaj (attempt + 1), dakle novi ključ. U ulaz modela ne ide promjenjivo
// stanje (pravilo fakulteta, mentorova potvrda, saldo): to su vrata PRIJE poziva, ne dio uputa.
import { canonicalJson, sha256Text, SHA256_HEX } from './hash'
import type { CellCode, CoderRole, UnitCodes } from './parse'
import { deriveSeed, isValidSeed, seededShuffle } from './random'

/** Jedinica po pozivu (odjeljak 8: 10 jedinica po pozivu, nasumičan redoslijed). */
export const UNITS_PER_CALL = 10

export type CodingPass = 'code_a' | 'code_b' | 'pilot_a' | 'pilot_b' | 'arbiter'

/** Koder čije kodove prolaz proizvodi (predmemorija). Arbitraža nema kodera nego odluke. */
export const PASS_CODER: Readonly<Record<CodingPass, CoderRole | null>> = { code_a: 'A', code_b: 'B', pilot_a: 'A', pilot_b: 'B', arbiter: null }

/** Najviše pokušaja po seriji (isto kao koraci autopilota). */
export const MAX_BATCH_ATTEMPTS = 3

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const KEY_SCHEMA = 'katedra-emp-batch-v1'
const KEY_PREFIX = 'katedra-emp-'

export interface CodingBatch {
  index: number
  /** Jedinice (ili stavke arbitraže) redom kojim idu modelu. */
  ids: string[]
}

export interface CodingPlan {
  schema: 'katedra-coding-plan-v1'
  runId: string
  pass: CodingPass
  codebookVersion: string
  /** Sjeme pokretanja (zapisano); redoslijed prolaza dolazi iz deriveSeed(seed, pass). */
  seed: string
  batches: CodingBatch[]
  /** Jedinice izostavljene jer ih predmemorija već ima (ne plaćaju se ponovno). */
  cached: string[]
}

function assertRun(runId: string, codebookVersion: string, seed: string): void {
  if (!RUN_ID_RE.test(runId)) throw new RangeError('plan kodiranja: runId mora biti 1 do 64 znaka [A-Za-z0-9_-]')
  if (!SHA256_HEX.test(codebookVersion)) throw new RangeError('plan kodiranja: verzija kodne knjige mora biti SHA-256')
  if (!isValidSeed(seed)) throw new RangeError('plan kodiranja: sjeme nije valjano')
}

/**
 * Zamrznuti plan prolaza. `isCached(id)` kaže ima li predmemorija kod tog kodera za tu verziju knjige; pita se samo ovdje,
 * pri stvaranju plana. Ulaz se sortira prije miješanja, pa redoslijed u kojem pozivatelj preda id-ove ne mijenja plan.
 */
export function planCodingPass(input: { runId: string; pass: CodingPass; codebookVersion: string; seed: string; ids: readonly string[]; isCached?: (id: string) => boolean }): CodingPlan {
  assertRun(input.runId, input.codebookVersion, input.seed)
  const unique = [...new Set(input.ids)].sort()
  if (unique.length !== input.ids.length) throw new RangeError('plan kodiranja: dvostruki id jedinice')
  const cached = input.isCached ? unique.filter((id) => input.isCached?.(id)) : []
  const cachedSet = new Set(cached)
  const order = seededShuffle(unique.filter((id) => !cachedSet.has(id)), deriveSeed(input.seed, input.pass))
  const batches: CodingBatch[] = []
  for (let i = 0; i < order.length; i += UNITS_PER_CALL) batches.push({ index: batches.length, ids: order.slice(i, i + UNITS_PER_CALL) })
  return { schema: 'katedra-coding-plan-v1', runId: input.runId, pass: input.pass, codebookVersion: input.codebookVersion, seed: input.seed, batches, cached }
}

/**
 * Ključ naplate serije (requestId izvođača, najviše 100 znakova). Isti plan, ista serija, isti pokušaj: isti ključ.
 * Pokušaj ide od 1 do MAX_BATCH_ATTEMPTS.
 */
export async function batchRequestId(plan: Pick<CodingPlan, 'runId' | 'pass' | 'codebookVersion'>, batch: CodingBatch, attempt = 1): Promise<string> {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > MAX_BATCH_ATTEMPTS) throw new RangeError(`pokušaj serije mora biti 1 do ${MAX_BATCH_ATTEMPTS}`)
  if (!RUN_ID_RE.test(plan.runId) || !SHA256_HEX.test(plan.codebookVersion)) throw new RangeError('ključ serije: neispravan plan')
  const identity = canonicalJson([KEY_SCHEMA, plan.runId, plan.pass, plan.codebookVersion, batch.index, batch.ids, attempt])
  return `${KEY_PREFIX}${await sha256Text(identity)}`
}

/** Plan je cjelovit: svaka jedinica je u točno jednoj seriji ili u predmemoriji (oporavak provjerava prije nastavka). */
export function planProblems(plan: CodingPlan, ids: readonly string[]): string[] {
  const problems: string[] = []
  const seen = new Map<string, number>()
  for (const batch of plan.batches) {
    if (batch.ids.length === 0 || batch.ids.length > UNITS_PER_CALL) problems.push(`serija ${batch.index}: ${batch.ids.length} jedinica`)
    for (const id of batch.ids) seen.set(id, (seen.get(id) ?? 0) + 1)
  }
  for (const id of plan.cached) seen.set(id, (seen.get(id) ?? 0) + 1)
  for (const id of ids) if (seen.get(id) !== 1) problems.push(`jedinica ${id.slice(0, 12)}: ${seen.get(id) ?? 0} puta u planu`)
  const expected = new Set(ids)
  for (const id of seen.keys()) if (!expected.has(id)) problems.push(`jedinica ${id.slice(0, 12)}: nije u skupu jedinica`)
  plan.batches.forEach((batch, index) => { if (batch.index !== index) problems.push(`serija ${index}: redni broj ${batch.index}`) })
  return problems
}

// ---------- predmemorija kodova ----------

/** Ključ predmemorije: verzija knjige, koder i jedinica (E5, odjeljak 8: "kodovi se pamte po hashu jedinice i verziji kodne knjige"). */
export function codeCacheKey(codebookVersion: string, coder: CoderRole, unitId: string): string {
  return `${codebookVersion}:${coder}:${unitId}`
}

/**
 * Predmemorija kodova (lokalna kanonska pohrana živi u pregledniku, odjeljak 9; ovo je čisto sučelje). Sprema se samo
 * potpun zapis jedinice u kojem nijedna ćelija nije 'parse_error' (pad cijelog odgovora se ponavlja, ne pamti).
 */
export class CodeCache {
  private readonly entries = new Map<string, UnitCodes>()

  constructor(initial: Iterable<UnitCodes> = []) {
    for (const codes of initial) this.put(codes)
  }

  static cacheable(codes: UnitCodes): boolean {
    return Object.values(codes.cells).every((cell: CellCode) => cell.status === 'coded' || cell.reason !== 'parse_error')
  }

  put(codes: UnitCodes): boolean {
    if (!CodeCache.cacheable(codes)) return false
    const key = codeCacheKey(codes.codebookVersion, codes.coder, codes.unitId)
    if (!this.entries.has(key)) this.entries.set(key, codes)
    return true
  }

  get(codebookVersion: string, coder: CoderRole, unitId: string): UnitCodes | undefined {
    return this.entries.get(codeCacheKey(codebookVersion, coder, unitId))
  }

  has(codebookVersion: string, coder: CoderRole, unitId: string): boolean {
    return this.entries.has(codeCacheKey(codebookVersion, coder, unitId))
  }

  values(): UnitCodes[] {
    return [...this.entries.values()]
  }
}
