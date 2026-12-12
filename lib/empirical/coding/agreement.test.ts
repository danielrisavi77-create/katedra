import { describe, expect, it } from 'vitest'

import { indexLedger } from '../ledger'
import { cohenKappa, krippendorffAlpha } from '../stats/reliability'
import { CodingIntegrityError, computeReliability, reliabilityLedgerEntries } from './agreement'
import type { CellCode, CoderRole, UnitCodes } from './parse'
import { codebookVersion } from './codebook'
import { codebook, hexId } from './test-fixtures'

const VERSION = await codebookVersion(codebook())

const coded = (value: string): CellCode => ({ status: 'coded', value, quote: value === 'ne_moze_se_odrediti' ? null : 'navod', quoteSpan: null })

// Deset jedinica; koder B se ne slaže na jedinicama 3 i 7 za antielitizam, a jedinicu 9 nije kodirao (parse_error).
const A_ANTI = ['prisutno', 'odsutno', 'prisutno', 'odsutno', 'prisutno', 'odsutno', 'prisutno', 'odsutno', 'prisutno', 'odsutno']
const B_ANTI = ['prisutno', 'odsutno', 'odsutno', 'odsutno', 'prisutno', 'odsutno', 'prisutno', 'prisutno', 'prisutno', 'odsutno']
const A_INT = ['visok', 'nizak', 'srednji', 'nizak', 'visok', 'nizak', 'srednji', 'nizak', 'visok', 'ne_moze_se_odrediti']
const B_INT = ['visok', 'nizak', 'srednji', 'srednji', 'visok', 'nizak', 'srednji', 'nizak', 'srednji', 'nizak']
const IDS = A_ANTI.map((_, i) => hexId(i + 1))

function records(coder: CoderRole, anti: string[], int: string[], model: string, provider: string, broken: number[] = []): UnitCodes[] {
  return IDS.map((unitId, i) => ({
    unitId,
    codebookVersion: VERSION,
    coder,
    model,
    provider,
    cells: broken.includes(i)
      ? { antielitizam: { status: 'uncoded', reason: 'parse_error' }, intenzitet: { status: 'uncoded', reason: 'parse_error' } }
      : { antielitizam: coded(anti[i]), intenzitet: coded(int[i]) },
  }))
}

const A = records('A', A_ANTI, A_INT, 'claude-haiku-5-5', 'anthropic')
const B = records('B', B_ANTI, B_INT, 'gemini-3.8-flash', 'google', [8])

describe('reliability from both coders (E5)', () => {
  it('computes alpha and kappa from the two coders and matches the reliability core directly', async () => {
    const report = await computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: B })
    const anti = report.variables.find((v) => v.variable === 'antielitizam')!
    const aRow = A_ANTI.map((v, i) => (i === 8 ? null : v))
    const bRow = B_ANTI.map((v, i) => (i === 8 ? null : v))
    const levels = ['prisutno', 'odsutno', 'ne_moze_se_odrediti']
    expect(anti.alpha).toBeCloseTo(krippendorffAlpha([A_ANTI, bRow], { metric: 'nominal', levels }).alpha as number, 12)
    expect(anti.kappa).toBeCloseTo(cohenKappa(aRow, bRow, { levels }).kappa as number, 12)
    expect(anti.pairs).toBe(9)
    expect(anti.percentAgreement).toBeCloseTo(7 / 9, 12)
    // Ordinalna varijabla: rang na ljestvici, "ne može se odrediti" je nedostajuća vrijednost.
    const intensity = report.variables.find((v) => v.variable === 'intenzitet')!
    const rank = (v: string) => (v === 'ne_moze_se_odrediti' ? null : ['nizak', 'srednji', 'visok'].indexOf(v))
    expect(intensity.alpha).toBeCloseTo(krippendorffAlpha([A_INT.map(rank), B_INT.map((v, i) => (i === 8 ? null : rank(v)))], { metric: 'ordinal', levels: [0, 1, 2] }).alpha as number, 12)
    expect(report.independence).toBe('cross-provider')
    expect(report.disagreements.map((d) => [d.unitId, d.variable])).toEqual([[IDS[2], 'antielitizam'], [IDS[7], 'antielitizam'], [IDS[3], 'intenzitet'], [IDS[9], 'intenzitet']])
    expect(report.excluded).toEqual([
      { unitId: IDS[8], variable: 'antielitizam', reason: 'koder B: parse_error' },
      { unitId: IDS[8], variable: 'intenzitet', reason: 'koder B: parse_error' },
    ])
    expect(report.agreements.length + report.disagreements.length + report.excluded.length).toBe(IDS.length * 2)
  })

  it('negative control: swapping coder B codes lowers alpha', async () => {
    const good = await computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: B })
    const flipped = records('B', B_ANTI.map((v) => (v === 'prisutno' ? 'odsutno' : 'prisutno')), B_INT, 'gemini-3.8-flash', 'google', [8])
    const bad = await computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: flipped })
    expect(bad.variables[0].alpha as number).toBeLessThan(good.variables[0].alpha as number)
    expect(bad.variables[0].usable).toBe(false)
  })

  it('refuses the same model as both coders, mixed codebook versions and missing records', async () => {
    const same = records('B', B_ANTI, B_INT, 'claude-haiku-5-5', 'anthropic')
    await expect(computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: same })).rejects.toBeInstanceOf(CodingIntegrityError)
    const mixed = B.map((r, i) => (i === 0 ? { ...r, codebookVersion: 'b'.repeat(64) } : r))
    await expect(computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: mixed })).rejects.toThrow(/verziju/)
    await expect(computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: B.slice(1) })).rejects.toThrow(/nema zapis/)
    const sameProvider = records('B', B_ANTI, B_INT, 'claude-sonnet-5-5', 'anthropic')
    expect((await computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: sameProvider })).independence).toBe('same-provider')
  })

  it('writes a valid ledger for the methodology ({{ledger:id}} instead of numbers)', async () => {
    const report = await computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: A, b: B })
    const entries = reliabilityLedgerEntries(report)
    const index = indexLedger(entries)
    expect([...index.keys()]).toEqual(['K.alpha.antielitizam', 'K.kappa.antielitizam', 'K.slaganje.antielitizam', 'K.alpha.intenzitet', 'K.kappa.intenzitet', 'K.slaganje.intenzitet'])
    expect(index.get('K.slaganje.antielitizam')?.display).toBe('77,8 %')
  })

  it('binds the computation to the codebook hash and to disjoint coder models (critical review, PR #132)', async () => {
    // Pozivatelj ne može podmetnuti verziju: knjiga s izmijenjenom varijablom ima drugi hash.
    const edited = codebook()
    edited.variables[0].definition = 'Izmijenjena definicija.'
    await expect(computeReliability({ codebook: edited, codebookVersion: VERSION, unitIds: IDS, a: A, b: B })).rejects.toThrow(/ne odgovara knjizi/)
    // Model koji je na nekim jedinicama bio koder A (rezervni model) ne smije ni na drugim jedinicama biti koder B.
    const aWithFallback = A.map((r, i) => (i === 9 ? { ...r, model: 'gemini-3.8-flash', provider: 'google' } : r))
    const bOther = B.map((r, i) => (i === 9 ? { ...r, model: 'gpt-6.2-sol', provider: 'openai' } : r))
    await expect(computeReliability({ codebook: codebook(), codebookVersion: VERSION, unitIds: IDS, a: aWithFallback, b: bOther })).rejects.toThrow(/i kao koder A i kao koder B/)
  })
})
