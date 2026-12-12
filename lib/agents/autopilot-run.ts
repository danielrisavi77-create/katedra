// Autopilot na serveru (val 8, docs/product/KAKO_NASTAJE_RAD.md). Pisanje rada ide kroz postojeci
// agent run (Lekta create_agent_run, claim/complete, lease i oporavak izvornog odgovora), a svaki
// korak koji zove model koristi upute iz serverskog stroja za pisanje (lib/server/writing-engine),
// istu granicu proizvoda kao /api/chat i istu rezervaciju i naplatu kao agent worker.
//
// Raspored koraka zadaje Lektin create_agent_run i ne mijenja se ovdje:
//   intake, sources, structure, planning  -> deterministicki (bez modela, bez naplate)
//   writing po sekciji                    -> chapter_draft, summary ili summary_en (uloga writing)
//   citation                              -> deterministicki sazetak; AI provjera citata (citation_check,
//                                            uloga checks) ide uz svako poglavlje u njegovom koraku pisanja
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
import { citationCheckParts, mergeCitationCheckOutputs } from '../manuscript/citation-chunks'
import { SERVER_AUTOPILOT_PROVIDER } from '../manuscript/server-autopilot'
import type { ManuscriptV1 } from '../manuscript/types'
import { getModelSpec } from '../server/ai/model-registry'
import { roleForTask, type ModelRole } from '../server/ai/model-router'
import { buildTaskMessages, chainOutputCeiling, parseWritingTaskRequest, taskOutputTokens, WritingTaskInputError } from '../server/writing-engine'
import type { FacultyOverlay } from '../server/writing-engine/faculties'
import { KATEDRA_SYSTEM_BOUNDARY } from '../server/writing-engine/system-boundary'
import type { AgentCitationCheckV1, AgentProvider, AgentResultV1, UsageRecord, VerificationResultV1 } from './contracts'
import { executeBilledAgentProvider, type BillingDatabase } from './billed-provider-execution'
import { AcademicPolicyBlockedError, policyBlockFact, PRODUCED_BEFORE_POLICY_BLOCK, type AgentGenerationPolicy, type AgentGenerationPolicyEvaluation } from './policy-gate'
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

/**
 * Granica izlaza po vrsti zadatka: rezervacija i stvarni max_tokens prema provideru su isti broj.
 * Za chapter_draft je ovo donja granica; stvarna se mjeri po opsegu dijela (autopilotOutputTokens).
 */
export const AUTOPILOT_OUTPUT_CAPS: Readonly<Partial<Record<WritingTaskKind, number>>> = {
  chapter_draft: 8_192,
  summary: 2_048,
  summary_en: 2_048,
  final_review: 4_096,
  ai_statement: 1_024,
  citation_check: 2_048,
}

/**
 * Upute sustava za svaki korak autopilota koji zove model. Ne ovise o trenutnom stanju pravila
 * fakulteta: run se pokrece samo kad je generiranje dopusteno (POST /api/agent-runs inace vraca 403
 * ili 503), a svako kasnije stanje osim `allowed` zaustavlja novo pokretanje providera. Ulaz
 * koraka je zato isti i nakon pada, pa oporavak vraca izvorni odgovor umjesto sukoba identiteta
 * naplate (ulaz je dio identiteta izvodenja).
 */
export const AUTOPILOT_SYSTEM = KATEDRA_SYSTEM_BOUNDARY

