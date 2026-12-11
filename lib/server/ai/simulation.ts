// Simulirani AI provider "simulacija" za staging (odluka vlasnika 2026-12-11): cijela aplikacija mora
// raditi od pocetka do kraja na stagingu bez ijednog AI kljuca, a tek nakon zelenog staginga ukljucuju
// se pravi provideri. Ovdje je samo odluka o nacinu rada; odgovori su u simulated-provider.ts.
//
// Simulacija je aktivna samo kad su ispunjeni SVI uvjeti:
//   - KATEDRA_AI_SIMULATION=true,
//   - KATEDRA_ENV=staging (izricito),
//   - Netlify deploy kontekst nije production (CONTEXT u buildu ili runtimeu),
//   - Supabase URL je postavljen i nije produkcijski projekt.
// Zatrazena simulacija koja ne zadovoljava uvjete nije "iskljucena" nego ODBIJENA: model router vraca
// prazan lanac, /api/chat i agent worker odgovaraju 503 s jasnom porukom, a mrezni sloj ne zove
// nijednog providera (ni pravog). Zatvoreno na kvar: pogresno postavljen staging nikad ne trosi novac.
//
// Bez uvoza: model-router ga uvozi, a scripts/cost-per-paper.mjs ucitava router izravno (jiti).

/** Produkcijski Supabase projekt (Lekta). Javni identifikator projekta, nije tajna. */
export const PRODUCTION_SUPABASE_REF = 'zrrjttizjyfcxmcpgzml'

/** Vidljiva oznaka na pocetku svakog simuliranog teksta. */
export const SIMULATION_MARKER = '[SIMULACIJA: tekst nije napisao AI]'

/** Zamjenski "kljuc" koji router daje pozivateljima u simulaciji; nikad ne napusta proces. */
export const SIMULATION_API_KEY = 'simulacija-bez-kljuca'

/** Zaglavlje odgovora /api/chat po kojem staging provjera zna da nije zvan pravi provider. */
export const SIMULATION_HEADER = 'x-katedra-ai-simulation'

export const DEFAULT_SIMULATION_LATENCY_MS = 15
const MAX_SIMULATION_LATENCY_MS = 2_000

export type AiSimulationRefusal =
  | 'invalid_flag'
  | 'production_context'
  | 'not_staging_env'
  | 'missing_supabase_url'
  | 'production_supabase'

export type AiSimulationMode =
  | { mode: 'off' }
  | { mode: 'active'; latencyMs: number }
  | { mode: 'refused'; reason: AiSimulationRefusal; message: string }

type Env = Record<string, string | undefined>

/**
 * Vrijednosti upisane u server bundle u trenutku builda (next.config.mjs `env`). Netlify varijable iz
 * netlify.toml i CONTEXT postoje samo u buildu, ne u funkcijama, pa ih build zapise u kod.
 */
export interface BuildAiEnv {
  context?: string
  env?: string
  simulation?: string
  supabaseUrl?: string
}

const REFUSAL_MESSAGE: Readonly<Record<AiSimulationRefusal, string>> = {
  invalid_flag: 'Simulacija AI-ja je zatražena s neispravnom vrijednošću (dopušteno je samo KATEDRA_AI_SIMULATION=true). AI je isključen dok se postavka ne ispravi.',
  production_context: 'Simulacija AI-ja zatražena je na produkcijskom deployu i odbijena. AI je isključen dok se KATEDRA_AI_SIMULATION ne ukloni iz produkcije.',
  not_staging_env: 'Simulacija AI-ja radi samo uz KATEDRA_ENV=staging. AI je isključen dok se postavke ne usklade.',
  missing_supabase_url: 'Simulacija AI-ja traži postavljen staging Supabase URL. AI je isključen dok se postavke ne usklade.',
  production_supabase: 'Simulacija AI-ja odbijena je jer deploy koristi produkcijsku bazu. AI je isključen dok se postavke ne usklade.',
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function latencyFrom(value: string): number {
  if (!value) return DEFAULT_SIMULATION_LATENCY_MS
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) return DEFAULT_SIMULATION_LATENCY_MS
  return Math.min(MAX_SIMULATION_LATENCY_MS, Math.floor(number))
}

function refused(reason: AiSimulationRefusal): AiSimulationMode {
  return { mode: 'refused', reason, message: REFUSAL_MESSAGE[reason] }
}

/**
 * Nacin rada AI sloja. `env` je runtime okolina, `build` vrijednosti upisane u buildu. Svaki signal
 * produkcije iz bilo kojeg od njih odbija simulaciju; aktivacija trazi da se svi postavljeni izvori slazu.
 */
export function resolveAiSimulation(env: Env, build: BuildAiEnv = {}): AiSimulationMode {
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
  if (!urls.some((url) => /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(url))) {
    return refused('missing_supabase_url')
  }

  return { mode: 'active', latencyMs: latencyFrom(text(env.KATEDRA_AI_SIMULATION_LATENCY_MS)) }
}

/**
 * Vrijednosti iz builda. Doslovni `process.env.X` izrazi su namjerni: Next.js ih u buildu zamijeni
 * stvarnom vrijednoscu (next.config.mjs `env` i NEXT_PUBLIC_*), dinamicko citanje to ne bi napravilo.
 */
export function buildAiEnv(): BuildAiEnv {
  return {
    context: process.env.KATEDRA_BUILD_CONTEXT,
    env: process.env.KATEDRA_BUILD_ENV,
    simulation: process.env.KATEDRA_BUILD_AI_SIMULATION,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  }
}

/** Nacin rada za ovaj proces (runtime okolina + vrijednosti iz builda). */
export function currentAiSimulation(env: Env = process.env): AiSimulationMode {
  return resolveAiSimulation(env, buildAiEnv())
}
