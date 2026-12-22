// Raspored upita po registrima: svaki registar ima svoju traku, pa spori Crossref (jedan zahtjev odjednom, 4 do 8 s po upitu) ne drži
// OpenAlex, PubMed ni web pogotke. Prije su baze išle redom, a rok aplikacije od 40 s je korake iza Crossrefa šutke preskakao: hrvatski
// radovi, knjige, pravo i temeljni radovi nisu se tražili (mjereno 2026-12-22). Upit koji ne stigne na red ostaje zapisan kao preskočen.
import { crossrefParallel } from './http'
import { SourceError, type ConnectorResult, type ProviderId, type SourceCandidate } from './types'
import type { CoverageRow } from './discover'

export const LATE_NOTE = 'Preskočeno: isteklo vrijeme pretrage.'

export interface PlannedQuery {
  row: CoverageRow
  /** Manji broj ide prije; unutar istog redom planiranja. */
  priority: number
  run: () => Promise<ConnectorResult>
  candidates: SourceCandidate[]
}

/** Istodobnih upita po registru; razmak između zahtjeva drži HTTP klijent. */
const PARALLEL: Partial<Record<ProviderId, number>> = { openalex: 4, pubmed: 2, europepmc: 2 }

/**
 * Izvodi upite po trakama do `closesAt`. Rezultat ostaje uz upit, pa ga pozivatelj spaja redom plana bez obzira na to što je prije stiglo.
 * Registar bez dostupnog indeksa vraća samo poveznicu: taj je redak ručni, a njegovi preostali upiti otpadaju (vraćaju se kao `dropped`).
 */
export async function runLanes(planned: readonly PlannedQuery[], options: { env: Record<string, string | undefined>; closesAt?: number }): Promise<{ dropped: Set<PlannedQuery> }> {
  const dropped = new Set<PlannedQuery>()
  const lanes = new Map<ProviderId, PlannedQuery[]>()
  for (const item of planned) { const id = item.row.connector as ProviderId; lanes.set(id, [...(lanes.get(id) ?? []), item]) }
  await Promise.all([...lanes].map(async ([id, items]) => {
    const queue = items.map((item, at) => ({ item, at })).sort((a, b) => a.item.priority - b.item.priority || a.at - b.at).map((x) => x.item)
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const { row } = item
        if (options.closesAt !== undefined && Date.now() > options.closesAt) { row.status = 'skipped'; row.note = LATE_NOTE; continue }
        try {
          const result = await item.run()
          if (result.manualLink && !result.candidates.length) {
            row.status = 'manual'; row.manualLink = result.manualLink; row.note = result.note; row.query = null
            for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i].row.database === row.database) dropped.add(queue.splice(i, 1)[0])
            continue
          }
          row.hits = result.candidates.length
          item.candidates = result.candidates
        } catch (error) {
          row.status = 'error'
          row.error = error instanceof SourceError ? error.code : 'unknown'
        }
      }
    }
    await Promise.all(Array.from({ length: id === 'crossref' ? crossrefParallel(options.env) : PARALLEL[id] ?? 1 }, worker))
  }))
  return { dropped }
}

/** Upozorenje studentu kad je rok prekinuo pretragu: što nije pretraženo. Bez preskočenih upita je null. */
export function incompleteWarning(coverage: readonly CoverageRow[]): string | null {
  const asked = coverage.filter((row) => row.connector && row.query !== null)
  const late = asked.filter((row) => row.status === 'skipped' && row.note === LATE_NOTE)
  if (!late.length) return null
  const byDatabase = new Map<string, number>()
  for (const row of late) byDatabase.set(row.database, (byDatabase.get(row.database) ?? 0) + 1)
  return `Pretraga je nepotpuna: isteklo je vrijeme, pa ${late.length} od ${asked.length} upita nije poslano (${[...byDatabase].map(([name, count]) => `${name}: ${count}`).join('; ')}). Pokušaj ponovno ili dodaj izvore ručno.`
}
