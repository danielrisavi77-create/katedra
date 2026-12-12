// Procjena troška empirijskog modula po radu (docs/product/EMPIRIJSKI_MODUL.md, odjeljak 8). Odvojeno od cost-estimate.ts
// (trošak pisanja rada) jer je dodatak tom trošku i jer kodere bira router (resolveEmpiricalChain), ne uloga. Bez '@/' uvoza.
//
// Pretpostavke iz odjeljka 8: kodna knjiga 3.000 tokena, upute 400, jedinica 450, izlaz 200 po jedinici, 10 jedinica po
// pozivu (zadnji poziv nosi ostatak), Anthropic cache za kodnu knjigu (prvi poziv upisuje, ostali čitaju), Gemini i OpenAI
// bez cachea; izdvajanje 2.400 ulaza i 300 izlaza po dokumentu; arbitraža 15 posto jedinica istim pozivom kao koder.
// Veličine poziva kodne knjige (3 poziva) i izvješća (2 poziva) dokument ne navodi; ovdje su postavljene tako da daju iznose
// iz tablice odjeljka 8 i označene su kao pretpostavka. Statistika, prikupljanje i provjere su kod i ne troše tokene.
import { costUsd, getModelSpec, type ModelSpec } from './model-registry'
import { CODER_B_DEFAULT_CHAIN, EMPIRICAL_TASK_ROLE, ROLE_DEFAULT_CHAINS, SAME_PROVIDER_CODER_FALLBACKS } from './model-router'

export const EMPIRICAL_COST_ASSUMPTIONS = {
  codebookTokens: 3_000,
  instructionTokens: 400,
  unitTokens: 450,
  outputPerUnit: 200,
  unitsPerCall: 10,
  extract: { inputTokens: 2_400, outputTokens: 300 },
  arbitrationShare: 0.15,
  /** Pretpostavka (dokument ne navodi veličinu): nacrt i dvije revizije kodne knjige. */
  codebookCalls: { calls: 3, inputTokens: 8_000, outputTokens: 3_000 },
  /** Pretpostavka (dokument ne navodi veličinu): izvješće pouzdanosti i metodologije. */
  reportCalls: { calls: 2, inputTokens: 6_500, outputTokens: 3_000 },
  /** Arbitar iz odjeljka 8 (treći model drugog providera). */
  arbiterModel: 'gemini-4-carbon',
} as const

export const EMPIRICAL_PAPER_SIZES = {
  seminar: { label: 'Seminarski', units: 200, documents: 80 },
  zavrsni: { label: 'Završni', units: 500, documents: 200 },
  diplomski: { label: 'Diplomski', units: 1_000, documents: 400 },
} as const

export type EmpiricalPaperSize = keyof typeof EMPIRICAL_PAPER_SIZES

const model = (id: string): ModelSpec => {
  const spec = getModelSpec(id)
  if (!spec) throw new Error(`Nepoznat model u procjeni: ${id}`)
  return spec
}

/** Trošak kodiranja `units` jedinica jednim modelom u pozivima po 10 jedinica (cache kodne knjige samo uz izričit cache). */
export function codingUsd(modelId: string, units: number, at: Date): number {
  const spec = model(modelId)
  const a = EMPIRICAL_COST_ASSUMPTIONS
  const fixed = a.codebookTokens + a.instructionTokens
  let total = 0
  for (let done = 0, call = 0; done < units; done += a.unitsPerCall, call++) {
    const k = Math.min(a.unitsPerCall, units - done)
    const cache = spec.capabilities.explicitPromptCaching ? (call === 0 ? { cacheWriteInputTokens: a.codebookTokens } : { cachedInputTokens: a.codebookTokens }) : {}
    total += costUsd(spec, { inputTokens: fixed + k * a.unitTokens, outputTokens: k * a.outputPerUnit, ...cache }, at)
  }
  return total
}

export interface EmpiricalCostEstimate {
  size: EmpiricalPaperSize
  at: string
  models: { codebook: string; extract: string; coderA: string; coderBCross: string; coderBSame: string; arbiter: string; report: string }
  usd: { codebook: number; extract: number; coderA: number; coderBCross: number; coderBSame: number; arbitration: number; report: number }
  /** Ukupno uz koder B drugog providera, odnosno uz drugi model istog providera kao koder A. */
  totalCrossProvider: number
  totalSameProvider: number
}

/** Zadani modeli lanaca: kodna knjiga 'writing', izdvajanje i koder A 'checks', koder B po pravilu iz routera. */
export function defaultEmpiricalModels(): EmpiricalCostEstimate['models'] {
  const coderA = ROLE_DEFAULT_CHAINS[EMPIRICAL_TASK_ROLE.empirical_code_a][0]
  const providerA = model(coderA).provider
  const coderBCross = CODER_B_DEFAULT_CHAIN.find((id) => model(id).provider !== providerA)
  const coderBSame = SAME_PROVIDER_CODER_FALLBACKS.find((id) => id !== coderA && model(id).provider === providerA)
  if (!coderBCross || !coderBSame) throw new Error('Procjena: nema kodera B za zadani lanac')
  return {
    codebook: ROLE_DEFAULT_CHAINS[EMPIRICAL_TASK_ROLE.empirical_codebook][0],
    extract: ROLE_DEFAULT_CHAINS[EMPIRICAL_TASK_ROLE.empirical_extract][0],
    coderA,
    coderBCross,
    coderBSame,
    arbiter: EMPIRICAL_COST_ASSUMPTIONS.arbiterModel,
    report: ROLE_DEFAULT_CHAINS.writing[0],
  }
}

export function estimateEmpirical(size: EmpiricalPaperSize, at: Date): EmpiricalCostEstimate {
  const a = EMPIRICAL_COST_ASSUMPTIONS
  const { units, documents } = EMPIRICAL_PAPER_SIZES[size]
  const m = defaultEmpiricalModels()
  const calls = (id: string, c: { calls: number; inputTokens: number; outputTokens: number }) => c.calls * costUsd(model(id), c, at)
  const usd = {
    codebook: calls(m.codebook, a.codebookCalls),
    extract: calls(m.extract, { calls: documents, ...a.extract }),
    coderA: codingUsd(m.coderA, units, at),
    coderBCross: codingUsd(m.coderBCross, units, at),
    coderBSame: codingUsd(m.coderBSame, units, at),
    arbitration: codingUsd(m.arbiter, Math.round(units * a.arbitrationShare), at),
    report: calls(m.report, a.reportCalls),
  }
  const common = usd.codebook + usd.extract + usd.coderA + usd.arbitration + usd.report
  return { size, at: at.toISOString().slice(0, 10), models: m, usd, totalCrossProvider: common + usd.coderBCross, totalSameProvider: common + usd.coderBSame }
}
