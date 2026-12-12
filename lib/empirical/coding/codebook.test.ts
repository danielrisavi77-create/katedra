import { describe, expect, it } from 'vitest'

import { canRunPilotRound, checkCodebookApproval, codebookVersion, pilotSize, validateCodebook } from './codebook'
import { codebook, rawCodebook, SOURCES } from './test-fixtures'

type Raw = Record<string, any>

function mutate(change: (raw: Raw) => void): string[] {
  const raw = rawCodebook() as Raw
  change(raw)
  const result = validateCodebook(raw, { knownSourceIds: SOURCES })
  return result.ok === false ? result.problems : []
}

describe('codebook validation (E4)', () => {
  it('accepts a complete codebook (clean baseline)', () => {
    expect(validateCodebook(rawCodebook(), { knownSourceIds: SOURCES }).ok).toBe(true)
  })

  it.each([
    ['missing explicit undetermined value', (raw: Raw) => { raw.variables[0].values.pop() }, 'ne_moze_se_odrediti'],
    ['source not on the student list', (raw: Raw) => { raw.variables[0].source.sourceId = 'I9' }, 'nije na studentovu popisu'],
    ['no decision rule', (raw: Raw) => { raw.variables[0].decisionRules = [] }, 'pravilo odlučivanja'],
    ['empty counterexample', (raw: Raw) => { raw.variables[0].counterExample = ' ' }, 'counterExample'],
    ['duplicate code', (raw: Raw) => { raw.variables[0].values[1].code = 'prisutno' }, 'dvostruki kod'],
    ['duplicate variable id', (raw: Raw) => { raw.variables[1].id = 'antielitizam' }, 'dvostruki id'],
    ['only one substantive value', (raw: Raw) => { raw.variables[0].values.splice(1, 1) }, 'dvije sadržajne'],
    ['unknown key (model added a field)', (raw: Raw) => { raw.variables[0].confidence = 0.9 }, 'nepoznato polje'],
    ['interval value without numeric', (raw: Raw) => { raw.variables[1].level = 'interval' }, 'numeric'],
    ['design outside content analysis', (raw: Raw) => { raw.design = 'D2' }, 'design'],
    ['code with spaces', (raw: Raw) => { raw.variables[0].values[0].code = 'Prisutno jako' }, 'malim slovima'],
  ])('negative control: %s', (_name, change, expected) => {
    const problems = mutate(change)
    expect(problems.join('\n')).toContain(expected)
  })

  it('version is a content hash independent of key order; any change is a new version', async () => {
    const book = codebook()
    const reordered = JSON.parse(JSON.stringify({ variables: book.variables, unitDefinition: book.unitDefinition, design: book.design, schema: book.schema }))
    expect(await codebookVersion(reordered)).toBe(await codebookVersion(book))
    const changed = codebook()
    changed.variables[0].decisionRules[0] += ' I samo tada.'
    expect(await codebookVersion(changed)).not.toBe(await codebookVersion(book))
  })

  it('main coding needs approval of exactly this version, after at most two pilot rounds', async () => {
    const book = codebook()
    const version = await codebookVersion(book)
    expect(await checkCodebookApproval(book, { version, approvedAt: '2026-12-12T10:00:00Z', pilotRounds: 2 })).toEqual({ ok: true })
    expect(await checkCodebookApproval(book, null)).toEqual({ ok: false, reason: 'not_approved' })
    expect(await checkCodebookApproval(book, { version: 'b'.repeat(64), approvedAt: '2026-12-12T10:00:00Z', pilotRounds: 1 })).toEqual({ ok: false, reason: 'version_mismatch' })
    expect(await checkCodebookApproval(book, { version, approvedAt: '2026-12-12T10:00:00Z', pilotRounds: 3 })).toEqual({ ok: false, reason: 'too_many_pilot_rounds' })
    expect(canRunPilotRound(1)).toBe(true)
    expect(canRunPilotRound(2)).toBe(false)
  })

  it('pilot size is 30 to 50 units, or all when fewer', () => {
    expect([10, 200, 400, 1000].map(pilotSize)).toEqual([10, 30, 40, 50])
  })
})
