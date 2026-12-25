// Pružatelj "datoteke": svaki korak modela zapisuje se kao datoteka zahtjeva (uloga, točan model po routeru, system i user poruke
// sastavljene pravim kodom writing-enginea, gornja granica izlaza) i staje; odgovor se dostavlja kao datoteka pa se nastavlja.
// Sve nakon poziva modela (parsiranje plana, provjere, linter, bodovanje, sličnost, parsiranje suca) je pravi kod.
// Idempotentno po koraku: isti zahtjev ne mijenja datoteku; promijenjen zahtjev (uputa ili granica izlaza) odlaže zastarjeli odgovor u <korak>.txt.zastarjelo.
import { abstractExcerpt } from '../../academic/abstract-excerpt'
import type { ManuscriptMetaV1 } from '../../manuscript/types'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeAuthorList } from '../../academic/author-names'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import type { SourceCandidate } from '../../server/sources/types'
import { costUsd, getModelSpec, PROVIDER_KEY_ENV, type ModelProvider } from '../../server/ai/model-registry'
import { resolveModelChain, reviewIndependence, type ModelRole, type ReviewIndependence } from '../../server/ai/model-router'
import type { TaskMessage } from '../../server/writing-engine'
import { KATEDRA_SYSTEM_BOUNDARY } from '../../server/writing-engine/system-boundary'
import { renderForJudge } from '../judge-criteria'
import type { QualityManuscript } from '../rubric'
import type { ObranjeniSource } from './checks'

export interface RouteConstants { system: string; maxOutputTokens: number }

/**
 * System poruka i granica izlaza kakve salje app/api/chat/route.js (izvor istine; ne duplicira se).
 * Granica proizvoda zivi u lib/server/writing-engine/system-boundary.ts (dijele je chat i autopilot
 * na serveru); ovdje se provjerava da je ruta i dalje uvozi odande. Pada glasno ako se oblik promijeni.
 */
export function extractRouteConstants(routeSource: string): RouteConstants {
  const usesBoundary = /import\s*\{[^}]*\bKATEDRA_SYSTEM_BOUNDARY\b[^}]*\}\s*from\s*'@\/lib\/server\/writing-engine\/system-boundary'/.test(routeSource)
  const max = routeSource.match(/const MAX_TOKENS = (\d+)/)
  if (!usesBoundary || !max) throw new Error('Ne mogu iščitati KATEDRA_SYSTEM_BOUNDARY i MAX_TOKENS iz app/api/chat/route.js (promijenjen oblik?).')
  return { system: KATEDRA_SYSTEM_BOUNDARY, maxOutputTokens: Number(max[1]) }
}

/**
 * Najviše promjena plana u jednom pokretanju kakvo dopušta studio (MAX_PLAN_REVISIONS u use-chat-live-writing.ts).
 * Iščitava se iz izvora da benchmark ne ode u drugu granicu; promijenjen oblik pada glasno.
 */
export function extractPlanRevisionLimit(studioSource: string): number {
  const match = studioSource.match(/const MAX_PLAN_REVISIONS = (\d+)/)
  if (!match) throw new Error('Ne mogu iščitati MAX_PLAN_REVISIONS iz use-chat-live-writing.ts (promijenjen oblik?).')
  return Number(match[1])
}

export interface RouterPick { role: ModelRole; model: string; provider: ModelProvider; independence: ReviewIndependence | null }

/** Model koji bi router odabrao uz dostupne davatelje (zadano samo Anthropic). */
export function routerPick(role: ModelRole, available: readonly ModelProvider[]): RouterPick {
  const env = Object.fromEntries(available.map((p) => [PROVIDER_KEY_ENV[p], 'datoteke']))
  const chain = resolveModelChain(role, env)
  const model = chain.models[0]
  if (!model) throw new Error(`Router nema model za ulogu ${role} uz davatelje: ${available.join(', ')}.`)
  return { role, model: model.id, provider: model.provider, independence: reviewIndependence(chain, model) }
}