export interface AutopilotRunSpecV1 {
  schemaVersion: 1
  kind: 'autopilot'
  plan: AutopilotPlan
  /** sha256 nad outlineom, izvorima i planom; worker ga racuna iznova iz zamrznutog konteksta. */
  planRevision: string
  /** Sekcije koje run pise, redom koraka writing (poglavlja pa sazetak pa summary). */
  sectionIds: string[]
  /**
   * Prazne sekcije koje ovaj run ne pise jer ih je prethodni run vec isporucio (nastavak nakon
   * mentorove potvrde): student ih je odbacio ili o njima jos odlucuje, a ponovno pisanje bi se
   * ponovno naplatilo. Bez polja (stariji runovi) nista se ne preskace.
   */
  excludeSectionIds?: string[]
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
export function prepareAutopilotSpec(rawPlan: unknown, manuscript: ManuscriptV1, options: { excludeSectionIds?: unknown } = {}):
  | { ok: true; spec: AutopilotRunSpecV1 }
  | { ok: false; status: 400 | 413; error: string } {
  const exclusion = parseExcludedSections(options.excludeSectionIds)
  if (!exclusion.ok) return { ok: false, status: 400, error: 'Popis preskočenih sekcija nije valjan.' }
  const parsed = parseWritingTaskRequest({
    projectId: manuscript.projectId,
    task: { kind: 'plan' },
    context: { manuscript: manuscriptSnapshot(manuscript), plan: rawPlan },
  })
  if (parsed.ok === false) return { ok: false, status: parsed.status, error: parsed.error }
  const plan = parsed.value.plan
  if (!plan || plan.chapters.length === 0) return { ok: false, status: 400, error: 'Autopilot treba plan rada s poglavljima.' }
  const candidates = autopilotSectionIds(manuscript)
  // Preskace se samo prazna sekcija koju bi run inace pisao; ostale id-eve server zanemaruje.
  const excluded = candidates.filter((id) => exclusion.ids.has(id))
  const sectionIds = candidates.filter((id) => !exclusion.ids.has(id))
  if (!sectionIds.length) return { ok: false, status: 400, error: 'Sva poglavlja već imaju tekst. Nema što pisati.' }
  if (sectionIds.length > AUTOPILOT_MAX_SECTIONS) return { ok: false, status: 413, error: 'Rad ima previše praznih dijelova za jedno pokretanje.' }
  return {
    ok: true,
    spec: { schemaVersion: 1, kind: 'autopilot', plan, planRevision: autopilotPlanRevision(manuscript, plan), sectionIds, ...(excluded.length ? { excludeSectionIds: excluded } : {}) },
  }
}

function parseExcludedSections(raw: unknown): { ok: true; ids: Set<string> } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, ids: new Set() }
  if (!Array.isArray(raw) || raw.length > 100 || !raw.every((id) => typeof id === 'string' && id.trim().length > 0 && id.length <= 200)) return { ok: false }
  return { ok: true, ids: new Set(raw as string[]) }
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
  const prepared = prepareAutopilotSpec(value.plan, manuscript, { excludeSectionIds: value.excludeSectionIds })
  if (!prepared.ok) throw new AutopilotContextError('Plan u kontekstu autopilota nije valjan.')
  if (value.planRevision !== prepared.spec.planRevision) throw new AutopilotContextError('Plan ili rukopis promijenili su se nakon pokretanja autopilota.')
  const storedExcluded = Array.isArray(value.excludeSectionIds) ? value.excludeSectionIds : []
  const preparedExcluded = prepared.spec.excludeSectionIds ?? []
  if (storedExcluded.length !== preparedExcluded.length || storedExcluded.some((id, index) => id !== preparedExcluded[index])) {
    throw new AutopilotContextError('Sekcije autopilota ne odgovaraju zamrznutom rukopisu.')
  }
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
      return { mode: 'deterministic', output: chapters ? `Napisano ${chapters} od ${chapterIds.length} poglavlja. Citate svakog poglavlja AI je provjerio odmah nakon pisanja; nalazi su uz poglavlje.` : 'Nijedno poglavlje nije napisano, nema citata za provjeru.' }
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

