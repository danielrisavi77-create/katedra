import { mergeAiLedger, readAiLedger, type AiLedgerAttemptOptions } from './ai-ledger'
import { parseStatementInput, readStatementInput, writeStatementInput } from './ai-statement'
import type { ManuscriptV1 } from './types'

/**
 * Sigurnosna kopija rada: rukopis i uz njega evidencija korištenja AI-ja i studentov unos za izjavu. Dodatna polja
 * `validateManuscriptBackup` uklanja iz rukopisa, pa ne ulaze u spremljeni rad ni u sinkronizaciju.
 */
type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | null

export const MAX_BACKUP_BYTES = 10_000_000

export function backupJson(storage: StorageLike, manuscript: ManuscriptV1, projectId = manuscript.projectId): string {
  const aiStatement = readStatementInput(storage, projectId)
  return JSON.stringify({ ...manuscript, aiLedger: readAiLedger(storage, projectId), ...(aiStatement ? { aiStatement } : {}) }, null, 2)
}

/** Vraća evidenciju i unos iz već pročitane kopije. Unos s uređaja ima prednost. `false`: evidencija nije vraćena cijela. */
export async function restoreBackupRecords(storage: StorageLike, projectId: string, value: unknown, options: Pick<AiLedgerAttemptOptions, 'locks'> = {}): Promise<boolean> {
  const backup = value as { aiLedger?: unknown; aiStatement?: unknown } | null
  const input = parseStatementInput(backup?.aiStatement)
  if (input && !readStatementInput(storage, projectId)) writeStatementInput(storage, projectId, input)
  if (backup?.aiLedger === undefined) return true
  const ledger = backup.aiLedger as { schemaVersion?: unknown; projectId?: unknown; status?: unknown; entries?: unknown; gaps?: Record<string, unknown> } | null
  if (ledger?.schemaVersion !== 1 || ledger.projectId !== projectId || !Array.isArray(ledger.entries)) {
    // Neprepoznata evidencija se ne vraća, ali izjava mora reći da zapis nije potpun.
    await mergeAiLedger(storage, projectId, { entries: [], gaps: { failedWrites: true } }, options)
    return false
  }
  const gaps = ledger.gaps && typeof ledger.gaps === 'object' ? ledger.gaps : {}
  const damaged = ledger.status !== 'available'
  return await mergeAiLedger(storage, projectId, {
    entries: ledger.entries,
    gaps: { lost: gaps.lost as number, legacy: gaps.legacy === true, failedWrites: gaps.failedWrites === true || damaged, ...(typeof gaps.fullSince === 'string' ? { fullSince: gaps.fullSince } : {}) },
  }, options) && !damaged
}
