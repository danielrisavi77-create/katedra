// Granica izlaza jednog AI zadatka. Ista granica ide u rezervaciju naplate i u max_tokens prema
// provideru, pa stvarna naplata (po stvarnom izlazu) nikad ne prelazi rezervaciju.
//
// Poglavlje se ne smije rezati granicom izlaza: hrvatski tekst je oko 2 tokena po riječi, pa
// poglavlje od 4250 riječi (raspon do 5100) ne stane u 8192 tokena. Za chapter_draft se granica
// računa iz gornjeg ruba opsega dijela (specifikacija rada, inače plan), s rezervom, i reže
// najvećim izlazom najslabijeg modela u lancu (registar). Ostali zadaci zadržavaju zadanu granicu.
import type { ModelSpec } from '../ai/model-registry'

/** Zadana granica: dosadašnja vrijednost rute i autopilota, poznato ispravna za sve modele lanca. */
export const BASE_OUTPUT_TOKENS = 8_192
/** Tokena po riječi hrvatskog teksta (mjereno na benchmarku: 8192 tokena za oko 3880 riječi). */
export const TOKENS_PER_WORD = 2.2
/** Rezerva iznad gornjeg ruba opsega: model smije malo prebaciti, oznake i naslovi troše tokene. */
export const OUTPUT_HEADROOM = 1.25
/** Opseg iz plana (stranice) je cilj, ne gornji rub; gornji rub je ovoliko veći. */
export const PLAN_RANGE_FACTOR = 1.2
const STEP = 1_024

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
 * Nikad manje od `base` (ne smanjuje dosadašnju granicu), nikad više od `ceiling`.
 */
export function sizedOutputTokens(input: { targetWords: number | null; base?: number; ceiling: number }): number {
  const base = input.base ?? BASE_OUTPUT_TOKENS
  const sized = input.targetWords ? outputTokensForWords(input.targetWords) : 0
  return Math.max(1, Math.min(Math.max(base, sized), input.ceiling))
}
