import { costUsd, getModelSpec, type TokenUsage } from '../server/ai/model-registry'

export const AI_COST_LIMITS = {
  // Granica ulaza jednog poziva: sve što model dobije kao tekst (poruke i system). Odluka vlasnika 2026-12-12:
  // 20.000 -> 60.000, da model dobije cijelu metodu (doktrinu pisanja) i više građe izvora. Stroj pisanja
  // (lib/server/writing-engine/budget.ts) izvodi granicu poruka odavde, umanjenu za najdulji system; rezervacija
  // raste s ulazom (estimateChatCharge, RESERVATION_CHARS_PER_TOKEN), pa i dalje pokriva naplatu.
  maxInputChars: 60_000,
  maxAttachmentChars: 28_000_000,
  maxDailyCharge: 100_000,
  maxActiveStreams: 2,
} as const

// Interna jedinica naplate ostaje ista kao do sada: paketi (app/api/checkout) i postojeci balansi
// kalibrirani su na "tezinski token" naslijedenog zadanog modela claude-sonnet-5, tj.
// jedinica = ulazni token, izlazni token = 5 jedinica, po cijeni 3 USD / 1M ulaznih tokena.
// Klijent nikad nije birao model, pa je danasnja naplata svakog zahtjeva tocno
// ulaz + 5 x izlaz (LEGACY_OUTPUT_WEIGHT). Od 2026-12-11 naplata je
//   min(ulaz + 5 x izlaz, stvarni USD trosak modela iz registra / CHARGE_UNIT_USD)
// pa student za isti posao nikad ne placa vise jedinica nego prije, a jeftiniji modeli trose
// manje jedinica. Vidi docs/product/MODELI_I_TROSAK.md.
export const LEGACY_OUTPUT_WEIGHT = 5
export const CHARGE_UNIT_USD = 3 / 1_000_000

const positive = (value: number | undefined) => (Number.isFinite(value) && (value as number) > 0 ? (value as number) : 0)

/** Danasnja (gornja) naplata: ulaz + tezina x izlaz. */
export function legacyChargeUnits(usage: Pick<TokenUsage, 'inputTokens' | 'outputTokens'>, outputWeight = LEGACY_OUTPUT_WEIGHT): number {
  return positive(usage.inputTokens) + outputWeight * positive(usage.outputTokens)
}

/** Stvarni trosak modela izrazen u internim jedinicama (nezaokruzeno); null za model izvan registra. */
export function registryChargeUnits(model: string, usage: TokenUsage, at: Date = new Date()): number | null {
  const spec = getModelSpec(model)
  if (!spec) return null
  return costUsd(spec, usage, at) / CHARGE_UNIT_USD
}

/**
 * Naplata stvarne potrosnje u internim jedinicama: cijena modela iz registra, ograničena odozgo
 * danasnjom naplatom. Model izvan registra placa danasnju naplatu (konzervativno, nikad 0).
 * Svaka stvarna potrosnja naplacuje barem 1 jedinicu.
 */
export function chargeUnitsForUsage(model: string, usage: TokenUsage, at: Date = new Date(), outputWeight = LEGACY_OUTPUT_WEIGHT): number {
  const legacy = legacyChargeUnits(usage, outputWeight)
  if (legacy <= 0) return 0
  const registry = registryChargeUnits(model, usage, at)
  const units = registry === null ? legacy : Math.min(legacy, registry)
  return Math.max(1, Math.ceil(units))
}

/**
 * Znakova po tokenu u procjeni ulaza za rezervaciju i granicu izlaza po budžetu (nikad za naplatu: naplata je
 * stvarna potrošnja providera). Hrvatski tekst je skuplji od engleskih 4 znaka po tokenu: benchmark nacrta daje
 * oko 2,1 tokena po riječi (8192 tokena za oko 3880 riječi, lib/server/writing-engine/output-cap.ts, konzervativno
 * 2,2), a stvarno poglavlje (lib/quality/style/fixtures/poglavlje-02.txt) ima 6,7 znakova po riječi, tj. oko 3,0
 * znaka po tokenu. Uz 4 znaka po tokenu rezervacija bi uz pun izlaz bila oko četvrtinu ulaza ispod naplate.
 */
