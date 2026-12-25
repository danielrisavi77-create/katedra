// Usmjeravanje modela po ulozi zadatka. Model bira iskljucivo server; klijent nikad.
// Bez '@/' uvoza (scripts/cost-per-paper.mjs ga ucitava izravno).
import { getModelSpec, PROVIDER_KEY_ENV, type ModelProvider, type ModelSpec } from './model-registry'
import { empiricalModuleEnabled } from '../../empirical/flag'
import { buildAiEnv, resolveAiSimulation, SIMULATION_API_KEY, type AiSimulationMode } from './simulation'

export type ModelRole = 'writing' | 'checks' | 'final_review'

/** Zadane uloge: prvi model je zadani, ostali su redom fallbackovi. */
export const ROLE_DEFAULT_CHAINS: Readonly<Record<ModelRole, readonly string[]>> = {
  writing: ['claude-opus-5-6', 'claude-sonnet-5-6', 'gpt-6.2-sol'],
  checks: ['claude-haiku-5-5', 'gemini-3.8-flash', 'claude-sonnet-5-6'],
  // Nezavisni recenzent: drugi provider od pisca (provjerava se u resolveModelChain).
  final_review: ['gemini-4-carbon', 'gpt-6.2-sol'],
}

/**
 * Odluka vlasnika 2026-12-11: kad nijedan recenzent drugog providera nema kljuc (npr. postoji
 * samo ANTHROPIC_API_KEY), final_review ne vraca 503 nego uzima DRUGI model istog providera od
 * pisca (pisac Opus -> recenzent Sonnet). Taj kandidat ide uvijek na kraj lanca, iza svih
 * recenzenata drugog providera, a ruta javlja `x-katedra-review-independence: same-provider`.
 * Redoslijed je redoslijed prednosti; pisac sam nikad nije kandidat.
 */
export const SAME_PROVIDER_REVIEW_FALLBACKS: readonly string[] = [
  'claude-sonnet-5-6', 'claude-opus-5-6',
  'gpt-6.2-sol', 'gpt-6.2-astra',
  'gemini-4-carbon', 'gemini-4-hydrogen',
]

export type ReviewIndependence = 'cross-provider' | 'same-provider'

/** Env imena za nadjacavanje po ulozi: <IME> je primarni model, <IME>_FALLBACKS lista odvojena zarezom. */
export const ROLE_ENV: Readonly<Record<ModelRole, string>> = {
  writing: 'KATEDRA_MODEL_WRITING',
  checks: 'KATEDRA_MODEL_CHECKS',
  final_review: 'KATEDRA_MODEL_REVIEW',
}

/**
 * Vrsta zadatka iz lib/manuscript/ai-task-contract.ts -> uloga. Naslijedeni oblik bez vrste
 * zadatka (slobodno pitanje) ide u 'checks'. Nepoznata vrsta takoder ide u 'checks' (najjeftinije),
 * ali parser zadatka nepoznate vrste vec odbija prije usmjeravanja.
 */
export const TASK_ROLE: Readonly<Record<string, ModelRole>> = {
  chapter_draft: 'writing',
  expand: 'writing',
  improve: 'writing',
  plan: 'writing',
  plan_revision: 'writing',
  summary: 'writing',
  summary_en: 'writing',
  ai_statement: 'writing',
  citation_check: 'checks',
  shorten: 'checks',
  // Dijagram samo raspoređuje pojmove iz danog teksta; svaki redak zatim provjerava kod.
  diagram: 'checks',
  question: 'checks',
  next: 'checks',
  coach: 'checks',
  mentor: 'checks',
  review_section: 'checks',
  final_review: 'final_review',
  source_concepts: 'checks',
  source_screen: 'checks',
  // Web pretraga: Haiku, samo Anthropic modeli lanca (alat web_search; ruta filtrira lanac, lib/server/sources/web-search.ts).
  source_web_search: 'checks',
  mentor_photo: 'checks',
  // Izbor odlomka i uža rečenica; brojke, imena i citat provjerava kod, a ishod ponovljena provjera citata.
  source_repair: 'checks',
}

export function roleForTask(kind: string | null | undefined): ModelRole {
  return (kind && Object.prototype.hasOwnProperty.call(TASK_ROLE, kind)) ? TASK_ROLE[kind] : 'checks'
}

