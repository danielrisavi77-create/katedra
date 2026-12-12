// Pružatelj "datoteke": svaki korak modela zapisuje se kao datoteka zahtjeva (uloga, točan model po routeru, system i user poruke
// sastavljene pravim kodom writing-enginea, gornja granica izlaza) i staje; odgovor se dostavlja kao datoteka pa se nastavlja.
// Sve nakon poziva modela (parsiranje plana, provjere, linter, bodovanje, sličnost, parsiranje suca) je pravi kod.
// Idempotentno po koraku: isti zahtjev ne mijenja datoteku; promijenjen zahtjev (uputa ili granica izlaza) odlaže zastarjeli odgovor u <korak>.txt.zastarjelo.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { sectionEvidence } from '../../evidence/snapshot'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { WRITING_TASK_LIMITS, type SourceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptSectionKind } from '../../manuscript/types'
import { sourceSnapshots } from '../../manuscript/ai-task-client'
import { fallbackPlan, parsePlan, type AutopilotPlan } from '../../manuscript/autopilot'
import { citationCheckParts, mergeCitationCheckOutputs } from '../../manuscript/citation-chunks'
import type { SourceCandidate } from '../../server/sources/types'
import { costUsd, getModelSpec, PROVIDER_KEY_ENV, type ModelProvider } from '../../server/ai/model-registry'
import { resolveModelChain, reviewIndependence, type ModelRole, type ReviewIndependence } from '../../server/ai/model-router'
import { buildTaskMessages, chainOutputCeiling, engineOverlay, parseWritingTaskRequest, taskOutputTokens, type TaskMessage } from '../../server/writing-engine'
import { KATEDRA_SYSTEM_BOUNDARY } from '../../server/writing-engine/system-boundary'
import type { PaperSpec } from '../../server/writing-engine/paper-spec'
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
  promptHash: string
  /** Gdje upisati odgovor (datoteka s čistim tekstom; uz nju opcionalno <korak>.usage.json). */
  answerPath: string
}

export interface StepAnswer { text: string; usage: { inputTokens: number; outputTokens: number }; usageEstimated: boolean; pick: RouterPick }
export type StepResult = { status: 'odgovor'; answer: StepAnswer } | { status: 'ceka'; request: StepRequestFile }

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
const approxTokens = (chars: number) => Math.ceil(chars / 3.2)

export interface FileProvider {
  call(input: { caseId: string; step: string; role: ModelRole; messages: TaskMessage[]; system?: string; maxOutputTokens?: number }): StepResult
  readonly constants: RouteConstants
  readonly available: readonly ModelProvider[]
}

