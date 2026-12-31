// Prekidač novog pisanja: cijeli rad u jednom razgovoru. Zadano isključen; studio tada piše kao i dosad.
import type { ModelSpec } from '../ai/model-registry'
import { aiSimulationFor, providerApiKey, resolveModelChain } from '../ai/model-router'

type Env = Record<string, string | undefined>
export interface WholePaperModel { model: ModelSpec; apiKey: string }

/** Pisac koristi alate providera (pretraga, razmišljanje u povijesti), pa radi samo s Anthropicom i nikad u simulaciji. */
export function wholePaperModel(env: Env = process.env): WholePaperModel | null {
  if (aiSimulationFor(env).mode !== 'off') return null
  const model = resolveModelChain('writing', env).models[0]
  if (!model || model.provider !== 'anthropic') return null
  const apiKey = providerApiKey('anthropic', env)
  return apiKey ? { model, apiKey } : null
}

/** Novi run: zastavica i model. Zastavica se čita i prije svakog novog odsječka, pa je i prekidač za runove koji teku. */
export const wholePaperEnabled = (env: Env = process.env): boolean => env.KATEDRA_WHOLE_PAPER === 'true'
export const wholePaperAvailable = (env: Env = process.env): boolean => wholePaperEnabled(env) && wholePaperModel(env) !== null
