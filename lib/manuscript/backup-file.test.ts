import { describe, expect, it } from 'vitest'

import { createAiLedgerAttempt, readAiLedger } from './ai-ledger'
import { emptyStatementInput, readStatementInput, writeStatementInput } from './ai-statement'
import { backupJson, restoreBackupRecords } from './backup-file'
import { validateManuscriptBackup } from './backup-validation'
import { createManuscript } from './model'

const device = () => {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}
const manuscript = createManuscript({ projectId: 'p1', title: 'Izmišljeni rad', workType: 'z' })
const options = { locks: null }

describe('sigurnosna kopija nosi evidenciju AI-ja', () => {
  it('restores ledger and statement input on another device, once, and keeps them out of the manuscript', async () => {
    const first = device()
    createAiLedgerAttempt(first, { projectId: 'p1', proposalId: 'a', sectionId: 's', action: 'draft' }, undefined, { locks: null, events: null }).complete()
    writeStatementInput(first, 'p1', { ...emptyStatementInput(), noExternal: true })
    const value = JSON.parse(backupJson(first, manuscript))
    const checked = validateManuscriptBackup(value, 'p1')
    expect(checked.ok && checked.value).toEqual(manuscript)

    const second = device()
    expect(await restoreBackupRecords(second, 'p1', value, options)).toBe(true)
    expect(await restoreBackupRecords(second, 'p1', value, options)).toBe(true)
    expect(readAiLedger(second, 'p1').entries).toEqual(readAiLedger(first, 'p1').entries)
    expect(readAiLedger(second, 'p1').gaps).toMatchObject({ lost: 0, failedWrites: false })
    expect(readStatementInput(second, 'p1')?.noExternal).toBe(true)
  })

  it('accepts an old backup without a ledger and marks an unreadable or foreign ledger as a gap', async () => {
    const old = device()
    expect(await restoreBackupRecords(old, 'p1', { ...manuscript }, options)).toBe(true)
    expect(readAiLedger(old, 'p1').gaps?.failedWrites).toBe(false)
    for (const aiLedger of [null, 'x', { schemaVersion: 1, projectId: 'tudi', entries: [] }]) {
      const target = device()
      expect(await restoreBackupRecords(target, 'p1', { ...manuscript, aiLedger }, options)).toBe(false)
      expect(readAiLedger(target, 'p1')).toMatchObject({ entries: [], gaps: { failedWrites: true } })
    }
  })
})
