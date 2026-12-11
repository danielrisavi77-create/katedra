// Autopilot na serveru (val 8, docs/product/KAKO_NASTAJE_RAD.md). Pisanje rada ide kroz postojeci
// agent run (Lekta create_agent_run, claim/complete, lease i oporavak izvornog odgovora), a svaki
// korak koji zove model koristi upute iz serverskog stroja za pisanje (lib/server/writing-engine),
// istu granicu proizvoda kao /api/chat i istu rezervaciju i naplatu kao agent worker.
//
// Raspored koraka zadaje Lektin create_agent_run i ne mijenja se ovdje:
//   intake, sources, structure, planning  -> deterministicki (bez modela, bez naplate)
//   writing po sekciji                    -> chapter_draft, summary ili summary_en (uloga writing)
//   citation                              -> deterministicki pregled (lokalna provjera citata radi studio)
//   review                                -> final_review (neovisni recenzent iz model routera)
//   export                                -> ai_statement
//
// Plan nastaje i primjenjuje se u studiju prije pokretanja (student ga vidi i moze promijeniti).
// Pokretanje autopilota s tim planom je studentova izricita potvrda; plan, sekcije i revizija plana
// zamrznuti su u kontekstu runa koji se ne smije mijenjati dok run tece.
//
// Tekst rada nikad ne ide u log ni u /api/state: rezultat koraka sprema se kao privatni privremeni
// payload kao i svaki drugi agent rezultat, a student ga u studiju prihvaca ili odbacuje.
import { createHash } from 'node:crypto'

import type { DoctrineProfileHint } from '../academic/profile-hint'
import { sectionRole } from '../academic/section-roles'
import { manuscriptSnapshot } from '../manuscript/ai-task-client'
import type { WritingTask, WritingTaskContext, WritingTaskKind } from '../manuscript/ai-task-contract'
import {
  assembleBody, AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, chapterSectionsToWrite, isSummaryRole, parseAuditResponse, PLAN_JSON_CLOSE, PLAN_JSON_OPEN,
  planTotalPages, summarySectionsToWrite, type AutopilotPlan,
} from '../manuscript/autopilot'
import { SERVER_AUTOPILOT_PROVIDER } from '../manuscript/server-autopilot'
import type { ManuscriptV1 } from '../manuscript/types'
import { roleForTask, type ModelRole } from '../server/ai/model-router'
import { buildTaskMessages, parseWritingTaskRequest, WritingTaskInputError } from '../server/writing-engine'
import type { FacultyOverlay } from '../server/writing-engine/faculties'
import { ACADEMIC_POLICY_GUARD, KATEDRA_SYSTEM_BOUNDARY } from '../server/writing-engine/system-boundary'
import type { AgentProvider, AgentResultV1, VerificationResultV1 } from './contracts'
import { executeBilledAgentProvider, type BillingDatabase } from './billed-provider-execution'
import { AcademicPolicyBlockedError, type AgentGenerationPolicy } from './policy-gate'
import { RetryableAgentProviderError } from './provider-execution'
import type { ProviderExecutionContext } from './provider-execution-recovery.server'
import type { AgentStepRecord } from './run-state'
import type { AgentStepResultPayloadV1 } from './run-result-storage'
import { AgentStepBlockedError } from './step-errors'

export const AUTOPILOT_RUN_SCHEMA_VERSION = 1
/** Oznaka koraka koji autopilot izvodi bez modela; studio po njoj zna da to nije tekst rada. */
export const AUTOPILOT_PROVIDER = SERVER_AUTOPILOT_PROVIDER
/** Najvise sekcija u jednom runu (create_agent_run prima do 100; vise od ovoga nije rad nego greska). */
export const AUTOPILOT_MAX_SECTIONS = 60
const PREVIOUS_CHAPTER_TAIL = 1_400
const AUDIT_EMPTY = `${AUDIT_JSON_OPEN}{"findings":[],"summary":"Nema teksta za pregled."}${AUDIT_JSON_CLOSE}`
const MAX_BILLING_REQUEST_ID_LENGTH = 100

/** Granica izlaza po vrsti zadatka: rezervacija i stvarni max_tokens prema provideru su isti broj. */
export const AUTOPILOT_OUTPUT_CAPS: Readonly<Partial<Record<WritingTaskKind, number>>> = {
  chapter_draft: 8_192,
  summary: 2_048,
  summary_en: 2_048,
  final_review: 4_096,
  ai_statement: 1_024,
}