function parseAutopilotTask(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>) {
  const parsed = parseWritingTaskRequest({ projectId: manuscript.projectId, task: plan.task, context: { ...plan.context, manuscript: manuscriptSnapshot(manuscript) } })
  if (parsed.ok === false) throw new AgentStepBlockedError('invalid_output', parsed.status === 413 ? 'Rad je prevelik za jedan korak autopilota. Podijeli dugačke sekcije pa pokreni ponovno.' : parsed.error)
  return parsed
}

/**
 * Granica izlaza koraka za model koji ga izvodi (bez failovera unutar koraka): poglavlje po opsegu
 * dijela iz istog stroja kao /api/chat, nikad ispod AUTOPILOT_OUTPUT_CAPS ni iznad najveceg izlaza
 * modela. Isti ulaz daje isti broj, pa oporavak vidi isti payload i istu rezervaciju.
 */
export function autopilotOutputTokens(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }, model: string): number {
  if (plan.task.kind !== 'chapter_draft') return plan.maxOutputTokens
  const parsed = parseAutopilotTask(manuscript, plan)
  const spec = getModelSpec(model)
  return taskOutputTokens(parsed.value.task, { ...parsed.value, ...engine }, { base: plan.maxOutputTokens, ceiling: chainOutputCeiling(spec ? [spec] : []) })
}

/** Poruke za model kroz isti parser i iste granice kao /api/chat, pa isti stroj za upute. */
export function buildAutopilotMessages(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }) {
  const parsed = parseAutopilotTask(manuscript, plan)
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
  /**
   * Svjeze stanje pravila fakulteta i mentorove potvrde za svaki korak (lib/agents/policy-gate).
   * Puna evaluacija nosi i pravilo koje blokira, da studio moze ponuditi mentorovu potvrdu.
   */
  loadGenerationPolicy: () => Promise<AgentGenerationPolicy | AgentGenerationPolicyEvaluation>
  billing: { db: BillingDatabase }
  executeBilled?: typeof executeBilledAgentProvider
  /** Sat workera (ms od epohe); testovi ga zadaju da budzet leasea bude ponovljiv. */
  now?: () => number
  /**
   * Prekidac vlasnika (KATEDRA_SERVER_AUTOPILOT), citan pri svakoj odluci o NOVOM pozivu providera.
   * Iskljucen ne zove providera i ne naplacuje, ali odgovor koji je pod istim kljucem vec nastao i
   * naplacen i dalje se isporucuje (oporavak), umjesto da se odbaci. Bez polja je ukljucen.
   */
  serverWritingEnabled?: () => boolean
}

function requestIdFor(candidate: string, prefix: string): string {
  if (candidate.length <= MAX_BILLING_REQUEST_ID_LENGTH) return candidate
  return `${prefix}-${createHash('sha256').update(candidate).digest('hex')}`
}

export function autopilotBillingRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}`, 'katedra-agent')
}

/**
 * Drugo naplaceno izvodenje istog koraka pisanja: AI provjera citata poglavlja. Lekta naplatu veze uz
 * `requestId` (jedinstven kljuc u agent_provider_executions, migracija 0114), ne uz par korak i
 * pokusaj, pa vlastiti kljuc daje vlastitu rezervaciju, naplatu i oporavak izvornog odgovora.
 */
export function autopilotCitationRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, part?: number): string {
  // Poglavlje provjereno jednim pozivom zadrzava izvorni kljuc (oporavak runova od prije dijeljenja);
  // dugo poglavlje ima kljuc po dijelu (:citati:1..n), svaki sa svojom rezervacijom i oporavkom.
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:citati${part === undefined ? '' : `:${part}`}`, 'katedra-citati')
}

