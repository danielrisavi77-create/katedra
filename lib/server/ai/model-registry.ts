// Registar modela: jedini izvor istine za cijene, granice i mogucnosti modela koje Katedra smije
// zvati. Samo server (gard u lib/server/writing-engine/bundle-guard.test.ts). Bez '@/' uvoza:
// scripts/cost-per-paper.mjs ga ucitava izravno.
//
// Odluka vlasnika 2026-12-11: dopusteni su samo Anthropic, OpenAI i Google (Gemini API).
// Cijene su standardne (ne batch, ne priority) u USD po 1M tokena, provjerene 2026-12-11 na
// izvornim stranicama navedenim uz svaki model. Promjena cijene = novi zapis u `prices` s
// datumom stupanja na snagu, nikad prepisivanje starog (stari zahtjevi ostaju objasnjivi).

export type ModelProvider = 'anthropic' | 'openai' | 'google'

export const ALLOWED_PROVIDERS: readonly ModelProvider[] = ['anthropic', 'openai', 'google']

/** Imena env varijabli s kljucem providera. Samo imena: vrijednosti se nikad ne logiraju. */
export const PROVIDER_KEY_ENV: Readonly<Record<ModelProvider, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
}

export interface PriceTier {
  /** Tier vrijedi za upit s najvise ovoliko ulaznih tokena (ukljucujuci cache). null = bez gornje granice. */
  maxPromptTokens: number | null
  inputPerM: number
  outputPerM: number
  /** Citanje iz cachea (cache hit). */
  cacheReadPerM: number
  /** Upis u cache (Anthropic 5-minutni cache = 1,25 x ulaz). null = provider ne naplacuje upis zasebno. */
  cacheWritePerM: number | null
}

export interface PricePeriod {
  /** Prvi dan (UTC, ukljucivo) od kojeg vrijedi; null = od pocetka. */
  effectiveFrom: string | null
  tiers: readonly PriceTier[]
}

export interface ModelSpec {
  id: string
  provider: ModelProvider
  /** Kontekstni prozor kad je provjeren na izvornoj stranici; null = nije provjereno, ne oslanjaj se. */
  contextWindowTokens: number | null
  /**
   * Najveci izlaz jednog zahtjeva (max_tokens / max_output_tokens / maxOutputTokens) kad je provjeren
   * na izvornoj stranici modela; null = nije provjereno, pa se koristi sigurna zadana granica
   * (lib/server/writing-engine/output-cap.ts). Za Gemini vrijedi zadani sinkroni izlaz, ne long decode.
   */
  maxOutputTokens: number | null
  capabilities: {
    streaming: true
    /** Eksplicitni cache_control (Anthropic). OpenAI i Gemini cacheiraju implicitno. */
    explicitPromptCaching: boolean
    imageInput: boolean
    pdfInput: boolean
  }
  prices: readonly PricePeriod[]
  source: { url: string; verifiedAt: string; note?: string }
}

const ANTHROPIC_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing'
const OPENAI_SOURCE = 'https://developers.openai.com/api/docs/pricing'
const GOOGLE_SOURCE = 'https://aistudio.google.com/docs/pricing'
const VERIFIED = '2026-12-11'
// Najveci izlaz provjeren 2026-12-11 na stranicama modela: Anthropic platform.claude.com/docs/en/models/overview
// ("Max output 128K tokens"), OpenAI developers.openai.com/api/docs/models ("128K tokens"), Google
// aistudio.google.com/docs/models/<id> ("65,536 (default synchronous)"). 128K se biljezi kao 128_000 (nize od 131_072).
const ANTHROPIC_MAX_OUTPUT = 128_000
const OPENAI_MAX_OUTPUT = 128_000
const GEMINI_MAX_OUTPUT = 65_536

const flat = (inputPerM: number, outputPerM: number, cacheReadPerM: number, cacheWritePerM: number | null): PriceTier => ({
  maxPromptTokens: null, inputPerM, outputPerM, cacheReadPerM, cacheWritePerM,
})