export interface AutopilotRunSpecV1 {
  schemaVersion: 1
  kind: 'autopilot'
  plan: AutopilotPlan
  /** sha256 nad outlineom, izvorima i planom; worker ga racuna iznova iz zamrznutog konteksta. */
  planRevision: string
  /** Sekcije koje run pise, redom koraka writing (poglavlja pa sazetak pa summary). */
  sectionIds: string[]
}

export class AutopilotContextError extends Error {
  constructor(message: string) { super(message); this.name = 'AutopilotContextError' }
}

/** Prazna poglavlja i zakljucak redom citanja, zatim prazni sazetak i summary (isti redoslijed kao studio). */
export function autopilotSectionIds(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  return [
    ...chapterSectionsToWrite(manuscript).map((section) => section.id),
    ...summarySectionsToWrite(manuscript).map(({ section }) => section.id),
  ]
}

export function autopilotPlanRevision(manuscript: ManuscriptV1, plan: AutopilotPlan): string {
  const scope = {
    projectId: manuscript.projectId,
    title: manuscript.title,
    workType: manuscript.workType,
    sections: manuscript.sections.map(({ id, title, kind, order, targetWords }) => ({ id, title, kind, order, targetWords: targetWords ?? null })),
    sources: manuscript.sources.map(({ id, title, authors, year, verified }) => ({ id, title, authors: authors ?? null, year: year ?? null, verified })),
    plan,
  }
  return createHash('sha256').update(JSON.stringify(scope)).digest('hex')
}

/**
 * Plan iz studija prolazi isti parser i iste granice kao kontekst zadatka u /api/chat. Sekcije za
 * pisanje racuna server iz rukopisa; klijent ih ne bira.
 */
export function prepareAutopilotSpec(rawPlan: unknown, manuscript: ManuscriptV1):
  | { ok: true; spec: AutopilotRunSpecV1 }
  | { ok: false; status: 400 | 413; error: string } {
  const parsed = parseWritingTaskRequest({
    projectId: manuscript.projectId,
    task: { kind: 'plan' },
    context: { manuscript: manuscriptSnapshot(manuscript), plan: rawPlan },
  })
  if (parsed.ok === false) return { ok: false, status: parsed.status, error: parsed.error }
  const plan = parsed.value.plan
  if (!plan || plan.chapters.length === 0) return { ok: false, status: 400, error: 'Autopilot treba plan rada s poglavljima.' }
  const sectionIds = autopilotSectionIds(manuscript)
  if (!sectionIds.length) return { ok: false, status: 400, error: 'Sva poglavlja već imaju tekst. Nema što pisati.' }
  if (sectionIds.length > AUTOPILOT_MAX_SECTIONS) return { ok: false, status: 413, error: 'Rad ima previše praznih dijelova za jedno pokretanje.' }
  return {
    ok: true,
    spec: { schemaVersion: 1, kind: 'autopilot', plan, planRevision: autopilotPlanRevision(manuscript, plan), sectionIds },
  }
}

/**
 * Cita spec autopilota iz zamrznutog konteksta runa. `null` znaci obican agent run. Postojeci ali
 * neispravan spec baca: run tada staje umjesto da tiho prijede na drugi tijek.
 */
export function readAutopilotSpec(raw: unknown, manuscript: ManuscriptV1): AutopilotRunSpecV1 | null {
  if (raw === undefined || raw === null) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AutopilotContextError('Kontekst autopilota nije valjan.')
  const value = raw as Record<string, unknown>
  if (value.schemaVersion !== AUTOPILOT_RUN_SCHEMA_VERSION || value.kind !== 'autopilot') throw new AutopilotContextError('Kontekst autopilota nije podržane verzije.')
  const prepared = prepareAutopilotSpec(value.plan, manuscript)
  if (!prepared.ok) throw new AutopilotContextError('Plan u kontekstu autopilota nije valjan.')
  if (value.planRevision !== prepared.spec.planRevision) throw new AutopilotContextError('Plan ili rukopis promijenili su se nakon pokretanja autopilota.')
  const ids = Array.isArray(value.sectionIds) ? value.sectionIds : []
  if (ids.length !== prepared.spec.sectionIds.length || ids.some((id, index) => id !== prepared.spec.sectionIds[index])) {
    throw new AutopilotContextError('Sekcije autopilota ne odgovaraju zamrznutom rukopisu.')
  }
  return prepared.spec
}