const CITATION_CHECK_UNAVAILABLE = 'AI provjera citata na serveru nije konfigurirana; prikazani su nalazi lokalne provjere.'
const CITATION_CHECK_UNFINISHED = 'AI provjera citata nije dovršena; prikazani su nalazi lokalne provjere.'
const CITATION_CHECK_NO_TIME = 'AI provjera citata nije pokrenuta jer korak pisanja nema dovoljno vremena do isteka; prikazani su nalazi lokalne provjere.'
const CITATION_CHECK_POLICY_BLOCKED = 'AI provjera citata nije pokrenuta jer pravila fakulteta sada ne dopuštaju nove AI korake; prikazani su nalazi lokalne provjere.'
const CITATION_CHECK_POLICY_UNKNOWN = 'AI provjera citata nije pokrenuta jer pravila fakulteta trenutno nije moguće provjeriti; prikazani su nalazi lokalne provjere.'
const CITATION_CHECK_SERVER_OFF = 'AI provjera citata nije pokrenuta jer je pisanje na serveru isključeno; prikazani su nalazi lokalne provjere.'
export const SERVER_AUTOPILOT_OFF = 'Pisanje na serveru je isključeno. Pokreni pisanje ponovno iz studija.'
export { PRODUCED_BEFORE_POLICY_BLOCK }

/**
 * Lease koraka (Lekta 0078: claim_agent_step daje 5 minuta). Nacrt (do 150 s) i provjera citata
 * (do 150 s) dijele isti lease, pa provjera dobiva samo ono sto ostane nakon nacrta, umanjeno za
 * pricuvu za naplatu, pohranu rezultata i zakljucenje koraka. Kad ostatak nije dovoljan za smislenu
 * provjeru, provjera se ne pokrece (vidljiv razlog uz poglavlje) umjesto poziva koji bi istekao.
 */
export const AUTOPILOT_STEP_LEASE_MS = 300_000
export const CITATION_CHECK_RESERVE_MS = 30_000
export const CITATION_CHECK_MIN_MS = 45_000
export const CITATION_CHECK_MAX_MS = 150_000

/** Odluka da se novo izvodenje ne pokrene; nikad ne vrijedi za odgovor koji vec postoji. */
class CitationCheckNotStarted extends Error {
  constructor(message: string) { super(message); this.name = 'CitationCheckNotStarted' }
}

function leaseEndMs(step: AgentStepRecord): number | null {
  const lease = step.executionLease
  if (!lease) return null
  const explicit = lease.leaseExpiresAt ? Date.parse(lease.leaseExpiresAt) : NaN
  if (Number.isFinite(explicit)) return explicit
  const claimed = Date.parse(lease.claimedAt)
  return Number.isFinite(claimed) ? claimed + AUTOPILOT_STEP_LEASE_MS : null
}

/** Vrijeme koje provjera citata smije potrositi od `now`; null kad lease nije poznat. */
export function citationCheckBudgetMs(step: AgentStepRecord, now: number): number | null {
  const end = leaseEndMs(step)
  if (end === null) return null
  return Math.min(CITATION_CHECK_MAX_MS, end - CITATION_CHECK_RESERVE_MS - now)
}

/** Poruka neuspjeha provjere; kod provjere po dijelovima kaze koliko je dijelova provjereno. */
function partial(message: string, done: number, total: number): string {
  return total > 1 ? `Provjereno ${done} od ${total} dijelova poglavlja. ${message}` : message
}

function addUsage(a: UsageRecord | undefined, b: UsageRecord | undefined): UsageRecord {
  const sum = (x?: number, y?: number) => (x ?? 0) + (y ?? 0)
  const cached = sum(a?.cachedInputTokens, b?.cachedInputTokens)
  const written = sum(a?.cacheWriteInputTokens, b?.cacheWriteInputTokens)
  return {
    inputTokens: sum(a?.inputTokens, b?.inputTokens),
    outputTokens: sum(a?.outputTokens, b?.outputTokens),
    ...(cached ? { cachedInputTokens: cached } : {}),
    ...(written ? { cacheWriteInputTokens: written } : {}),
  }
}

/**
 * Izvrsava jedan korak autopilota. Vraca i `allowUnbilledVerified`: worker smije verificirati korak
 * bez potrosnje samo ako ga je upravo ovaj izvrsitelj proizveo bez poziva providera.
 */