export function createFileProvider(options: { outDir: string; constants: RouteConstants; available?: readonly ModelProvider[] }): FileProvider {
  const available = options.available ?? ['anthropic']
  return {
    constants: options.constants,
    available,
    call({ caseId, step, role, messages, system: systemOverride, maxOutputTokens }) {
      const system = systemOverride ?? options.constants.system
      const pick = routerPick(role, available)
      const reqPath = join(options.outDir, 'zahtjevi', caseId, `${step}.json`)
      const ansPath = join(options.outDir, 'odgovori', caseId, `${step}.txt`)
      const request: StepRequestFile = {
        version: 1, caseId, step, role, model: pick.model, provider: pick.provider, reviewIndependence: role === 'final_review' ? pick.independence : null,
        system, messages, maxOutputTokens: maxOutputTokens ?? options.constants.maxOutputTokens,
        promptHash: hashOf({ model: pick.model, system, messages }), answerPath: ansPath,
      }
      const existing = existsSync(reqPath) ? (JSON.parse(readFileSync(reqPath, 'utf8')) as StepRequestFile) : null
      // Promijenjena granica izlaza je drugi pokus (stari odgovor je mogao biti odrezan), pa i ona odlaže
      // odgovor; usporedba je po polju, ne kroz otisak, da se ne zastare koraci kojima se granica nije promijenila.
      const stale = existing !== null && (existing.promptHash !== request.promptHash || existing.maxOutputTokens !== request.maxOutputTokens)
      if (stale && existsSync(ansPath)) renameSync(ansPath, `${ansPath}.zastarjelo`)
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

const KIND_BY_ROLE: Record<string, 'conclusion' | 'references' | 'frontmatter'> = { zakljucak: 'conclusion', literatura: 'references', sazetak: 'frontmatter', summary: 'frontmatter' }

export interface PaperCase {
  id: string; title: string; topic: string; researchQuestion: string; workType: 'z' | 'd'; unitId: string; citationStyle?: string
  /** Hint Lektina profila (packProfileHintOf), kao što ga ruta daje stroju (resolveEngineProfile); bez profila null. */
  profileHint?: DoctrineProfileHint | null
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
}

/**
 * Izvor iz otkrivanja (SourceCandidate iz izvori/<id>.json) u oblik za Katedrin rad. `verified` znači
 * da registar daje DOI ili poveznicu (tvrda provjera "svi provjereni"), a uputa modelu iz porijekla
 * kaže samo "pronađeno u registru": student ih nije provjerio.
 */
export function pipelineSourceFromCandidate(c: SourceCandidate): PipelineSource {
  const authors = c.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join('; ')
  return {
    id: c.id, title: c.title, ...(authors ? { authors } : {}), year: c.year ? String(c.year) : undefined,
    verified: Boolean(c.doi || c.url), doi: c.doi ?? undefined, url: c.url ?? undefined,
    ...(c.venue ? { venue: c.venue } : {}), type: c.type, ...(c.abstract ? { abstract: c.abstract.slice(0, 3_000) } : {}), ...(c.firstPage ? { firstPage: c.firstPage } : {}), origin: 'registry',
  }
}
export interface PipelineResult {
  status: 'gotovo' | 'ceka'
  /** Koraci koji čekaju odgovor (zahtjevi su zapisani). */
  pending: string[]
  manuscript?: QualityManuscript & { sources: ObranjeniSource[] }
  steps: Array<{ step: string; role: ModelRole; model: string; usd: number | null; usageEstimated: boolean; independence: ReviewIndependence | null }>
  planOrigin?: 'ai' | 'fallback'
  citationChecks: Record<string, string>
  /** Broj odlomaka punog teksta poslanih uz svako poglavlje. */
  evidencePassages: Record<string, number>
}

type Snapshot = { title: string; workType: 'z' | 'd'; sections: Array<{ id: string; title: string; kind: string; text: string; targetWords?: number }>; sources: SourceSnapshot[]; meta: { citationStyle?: string; unitId?: string } }

/**
 * Pisanje Katedrina rada korak po korak: plan, poglavlja (s prethodnim poglavljem), provjera citata, sažetak.
 * Redoslijed je onaj iz stvarnog toka (plan, pa poglavlja jedno po jedno). Staje na prvom koraku bez odgovora.
 */
export interface PaperEvidence {
  /** Zapisi punog teksta pod id-om izvora (fulltext.ts). */
  records: readonly EvidenceSourceRecord[]
  /** Upiti pretrage (isti fokus kao u pregledniku). */
  queries?: readonly string[]
}

export function runKatedraPaper(provider: FileProvider, testCase: PaperCase, spec: PaperSpec, sources: PipelineSource[], evidence: PaperEvidence = { records: [] }): PipelineResult {
  const result: PipelineResult = { status: 'ceka', pending: [], steps: [], citationChecks: {}, evidencePassages: {} }
  const sections = spec.sections.filter((s) => s.wordTarget > 0).map((s, i) => ({ id: `s${i + 1}`, title: s.title, role: s.role, kind: KIND_BY_ROLE[s.role] ?? 'chapter', text: '', targetWords: s.wordTarget }))
  const snapshot = (): Snapshot => ({
    title: testCase.title, workType: testCase.workType,
    sections: sections.map(({ id, title, kind, text, targetWords }) => ({ id, title, kind, text, targetWords })),
    // Isti put kao produkcijski klijent (manuscriptSnapshot): porijeklo, sažetak i lokator idu do stroja.
    sources: sourceSnapshots(sources.map((s) => ({
      id: s.id, title: s.title, authors: s.authors, year: s.year, verified: Boolean(s.verified),
      urlOrDoi: s.doi ? `https://doi.org/${s.doi}` : s.url, venue: s.venue, type: s.type, abstract: s.abstract, firstPage: s.firstPage, origin: s.origin,
    }))),
    meta: { citationStyle: testCase.citationStyle, unitId: testCase.unitId },
  })
  const engineFor = (task: Record<string, unknown>, context: Record<string, unknown>) => {
    const parsed = parseWritingTaskRequest({ projectId: `obranjeni-${testCase.id}`, task, context: { manuscript: snapshot(), ...context } })
    if (!parsed.ok) throw new Error(`zahtjev odbijen: ${(parsed as { error: string }).error}`)
    // Sloj fakulteta istim putem kao ruta (resolveEngineProfile): iz meta.unitId i meta.profileId snimka;
    // unitId slučaja dolazi iz Lektina profila (obranjeni.mjs), kao record.unitId u produkciji.
    const overlay = engineOverlay(parsed.value.manuscript.meta)
    return { task: parsed.value.task, ctx: { ...parsed.value, profile: testCase.profileHint ?? null, overlay, spec } }
  }
  const messagesFor = (task: Record<string, unknown>, context: Record<string, unknown>): TaskMessage[] => {
    const built = engineFor(task, context)
    return buildTaskMessages(built.task, built.ctx)
  }
  /** Granica izlaza kakvu bi postavila ruta: po opsegu dijela, rezana najmanjim izlazom lanca uloge. */
  const outputCapFor = (role: ModelRole, task: Record<string, unknown>, context: Record<string, unknown>): number => {
    const built = engineFor(task, context)
    const env = Object.fromEntries(provider.available.map((p) => [PROVIDER_KEY_ENV[p], 'datoteke']))
    return taskOutputTokens(built.task, built.ctx, { base: provider.constants.maxOutputTokens, ceiling: chainOutputCeiling(resolveModelChain(role, env).models) })
  }
  const step = (name: string, role: ModelRole, messages: TaskMessage[], maxOutputTokens?: number): StepAnswer | null => {
    const r = provider.call({ caseId: testCase.id, step: name, role, messages, ...(maxOutputTokens ? { maxOutputTokens } : {}) })
    if (r.status === 'ceka') { result.pending.push(name); return null }
    result.steps.push({ step: name, role, model: r.answer.pick.model, usd: listPriceUsd(r.answer.pick.model, r.answer.usage), usageEstimated: r.answer.usageEstimated, independence: r.answer.pick.independence })
    return r.answer
  }

  const planAnswer = step('plan', 'writing', messagesFor({ kind: 'plan' }, {}))
  if (!planAnswer) return result
  const parsedPlan = parsePlan(planAnswer.text, { workType: testCase.workType })
  const plan: AutopilotPlan = parsedPlan.ok ? parsedPlan.plan : fallbackPlan({ workType: testCase.workType, meta: { citationStyle: testCase.citationStyle } } as never)
  result.planOrigin = plan.origin

  let previous: { title: string; text: string } | null = null
  const drafted = sections.filter((s) => s.kind === 'chapter' || s.kind === 'conclusion')
  let n = 0
  for (const section of drafted) {
    n += 1
    const tag = String(n).padStart(2, '0')
    // Odlomci punog teksta kroz isti odabir kao u pregledniku (lib/evidence/snapshot.ts).
    const passages = sectionEvidence({ records: evidence.records, sourceIds: sources.map((s) => s.id), section: { id: section.id, title: section.title, kind: section.kind as ManuscriptSectionKind }, plan, workTitle: testCase.title, queries: evidence.queries })
    result.evidencePassages[section.title] = passages.length
    const chapterTask = { kind: 'chapter_draft', sectionId: section.id }
    const chapterContext = { plan, previousChapter: previous, ...(passages.length ? { evidence: passages } : {}) }
    const answer = step(`poglavlje-${tag}`, 'writing', messagesFor(chapterTask, chapterContext), outputCapFor('writing', chapterTask, chapterContext))
    if (!answer) return result
    section.text = answer.text.trim()
    // Isto kao klijent u produkciji (ai-task-client): samo kraj prethodnog poglavlja.
    previous = { title: section.title, text: section.text.slice(-WRITING_TASK_LIMITS.previousChapterChars) }
    // Isti dijelovi kao u produkciji; kratko poglavlje zadržava jedan korak pod dosadašnjim imenom.
    // Dijelovi ovise samo o tekstu poglavlja, pa se svi zahtjevi pišu u istom prolazu (odgovaraju se zajedno).
    const parts = citationCheckParts(section.text)
    const outputs: string[] = []
    let waiting = false
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts.length === 1 ? `provjera-citata-${tag}` : `provjera-citata-${tag}-d${index + 1}`
      // Ista građa kao za poglavlje (RP8, kao klijent u produkciji): uputa provjere dobiva odlomke citiranih izvora.
      const check = step(name, 'checks', messagesFor({ kind: 'citation_check', sectionId: section.id }, { plan, chapterText: parts[index], ...(passages.length ? { evidence: passages } : {}) }))
      if (!check) { waiting = true; continue }
      outputs.push(check.text.trim())
    }
    if (waiting) return result
    if (outputs.length === 1) result.citationChecks[section.title] = outputs[0]
    else {
      const merged = mergeCitationCheckOutputs(outputs)
      // Nečitljiv dio ostaje vidljiv kao nečitljiva provjera (parser je kasnije prijavi), ne kao "bez nalaza".
      result.citationChecks[section.title] = merged.ok === false ? `nečitljiv odgovor provjere za dio ${merged.part}: ${merged.reason}` : merged.raw
    }
  }
  const summary = sections.find((s) => s.kind === 'frontmatter')
  if (summary) {
    const answer = step('sazetak', 'writing', messagesFor({ kind: 'summary', sectionId: summary.id }, { plan }))
    if (!answer) return result
    summary.text = answer.text.trim()
  }
  const refs = sections.find((s) => s.kind === 'references')
  if (refs) refs.text = sources.map((s) => [s.authors, s.year ? `(${s.year})` : '', s.title, s.doi ? `https://doi.org/${s.doi}` : s.url ?? ''].filter(Boolean).join(' ')).join('\n')
  result.manuscript = {
    title: testCase.title, researchQuestion: plan.question || testCase.researchQuestion, thesis: plan.thesis || undefined,
    sections: sections.map((s) => ({ id: s.id, title: s.title, role: s.role, text: s.text })),
    sources,
  }
  result.status = 'gotovo'
  return result
}

/** Upit za sudačke korake: oba rukopisa pod neutralnim oznakama A i B. */
export function buildPairwisePrompt(request: { instruction: string; a: QualityManuscript; b: QualityManuscript }): TaskMessage[] {
  const render = (m: QualityManuscript) => m.sections.map((s) => `## ${s.title}\n\n${s.text}`).join('\n\n')
  return [{ role: 'user', content: [request.instruction, '', '=== RUKOPIS A ===', render(request.a), '', '=== RUKOPIS B ===', render(request.b), '', 'Odgovori samo JSON-om.'].join('\n') }]
}
