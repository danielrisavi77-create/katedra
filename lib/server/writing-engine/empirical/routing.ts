// Izbor modela za kodere i arbitra (E5). Koder B dolazi iz routera (resolveEmpiricalChain, WP-R1) uz model koji je
// STVARNO kodirao kao koder A (napomena iz pregleda PR-a #129), nikad iz konfiguracije: ako je koder A prešao na
// rezervni model, lanac kodera B isključuje i njega. Arbitar je treći model: nikad model ijednog kodera, prednost ima
// provider različit od oba kodera.
import { empiricalModuleEnabled } from '../../../empirical/flag'
import { getModelSpec, type ModelProvider, type ModelSpec } from '../../ai/model-registry'
import { aiSimulationFor, hasProviderKey, resolveEmpiricalChain, SAME_PROVIDER_CODER_FALLBACKS, type EmpiricalChain } from '../../ai/model-router'
import { EMPIRICAL_COST_ASSUMPTIONS } from '../../ai/empirical-cost'

type Env = Record<string, string | undefined>

/**
 * Lanac kodera B za modele koje je koder A stvarno koristio (poslužene, iz zapisa kodova). Router dobiva prvi; ostali se
 * filtriraju iz lanca, pa B nikad nije nijedan od njih. Prazan popis A modela je greška (B se ne bira naslijepo).
 */
export function coderBChainFor(servedCoderAModels: readonly string[], env: Env = process.env): EmpiricalChain {
  const models = [...new Set(servedCoderAModels)].sort()
  if (models.length === 0) throw new RangeError('koder B: nema zapisa modela kodera A')
  const chain = resolveEmpiricalChain('empirical_code_b', env, { coderA: models[0] })
  const excluded = new Set(models)
  return { ...chain, models: chain.models.filter((spec) => !excluded.has(spec.id)) }
}

/** Kandidati arbitra redom prednosti (odjeljak 8: gemini-4-carbon), zatim ostali modeli registra iz liste kodera. */
export const ARBITER_CANDIDATES: readonly string[] = [EMPIRICAL_COST_ASSUMPTIONS.arbiterModel, 'gpt-6.2-astra', 'claude-opus-5-5', ...SAME_PROVIDER_CODER_FALLBACKS]

export interface ArbiterChain {
  models: ModelSpec[]
  disabled?: 'module_off' | 'simulation_refused'
  /** 'third-provider': provider različit od oba kodera; inače barem treći model. */
  independence: Array<'third-provider' | 'shared-provider'>
}

export function resolveArbiterChain(coderModels: readonly string[], env: Env = process.env): ArbiterChain {
  if (!empiricalModuleEnabled(env)) return { models: [], disabled: 'module_off', independence: [] }
  const simulation = aiSimulationFor(env)
  if (simulation.mode === 'refused') return { models: [], disabled: 'simulation_refused', independence: [] }
  const coders = new Set(coderModels)
  const coderProviders = new Set<ModelProvider>(coderModels.map((id) => getModelSpec(id)?.provider).filter((p): p is ModelProvider => Boolean(p)))
  const seen = new Set<string>()
  const usable: ModelSpec[] = []
  for (const id of ARBITER_CANDIDATES) {
    if (seen.has(id) || coders.has(id)) continue
    seen.add(id)
    const spec = getModelSpec(id)
    if (spec && (simulation.mode === 'active' || hasProviderKey(spec.provider, env))) usable.push(spec)
  }
  const third = usable.filter((spec) => !coderProviders.has(spec.provider))
  const shared = usable.filter((spec) => coderProviders.has(spec.provider))
  return { models: [...third, ...shared], independence: [...third.map(() => 'third-provider' as const), ...shared.map(() => 'shared-provider' as const)] }
}