export function createAutopilotExecutor(input: AutopilotExecutorInput) {
  const unbilled = new WeakSet<object>()
  const executeBilled = input.executeBilled ?? executeBilledAgentProvider
  const now = input.now ?? Date.now
  const serverWritingEnabled = input.serverWritingEnabled ?? (() => true)
  const serverWritingOff = () => new AgentStepBlockedError('provider_capability_unavailable', SERVER_AUTOPILOT_OFF)

  const executionFor = (step: AgentStepRecord): ProviderExecutionContext => ({
    contextRevision: input.contextRevision, stepId: step.id,
    workerId: step.executionLease?.workerId ?? '', stepClaimedAt: step.executionLease?.claimedAt ?? '',
  })

  /** Jedna svjeza evaluacija pravila po izvodenju koraka; kvar citanja je `unavailable`, nikad dopustenje. */
  const policyReader = () => {
    let cached: Promise<AgentGenerationPolicyEvaluation> | null = null
    return () => {
      cached ??= input.loadGenerationPolicy().then(
        (loaded): AgentGenerationPolicyEvaluation => typeof loaded === 'string' ? { state: loaded } : loaded,
        (): AgentGenerationPolicyEvaluation => ({ state: 'unavailable' }),
      )
      return cached
    }
  }

  /**
   * Provjera citata poglavlja kroz isti stroj za upute i istu naplatu kao /api/chat (citation_check).
   * Neuspjeh koji ne ovisi o vremenu (nema modela, predugo poglavlje) je vidljiv rezultat uz poglavlje
   * i ne obara korak, pa poglavlje ne pise ponovno ni ne naplacuje drugi put. Isto vrijedi za greske
   * izvodenja provjere (provider, naplata, lease): nakon jednog ponovnog citanja istog kljuca provjera je
   * iskren neuspjeh uz isporuceno poglavlje, nikad zadrzan korak. Vec postojeca provjera pod istim
   * kljucem uvijek se vraca; novu pokrece samo `allowed` pravilo i dovoljan ostatak leasea.
   *
   * Dugo poglavlje (lib/manuscript/citation-chunks) provjerava se po dijelovima, redom, svaki dio kao
   * zasebno naplaceno izvodenje s vlastitim kljucem i vlastitom odlukom o pokretanju (pravilo, ostatak
   * leasea). Dijelovi ovise samo o tekstu poglavlja, pa oporavak nakon pada dobiva iste dijelove, iste
   * kljuceve i iste ulaze. Nalazi se spajaju deterministicki u jedan CITATI:JSON blok, pa studio cita
   * isti oblik kao kod jednog poziva. Dio koji se ne stigne pokrenuti obara cijelu AI provjeru (vidljivo
   * uz poglavlje), nikad ne daje djelomican "bez nalaza".
   */
  const checkCitations = async (
    step: AgentStepRecord, sectionId: string, chapterText: string,
    engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null },
    policy: () => Promise<AgentGenerationPolicyEvaluation>,
  ): Promise<{ check: AgentCitationCheckV1; usage?: UsageRecord }> => {
    const provider = input.providerForRole('checks')
    if (!provider) return { check: { status: 'failed', message: CITATION_CHECK_UNAVAILABLE } }
    const parts = citationCheckParts(chapterText)
    const prepared: Array<{ messages: ReturnType<typeof buildAutopilotMessages>; maxOutputTokens: number; requestId: string }> = []
    for (let index = 0; index < parts.length; index += 1) {
      const plan = model({ kind: 'citation_check', sectionId }, { chapterText: parts[index] }, false)
      if (plan.mode !== 'model') return { check: { status: 'failed', message: CITATION_CHECK_UNAVAILABLE } }
      try {
        prepared.push({
          messages: buildAutopilotMessages(input.manuscript, plan, engine),
          maxOutputTokens: plan.maxOutputTokens,
          requestId: parts.length === 1 ? autopilotCitationRequestId(input.runId, step) : autopilotCitationRequestId(input.runId, step, index + 1),
        })
      } catch (error) {
        if (error instanceof AgentStepBlockedError) return { check: { status: 'failed', message: error.message } }
        throw error
      }
    }
    const authorizeStart = async () => {
      if (!serverWritingEnabled()) throw new CitationCheckNotStarted(CITATION_CHECK_SERVER_OFF)
      const evaluation = await policy()
      if (evaluation.state === 'blocked') throw new CitationCheckNotStarted(CITATION_CHECK_POLICY_BLOCKED)
      if (evaluation.state !== 'allowed') throw new CitationCheckNotStarted(CITATION_CHECK_POLICY_UNKNOWN)
      const budget = citationCheckBudgetMs(step, now())
      if (budget === null || budget < CITATION_CHECK_MIN_MS) throw new CitationCheckNotStarted(CITATION_CHECK_NO_TIME)
    }
    let usage: UsageRecord | undefined
    const outputs: string[] = []
    for (const part of prepared) {
      const run = () => executeBilled(input.billing.db, {
        provider,
        agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system: AUTOPILOT_SYSTEM, messages: part.messages, maxTokens: part.maxOutputTokens } },
        execution: executionFor(step),
        userId: input.userId,
        projectId: input.projectId,
        requestId: part.requestId,
        agent: 'citation',
        model: provider.model || provider.id,
        maxOutputTokens: part.maxOutputTokens,
        providerOptions: { structuredEvidence: false },
        authorizeStart,
        // Ostatak budzeta od trenutka poziva, ne od odluke o pokretanju (rezervacija i start traju).
        providerTimeoutMs: () => Math.max(1, citationCheckBudgetMs(step, now()) ?? 1),
      })
      let result: Awaited<ReturnType<typeof run>>
      try {
        result = await run()
      } catch (error) {
        if (error instanceof CitationCheckNotStarted) return { check: { status: 'failed', message: partial(error.message, outputs.length, prepared.length) }, usage }
        // Nacrt je vec naplacen. Greska provjere ne smije zadrzati poglavlje: zapoceto izvodenje bez
        // spremljenog odgovora (pad providera, istek leasea) kanonski ostaje nerijeseno zauvijek, pa bi
        // korak zapeo u rekoncilijaciji, a student platio poglavlje koje nikad ne dobije. Isti kljuc se
        // pokusava jos jednom: izgubljena potvrda (settle, upload) tada vraca izvorni odgovor bez novog
        // poziva modela; RPC nikad ne generira ponovno pod potrosenim kljucem.
        try {
          result = await run()
        } catch (retryError) {
          if (retryError instanceof CitationCheckNotStarted) return { check: { status: 'failed', message: partial(retryError.message, outputs.length, prepared.length) }, usage }
          return { check: { status: 'failed', message: partial(CITATION_CHECK_UNFINISHED, outputs.length, prepared.length) }, usage }
        }
      }
      usage = usage ? addUsage(usage, result.usage) : result.usage
      const output = typeof result.output === 'string' ? result.output.trim() : ''
      if (!output) return { check: { status: 'failed', message: 'AI provjera citata nije vratila odgovor.' }, usage }
      outputs.push(output)
    }
    if (outputs.length === 1) return { check: { status: 'done', output: outputs[0] }, usage }
    const merged = mergeCitationCheckOutputs(outputs)
    if (merged.ok === false) return { check: { status: 'failed', message: `AI provjera citata za dio ${merged.part} od ${outputs.length} nije bila čitljiva; prikazani su nalazi lokalne provjere.` }, usage }
    return { check: { status: 'done', output: merged.raw }, usage }
  }

  const execute = async (step: AgentStepRecord): Promise<Omit<AgentResultV1, 'agent'>> => {
    const plan = planAutopilotStep(step, { manuscript: input.manuscript, spec: input.spec, results: input.results, runId: input.runId })
    const section = step.sectionId ? input.manuscript.sections.find((item) => item.id === step.sectionId) : undefined
    const scope = section ? { sectionId: section.id, baseRevision: section.updatedAt } : {}
    if (plan.mode === 'deterministic') {
      // Korak bez modela nema sto oporaviti; iskljucen prekidac zaustavlja run kao i prije.
      if (!serverWritingEnabled()) throw serverWritingOff()
      const result = { output: plan.output, citations: [], provider: AUTOPILOT_PROVIDER, usage: { inputTokens: 0, outputTokens: 0 }, ...scope }
      unbilled.add(result)
      return result
    }
    const provider = input.providerForRole(plan.role)
    if (!provider) throw new AgentStepBlockedError('provider_capability_unavailable', 'AI model za ovaj korak nije konfiguriran.')
    const engine = await input.loadEngineProfile(input.manuscript)
    const messages = buildAutopilotMessages(input.manuscript, plan, engine)
    const maxOutputTokens = autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id)
    const policy = policyReader()
    // Pravilo fakulteta provjerava se prije svakog NOVOG poziva modela, ne samo na pocetku: mentorova
    // potvrda moze se povuci ili pravilo promijeniti dok run tece. Svako stanje osim `allowed`
    // zaustavlja novo pokretanje (i pregled i izjavu), pa upute ne ovise o tom stanju. Provjera ide
    // tek nakon kanonskog claima istog kljuca: odgovor koji je vec nastao pod ovim pokusajem vraca
    // se bez nje. Inace bi `unavailable` povecao pokusaj (novi kljuc, novi poziv i druga naplata
    // istog poglavlja), a `blocked` odbacio vec naplaceni tekst. Nepoznato stanje claima je
    // AgentBillingReconciliationError: korak ostaje na istom pokusaju do isteka leasea.
    let started = false
    const result = await executeBilled(input.billing.db, {
      provider,
      agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system: AUTOPILOT_SYSTEM, messages, maxTokens: maxOutputTokens } },
      execution: executionFor(step),
      userId: input.userId,
      projectId: input.projectId,
      requestId: autopilotBillingRequestId(input.runId, step),
      agent: step.agent,
      model: provider.model || provider.id,
      maxOutputTokens,
      providerOptions: { structuredEvidence: false },
      authorizeStart: async () => {
        // Prekidac kao i pravilo vrijedi samo za novo pokretanje: naplaceni odgovor ovog pokusaja
        // vraca se i kad je pisanje na serveru u meduvremenu iskljuceno.
        if (!serverWritingEnabled()) throw serverWritingOff()
        const evaluation = await policy()
        if (evaluation.state === 'blocked') throw new AcademicPolicyBlockedError(policyBlockFact(evaluation))
        if (evaluation.state !== 'allowed') throw new RetryableAgentProviderError('Pravila fakulteta trenutno nije moguće provjeriti.')
        started = true
      },
    })
    const output = typeof result.output === 'string' ? result.output.trim() : ''
    // Oporavljen odgovor nastao je uz `allowed`. Ako pravilo sada blokira, tekst se ne odbacuje (vec
    // je placen) nego isporucuje s oznakom; sljedeci korak koji zove model blokira se kao i inace.
    const notice = !started && (await policy()).state === 'blocked'
      ? { policyNotice: { kind: 'produced_before_policy_block' as const, message: PRODUCED_BEFORE_POLICY_BLOCK } }
      : {}
    if (plan.task.kind === 'chapter_draft' && output && step.sectionId) {
      const checked = await checkCitations(step, step.sectionId, output, engine, policy)
      return { ...result, output, citations: [], ...scope, usage: addUsage(result.usage, checked.usage), citationCheck: checked.check, ...notice }
    }
    return { ...result, output, citations: [], ...scope, ...notice }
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