/**
 * JSON zadaci (pojmovi, probir, web pretraga, provjera citata, popravak izvora) idu s najnizim naporom. Izmjereno 2026-12-25: isti probir uz zadani napor
 * potrosio je do 36.000 tokena samo na razmisljanje i nije vratio nista, a uz `low` je gotov za 15 do 28 s bez razmisljanja.
 * Provjera citata istog poglavlja: 28.000 tokena razmisljanja i odrezan odgovor uz zadani, 11.000 do 13.000 ukupno uz `low`, isti nalazi.
 */
const LOW_EFFORT_TASKS: ReadonlySet<string> = new Set(['source_concepts', 'source_screen', 'source_web_search', 'citation_check', 'source_repair'])

export function effortForTask(kind: string | null | undefined): 'low' | undefined {
  return kind && LOW_EFFORT_TASKS.has(kind) ? 'low' : undefined
}

export type SkipReason = 'unknown_model' | 'missing_provider_key' | 'same_provider_as_writer' | 'same_provider_as_coder_a' | 'duplicate'

export interface ModelChain {
  role: ModelRole
  /** Upotrebljivi modeli redom pokusaja. Prazno = uloga nije konfigurirana (503). */
  models: ModelSpec[]
  /** Preskoceni kandidati s razlogom (bez vrijednosti kljuceva). */
  skipped: Array<{ id: string; reason: SkipReason }>
  /** Za final_review: provider pisca od kojeg recenzent treba biti razlicit (prednost). */
  writerProvider?: ModelProvider
  /** Za final_review: model pisca; recenzent nikad nije isti model. */
  writerModel?: string
  /**
   * Simulirani provider "simulacija" (simulation.ts): 'active' znaci da lanac nosi stvarne modele
   * registra (cijena i naplata kao inace), a odgovore daje simulated-provider.ts bez mreze. 'refused'
   * znaci da je simulacija zatrazena izvan stagingu pa je lanac prazan (zatvoreno na kvar).
   */
  simulation?: Exclude<AiSimulationMode, { mode: 'off' }>
}

type Env = Record<string, string | undefined>

const configured = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && !value.trim().startsWith('REPLACE_')

export function hasProviderKey(provider: ModelProvider, env: Env): boolean {
  return configured(env[PROVIDER_KEY_ENV[provider]])
}

/** Nacin rada AI sloja za ovu okolinu (runtime env i vrijednosti iz builda). */
export function aiSimulationFor(env: Env): AiSimulationMode {
  return resolveAiSimulation(env, buildAiEnv())
}

/**
 * Kljuc providera bez okolnih razmaka (isti oblik koji hasProviderKey provjerava); '' kad ga nema.
 * U simulaciji zamjenski kljuc (nikad ne napusta proces), a kad je simulacija odbijena uvijek ''.
 */
export function providerApiKey(provider: ModelProvider, env: Env = process.env): string {
  const simulation = aiSimulationFor(env)
  if (simulation.mode === 'active') return SIMULATION_API_KEY
  if (simulation.mode === 'refused') return ''
  const value = env[PROVIDER_KEY_ENV[provider]]
  return configured(value) ? value.trim() : ''
}

/** Kandidati uloge prije filtriranja: env nadjacavanje ili zadani lanac. */
export function candidateIds(role: ModelRole, env: Env): string[] {
  return envCandidates(ROLE_ENV[role], ROLE_DEFAULT_CHAINS[role], env)
}

function envCandidates(name: string, defaults: readonly string[], env: Env): string[] {
  const primary = configured(env[name]) ? env[name]!.trim() : defaults[0]
  const fallbackEnv = env[`${name}_FALLBACKS`]
  const fallbacks = configured(fallbackEnv)
    ? fallbackEnv.split(',').map((id) => id.trim()).filter(Boolean)
    : defaults.filter((id) => id !== primary)
  return [primary, ...fallbacks]
}

function filterChain(role: ModelRole, ids: string[], env: Env, excludeProvider?: ModelProvider, simulated = false, excludeReason: SkipReason = 'same_provider_as_writer'): ModelChain {
  const models: ModelSpec[] = []
  const skipped: ModelChain['skipped'] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) { skipped.push({ id, reason: 'duplicate' }); continue }
    seen.add(id)
    const spec = getModelSpec(id)
    if (!spec) { skipped.push({ id, reason: 'unknown_model' }); continue }
    if (!simulated && !hasProviderKey(spec.provider, env)) { skipped.push({ id, reason: 'missing_provider_key' }); continue }
    if (excludeProvider && spec.provider === excludeProvider) { skipped.push({ id, reason: excludeReason }); continue }
    models.push(spec)
  }
  return { role, models, skipped, ...(excludeProvider ? { writerProvider: excludeProvider } : {}) }
}