const MODELS: readonly ModelSpec[] = [
  {
    id: 'claude-opus-5-6',
    provider: 'anthropic',
    contextWindowTokens: 1_000_000,
    maxOutputTokens: ANTHROPIC_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: true, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(4, 20, 0.2, 5)] }],
    source: { url: ANTHROPIC_SOURCE, verifiedAt: '2026-12-25', note: 'Cijeli 1M kontekst po standardnoj cijeni. Trazi zadrzavanje podataka 30 dana kod Anthropica (bez ZDR-a).' },
  },
  {
    id: 'claude-opus-5-5',
    provider: 'anthropic',
    contextWindowTokens: 1_000_000,
    maxOutputTokens: ANTHROPIC_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: true, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(4, 20, 0.2, 5)] }],
    source: { url: ANTHROPIC_SOURCE, verifiedAt: VERIFIED, note: 'Cijeli 1M kontekst po standardnoj cijeni. Vise nije zadan; ostaje radi starih zapisa i povratka preko env varijable.' },
  },
  {
    id: 'claude-sonnet-5-6',
    provider: 'anthropic',
    contextWindowTokens: 1_000_000,
    maxOutputTokens: ANTHROPIC_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: true, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(2, 10, 0.1, 2.5)] }],
    source: { url: ANTHROPIC_SOURCE, verifiedAt: '2026-12-25', note: 'Cijeli 1M kontekst po standardnoj cijeni.' },
  },
  {
    id: 'claude-sonnet-5-5',
    provider: 'anthropic',
    contextWindowTokens: 1_000_000,
    maxOutputTokens: ANTHROPIC_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: true, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(2, 10, 0.1, 2.5)] }],
    source: { url: ANTHROPIC_SOURCE, verifiedAt: VERIFIED, note: 'Cijeli 1M kontekst po standardnoj cijeni. Vise nije zadan; ostaje radi starih zapisa i povratka preko env varijable.' },
  },
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    contextWindowTokens: null,
    maxOutputTokens: ANTHROPIC_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: true, imageInput: true, pdfInput: true },
    prices: [{
      effectiveFrom: null,
      tiers: [
        { maxPromptTokens: 100_000, inputPerM: 0.1, outputPerM: 0.5, cacheReadPerM: 0.01, cacheWritePerM: 0.125 },
        { maxPromptTokens: null, inputPerM: 0.5, outputPerM: 2.5, cacheReadPerM: 0.05, cacheWritePerM: 0.625 },
      ],
    }],
    source: { url: ANTHROPIC_SOURCE, verifiedAt: VERIFIED, note: 'Upit iznad 100k tokena (ukljucujuci cache) placa visi tier u cijelosti.' },
  },
  {
    id: 'gpt-6.2-astra',
    provider: 'openai',
    contextWindowTokens: null,
    maxOutputTokens: OPENAI_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: false, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(8, 40, 0.4, null)] }],
    source: { url: OPENAI_SOURCE, verifiedAt: VERIFIED, note: 'Stranica ima Short/Long prekidac bez praga; registar koristi visu (standardnu) cijenu.' },
  },
  {
    id: 'gpt-6.2-sol',
    provider: 'openai',
    contextWindowTokens: null,
    maxOutputTokens: OPENAI_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: false, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(2, 10, 0.1, null)] }],
    source: { url: OPENAI_SOURCE, verifiedAt: VERIFIED, note: 'Stranica ima Short/Long prekidac bez praga; registar koristi visu (standardnu) cijenu.' },
  },
  {
    id: 'gemini-4-carbon',
    provider: 'google',
    contextWindowTokens: null,
    maxOutputTokens: GEMINI_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: false, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(4, 20, 0.2, null)] }],
    source: { url: GOOGLE_SOURCE, verifiedAt: VERIFIED, note: 'Izlaz ukljucuje thinking tokene. Implicitni cache; od 2027-01-12 najavljen placeni upis u cache (1,25 x) za Gemini 4, ovdje se ne koristi eksplicitni cache.' },
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'google',
    contextWindowTokens: null,
    maxOutputTokens: GEMINI_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: false, imageInput: true, pdfInput: true },
    prices: [{ effectiveFrom: null, tiers: [flat(1.5, 7.5, 0.075, null)] }],
    source: { url: GOOGLE_SOURCE, verifiedAt: VERIFIED, note: 'Izlaz ukljucuje thinking tokene.' },
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'google',
    contextWindowTokens: null,
    maxOutputTokens: GEMINI_MAX_OUTPUT,
    capabilities: { streaming: true, explicitPromptCaching: false, imageInput: true, pdfInput: true },
    prices: [
      { effectiveFrom: null, tiers: [flat(0.75, 3.75, 0.075, null)] },
      { effectiveFrom: '2027-01-01', tiers: [flat(1.5, 7.5, 0.15, null)] },
    ],
    source: { url: GOOGLE_SOURCE, verifiedAt: VERIFIED, note: 'Promotivna cijena do 2026-12-31 (UTC), od 2027-01-01 dvostruka.' },
  },
]

const BY_ID: ReadonlyMap<string, ModelSpec> = new Map(MODELS.map((model) => [model.id, model]))

export function listModels(): readonly ModelSpec[] {
  return MODELS
}

export function getModelSpec(id: unknown): ModelSpec | null {
  return typeof id === 'string' ? BY_ID.get(id.trim()) ?? null : null
}

export interface TokenUsage {
  /** Svi ulazni tokeni upita, ukljucujuci procitane i upisane cache tokene. */
  inputTokens: number
  outputTokens: number
  /** Dio inputTokens procitan iz cachea. */
  cachedInputTokens?: number
  /** Dio inputTokens upisan u cache (samo Anthropic eksplicitni cache). */
  cacheWriteInputTokens?: number
}

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10)
}

/** Razdoblje cijene koje vrijedi na dan `at` (UTC). */
export function pricePeriodAt(model: ModelSpec, at: Date): PricePeriod {
  const day = utcDay(at)
  let current = model.prices[0]
  for (const period of model.prices) {
    if (period.effectiveFrom === null || period.effectiveFrom <= day) current = period
  }
  return current
}

/** Tier za upit s `promptTokens` ulaznih tokena na dan `at`. */
export function priceTierAt(model: ModelSpec, at: Date, promptTokens: number): PriceTier {
  const { tiers } = pricePeriodAt(model, at)
  return tiers.find((tier) => tier.maxPromptTokens === null || promptTokens <= tier.maxPromptTokens) ?? tiers[tiers.length - 1]
}

const nonNegative = (value: number | undefined) => (Number.isFinite(value) && (value as number) > 0 ? (value as number) : 0)

/** Stvarni trosak providera u USD za jedan zahtjev. */
export function costUsd(model: ModelSpec, usage: TokenUsage, at: Date = new Date()): number {
  const input = nonNegative(usage.inputTokens)
  const output = nonNegative(usage.outputTokens)
  const cached = Math.min(input, nonNegative(usage.cachedInputTokens))
  const written = Math.min(input - cached, nonNegative(usage.cacheWriteInputTokens))
  const uncached = input - cached - written
  const tier = priceTierAt(model, at, input)
  const writeRate = tier.cacheWritePerM ?? tier.inputPerM
  return (uncached * tier.inputPerM + cached * tier.cacheReadPerM + written * writeRate + output * tier.outputPerM) / 1_000_000
}
