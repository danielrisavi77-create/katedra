// @ts-check
// Odluka o simuliranom AI provideru "simulacija" (staging, odluka vlasnika 2026-12-11). Jedini izvor
// pravila: uvoze ga lib/server/ai/simulation.ts (server) i lib/deployment/*preflight.mjs (Node skripte
// bez TypeScripta), pa preflight i aplikacija nikad ne mogu razlicito procijeniti istu okolinu.
//
// Simulacija je aktivna samo kad su ispunjeni SVI uvjeti:
//   - KATEDRA_AI_SIMULATION=true,
//   - KATEDRA_ENV=staging (izricito),
//   - Netlify deploy kontekst nije production (CONTEXT u buildu ili runtimeu),
//   - svaki postavljeni Supabase URL je ne-produkcijski Supabase projekt (ili lokalni Supabase).
// Zatrazena simulacija koja ne zadovoljava uvjete nije "iskljucena" nego ODBIJENA (zatvoreno na kvar).
//
// Bez uvoza.

/** Produkcijski Supabase projekt (Lekta). Javni identifikator projekta, nije tajna. */
export const PRODUCTION_SUPABASE_REF = 'zrrjttizjyfcxmcpgzml'

export const DEFAULT_SIMULATION_LATENCY_MS = 15
const MAX_SIMULATION_LATENCY_MS = 2_000

/**
 * @typedef {'invalid_flag' | 'production_context' | 'not_staging_env' | 'missing_supabase_url' | 'production_supabase'} AiSimulationRefusal
 */
/**
 * @typedef {{ mode: 'off' } | { mode: 'active', latencyMs: number } | { mode: 'refused', reason: AiSimulationRefusal, message: string }} AiSimulationMode
 */
/**
 * Vrijednosti upisane u server bundle u trenutku builda (next.config.mjs `env`). Netlify varijable iz
 * netlify.toml i CONTEXT postoje samo u buildu, ne u funkcijama, pa ih build zapise u kod.
 * @typedef {{ context?: string, env?: string, simulation?: string, supabaseUrl?: string }} BuildAiEnv
 */
/** @typedef {Record<string, string | undefined>} SimulationEnv */

/** @type {Readonly<Record<AiSimulationRefusal, string>>} */
const REFUSAL_MESSAGE = {
  invalid_flag: 'Simulacija AI-ja je zatražena s neispravnom vrijednošću (dopušteno je samo KATEDRA_AI_SIMULATION=true). AI je isključen dok se postavka ne ispravi.',
  production_context: 'Simulacija AI-ja zatražena je na produkcijskom deployu i odbijena. AI je isključen dok se KATEDRA_AI_SIMULATION ne ukloni iz produkcije.',
  not_staging_env: 'Simulacija AI-ja radi samo uz KATEDRA_ENV=staging. AI je isključen dok se postavke ne usklade.',
  missing_supabase_url: 'Simulacija AI-ja traži postavljen staging Supabase URL. AI je isključen dok se postavke ne usklade.',
  production_supabase: 'Simulacija AI-ja odbijena je jer deploy koristi produkcijsku bazu. AI je isključen dok se postavke ne usklade.',
}

/** @param {unknown} value @returns {string} */
const text = (value) => (typeof value === 'string' ? value.trim() : '')

/** @param {string} value @returns {number} */
function latencyFrom(value) {
  if (!value) return DEFAULT_SIMULATION_LATENCY_MS
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) return DEFAULT_SIMULATION_LATENCY_MS
  return Math.min(MAX_SIMULATION_LATENCY_MS, Math.floor(number))
}

/** @param {AiSimulationRefusal} reason @returns {AiSimulationMode} */
function refused(reason) {
  return { mode: 'refused', reason, message: REFUSAL_MESSAGE[reason] }
}

/** @param {string} url @returns {boolean} */
const isNonProductionSupabaseUrl = (url) => /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url)
  || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(url)

/**
 * Nacin rada AI sloja. `env` je runtime okolina, `build` vrijednosti upisane u buildu. Svaki signal
 * produkcije iz bilo kojeg od njih odbija simulaciju; aktivacija trazi da se svi postavljeni izvori slazu.
 * @param {Record<string, unknown>} env
 * @param {BuildAiEnv} [build]
 * @returns {AiSimulationMode}
 */
export function resolveAiSimulation(env, build = {}) {
  const flags = [text(env.KATEDRA_AI_SIMULATION), text(build.simulation)].filter(Boolean).map((value) => value.toLowerCase())
  const requested = flags.some((value) => value !== 'false' && value !== '0')
  if (!requested) return { mode: 'off' }
  if (!flags.every((value) => value === 'true')) return refused('invalid_flag')

  const contexts = [text(env.CONTEXT), text(env.KATEDRA_BUILD_CONTEXT), text(build.context)].map((value) => value.toLowerCase())
  if (contexts.includes('production')) return refused('production_context')

  const stages = [text(env.KATEDRA_ENV), text(build.env)].filter(Boolean).map((value) => value.toLowerCase())
  if (!stages.length || !stages.every((value) => value === 'staging')) return refused('not_staging_env')

  const urls = [text(env.NEXT_PUBLIC_SUPABASE_URL), text(env.SUPABASE_URL), text(build.supabaseUrl)].filter(Boolean)
  if (urls.some((url) => url.toLowerCase().includes(PRODUCTION_SUPABASE_REF))) return refused('production_supabase')
  // Svaki postavljeni URL mora biti prepoznatljiv ne-produkcijski Supabase: nepoznata adresa (npr.
  // vlastita domena produkcijske baze) uz jednu ispravnu ne smije ukljuciti simulaciju.
  if (!urls.length || !urls.every(isNonProductionSupabaseUrl)) return refused('missing_supabase_url')

  return { mode: 'active', latencyMs: latencyFrom(text(env.KATEDRA_AI_SIMULATION_LATENCY_MS)) }
}