/**
 * Lanac modela za ulogu: nepoznat id ili provider bez kljuca preskace se na sljedeci fallback.
 * final_review: prednost imaju recenzenti drugog providera od prvog upotrebljivog modela za
 * pisanje; na kraj lanca dodaje se drugi model istog providera (SAME_PROVIDER_REVIEW_FALLBACKS),
 * nikad sam model pisca. Prazan lanac ostaje samo kad nema nijednog kljuca.
 */
export function resolveModelChain(role: ModelRole, env: Env = process.env): ModelChain {
  const simulation = aiSimulationFor(env)
  // Zatrazena simulacija izvan stagingu: nijedan model, ni pravi (zatvoreno na kvar).
  if (simulation.mode === 'refused') return { role, models: [], skipped: [], simulation }
  const simulated = simulation.mode === 'active'
  const marked = (chain: ModelChain): ModelChain => (simulated ? { ...chain, simulation } : chain)
  if (role !== 'final_review') return marked(filterChain(role, candidateIds(role, env), env, undefined, simulated))
  const writer = filterChain('writing', candidateIds('writing', env), env, undefined, simulated).models[0]
  const candidates = candidateIds(role, env)
  const chain = filterChain(role, candidates, env, writer?.provider, simulated)
  if (!writer) return marked(chain)
  // Konfigurirani recenzenti istog providera imaju prednost pred ugradenom listom.
  const sameProvider = [...candidates, ...SAME_PROVIDER_REVIEW_FALLBACKS]
    .map((id) => getModelSpec(id))
    .find((spec): spec is ModelSpec => spec !== null && spec.provider === writer.provider && spec.id !== writer.id && (simulated || hasProviderKey(spec.provider, env)))
  if (!sameProvider) return marked({ ...chain, writerModel: writer.id })
  return marked({
    ...chain,
    models: [...chain.models, sameProvider],
    skipped: chain.skipped.filter((item) => item.id !== sameProvider.id),
    writerModel: writer.id,
  })
}

/** Je li posluzeni recenzent drugog providera od pisca (zaglavlje x-katedra-review-independence). */
export function reviewIndependence(chain: ModelChain, served: ModelSpec): ReviewIndependence | null {
  if (chain.role !== 'final_review' || !chain.writerProvider) return null
  return served.provider === chain.writerProvider ? 'same-provider' : 'cross-provider'
}

/** Agent workera -> uloga (isti router kao /api/chat). */
export const AGENT_ROLE: Readonly<Record<string, ModelRole>> = {
  intake: 'checks',
  sources: 'checks',
  structure: 'writing',
  planning: 'writing',
  writing: 'writing',
  citation: 'checks',
  review: 'final_review',
  export: 'checks',
}

// ---------- empirijski modul (WP-R1, docs/product/EMPIRIJSKI_MODUL.md E4, E5 i odjeljak 13) ----------

/**
 * Zadaci empirijskog modula. Nisu zadaci /api/chat (parser zadatka ih ne poznaje), pa roleForTask za njih i dalje vraca
 * 'checks' kao za svaku nepoznatu vrstu; lanac daje samo resolveEmpiricalChain, i to samo uz KATEDRA_EMPIRICAL_MODULE=true.
 */
export type EmpiricalTaskKind = 'empirical_codebook' | 'empirical_extract' | 'empirical_code_a' | 'empirical_code_b'

export const EMPIRICAL_TASK_KINDS: readonly EmpiricalTaskKind[] = ['empirical_codebook', 'empirical_extract', 'empirical_code_a', 'empirical_code_b']

/** Uloga zadatka (naplata i zadani lanac). Koder B nosi ulogu 'checks', ali lanac mu odreduje koder A. */
export const EMPIRICAL_TASK_ROLE: Readonly<Record<EmpiricalTaskKind, ModelRole>> = {
  empirical_codebook: 'writing',
  empirical_extract: 'checks',
  empirical_code_a: 'checks',
  empirical_code_b: 'checks',
}

/**
 * Koder B, kandidati drugog providera od kodera A, redom prednosti (najjeftiniji prvi; trosak u odjeljku 8).
 * Nadjacavanje: KATEDRA_MODEL_CODER_B i KATEDRA_MODEL_CODER_B_FALLBACKS (isti oblik kao uloge).
 */
export const CODER_B_DEFAULT_CHAIN: readonly string[] = ['gemini-3.8-flash', 'gpt-6.2-sol']
export const CODER_B_ENV = 'KATEDRA_MODEL_CODER_B'