export type AutopilotStepPlan =
  | { mode: 'deterministic'; output: string }
  | { mode: 'model'; task: WritingTask; context: Omit<WritingTaskContext, 'manuscript'>; maxOutputTokens: number; role: ModelRole; generation: boolean }

interface DeliveredSection { sectionId: string; text: string; order: number }

/** Verificirani tekstovi prethodnih writing koraka ovog runa, po sekciji (zadnji pokusaj pobjeduje). */
export function deliveredSections(results: readonly AgentStepResultPayloadV1[], input: { runId: string; projectId: string; beforeOrder: number }): DeliveredSection[] {
  const bySection = new Map<string, DeliveredSection & { attempt: number }>()
  for (const result of results) {
    if (result.runId !== input.runId || result.projectId !== input.projectId) continue
    if (result.agent !== 'writing' || !result.sectionId || result.verification?.status !== 'verified') continue
    if (result.provider === AUTOPILOT_PROVIDER) continue
    if (typeof result.stepOrder !== 'number' || result.stepOrder >= input.beforeOrder) continue
    const text = result.output.trim()
    if (!text) continue
    const previous = bySection.get(result.sectionId)
    if (!previous || previous.attempt < result.attempt) bySection.set(result.sectionId, { sectionId: result.sectionId, text, order: result.stepOrder, attempt: result.attempt })
  }
  return [...bySection.values()].sort((a, b) => a.order - b.order).map(({ sectionId, text, order }) => ({ sectionId, text, order }))
}

function proposedFrom(delivered: readonly DeliveredSection[]): Record<string, string> {
  return Object.fromEntries(delivered.map((item) => [item.sectionId, item.text]))
}

function isChapterSection(manuscript: ManuscriptV1, sectionId: string): boolean {
  const section = manuscript.sections.find((item) => item.id === sectionId)
  return section ? !isSummaryRole(sectionRole(section.title, section.kind)) : false
}

/** Cisto: sto korak radi, bez I/O. Isti ulaz daje isti zadatak, pa oporavak nakon pada vidi isti payload. */
export function planAutopilotStep(step: Pick<AgentStepRecord, 'agent' | 'sectionId' | 'order'>, input: {
  manuscript: ManuscriptV1
  spec: AutopilotRunSpecV1
  results: readonly AgentStepResultPayloadV1[]
  runId: string
}): AutopilotStepPlan {
  const { manuscript, spec } = input
  const delivered = deliveredSections(input.results, { runId: input.runId, projectId: manuscript.projectId, beforeOrder: step.order })
  const proposed = proposedFrom(delivered)
  const chapterIds = spec.sectionIds.filter((id) => isChapterSection(manuscript, id))
  switch (step.agent) {
    case 'intake': {
      const summaries = spec.sectionIds.length - chapterIds.length
      return { mode: 'deterministic', output: `Autopilot na serveru: ${chapterIds.length} ${chapterIds.length === 1 ? 'poglavlje' : 'poglavlja'}${summaries ? ` i ${summaries} ${summaries === 1 ? 'sažetak' : 'sažetka'}` : ''} za pisanje. Pisanje se nastavlja i kad zatvoriš karticu.` }
    }
    case 'sources': {
      const total = manuscript.sources.length
      const verified = manuscript.sources.filter((source) => source.verified).length
      return { mode: 'deterministic', output: total ? `${total} izvora na popisu, ${verified} tvoje provjereno. Ne dodajem izvore koje nemaš.` : 'Nema dodanih izvora. Pišem bez citata; tvrdnje bez potpore nose oznaku [TREBA IZVOR].' }
    }
    case 'structure': {
      const count = spec.plan.chapters.length
      return { mode: 'deterministic', output: `${count} ${count === 1 ? 'dio' : 'dijelova'}, oko ${planTotalPages(spec.plan)} str. Struktura je postavljena prema planu prije pokretanja.` }
    }
    case 'planning':
      return { mode: 'deterministic', output: `${PLAN_JSON_OPEN}${JSON.stringify(spec.plan)}${PLAN_JSON_CLOSE}` }
    case 'citation': {
      const chapters = delivered.filter((item) => isChapterSection(manuscript, item.sectionId)).length
      return { mode: 'deterministic', output: chapters ? `Napisano ${chapters} od ${chapterIds.length} poglavlja. Citate u svakom poglavlju provjerava studio kad ga otvoriš.` : 'Nijedno poglavlje nije napisano, nema citata za provjeru.' }
    }
    case 'writing': {
      const sectionId = step.sectionId
      const section = sectionId ? manuscript.sections.find((item) => item.id === sectionId) : undefined
      if (!section || !sectionId || !spec.sectionIds.includes(sectionId)) throw new AutopilotContextError('Korak pisanja ne pripada sekcijama autopilota.')
      const role = sectionRole(section.title, section.kind)
      if (role === 'summary') {
        if (!croatianSummaryAvailable(manuscript, proposed)) return { mode: 'deterministic', output: 'Nema hrvatskog sažetka za prijevod.' }
        return model({ kind: 'summary_en', sectionId }, { proposed }, true)
      }
      if (role === 'sazetak') {
        if (!assembleBody(manuscript, proposed).length) return { mode: 'deterministic', output: 'Nema poglavlja iz kojih bi se pisao sažetak.' }
        return model({ kind: 'summary', sectionId }, { plan: spec.plan, proposed }, true)
      }
      const previous = [...delivered].reverse().find((item) => item.sectionId !== sectionId && isChapterSection(manuscript, item.sectionId))
      const previousSection = previous ? manuscript.sections.find((item) => item.id === previous.sectionId) : undefined
      return model({ kind: 'chapter_draft', sectionId }, {
        plan: spec.plan,
        previousChapter: previous && previousSection ? { title: previousSection.title, text: previous.text.slice(-PREVIOUS_CHAPTER_TAIL) } : null,
      }, true)
    }
    case 'review': {
      if (!assembleBody(manuscript, proposed, { includeSummary: true }).length) {
        return { mode: 'deterministic', output: AUDIT_EMPTY }
      }
      return model({ kind: 'final_review' }, { plan: spec.plan, proposed }, false)
    }
    case 'export': {
      const drafted = delivered.filter((item) => isChapterSection(manuscript, item.sectionId)).length
      return model({ kind: 'ai_statement' }, { draftedChapters: drafted, totalChapters: chapterIds.length }, false)
    }
  }
}