export const RESERVATION_CHARS_PER_TOKEN = 3

/** Procjena ulaznih tokena za rezervaciju (zaokruženo naviše, fail-safe za hrvatski). */
export function reservationInputTokens(inputChars: number, attachmentChars?: number): number {
  return Math.ceil((Math.max(0, inputChars) + Math.max(0, attachmentChars ?? 0)) / RESERVATION_CHARS_PER_TOKEN)
}
const estimatedInputTokens = reservationInputTokens

const modelList = (model: string | readonly string[]) => (typeof model === 'string' ? [model] : model.length ? [...model] : [''])

/**
 * Procjena za rezervaciju prije poziva providera (bez cache popusta, puni dopusteni izlaz).
 * Za lanac modela (failover) vrijedi najskuplji kandidat, pa rezervacija pokriva svaki ishod.
 */
export function estimateChatCharge({
  inputChars,
  attachmentChars,
  model,
  maxOutputTokens,
  outputWeight,
  at = new Date(),
}: {
  inputChars: number
  attachmentChars?: number
  model: string | readonly string[]
  maxOutputTokens: number
  outputWeight: number
  at?: Date
}) {
  const usage = { inputTokens: estimatedInputTokens(inputChars, attachmentChars), outputTokens: Math.max(0, maxOutputTokens) }
  return Math.max(...modelList(model).map((id) => chargeUnitsForUsage(id, usage, at, outputWeight)))
}

/** Najveci izlaz koji stane u preostali budzet; za lanac modela vrijedi najstroziji kandidat. */
export function maxAffordableOutputTokens({
  balance,
  minimumBalance,
  inputChars,
  attachmentChars,
  model,
  outputWeight,
  maxOutputTokens,
  at = new Date(),
}: {
  balance: number
  minimumBalance: number
  inputChars: number
  attachmentChars?: number
  model: string | readonly string[]
  outputWeight: number
  maxOutputTokens: number
  at?: Date
}) {
  const budget = balance - minimumBalance
  if (budget <= 0 || outputWeight <= 0) return 0
  const inputTokens = estimatedInputTokens(inputChars, attachmentChars)
  const fits = (outputTokens: number) => modelList(model)
    .every((id) => chargeUnitsForUsage(id, { inputTokens, outputTokens }, at, outputWeight) <= budget)
  if (!fits(0)) return 0
  if (fits(maxOutputTokens)) return Math.max(0, maxOutputTokens)
  // Naplata je monotona u izlazu: binarna pretraga najveceg izlaza koji stane.
  let lo = 0
  let hi = Math.max(0, maxOutputTokens)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

export type CostPolicyInput = {
  balance: number
  minimumBalance: number
  estimatedCharge: number
  dailyUsed: number
  dailyCeiling: number
  activeStreams: number
  maxActiveStreams?: number
  inputChars: number
  attachmentChars?: number
  maxInputChars?: number
  maxAttachmentChars?: number
}

export type CostPolicyResult =
  | { ok: true }
  | { ok: false; reason: 'request_too_large' | 'daily_ceiling' | 'insufficient_balance' | 'concurrency'; status: 402 | 413 | 429 }

export function validateCostCeiling(input: CostPolicyInput): CostPolicyResult {
  const maxInputChars = input.maxInputChars ?? AI_COST_LIMITS.maxInputChars
  const maxAttachmentChars = input.maxAttachmentChars ?? AI_COST_LIMITS.maxAttachmentChars
  if (input.inputChars > maxInputChars || (input.attachmentChars ?? 0) > maxAttachmentChars) {
    return { ok: false, reason: 'request_too_large', status: 413 }
  }

  const maxActiveStreams = input.maxActiveStreams ?? AI_COST_LIMITS.maxActiveStreams
  if (input.activeStreams >= maxActiveStreams) {
    return { ok: false, reason: 'concurrency', status: 429 }
  }

  if (input.dailyUsed + input.estimatedCharge > input.dailyCeiling) {
    return { ok: false, reason: 'daily_ceiling', status: 429 }
  }

  if (input.balance - input.estimatedCharge < input.minimumBalance) {
    return { ok: false, reason: 'insufficient_balance', status: 402 }
  }

  return { ok: true }
}
