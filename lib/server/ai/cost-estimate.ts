// Deterministicka procjena troska jednog rada po vrsti rada, ulozi i modelu. Koristi je
// scripts/cost-per-paper.mjs i docs/product/MODELI_I_TROSAK.md. Bez '@/' uvoza.
//
// Pretpostavke (namjerno eksplicitne, mijenjaju se ovdje):
// - hrvatski tekst ~1,6 tokena po rijeci;
// - opseg tijela rada po vrsti rada i broj poglavlja (PAPER_TYPES); kad paper-spec
//   (lib/server/writing-engine/paper-spec) stigne na master, uskladiti brojeve s njim;
// - ulaz jednog zadatka ograničen je granicom /api/chat (20.000 znakova ~ 5.000 tokena konteksta);
// - bez cache popusta (konzervativno); 1 krug revizije = jedan `improve` po poglavlju.
import { chargeUnitsForUsage, legacyChargeUnits } from '../../ai/cost-policy'
import { costUsd, getModelSpec, listModels } from './model-registry'
import { ROLE_DEFAULT_CHAINS, type ModelRole } from './model-router'

export const TOKENS_PER_WORD = 1.6
/** System granica + doktrina/brief zadatka, po pozivu. */
export const PROMPT_OVERHEAD_TOKENS = 1_900
/** Kontekst (plan, odlomci izvora, prethodno poglavlje) do granice ulaza /api/chat. */
export const CONTEXT_CAP_TOKENS = 5_000

export const PAPER_TYPES = {
  seminar: { label: 'Seminarski rad', bodyWords: 5_000, chapters: 4 },
  zavrsni: { label: 'Završni rad', bodyWords: 9_000, chapters: 5 },
  diplomski: { label: 'Diplomski rad', bodyWords: 12_500, chapters: 6 },
} as const

export type PaperType = keyof typeof PAPER_TYPES

export interface EstimatedCall {
  task: string
  role: ModelRole
  calls: number
  inputTokens: number
  outputTokens: number
}

/** Pozivi potrebni za jedan rad (po vrsti zadatka). */
export function paperCalls(type: PaperType): EstimatedCall[] {
  const spec = PAPER_TYPES[type]
  const chapterTokens = Math.round((spec.bodyWords / spec.chapters) * TOKENS_PER_WORD)
  const bodyTokens = Math.round(spec.bodyWords * TOKENS_PER_WORD)
  const context = Math.min(CONTEXT_CAP_TOKENS, bodyTokens)
  const n = spec.chapters
  const io = (input: number, output: number) => ({ inputTokens: PROMPT_OVERHEAD_TOKENS + input, outputTokens: output })
  return [
    { task: 'plan', role: 'writing', calls: 1, ...io(2_000, 1_500) },
    { task: 'chapter_draft', role: 'writing', calls: n, ...io(CONTEXT_CAP_TOKENS, chapterTokens) },
    { task: 'citation_check', role: 'checks', calls: n, ...io(Math.min(CONTEXT_CAP_TOKENS, chapterTokens + 1_000), 800) },
    { task: 'improve (1 krug revizije)', role: 'writing', calls: n, ...io(Math.min(CONTEXT_CAP_TOKENS, chapterTokens + 1_000), chapterTokens) },
    { task: 'summary', role: 'writing', calls: 1, ...io(context, 400) },
    { task: 'summary_en', role: 'writing', calls: 1, ...io(600, 400) },
    { task: 'ai_statement', role: 'writing', calls: 1, ...io(1_500, 300) },
    { task: 'final_review', role: 'final_review', calls: 1, ...io(context, 2_000) },
  ]
}

const usd = (model: string, inputTokens: number, outputTokens: number, at: Date) => {
  const spec = getModelSpec(model)
  if (!spec) throw new Error(`Nepoznat model u procjeni: ${model}`)
  return costUsd(spec, { inputTokens, outputTokens }, at)
}

export interface PaperEstimate {
  type: PaperType
  label: string
  at: string
  /** Trosak po ulozi sa zadanim modelom uloge. */
  byRole: Array<{ role: ModelRole; model: string; inputTokens: number; outputTokens: number; usd: number }>
  routedUsd: number
  /** Interne jedinice koje bi rad potrosio uz danasnju naplatu (ulaz + 5 x izlaz). */
  legacyUnits: number
  /** Interne jedinice uz novu naplatu (min(danasnja, cijena modela)) sa zadanim modelima. */
  routedUnits: number
  /** Stvarni USD trosak po 1M naplacenih jedinica; kalibracija paketa pretpostavlja 3,00. */
  usdPerMillionUnits: number
  /** Trosak kad bi svaki poziv isao na isti model (usporedba). */
  allOnModel: Array<{ model: string; usd: number }>
}

export function estimatePaper(type: PaperType, at: Date): PaperEstimate {
  const calls = paperCalls(type)
  const roles: ModelRole[] = ['writing', 'checks', 'final_review']
  const byRole = roles.map((role) => {
    const model = ROLE_DEFAULT_CHAINS[role][0]
    const selected = calls.filter((call) => call.role === role)
    const inputTokens = selected.reduce((sum, call) => sum + call.calls * call.inputTokens, 0)
    const outputTokens = selected.reduce((sum, call) => sum + call.calls * call.outputTokens, 0)
    const cost = selected.reduce((sum, call) => sum + call.calls * usd(model, call.inputTokens, call.outputTokens, at), 0)
    return { role, model, inputTokens, outputTokens, usd: cost }
  })
  const allOnModel = listModels().map((spec) => ({
    model: spec.id,
    usd: calls.reduce((sum, call) => sum + call.calls * usd(spec.id, call.inputTokens, call.outputTokens, at), 0),
  }))
  const routedUsd = byRole.reduce((sum, row) => sum + row.usd, 0)
  const legacyUnits = calls.reduce((sum, call) => sum + call.calls * legacyChargeUnits(call), 0)
  const routedUnits = calls.reduce((sum, call) => sum + call.calls * chargeUnitsForUsage(ROLE_DEFAULT_CHAINS[call.role][0], call, at), 0)
  return {
    type,
    label: PAPER_TYPES[type].label,
    at: at.toISOString().slice(0, 10),
    byRole,
    routedUsd,
    legacyUnits,
    routedUnits,
    usdPerMillionUnits: routedUnits > 0 ? (routedUsd / routedUnits) * 1_000_000 : 0,
    allOnModel,
  }
}

export function estimateAllPapers(at: Date): PaperEstimate[] {
  return (Object.keys(PAPER_TYPES) as PaperType[]).map((type) => estimatePaper(type, at))
}