function model(task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>, generation: boolean): AutopilotStepPlan {
  return { mode: 'model', task, context, maxOutputTokens: AUTOPILOT_OUTPUT_CAPS[task.kind] ?? 2_048, role: roleForTask(task.kind), generation }
}

function croatianSummaryAvailable(manuscript: ManuscriptV1, proposed: Record<string, string>): boolean {
  return manuscript.sections.some((section) => sectionRole(section.title, section.kind) === 'sazetak'
    && Boolean((proposed[section.id] ?? '').trim() || assembleBody({ sections: [section] }, {}, { includeSummary: true }).length))
}

/** Poruke za model kroz isti parser i iste granice kao /api/chat, pa isti stroj za upute. */
export function buildAutopilotMessages(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }) {
  const parsed = parseWritingTaskRequest({ projectId: manuscript.projectId, task: plan.task, context: { ...plan.context, manuscript: manuscriptSnapshot(manuscript) } })
  if (parsed.ok === false) throw new AgentStepBlockedError('invalid_output', parsed.status === 413 ? 'Rad je prevelik za jedan korak autopilota. Podijeli dugačke sekcije pa pokreni ponovno.' : parsed.error)
  try {
    return buildTaskMessages(parsed.value.task, { ...parsed.value, ...engine })
  } catch (error) {
    if (error instanceof WritingTaskInputError) throw new AgentStepBlockedError('invalid_output', error.message)
    throw error
  }
}

export interface AutopilotExecutorInput {
  projectId: string
  runId: string
  userId: string
  contextRevision: string
  manuscript: ManuscriptV1
  spec: AutopilotRunSpecV1
  results: readonly AgentStepResultPayloadV1[]
  /** Provider po ulozi iz model routera (writing, checks, final_review); nikad iz klijenta. */
  providerForRole: (role: ModelRole) => AgentProvider | undefined
  loadEngineProfile: (manuscript: ManuscriptV1) => Promise<{ profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }>
  /** Svjeze stanje pravila fakulteta i mentorove potvrde za svaki korak (lib/agents/policy-gate). */
  loadGenerationPolicy: () => Promise<AgentGenerationPolicy>
  billing: { db: BillingDatabase }
  executeBilled?: typeof executeBilledAgentProvider
}