/**
 * Isto pravilo kao final_review (odluka vlasnika 2026-12-11): kad nijedan koder drugog providera nema kljuc, koder B je
 * DRUGI model istog providera od kodera A, na kraju lanca. Redoslijed unutar providera je od najjeftinijeg; model kodera A
 * nikad nije kandidat. Izvjesce tada biljezi coderIndependence 'same-provider'.
 */
export const SAME_PROVIDER_CODER_FALLBACKS: readonly string[] = [
  'claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6',
  'gpt-6.2-sol', 'gpt-6.2-astra',
  'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-4-carbon',
]

export type CoderIndependence = ReviewIndependence

export interface EmpiricalChain extends ModelChain {
  task: EmpiricalTaskKind
  /** 'module_off': zastavica KATEDRA_EMPIRICAL_MODULE nije 'true', lanac je prazan (zatvoreno). */
  disabled?: 'module_off'
  /** Samo empirical_code_b: model i provider kodera A od kojeg se koder B razlikuje. */
  coderAModel?: string
  coderAProvider?: ModelProvider
}

/**
 * Lanac za zadatak empirijskog modula. Kodna knjiga ide ulozi 'writing', izdvajanje i koder A ulozi 'checks'. Koder B:
 * prednost imaju kandidati drugog providera od kodera A, na kraj ide drugi model istog providera, model kodera A nikad.
 * `coderA` je model koji je stvarno kodirao (posluzeni model kodera A u tom pokretanju); bez njega se uzima prvi
 * upotrebljivi model lanca kodera A. Nepoznat `coderA` daje prazan lanac (ne pogada se).
 */
export function resolveEmpiricalChain(task: EmpiricalTaskKind, env: Env = process.env, options: { coderA?: string } = {}): EmpiricalChain {
  const role = EMPIRICAL_TASK_ROLE[task]
  if (!empiricalModuleEnabled(env)) return { task, role, models: [], skipped: [], disabled: 'module_off' }
  if (task !== 'empirical_code_b') return { task, ...resolveModelChain(role, env) }
  const simulation = aiSimulationFor(env)
  if (simulation.mode === 'refused') return { task, role, models: [], skipped: [], simulation }
  const simulated = simulation.mode === 'active'
  const marked = (chain: EmpiricalChain): EmpiricalChain => (simulated ? { ...chain, simulation } : chain)
  let coderA: ModelSpec | null
  if (options.coderA !== undefined) {
    coderA = getModelSpec(options.coderA)
    if (!coderA) return marked({ task, role, models: [], skipped: [{ id: String(options.coderA), reason: 'unknown_model' }] })
  } else {
    coderA = resolveModelChain(EMPIRICAL_TASK_ROLE.empirical_code_a, env).models[0] ?? null
  }
  if (!coderA) return marked({ task, role, models: [], skipped: [] })
  const a = coderA
  const candidates = envCandidates(CODER_B_ENV, CODER_B_DEFAULT_CHAIN, env)
  const cross = filterChain(role, candidates, env, a.provider, simulated, 'same_provider_as_coder_a')
  const sameProvider = [...candidates, ...SAME_PROVIDER_CODER_FALLBACKS]
    .map((id) => getModelSpec(id))
    .find((spec): spec is ModelSpec => spec !== null && spec.provider === a.provider && spec.id !== a.id && (simulated || hasProviderKey(spec.provider, env)))
  // Invarijanta: koder B nikad nije model kodera A (filtar je i ovdje, ne samo u pravilu providera).
  const models = [...cross.models, ...(sameProvider ? [sameProvider] : [])].filter((spec) => spec.id !== a.id)
  return marked({
    task,
    role,
    models,
    skipped: sameProvider ? cross.skipped.filter((item) => item.id !== sameProvider.id) : cross.skipped,
    coderAModel: a.id,
    coderAProvider: a.provider,
  })
}

/**
 * Neovisnost kodera za izvjesce (E5, `coderIndependence`). Isti model nije neovisno kodiranje: baca pogresku, jer takvo
 * kodiranje ne smije uci u izracun pouzdanosti.
 */
export function coderIndependence(coderA: ModelSpec, coderB: ModelSpec): CoderIndependence {
  if (coderA.id === coderB.id) throw new RangeError(`koder B ne smije biti isti model kao koder A (${coderA.id})`)
  return coderA.provider === coderB.provider ? 'same-provider' : 'cross-provider'
}