export interface StepRequestFile {
  version: 1
  caseId: string
  step: string
  role: ModelRole
  model: string
  provider: ModelProvider
  /** Samo za sudačke korake: je li sudac drugog ili istog davatelja kao pisac. */
  reviewIndependence: ReviewIndependence | null
  system: string
  messages: TaskMessage[]
  maxOutputTokens: number
  /** Napor modela kad nije zadani (kratki JSON koraci). */
  effort?: 'low'
  promptHash: string
  /** Gdje upisati odgovor (datoteka s čistim tekstom; uz nju opcionalno <korak>.usage.json). */
  answerPath: string
}

export interface StepAnswer { text: string; usage: { inputTokens: number; outputTokens: number }; usageEstimated: boolean; pick: RouterPick }
export type StepResult = { status: 'odgovor'; answer: StepAnswer } | { status: 'ceka'; request: StepRequestFile }

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
const approxTokens = (chars: number) => Math.ceil(chars / 3.2)

/** Kamo odložiti zastarjeli odgovor: <korak>.txt.zastarjelo, a kad ono već postoji, sljedeći slobodni broj (plaćeni odgovor se ne briše). */
export function staleTarget(ansPath: string): string {
  let target = `${ansPath}.zastarjelo`
  for (let n = 2; existsSync(target); n += 1) target = `${ansPath}.zastarjelo-${n}`
  return target
}

export interface FileProvider {
  call(input: { caseId: string; step: string; role: ModelRole; messages: TaskMessage[]; system?: string; maxOutputTokens?: number; effort?: 'low' }): StepResult
  readonly constants: RouteConstants
  readonly available: readonly ModelProvider[]
}

export function createFileProvider(options: { outDir: string; constants: RouteConstants; available?: readonly ModelProvider[] }): FileProvider {
  const available = options.available ?? ['anthropic']
  return {
    constants: options.constants,
    available,
    call({ caseId, step, role, messages, system: systemOverride, maxOutputTokens, effort }) {
      const system = systemOverride ?? options.constants.system
      const pick = routerPick(role, available)
      const reqPath = join(options.outDir, 'zahtjevi', caseId, `${step}.json`)
      const ansPath = join(options.outDir, 'odgovori', caseId, `${step}.txt`)
      const request: StepRequestFile = {
        version: 1, caseId, step, role, model: pick.model, provider: pick.provider, reviewIndependence: role === 'final_review' ? pick.independence : null,
        system, messages, maxOutputTokens: maxOutputTokens ?? options.constants.maxOutputTokens, ...(effort ? { effort } : {}),
        promptHash: hashOf({ model: pick.model, system, messages }), answerPath: ansPath,
      }
      const existing = existsSync(reqPath) ? (JSON.parse(readFileSync(reqPath, 'utf8')) as StepRequestFile) : null
      // Promijenjena granica izlaza je drugi pokus (stari odgovor je mogao biti odrezan), pa i ona odlaže
      // odgovor; usporedba je po polju, ne kroz otisak, da se ne zastare koraci kojima se granica nije promijenila.
      const stale = existing !== null && (existing.promptHash !== request.promptHash || existing.maxOutputTokens !== request.maxOutputTokens)
      if (stale && existsSync(ansPath)) renameSync(ansPath, staleTarget(ansPath))
      if (!existing || stale) { mkdirSync(dirname(reqPath), { recursive: true }); writeFileSync(reqPath, JSON.stringify(request, null, 1)) }
      if (!existsSync(ansPath)) return { status: 'ceka', request }
      const text = readFileSync(ansPath, 'utf8')
      if (!text.trim()) return { status: 'ceka', request }
      const usagePath = join(dirname(ansPath), `${step}.usage.json`)
      let usage = { inputTokens: approxTokens(messages.reduce((n, m) => n + m.content.length, 0) + system.length), outputTokens: approxTokens(text.length) }
      let usageEstimated = true
      if (existsSync(usagePath)) {
        const u = JSON.parse(readFileSync(usagePath, 'utf8'))
        if (Number.isFinite(u.inputTokens) && Number.isFinite(u.outputTokens)) { usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens }; usageEstimated = false }
      }
      return { status: 'odgovor', answer: { text, usage, usageEstimated, pick } }
    },
  }
}

