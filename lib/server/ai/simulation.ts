// Simulirani AI provider "simulacija" za staging (odluka vlasnika 2026-12-11): cijela aplikacija mora
// raditi od pocetka do kraja na stagingu bez ijednog AI kljuca, a tek nakon zelenog staginga ukljucuju
// se pravi provideri. Ovdje je samo odluka o nacinu rada; odgovori su u simulated-provider.ts.
//
// Simulacija je aktivna samo kad su ispunjeni SVI uvjeti:
//   - KATEDRA_AI_SIMULATION=true,
//   - KATEDRA_ENV=staging (izricito),
//   - Netlify deploy kontekst nije production (CONTEXT u buildu ili runtimeu),
//   - svaki postavljeni Supabase URL je ne-produkcijski Supabase projekt.
// Zatrazena simulacija koja ne zadovoljava uvjete nije "iskljucena" nego ODBIJENA: model router vraca
// prazan lanac, /api/chat i agent worker odgovaraju 503 s jasnom porukom, a mrezni sloj ne zove
// nijednog providera (ni pravog). Zatvoreno na kvar: pogresno postavljen staging nikad ne trosi novac.
//
// Bez '@/' uvoza: model-router ga uvozi, a scripts/cost-per-paper.mjs ucitava router izravno (jiti).

// Pravila odluke (uvjeti, poruke odbijanja) zive u simulation-policy.mjs da ih i Node preflight
// skripte citaju bez TypeScripta; ovdje su samo serverske konstante i citanje vrijednosti iz builda.
import { resolveAiSimulation, type BuildAiEnv, type AiSimulationMode } from './simulation-policy.mjs'

export { DEFAULT_SIMULATION_LATENCY_MS, PRODUCTION_SUPABASE_REF, resolveAiSimulation } from './simulation-policy.mjs'
export type { AiSimulationMode, AiSimulationRefusal, BuildAiEnv } from './simulation-policy.mjs'

/** Vidljiva oznaka na pocetku svakog simuliranog teksta. */
export const SIMULATION_MARKER = '[SIMULACIJA: tekst nije napisao AI]'

/** Zamjenski "kljuc" koji router daje pozivateljima u simulaciji; nikad ne napusta proces. */
export const SIMULATION_API_KEY = 'simulacija-bez-kljuca'

/** Zaglavlje odgovora /api/chat po kojem staging provjera zna da nije zvan pravi provider. */
export const SIMULATION_HEADER = 'x-katedra-ai-simulation'

type Env = Record<string, string | undefined>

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
