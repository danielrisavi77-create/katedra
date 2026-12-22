import { describe, expect, it } from 'vitest'

import { AI_COST_LIMITS } from '../../ai/cost-policy'
import { REPAIR_LIMITS } from '../../manuscript/source-repair/types'
import { CONSERVATIVE_TOKENS_PER_WORD, conservativeAssumptions, CURRENT_ASSUMPTIONS, estimatePaper, estimateAllPapers, LEGACY_20K_ASSUMPTIONS, paperCalls, PASS_BUDGET_UNITS, passCoverage, sourceRepairUsd, SUBCHAPTER_WORDS } from './cost-estimate'

describe('cost per paper estimate', () => {
  const at = new Date('2026-12-11T12:00:00Z')

  it('popravak izvora: očekivani broj poziva stane u granicu po radu, a najgori trošak ostaje ispod 0,15 USD', () => {
    for (const type of ['seminar', 'zavrsni', 'diplomski'] as const) {
      const cost = sourceRepairUsd(type, at)
      expect(cost.calls).toBeLessThanOrEqual(REPAIR_LIMITS.callsPerWork)
      expect(cost.typical).toBeLessThan(cost.worst)
      expect(cost.worst).toBeLessThan(0.15)
    }
    expect(paperCalls('diplomski').find((call) => call.task.includes('source_repair'))).toMatchObject({ role: 'checks', calls: 8 })
  })

  it('is deterministic for a date and covers every work type and role', () => {
    const first = estimateAllPapers(at)
    expect(estimateAllPapers(at)).toEqual(first)
    expect(first.map((estimate) => estimate.type)).toEqual(['seminar', 'zavrsni', 'diplomski'])
    for (const estimate of first) {
      expect(estimate.byRole.map((row) => [row.role, row.model])).toEqual([
        ['writing', 'claude-opus-5-5'], ['checks', 'claude-haiku-5-5'], ['final_review', 'gemini-4-carbon'],
      ])
      // Student nikad ne trosi vise jedinica nego uz danasnju naplatu.
      expect(estimate.routedUnits).toBeLessThanOrEqual(estimate.legacyUnits)
    }
    expect(first[2].routedUsd).toBeGreaterThan(first[0].routedUsd)
  })

  it('counts one citation check and one revision per chapter', () => {
    const calls = paperCalls('diplomski')
    expect(calls.find((call) => call.task === 'citation_check')?.calls).toBe(6)
    expect(calls.find((call) => call.task.startsWith('improve'))?.calls).toBe(6)
    expect(calls.find((call) => call.task === 'final_review')).toMatchObject({ role: 'final_review', calls: 1 })
  })

  it('reflects the gemini-3.8-flash price switch in the per-model comparison', () => {
    const before = estimateAllPapers(new Date('2026-12-31T12:00:00Z'))[0].allOnModel.find((row) => row.model === 'gemini-3.8-flash')!.usd
    const after = estimateAllPapers(new Date('2027-01-01T12:00:00Z'))[0].allOnModel.find((row) => row.model === 'gemini-3.8-flash')!.usd
    expect(after).toBeCloseTo(before * 2, 10)
  })

  // Odluka vlasnika 2026-12-12: granica ulaza 60.000 znakova. Procjena prati granicu iz cost-policy, ne konstantu.
  it('kontekst po pozivu prati granicu ulaza, a nacrt ide po potpoglavlju s punim kontekstom', () => {
    expect(CURRENT_ASSUMPTIONS.contextCapTokens).toBe(Math.ceil(AI_COST_LIMITS.maxInputChars / 4))
    expect(CURRENT_ASSUMPTIONS.contextCapTokens).toBe(3 * LEGACY_20K_ASSUMPTIONS.contextCapTokens)
    const calls = paperCalls('diplomski')
    const draft = calls.find((call) => call.task.startsWith('chapter_draft'))!
    expect(draft.calls).toBe(6 * Math.round(12_500 / 6 / SUBCHAPTER_WORDS))
    expect(draft.inputTokens).toBe(CURRENT_ASSUMPTIONS.promptOverheadTokens + CURRENT_ASSUMPTIONS.contextCapTokens)
    // Izlaz cijelog rada ne ovisi o podjeli na potpoglavlja ni o granici ulaza.
    const output = (assumptions: typeof CURRENT_ASSUMPTIONS) => paperCalls('diplomski', assumptions).reduce((sum, call) => sum + call.calls * call.outputTokens, 0)
    expect(Math.abs(output(CURRENT_ASSUMPTIONS) - output(LEGACY_20K_ASSUMPTIONS))).toBe(0)
  })

  it('veća granica ulaza poskupljuje rad, a pokriće Passa računa se iz istih jedinica (negativna kontrola: stara granica)', () => {
    const now = estimateAllPapers(at)
    const before = estimateAllPapers(at, LEGACY_20K_ASSUMPTIONS)
    for (const [index, estimate] of now.entries()) {
      expect(estimate.routedUnits).toBeGreaterThan(before[index].routedUnits)
      expect(estimate.routedUsd).toBeGreaterThan(before[index].routedUsd)
    }
    const coverage = passCoverage(at)
    for (const row of coverage) {
      expect(row.budgetUnits).toBe(PASS_BUDGET_UNITS[row.type])
      expect(row.papers).toBeCloseTo(row.budgetUnits / now.find((estimate) => estimate.type === row.type)!.routedUnits, 10)
      expect(row.papersConservative).toBeLessThan(row.papers)
    }
    expect(passCoverage(at, LEGACY_20K_ASSUMPTIONS).every((row, index) => row.papers > coverage[index].papers)).toBe(true)
  })

  // Konzervativna tokenizacija vrijedi za sav hrvatski tekst: kontekst do granice je u znakovima, pa uz 2,2 tokena po
  // riječi i on raste. Prije je pokriće Passa uz 2,2 mijenjalo samo izlaz, a kontekst (najveći dio troška) ostao na 1,6.
  it('konzervativno pokriće Passa skalira i kontekst, ne samo izlaz (negativna kontrola: samo tokensPerWord)', () => {
    const conservative = conservativeAssumptions()
    expect(conservative.tokensPerWord).toBe(CONSERVATIVE_TOKENS_PER_WORD)
    expect(conservative.contextCapTokens).toBe(Math.round(CURRENT_ASSUMPTIONS.contextCapTokens * CONSERVATIVE_TOKENS_PER_WORD / CURRENT_ASSUMPTIONS.tokensPerWord))
    // Kontekst do granice uz konzervativnu stopu nije manji od procjene rezervacije (3 znaka po tokenu) za više od 5 %.
    expect(conservative.contextCapTokens).toBeGreaterThan(0.95 * AI_COST_LIMITS.maxInputChars / 3)
    for (const row of passCoverage(at)) {
      const outputOnly = estimatePaper(row.type, at, { ...CURRENT_ASSUMPTIONS, tokensPerWord: CONSERVATIVE_TOKENS_PER_WORD }).routedUnits
      expect(row.unitsPerPaperConservative).toBe(estimatePaper(row.type, at, conservative).routedUnits)
      expect(row.unitsPerPaperConservative).toBeGreaterThan(outputOnly)
    }
  })
})
