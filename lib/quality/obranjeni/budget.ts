// Proracun troska: procjena prije pokretanja i cuvar koji se zaustavlja cisto. Cijene iz registra modela.
import { costUsd, getModelSpec } from '../../server/ai/model-registry'

export interface CostEstimateInput { wordsTarget: number; writerModel: string; judgeModel: string; now?: Date }
/** Grube konstante: hrvatski ~2.4 tokena po rijeci; lanac plan, poglavlja i sazetak ponovno salje kontekst; sudac cita oba rada dvaput. */
export const TOKENS_PER_WORD = 2.4
export const WRITER_INPUT_FACTOR = 3
export const WRITER_OVERHEAD_TOKENS = 25_000
export const JUDGE_OUTPUT_TOKENS = 4_000

export function estimateCaseCostUsd(input: CostEstimateInput): { usd: number | null; writerUsd: number | null; judgeUsd: number | null; unknownModels: string[] } {
  const now = input.now ?? new Date()
  const writer = getModelSpec(input.writerModel)
  const judge = getModelSpec(input.judgeModel)
  const unknownModels = [...(writer ? [] : [input.writerModel]), ...(judge ? [] : [input.judgeModel])]
  const paperTokens = Math.round(input.wordsTarget * TOKENS_PER_WORD)
  const writerUsd = writer ? costUsd(writer, { inputTokens: paperTokens * WRITER_INPUT_FACTOR + WRITER_OVERHEAD_TOKENS, outputTokens: paperTokens }, now) : null
  // Dva prolaza, svaki cita Katedrin rad i original.
  const judgeUsd = judge ? 2 * costUsd(judge, { inputTokens: 2 * paperTokens + 3_000, outputTokens: JUDGE_OUTPUT_TOKENS }, now) : null
  return { usd: writerUsd !== null && judgeUsd !== null ? writerUsd + judgeUsd : null, writerUsd, judgeUsd, unknownModels }
}

export class BudgetGuard {
  spent = 0
  constructor(readonly maxUsd: number | null) {}
  /** Smije li se zapoceti sljedeci slucaj s procjenom `estimate`? Nepoznata procjena uz zadani limit ne prolazi. */
  canStart(estimate: number | null): boolean {
    if (this.maxUsd === null) return true
    if (estimate === null) return false
    return this.spent + estimate <= this.maxUsd
  }
  add(usd: number): void { this.spent += usd }
}
