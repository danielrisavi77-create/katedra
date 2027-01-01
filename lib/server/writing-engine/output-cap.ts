// Granica izlaza jednog AI zadatka. Ista granica ide u rezervaciju naplate i u max_tokens prema
// provideru, pa stvarna naplata (po stvarnom izlazu) nikad ne prelazi rezervaciju.
//
// Poglavlje se ne smije rezati granicom izlaza: hrvatski tekst je oko 2 tokena po riječi, pa
// poglavlje od 4250 riječi (raspon do 5100) ne stane u 8192 tokena. Za chapter_draft se granica
// računa iz gornjeg ruba opsega dijela (specifikacija rada, inače plan), s rezervom, i reže
// najvećim izlazom najslabijeg modela u lancu (registar). Ostali zadaci zadržavaju zadanu granicu.
import type { ModelSpec } from '../ai/model-registry'
import { AI_COST_LIMITS, LEGACY_OUTPUT_WEIGHT, reservationInputTokens } from '../../ai/cost-policy'

/** Zadana granica: dosadašnja vrijednost rute i autopilota, poznato ispravna za sve modele lanca. */
export const BASE_OUTPUT_TOKENS = 8_192
/** Tokena po riječi hrvatskog teksta (mjereno na benchmarku: 8192 tokena za oko 3880 riječi). */
export const TOKENS_PER_WORD = 2.2
/** Rezerva iznad gornjeg ruba opsega: model smije malo prebaciti, oznake i naslovi troše tokene. */
export const OUTPUT_HEADROOM = 1.25
/** Opseg iz plana (stranice) je cilj, ne gornji rub; gornji rub je ovoliko veći. */
export const PLAN_RANGE_FACTOR = 1.2
const STEP = 1_024
/**
 * Najveća granica izlaza koju smije dati mjerenje po opsegu, neovisno o modelu. Rezervacija je ulaz
 * plus 5 x granica izlaza (lib/ai/cost-policy), a katedra_reserve_request (Lekta 0079) odbija svaku
 * rezervaciju iznad dnevnog stropa korisnika (AI_COST_LIMITS.maxDailyCharge, 100000), pa jedan poziv
 * u najgorem slučaju mora stati pod strop, inače nikad ne može krenuti, ni u praznom danu.
 *
 * Najgori slučaj od granice ulaza od 60.000 znakova (2026-12-12): autopilot rezervira po duljini JSON
 * omotnice (provider-execution-recovery.server.ts, `fingerprint.length`), a u njoj je svaki navodnik,
 * kosa crta i prijelom retka u porukama dva znaka. Poruke do TASK_INPUT_CAP od kojih je svaki znak takav
 * daju omotnicu od oko 118.200 znakova, tj. oko 39.400 tokena uz 3 znaka po tokenu
 * (RESERVATION_CHARS_PER_TOKEN). 11264 x 5 = 56320, ukupno oko 95.700, ispod stropa; 12288 bi bilo
 * 100.846 (output-cap.test.ts). Prije je granica bila 16384 uz 4 znaka po tokenu i granicu od 20.000.
 *
 * 11264 tokena je oko 5.300 riječi uz izmjerenih 2,1 tokena po riječi: poglavlje iz benchmarka (gornji rub
 * 5.100) stane, a dulje poglavlje autopilot piše po potpoglavljima (draftParts, lib/agents/autopilot-checks.ts),
 * svako s vlastitom, puno manjom granicom. Poglavlje bez potpoglavlja dulje od toga reže se granicom izlaza.
 */
export const MAX_SIZED_OUTPUT_TOKENS = 11_264

/**
 * Tokeni za razmisljanje modela. Modeli 5.6 uvijek razmisljaju, a razmisljanje trosi istu granicu izlaza kao tekst (GPT i
 * Gemini jednako). Izmjereno 2026-12-25 na planu zavrsnog rada: 3.645 tokena razmisljanja i 8.095 tokena plana, pa je granica
 * od 8.192 rezala plan. Granica teksta zato ostaje cijela, a razmisljanje dobiva svoj dio; naplacuje se samo potroseno.
 */
export const THINKING_RESERVE_TOKENS = 6_144

/**
 * Probir izvora za istih 40 kandidata trosi od 300 do 12.800 tokena razmisljanja (izmjereno 2027-01-01, uz `low`), pa je
 * opca rezerva rezala odgovor prije prve ocjene i pisanje je stalo. Naplacuje se samo potroseno.
 */
export const SCREEN_THINKING_RESERVE_TOKENS = 12_288

/**
 * Granica prema provideru: granica teksta uvecana za razmisljanje, ali najvise koliko rezervacija smije uz ovaj ulaz
 * (dnevni strop, Lekta 0079). Nikad manje od granice teksta ni vise od izlaza modela.
 */
export function withThinkingReserve(textTokens: number, input: { ceiling: number; inputChars: number; reserve?: number }): number {
  const affordable = Math.floor((AI_COST_LIMITS.maxDailyCharge - reservationInputTokens(input.inputChars)) / LEGACY_OUTPUT_WEIGHT)
  return Math.max(1, Math.min(input.ceiling, Math.max(textTokens, Math.min(textTokens + (input.reserve ?? THINKING_RESERVE_TOKENS), affordable))))
}

/** Najdulji dio (potpoglavlje ili poglavlje bez njih) koji jedan poziv napiše do kraja uz rezervu, zaokruženo na 500 riječi. */
export const MAX_PART_WORDS = Math.floor(MAX_SIZED_OUTPUT_TOKENS / (TOKENS_PER_WORD * OUTPUT_HEADROOM) / 500) * 500

/** Tokeni za tekst od `words` riječi, s rezervom, zaokruženo naviše na 1024. 0 za neispravan unos. */
export function outputTokensForWords(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0
  return Math.ceil((words * TOKENS_PER_WORD * OUTPUT_HEADROOM) / STEP) * STEP
}

/**
 * Najveći izlaz koji smije tražiti zahtjev koji može završiti na bilo kojem modelu lanca (failover).
 * Model bez provjerene granice (null) svodi lanac na zadanu granicu: ne pretpostavlja se ništa veće.
 */
export function chainOutputCeiling(models: ReadonlyArray<Pick<ModelSpec, 'maxOutputTokens'>>): number {
  if (!models.length) return BASE_OUTPUT_TOKENS
  return Math.min(...models.map((model) => (typeof model.maxOutputTokens === 'number' && model.maxOutputTokens > 0 ? model.maxOutputTokens : BASE_OUTPUT_TOKENS)))
}

/**
 * Granica izlaza za zadatak. `targetWords` je gornji rub opsega dijela (ili null kad nije poznat).
 * Nikad manje od `base` (ne smanjuje dosadašnju granicu), mjerenje nikad iznad MAX_SIZED_OUTPUT_TOKENS
 * (dnevni strop rezervacije) i nikad više od `ceiling` (izlaz modela).
 */
export function sizedOutputTokens(input: { targetWords: number | null; base?: number; ceiling: number }): number {
  const base = input.base ?? BASE_OUTPUT_TOKENS
  const sized = input.targetWords ? Math.min(outputTokensForWords(input.targetWords), MAX_SIZED_OUTPUT_TOKENS) : 0
  return Math.max(1, Math.min(Math.max(base, sized), input.ceiling))
}