export function autopilotBillingRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>): string {
  const candidate = `${runId}:${step.id}:${step.attempt}`
  if (candidate.length <= MAX_BILLING_REQUEST_ID_LENGTH) return candidate
  return `katedra-agent-${createHash('sha256').update(candidate).digest('hex')}`
}

/**
 * Izvrsava jedan korak autopilota. Vraca i `allowUnbilledVerified`: worker smije verificirati korak
 * bez potrosnje samo ako ga je upravo ovaj izvrsitelj proizveo bez poziva providera.
 */
export function createAutopilotExecutor(input: AutopilotExecutorInput) {
  const unbilled = new WeakSet<object>()
  const executeBilled = input.executeBilled ?? executeBilledAgentProvider

  const execute = async (step: AgentStepRecord): Promise<Omit<AgentResultV1, 'agent'>> => {
    const plan = planAutopilotStep(step, { manuscript: input.manuscript, spec: input.spec, results: input.results, runId: input.runId })
    const section = step.sectionId ? input.manuscript.sections.find((item) => item.id === step.sectionId) : undefined
    const scope = section ? { sectionId: section.id, baseRevision: section.updatedAt } : {}
    if (plan.mode === 'deterministic') {
      const result = { output: plan.output, citations: [], provider: AUTOPILOT_PROVIDER, usage: { inputTokens: 0, outputTokens: 0 }, ...scope }
      unbilled.add(result)
      return result
    }
    // Pravilo fakulteta provjerava se prije svakog koraka, ne samo na pocetku: mentorova potvrda
    // moze se povuci ili pravilo promijeniti dok run tece.
    const policy = await input.loadGenerationPolicy()
    if (plan.generation && policy === 'blocked') throw new AcademicPolicyBlockedError()
    if (plan.generation && policy !== 'allowed') throw new RetryableAgentProviderError('Pravila fakulteta trenutno nije moguće provjeriti.')
    const provider = input.providerForRole(plan.role)
    if (!provider) throw new AgentStepBlockedError('provider_capability_unavailable', 'AI model za ovaj korak nije konfiguriran.')
    const engine = await input.loadEngineProfile(input.manuscript)
    const messages = buildAutopilotMessages(input.manuscript, plan, engine)
    const system = policy === 'allowed' ? KATEDRA_SYSTEM_BOUNDARY : `${KATEDRA_SYSTEM_BOUNDARY}\n\n${ACADEMIC_POLICY_GUARD}`
    const execution: ProviderExecutionContext = {
      contextRevision: input.contextRevision, stepId: step.id,
      workerId: step.executionLease?.workerId ?? '', stepClaimedAt: step.executionLease?.claimedAt ?? '',
    }
    const result = await executeBilled(input.billing.db, {
      provider,
      agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system, messages, maxTokens: plan.maxOutputTokens } },
      execution,
      userId: input.userId,
      projectId: input.projectId,
      requestId: autopilotBillingRequestId(input.runId, step),
      agent: step.agent,
      model: provider.model || provider.id,
      maxOutputTokens: plan.maxOutputTokens,
      providerOptions: { structuredEvidence: false },
    })
    return { ...result, output: typeof result.output === 'string' ? result.output.trim() : '', citations: [], ...scope }
  }

  const allowUnbilledVerified = (_step: AgentStepRecord, result: Omit<AgentResultV1, 'agent'>) => unbilled.has(result)

  return { execute, allowUnbilledVerified }
}

/**
 * Provjera koraka autopilota. Tekst poglavlja nije provjeren rad nego prijedlog: student ga u studiju
 * cita, prihvaca ili odbacuje. Ovdje se provjerava samo da je korak isporucio citljiv rezultat.
 */
export function verifyAutopilotResult(result: AgentResultV1, context: { step: Pick<AgentStepRecord, 'agent'> }): VerificationResultV1 {
  const output = typeof result.output === 'string' ? result.output.trim() : ''
  if (!output) return { status: 'needs_revision', issues: [{ code: 'invalid_output', message: 'Korak nije vratio tekst. Pokušat ću ponovno.' }], evidence: [] }
  if (context.step.agent === 'review' && !parseAuditResponse(output).ok) {
    return { status: 'needs_revision', issues: [{ code: 'invalid_output', message: 'Završni pregled nije stigao u čitljivom obliku. Pokušat ću ponovno.' }], evidence: [] }
  }
  return { status: 'verified', issues: [], evidence: [] }
}