/** Trošak po cjeniku API-ja (što bi koštalo na API-ju); stvarni trošak u ovom načinu nije mjeren. */
export function listPriceUsd(model: string, usage: { inputTokens: number; outputTokens: number }, at: Date = new Date()): number | null {
  const spec = getModelSpec(model)
  return spec ? costUsd(spec, usage, at) : null
}

export const COST_BASIS_FILES = 'procjena po cjeniku API-ja'

export interface PaperCase {
  /** Studentov odgovor o podacima (meta.studentData). */
  studentData?: ManuscriptMetaV1['studentData']
  id: string; title: string; topic: string; researchQuestion: string; workType: 's' | 'z' | 'd'; unitId: string; citationStyle?: string
  /** Hint Lektina profila (packProfileHintOf), kao što ga ruta daje stroju (resolveEngineProfile); bez profila null. */
  profileHint?: DoctrineProfileHint | null
  /** Raspon opsega slučaja (tvrda provjera benchmarka); uz raspon specifikacije ulazi u gornju granicu rada. */
  wordCount?: { min: number; max: number }
}
export interface PipelineSource extends ObranjeniSource {
  id: string
  title: string
  venue?: string
  type?: string
  abstract?: string
  /** Porijeklo kakvo vidi uputa modelu; izvori iz otkrivanja su 'registry', nikad "korisnik provjerio". */
  origin?: 'registry' | 'student'
  /** Prva stranica članka iz registra (FPZG stranica tvrdnje iz sažetka). */
  firstPage?: string
  /** Svezak, broj i stranice (raspon ili broj članka) iz registra, za popis literature. */
  volume?: string
  issue?: string
  pages?: string
  place?: string
  /** Kad je registar vratio zapis (ISO); ide u datum pristupa popisa literature. */
  retrievedAt?: string
}

/**
 * Izvor iz otkrivanja (SourceCandidate iz izvori/<id>.json) u oblik za Katedrin rad. `verified` znači
 * da registar daje DOI ili poveznicu (tvrda provjera "svi provjereni"), a uputa modelu iz porijekla
 * kaže samo "pronađeno u registru": student ih nije provjerio.
 */
export function pipelineSourceFromCandidate(c: SourceCandidate): PipelineSource {
  // Isto kao candidateToManuscriptSource (lib/server/sources/types.ts): imena bez titula, "Prezime, Ime".
  const authors = normalizeAuthorList(c.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join('; '))
  return {
    id: c.id, title: c.title, ...(authors ? { authors } : {}), year: c.year ? String(c.year) : undefined,
    verified: Boolean(c.doi || c.url), doi: c.doi ?? undefined, url: c.url ?? undefined,
    ...(c.venue ? { venue: c.venue } : {}), type: c.type, ...(c.abstract ? { abstract: abstractExcerpt(c.abstract, 3_000, 1) } : {}), ...(c.firstPage ? { firstPage: c.firstPage } : {}), ...(c.volume ? { volume: c.volume } : {}), ...(c.issue ? { issue: c.issue } : {}), ...(c.pages ? { pages: c.pages } : {}), ...(c.place ? { place: c.place } : {}), ...(c.retrievedAt ? { retrievedAt: c.retrievedAt } : {}), origin: 'registry',
  }
}
/** Upit za sudačke korake: oba rukopisa pod neutralnim oznakama A i B. */
export function buildPairwisePrompt(request: { instruction: string; a: QualityManuscript; b: QualityManuscript }): TaskMessage[] {
  // Isti oblik (naslov "## Naslov") čita i provjera doslovnih citata suca (judgeCorpus).
  return [{ role: 'user', content: [request.instruction, '', '=== RUKOPIS A ===', renderForJudge(request.a), '', '=== RUKOPIS B ===', renderForJudge(request.b), '', 'Odgovori samo JSON-om.'].join('\n') }]
}
