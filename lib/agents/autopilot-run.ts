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
// Plan nastaje u studiju i student ga izricito odobrava (RP4, plan_gate.py approval_is_valid). Server ne
// vjeruje klijentu: prepareAutopilotSpec odbija plan bez odobrenja koje odgovara otisku sadrzaja plana i
// plan koji ne prolazi PLAN GATE (lib/academic/plan-gate), a readAutopilotSpec isto provjerava pri svakom
// koraku. Plan, sekcije i revizija plana zamrznuti su u kontekstu runa koji se ne smije mijenjati dok run tece.
//
// RP7 (pipelineVersion 2, katedra-pkg rad-orchestrator v1.3.0 i pisanje.md §1.2 i §4): poglavlje s potpoglavljima
// pise se po potpoglavlju (jedan poziv modela po potpoglavlju, kraj prethodnog dijela kao kontekst, deterministicko
// slaganje), a nakon nacrta idu deterministicke provjere (lib/agents/autopilot-checks). Korak se zatvara po
// izlazu provjera, ne po tome sto je model vratio tekst: blokirajuci nalaz daje needs_revision (najvise tri
// pokusaja, gate_mapping), nalaz koji samo autor moze rijesiti zaustavlja run s pitanjima, a signali idu u
// RUCNO PROVJERI uz poglavlje. Najvise jedan ciljani mehanicki popravak po koraku, i samo ako ga
// lib/quality/verify-rewrite prihvati.
//
// Dokazi na serveru (dokazi-svugdje): studio pri pokretanju zamrzava odlomke punog teksta po poglavlju (isti izbor
// koji bi poglavlje dobilo u pregledniku: OA puni tekst iz koraka izvora i studentovi PDF-ovi) u spec runa. Spremaju se
// u privatni kontekst runa (katedra-temporary-materials, isti TTL i brisanje kao rukopis), nikad u log ni /api/state.
// Server ih provjerava istim parserom i granicama kao /api/chat, samo za izvore s popisa i poglavlja koja run pise.
// Worker ne dohvaca puni tekst sam: nema novog mreznog izlaza iz workera, nema trosenja leasea na dohvat, a oporavak
// vidi iste odlomke jer su dio nepromjenjivog konteksta (docs/architecture/AGENTIC_RUN_CONTRACT.md, odlomci punog teksta).
//
// Tekst rada nikad ne ide u log ni u /api/state: rezultat koraka sprema se kao privatni privremeni
// payload kao i svaki drugi agent rezultat, a student ga u studiju prihvaca ili odbacuje.
import { manuscriptCitationStyle } from '../academic/citation-style'
import { citationEvidence, citationParts } from '../evidence/citation-evidence'
import { frozenOverrides, overrideStatement } from '../server/sources/verdict-token'
import { createHash } from 'node:crypto'

import type { DoctrineProfileHint } from '../academic/profile-hint'
import { sectionRole } from '../academic/section-roles'
import { manuscriptSnapshot } from '../manuscript/ai-task-client'
import type { EvidenceSnapshot, WritingTask, WritingTaskContext, WritingTaskKind } from '../manuscript/ai-task-contract'
import {
  assembleBody, AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, chapterSectionsToWrite, isSummaryRole, parseAuditResponse, PLAN_JSON_CLOSE, PLAN_JSON_OPEN,
  pagesToWords, planChapterFor, planEvidenceNote, planTotalPages, summarySectionsToWrite, type AutopilotPlan,
  disciplineFor,
} from '../manuscript/autopilot'
import { mergeCitationCheckOutputs } from '../manuscript/citation-chunks'
import { reviewCitationCheck } from '../manuscript/citation-review'
import { chapterCheckContext, previousChapterFor } from '../writing/rules'
import { mergeAnswerNotes, splitAnswerNotes } from '../academic/answer-notes'
import { isPlanApproved, planEvidenceEstimate } from '../academic/plan-gate'
import {
  acceptFix, acceptRevision, coverageBlocks, lengthFindings, shortChapterFindings, REVISION_NOT_FINISHED, revisionRemainder, draftParts, isAutopilotChecks, revisionPlan, fixFindings, fixUnit, previousPartTail, rewriteReasons,
  measureCoverage, runChapterChecks, stitchParts, summarizeChecks, worstCategory, type AutopilotChecksV1, type CoverageState, type DraftPart,
} from './autopilot-checks'
import { repairServerChapter, type ServerRepair } from './autopilot-source-repair'
import { CHAPTER_NOT_WRITTEN, deliveredPaper, paperAudit, paperChapter, validStartedAt, wholePaperBrief, wholePaperFits, WHOLE_PAPER_PIPELINE_VERSION } from './autopilot-whole-paper'
import { AgentBillingReconciliationError } from './billing-errors'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS, SERVER_AUTOPILOT_PROVIDER } from '../manuscript/server-autopilot'
import type { ManuscriptV1 } from '../manuscript/types'
import { getModelSpec } from '../server/ai/model-registry'
import { effortForTask, roleForTask, type ModelRole } from '../server/ai/model-router'
import { canonicalJson } from '../manuscript/cloud-sync'
import { buildTaskMessages, chainOutputCeiling, parseWritingTaskRequest, specForManuscript, taskOutputTokens, withThinkingReserve, WritingTaskInputError } from '../server/writing-engine'
import { specSectionFor } from '../server/writing-engine/paper-spec'
import {
  acceptShortened, budgetedPlan, chapterCap, evidenceShare, exceedsCeiling, headingWords, MIN_PART_CEILING_WORDS, nextCeiling, partCeilings, proseWords, shortenFinding, specFloor, wholeChapterCeiling, type LengthTrace,
} from './length-budget'
import type { FacultyOverlay } from '../server/writing-engine/faculties'
import { parseEvidenceSnapshots } from '../server/writing-engine/request'
import { KATEDRA_SYSTEM_BOUNDARY } from '../server/writing-engine/system-boundary'
import type { AgentCitationCheckV1, AgentProvider, AgentResultV1, UsageRecord, VerificationResultV1 } from './contracts'
import { executeBilledAgentProvider, type BillingDatabase } from './billed-provider-execution'
import { AcademicPolicyBlockedError, policyBlockFact, PRODUCED_BEFORE_POLICY_BLOCK, type AgentGenerationPolicy, type AgentGenerationPolicyEvaluation } from './policy-gate'
import { RetryableAgentProviderError } from './provider-execution'
import type { ProviderExecutionContext } from './provider-execution-recovery.server'
import type { AgentStepRecord } from './run-state'
import type { AgentStepResultPayloadV1 } from './run-result-storage'
import { AgentStepBlockedError, TruncatedAnswerError } from './step-errors'
import { runWholePaper, WHOLE_PAPER_MAX_COST_USD, WHOLE_PAPER_TURN_MIN_MS, type WholePaperRun } from './whole-paper'

export const AUTOPILOT_RUN_SCHEMA_VERSION = 1
/**
 * Tijek pisanja RP7 (po potpoglavlju, provjere, jedan popravak). Runovi bez polja (pokrenuti prije RP7) zadrzavaju
 * stari tijek do kraja, pa oporavak naplacenog odgovora pod starim kljucem ostaje isti.
 */
export const AUTOPILOT_PIPELINE_VERSION = 2
/** Oznaka koraka koji autopilot izvodi bez modela; studio po njoj zna da to nije tekst rada. */
export const AUTOPILOT_PROVIDER = SERVER_AUTOPILOT_PROVIDER
/** Najvise sekcija u jednom runu (create_agent_run prima do 100; vise od ovoga nije rad nego greska). */
export const AUTOPILOT_MAX_SECTIONS = 60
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
  // 2026-12-25: isto kao na /api/chat (8.192); dodatak za razmišljanje i veličina dijela (CITATION_CHUNK_CHARS) drže odgovor unutar granice.
  citation_check: 8_192,
  // Najviše pet rečenica po pozivu (SOURCE_REPAIR_LIMITS.items), isti račun kao na /api/chat (sourceRepairOutputTokens).
  source_repair: 3_900,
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
  /** 2 = RP7 (pisanje po potpoglavlju i provjere), 3 = cijeli rad u jednom razgovoru. Bez polja stari tijek (jedan poziv po poglavlju, bez provjera). */
  pipelineVersion?: 2 | 3
  /** Samo uz 3: trenutak pokretanja sa servera (ISO); iz njega je datum pristupa izvorima, isti pri svakom nastavku. */
  startedAt?: string
  /**
   * Odlomci punog teksta po poglavlju (sectionId -> odlomci), zamrznuti pri pokretanju: ulaze u nacrt, potpoglavlja i
   * provjeru citata tog poglavlja i u mjerenje pokrivenosti. Samo poglavlja koja run pise i samo izvori s popisa rada.
   * Bez polja (runovi od prije) poglavlja se pisu bez odlomaka, isto kao prije, pa oporavak vidi isti ulaz.
   */
  evidence?: Record<string, EvidenceSnapshot[]>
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
export function prepareAutopilotSpec(rawPlan: unknown, manuscript: ManuscriptV1, options: { excludeSectionIds?: unknown; evidence?: unknown; legacyPipeline?: boolean; wholePaper?: { startedAt: string } | null } = {}):
  | { ok: true; spec: AutopilotRunSpecV1 }
  | { ok: false; status: 400 | 409 | 413; error: string } {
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
  // plan_gate.py approval_is_valid na serveru: odobrenje mora odgovarati otisku sadasnjeg plana i plan mora
  // proci PLAN GATE. Runovi od prije RP7 (legacyPipeline) nastali su bez toga i zavrsavaju bez provjere.
  if (!options.legacyPipeline && !isPlanApproved(plan, manuscript.workType)) {
    return { ok: false, status: 409, error: 'Plan rada nije odobren ili se promijenio nakon odobrenja. Odobri plan pa pokreni pisanje ponovno.' }
  }
  const candidates = autopilotSectionIds(manuscript)
  // Preskace se samo prazna sekcija koju bi run inace pisao; ostale id-eve server zanemaruje.
  const excluded = candidates.filter((id) => exclusion.ids.has(id))
  const sectionIds = candidates.filter((id) => !exclusion.ids.has(id))
  if (!sectionIds.length) return { ok: false, status: 400, error: 'Sva poglavlja već imaju tekst. Nema što pisati.' }
  if (sectionIds.length > AUTOPILOT_MAX_SECTIONS) return { ok: false, status: 413, error: 'Rad ima previše praznih dijelova za jedno pokretanje.' }
  const evidence = parseAutopilotEvidence(options.evidence, manuscript, sectionIds)
  if (evidence.ok === false) return evidence
  const whole = !options.legacyPipeline && options.wholePaper && wholePaperFits(manuscript, excluded.length, sectionIds.filter((id) => isChapterSection(manuscript, id))) ? options.wholePaper : null
  return {
    ok: true,
    spec: {
      schemaVersion: 1, kind: 'autopilot', plan, planRevision: autopilotPlanRevision(manuscript, plan), sectionIds,
      ...(excluded.length ? { excludeSectionIds: excluded } : {}),
      ...(whole ? { pipelineVersion: WHOLE_PAPER_PIPELINE_VERSION, startedAt: whole.startedAt } : options.legacyPipeline ? {} : { pipelineVersion: AUTOPILOT_PIPELINE_VERSION }),
      ...(evidence.value ? { evidence: evidence.value } : {}),
    },
  }
}

const EVIDENCE_INVALID = 'Odlomci izvora za pisanje na serveru nisu valjani. Pokreni pisanje ponovno iz studija.'

/**
 * Odlomci po poglavlju iz studija: isti parser i iste granice kao `context.evidence` u /api/chat, samo poglavlja koja
 * run pise (ne sazetak) i samo izvori s popisa rada. Sve ostalo je odbijanje, ne tiho brisanje: studio salje tocno taj
 * skup, pa razlika znaci krivi ili krivotvoreni zahtjev. Kanonski oblik (redoslijed sekcija runa, bez praznih) je ono
 * sto se zamrzava, pa readAutopilotSpec isti ulaz uvijek procita jednako.
 */
function parseAutopilotEvidence(raw: unknown, manuscript: ManuscriptV1, sectionIds: readonly string[]):
  | { ok: true; value: Record<string, EvidenceSnapshot[]> | null }
  | { ok: false; status: 400 | 413; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, status: 400, error: EVIDENCE_INVALID }
  const entries = Object.entries(raw as Record<string, unknown>)
  const chapters = new Set(sectionIds.filter((id) => isChapterSection(manuscript, id)))
  const sourceIds = new Set(manuscript.sources.map((source) => source.id))
  const bySection = new Map<string, EvidenceSnapshot[]>()
  let total = 0
  for (const [sectionId, passages] of entries) {
    if (!chapters.has(sectionId)) return { ok: false, status: 400, error: EVIDENCE_INVALID }
    const parsed = parseEvidenceSnapshots(passages)
    if (parsed.ok === false) return { ok: false, status: parsed.status, error: parsed.status === 413 ? 'Odlomci izvora za jedno poglavlje su preveliki.' : EVIDENCE_INVALID }
    if (parsed.value.some((passage) => !sourceIds.has(passage.sourceId) || !passage.text.trim())) return { ok: false, status: 400, error: EVIDENCE_INVALID }
    total += parsed.value.reduce((sum, passage) => sum + passage.text.length, 0)
    if (total > SERVER_AUTOPILOT_EVIDENCE_CHARS) return { ok: false, status: 413, error: 'Odlomci izvora su preveliki za jedno pokretanje.' }
    if (parsed.value.length) bySection.set(sectionId, parsed.value)
  }
  if (!bySection.size) return { ok: true, value: null }
  return { ok: true, value: Object.fromEntries(sectionIds.filter((id) => bySection.has(id)).map((id) => [id, bySection.get(id) as EvidenceSnapshot[]])) }
}

/** Izvori čiji je puni tekst pročitan za ovaj run: oznaka građe ista je u svakom poglavlju i u provjeri citata. */
function readInRun(spec: Pick<AutopilotRunSpecV1, 'evidence'>): { fullTextIds?: string[] } {
  const ids = [...new Set(Object.values(spec.evidence ?? {}).flat().map((item) => item.sourceId))]
  return ids.length ? { fullTextIds: ids } : {}
}

/** Odlomci zamrznuti za poglavlje (prazno kad ih nema ili run nije RP7). */
export function autopilotEvidence(spec: Pick<AutopilotRunSpecV1, 'evidence'>, sectionId: string): EvidenceSnapshot[] {
  return spec.evidence?.[sectionId] ?? []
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
  const whole = value.pipelineVersion === WHOLE_PAPER_PIPELINE_VERSION && validStartedAt(value.startedAt) ? { startedAt: value.startedAt } : null
  if (value.pipelineVersion !== undefined && value.pipelineVersion !== AUTOPILOT_PIPELINE_VERSION && !whole) throw new AutopilotContextError('Kontekst autopilota nije podržane verzije.')
  const legacyPipeline = value.pipelineVersion === undefined
  const prepared = prepareAutopilotSpec(value.plan, manuscript, { excludeSectionIds: value.excludeSectionIds, evidence: value.evidence, legacyPipeline, wholePaper: whole })
  if (prepared.ok === false) throw new AutopilotContextError(prepared.status === 409 ? prepared.error : 'Plan u kontekstu autopilota nije valjan.')
  if (value.pipelineVersion !== prepared.spec.pipelineVersion) throw new AutopilotContextError('Kontekst autopilota ne odgovara zamrznutom rukopisu.')
  if (value.planRevision !== prepared.spec.planRevision) throw new AutopilotContextError('Plan ili rukopis promijenili su se nakon pokretanja autopilota.')
  // Zamrznuti odlomci moraju biti upravo kanonski oblik (redoslijed, bez praznih): drugaciji zapis nije nastao ovdje.
  if (JSON.stringify(value.evidence ?? null) !== JSON.stringify(prepared.spec.evidence ?? null)) throw new AutopilotContextError('Odlomci izvora u kontekstu autopilota nisu valjani.')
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
  /** `provider`: korak bez poziva modela čiji je tekst model već napisao (poglavlje iz cijelog rada). */
  | { mode: 'deterministic'; output: string; provider?: string }
  | { mode: 'whole_paper'; chapterIds: string[] }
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
  const wholePaper = spec.pipelineVersion === WHOLE_PAPER_PIPELINE_VERSION
  const written = wholePaper ? deliveredPaper(input.results, { runId: input.runId, projectId: manuscript.projectId }) : null
  switch (step.agent) {
    case 'intake': {
      const summaries = spec.sectionIds.length - chapterIds.length
      return { mode: 'deterministic', output: `Autopilot na serveru: ${chapterIds.length} ${chapterIds.length === 1 ? 'poglavlje' : 'poglavlja'}${summaries ? ` i ${summaries} ${summaries === 1 ? 'sažetak' : 'sažetka'}` : ''} za pisanje. Pisanje se nastavlja i kad zatvoriš karticu.` }
    }
    case 'sources': {
      const total = manuscript.sources.length
      const verified = manuscript.sources.filter((source) => source.verified).length
      const withPassages = Object.keys(spec.evidence ?? {}).length
      const own = wholePaper ? 'Uz njih pisac sam traži i čita nove; svaki ostaje označen dok ga ne pregledaš.' : 'Ne dodajem izvore koje nemaš.'
      const passages = withPassages ? ` Odlomci punog teksta zamrznuti su za ${withPassages} od ${chapterIds.length} poglavlja.` : ''
      return { mode: 'deterministic', output: total ? `${total} izvora na popisu, ${verified} tvoje provjereno. ${own}${passages}` : wholePaper ? 'Nema dodanih izvora. Pisac ih sam traži i čita tijekom pisanja.' : 'Nema dodanih izvora. Uvod i zaključak pišem bez citata; poglavlja tijela trebaju izvore i bez njih staju prije pisanja.' }
    }
    case 'structure': {
      const count = spec.plan.chapters.length
      // Procjena građe naspram opsega plana: student vidi razliku prije pisanja (savjetodavno, ne mijenja opseg).
      const note = wholePaper ? '' : planEvidenceNote(planEvidenceEstimate(spec.plan, manuscript.sources, { passages: Object.values(spec.evidence ?? {}).flat() }))
      return { mode: 'deterministic', output: `${count} ${count === 1 ? 'dio' : 'dijelova'}, oko ${planTotalPages(spec.plan)} str. Struktura je postavljena prema planu prije pokretanja.${note ? ` ${note}` : ''}` }
    }
    case 'planning':
      return { mode: 'deterministic', output: `${PLAN_JSON_OPEN}${JSON.stringify(spec.plan)}${PLAN_JSON_CLOSE}` }
    case 'citation': {
      const chapters = delivered.filter((item) => isChapterSection(manuscript, item.sectionId)).length
      if (wholePaper && chapters) return { mode: 'deterministic', output: `Napisano ${chapters} od ${chapterIds.length} poglavlja. ${written?.paper.status === 'checked' ? 'Pisac je tvrdnje i stranice provjerio prema izvorima' : 'Provjera prema izvorima nije dovršena'}; otvorena mjesta su u završnom pregledu.` }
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
      // Sažetak na jeziku studija ide istim zadatkom (summary); jezik i prijevod određuje naslov dijela (foreign-abstract.ts).
      if (role === 'sazetak' || role === 'sazetak_strani') {
        if (!assembleBody(manuscript, proposed).length) return { mode: 'deterministic', output: 'Nema poglavlja iz kojih bi se pisao sažetak.' }
        return model({ kind: 'summary', sectionId }, { plan: spec.plan, proposed }, true)
      }
      if (wholePaper) {
        if (sectionId === chapterIds[0]) return { mode: 'whole_paper', chapterIds }
        const text = written ? paperChapter(written.paper, sectionId) : ''
        return written && text ? { mode: 'deterministic', output: text, provider: written.provider } : { mode: 'deterministic', output: CHAPTER_NOT_WRITTEN }
      }
      const previous = [...delivered].reverse().find((item) => item.sectionId !== sectionId && isChapterSection(manuscript, item.sectionId))
      const previousSection = previous ? manuscript.sections.find((item) => item.id === previous.sectionId) : undefined
      const evidence = autopilotEvidence(spec, sectionId)
      return model({ kind: 'chapter_draft', sectionId }, {
        plan: spec.plan,
        previousChapter: previous && previousSection ? previousChapterFor(previousSection.title, previous.text) : null,
        // Ranija poglavlja: engine iz njih vadi rezultate, tablice i odluke (carry-over.ts), a pisac vidi samo kraj prethodnog.
        ...(Object.keys(proposed).length ? { proposed } : {}),
        // Bez odlomaka kontekst ostaje istog oblika kao prije (isti payload, isti oporavak starih runova).
        ...(evidence.length ? { evidence } : {}),
        ...readInRun(spec),
      }, true)
    }
    case 'review': {
      if (written) return { mode: 'deterministic', output: paperAudit(written.paper, manuscript, chapterIds) }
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

/** Samo hrvatski sažetak (uloga sazetak): sažetak na jeziku studija je prijevod, pa nije izvor za prijevod na engleski. */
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
/** Duljina omotnice po kojoj se rezervira (provider-execution-recovery): sustav i poruke kao JSON, uz malu rezervu za polja s granicom. */
const envelopeChars = (messages: ReturnType<typeof buildAutopilotMessages>) => canonicalJson({ system: AUTOPILOT_SYSTEM, messages }).length + 100

/** Stil rada za provjere: isti izbor kao u uputi piscu (profil, student, sloj, struka), ne samo studentov unos. */
const citationStyleOf = (manuscript: ManuscriptV1, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }): string =>
  manuscriptCitationStyle(manuscript.meta, engine.profile, engine.overlay).key

export function autopilotOutputTokens(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }, model: string, inputChars?: number): number {
  const spec = getModelSpec(model)
  const ceiling = chainOutputCeiling(spec ? [spec] : [])
  const fix = plan.task.kind === 'improve' && Boolean(plan.context.fixFindings?.length)
  if (plan.task.kind !== 'chapter_draft' && !fix) return inputChars === undefined ? plan.maxOutputTokens : withThinkingReserve(plan.maxOutputTokens, { ceiling, inputChars })
  const parsed = parseAutopilotTask(manuscript, plan)
  return taskOutputTokens(parsed.value.task, { ...parsed.value, ...engine }, { base: plan.maxOutputTokens, ceiling, inputChars })
}

/** Poruke za model kroz isti parser i iste granice kao /api/chat, pa isti stroj za upute. */
export function buildAutopilotMessages(manuscript: ManuscriptV1, plan: Extract<AutopilotStepPlan, { mode: 'model' }>, engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }) {
  const parsed = parseAutopilotTask(manuscript, plan)
  try {
    return buildTaskMessages(parsed.value.task, { ...parsed.value, ...engine, projectUnitId: engine.overlay?.unitId ?? null })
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
  /**
   * Raniji pokušaji ovog koraka (spremljeni rezultati, nepromjenjivi). Iz zadnjeg s blokirajućim nalazom ciljana
   * revizija preuzima tekst potpoglavlja bez nalaza i nalaze potpoglavlja koja prepisuje. Bez polja piše se cijelo.
   */
  previousAttempts?: readonly AgentStepResultPayloadV1[]
  /** Pisac cijelog rada (pipelineVersion 3); null kad za njega nema modela. `enabled` se čita prije svakog novog odsječka. */
  wholePaper?: (WholePaperRun['writer'] & { enabled: () => boolean }) | null
}

function requestIdFor(candidate: string, prefix: string): string {
  if (candidate.length <= MAX_BILLING_REQUEST_ID_LENGTH) return candidate
  return `${prefix}-${createHash('sha256').update(candidate).digest('hex')}`
}

export function autopilotBillingRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}`, 'katedra-agent')
}

/**
 * Kljuc naplate jednog potpoglavlja (RP7). Ovisi samo o runu, koraku, pokusaju i rednom broju potpoglavlja iz
 * zamrznutog plana, pa oporavak nakon pada ili isteka leasea dobiva isti kljuc i isti ulaz (kraj prethodnog dijela
 * je odgovor prethodnog kljuca, koji se vraca nepromijenjen) i vraca izvorni odgovor bez nove naplate.
 */
export function autopilotPartRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, part: number): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:dio:${part}`, 'katedra-dio')
}

/** Kljuc jedinog ciljanog mehanickog popravka u koraku (RP7); vlastita rezervacija, naplata i oporavak. */
export function autopilotFixRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:popravak`, 'katedra-popravak')
}

/** Kljuc prolaza skracivanja jednog dijela (length-budget); vlastita rezervacija, naplata i oporavak. Dio 0 je poglavlje bez potpoglavlja. */
export function autopilotShortenRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, part: number): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:skracivanje:${part}`, 'katedra-skracivanje')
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

/** Ključ pregleda tvrdnji bez izvora (:citati-pregled:1..n) iza provjere citata; vlastita naplata i oporavak. */
export function autopilotCitationReviewRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, index: number): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:citati-pregled:${index}`, 'katedra-citati')
}

/** Ključ jednog poziva popravka izvora (prijedlog ili ponovljena provjera), redom unutar koraka; vlastita naplata i oporavak. */
export function autopilotSourceRepairRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, index: number): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:izvori:${index}`, 'katedra-izvori')
}

/** Ključ jednog odsječka pisanja cijelog rada (:rad:1..n, zamjenski :r1..); vlastita rezervacija, naplata i oporavak. */
export function autopilotWholePaperRequestId(runId: string, step: Pick<AgentStepRecord, 'id' | 'attempt'>, chunk: string): string {
  return requestIdFor(`${runId}:${step.id}:${step.attempt}:rad:${chunk}`, 'katedra-rad')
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

/**
 * Potpoglavlje ili popravak (RP7) pokrece se samo kad cijeli prozor providera (150 s, granica streama) stane u
 * ostatak leasea. Poziv koji bi se prekinuo prije toga ostao bi zapocet bez spremljenog odgovora, a takvo izvodenje
 * kanonski ostaje nerijeseno zauvijek: korak bi zapeo u rekoncilijaciji i placeni dijelovi nikad ne bi stigli do
 * studenta. Kad ostatak nije dovoljan, korak se odgada na isti pokusaj: worker ga ostavlja za oporavak nakon isteka
 * leasea (kao kod nepoznate naplate), a novi claim vraca vec naplacene dijelove pod istim kljucevima bez nove naplate.
 * Kratki lease claima odbijenog dijela (60 s) istjece prije leasea koraka, pa ga novi claim ne vidi kao zauzetog.
 */
export const PART_MAX_MS = 150_000
export const PART_MIN_MS = PART_MAX_MS

export class AutopilotStepDeferredError extends AgentBillingReconciliationError {
  override readonly plannedPause: boolean

  /** `planned` je istina samo kad dio ne stane u lease; pad modela ili pravila ostaje vidljiv rasporedivacu. */
  constructor(planned = true) {
    super('Sljedeći dio poglavlja ne stane u ostatak leasea; korak se nastavlja na istom pokušaju bez nove naplate gotovih dijelova.', 'released')
    this.name = 'AutopilotStepDeferredError'
    this.plannedPause = planned
  }
}

/**
 * Pravila fakulteta trenutno nije moguce procitati. Prije ikakvog napretka u koraku to je ponovni pokusaj kao i prije;
 * izmedu potpoglavlja korak se odgada na isti pokusaj (gotovi dijelovi se vracaju bez naplate), umjesto da se
 * poglavlje prekine i isporuci nedovrseno.
 */
class FacultyRulesUnavailableError extends RetryableAgentProviderError {
  constructor() { super('Pravila fakulteta trenutno nije moguće provjeriti.'); this.name = 'FacultyRulesUnavailableError' }
}

/**
 * Najdulja odgoda koraka zbog necitljivih pravila fakulteta, mjerena od zadnjeg dijela koji je model napisao u tom
 * pokusaju (kanonski `createdAt` izvodenja, isti pri svakom oporavku). Uz lease od 5 min to je najvise oko 6 odgoda.
 * Nakon toga korak isporucuje placene dijelove uz popis nenapisanih potpoglavlja, umjesto da ceka dok spremljeni
 * odgovori (72 h) i kontekst runa ne isteknu i placeni tekst ostane neisporucen.
 */
export const AUTOPILOT_RULES_DEFERRAL_MAX_MS = 30 * 60_000
/** Isto za cijeli rad: unutar 72 h koliko se čuvaju plaćeni odsječci ostaje vremena za predaju. */
export const WHOLE_PAPER_RULES_DEFERRAL_MAX_MS = 12 * 60 * 60_000
const RULES_UNAVAILABLE_PARTIAL = 'Pravila fakulteta dulje vrijeme nije moguće provjeriti, pa je isporučeno ono što je napisano.'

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

/** Ostatak leasea koraka umanjen za pricuvu (naplata, pohrana, zakljucenje); null kad lease nije poznat. */
export function stepBudgetMs(step: AgentStepRecord, now: number): number | null {
  const end = leaseEndMs(step)
  return end === null ? null : end - CITATION_CHECK_RESERVE_MS - now
}

const clipIssue = (message: string) => message.length <= 900 ? message : `${message.slice(0, 899)}…`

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
  const runBilled = input.executeBilled ?? executeBilledAgentProvider
  // Odrezan odgovor je naplacen i namiren, ali nikad ne ulazi u rad. Bez ponavljanja: isti ulaz i granica.
  const executeBilled: typeof executeBilledAgentProvider = async (db, request) => {
    const result = await runBilled(db, request)
    if (result.truncated) throw new TruncatedAnswerError(result)
    return result
  }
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
    const parts = citationParts(chapterText, autopilotEvidence(input.spec, sectionId), input.manuscript.sources)
    type Prepared = { messages: ReturnType<typeof buildAutopilotMessages>; maxOutputTokens: number; requestId: string }
    const prepared: Prepared[] = []
    for (let index = 0; index < parts.length; index += 1) {
      const evidence = citationEvidence(parts[index], autopilotEvidence(input.spec, sectionId), Object.values(input.spec.evidence ?? {}).flat(), input.manuscript.sources)
      const plan = model({ kind: 'citation_check', sectionId }, { chapterText: parts[index], ...(evidence.length ? { evidence } : {}), ...readInRun(input.spec) }, false)
      if (plan.mode !== 'model') return { check: { status: 'failed', message: CITATION_CHECK_UNAVAILABLE } }
      try {
        const messages = buildAutopilotMessages(input.manuscript, plan, engine)
        prepared.push({
          messages,
          maxOutputTokens: autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id, envelopeChars(messages)),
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
    const billed = (part: Prepared) => executeBilled(input.billing.db, {
        provider,
        agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system: AUTOPILOT_SYSTEM, messages: part.messages, maxTokens: part.maxOutputTokens, effort: effortForTask('citation_check') } },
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
    /**
     * Drugi pogled na tvrdnje bez izvora (citation-review.ts): vlastiti ključ i naplata, isti prekidač, pravilo i ostatak
     * leasea. Provjera je tada već gotova, pa pregled koji se ne pokrene ili ne uspije ostavlja sve nalaze.
     */
    const reviewed = async (raw: string): Promise<AgentCitationCheckV1> => ({
      status: 'done',
      output: await reviewCitationCheck(raw, chapterText, async (review, index) => {
        const plan = model({ kind: 'citation_check', sectionId }, { ...review }, false)
        if (plan.mode !== 'model') throw new AutopilotContextError('Pregled nalaza nema zadatak modela.')
        const messages = buildAutopilotMessages(input.manuscript, plan, engine)
        const part = { messages, maxOutputTokens: autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id, envelopeChars(messages)), requestId: autopilotCitationReviewRequestId(input.runId, step, index + 1) }
        let result: Awaited<ReturnType<typeof billed>>
        // Izgubljena potvrda: isti ključ vraća izvorni odgovor bez novog poziva modela.
        try { result = await billed(part) } catch (error) { if (error instanceof CitationCheckNotStarted) throw error; result = await billed(part) }
        usage = usage ? addUsage(usage, result.usage) : result.usage
        return typeof result.output === 'string' ? result.output : ''
      }),
    })
    for (const part of prepared) {
      const run = () => billed(part)
      let result: Awaited<ReturnType<typeof run>>
      try {
        result = await run()
      } catch (error) {
        if (error instanceof TruncatedAnswerError) usage = addUsage(usage, error.billed.usage)
        if (error instanceof CitationCheckNotStarted || error instanceof TruncatedAnswerError) return { check: { status: 'failed', message: partial(error.message, outputs.length, prepared.length) }, usage }
        // Nacrt je vec naplacen. Greska provjere ne smije zadrzati poglavlje: zapoceto izvodenje bez
        // spremljenog odgovora (pad providera, istek leasea) kanonski ostaje nerijeseno zauvijek, pa bi
        // korak zapeo u rekoncilijaciji, a student platio poglavlje koje nikad ne dobije. Isti kljuc se
        // pokusava jos jednom: izgubljena potvrda (settle, upload) tada vraca izvorni odgovor bez novog
        // poziva modela; RPC nikad ne generira ponovno pod potrosenim kljucem.
        try {
          result = await run()
        } catch (retryError) {
          if (retryError instanceof TruncatedAnswerError) usage = addUsage(usage, retryError.billed.usage)
          if (retryError instanceof CitationCheckNotStarted || retryError instanceof TruncatedAnswerError) return { check: { status: 'failed', message: partial(retryError.message, outputs.length, prepared.length) }, usage }
          return { check: { status: 'failed', message: partial(CITATION_CHECK_UNFINISHED, outputs.length, prepared.length) }, usage }
        }
      }
      usage = usage ? addUsage(usage, result.usage) : result.usage
      const output = typeof result.output === 'string' ? result.output.trim() : ''
      if (!output) return { check: { status: 'failed', message: 'AI provjera citata nije vratila odgovor.' }, usage }
      outputs.push(output)
    }
    if (outputs.length === 1) { const check = await reviewed(outputs[0]); return { check, usage } }
    const merged = mergeCitationCheckOutputs(outputs)
    if (merged.ok === false) return { check: { status: 'failed', message: `AI provjera citata za dio ${merged.part} od ${outputs.length} nije bila čitljiva; prikazani su nalazi lokalne provjere.` }, usage }
    const check = await reviewed(merged.raw)
    return { check, usage }
  }

  /**
   * Popravak izvora iza dovršene provjere citata: isti pružatelj (checks), isti prekidač, pravilo fakulteta i ostatak leasea
   * kao provjera. Sve je dodatak već naplaćenom poglavlju: poziv koji ne stane, nije dopušten ili ne uspije ostavlja tekst i
   * otvorena mjesta, nikad ne zadržava korak. Potrošnja rada zbraja se iz spremljenih rezultata runa.
   */
  const repairChapterSources = async (
    step: AgentStepRecord, sectionId: string, text: string, checkOutput: string,
    engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null },
    policy: () => Promise<AgentGenerationPolicyEvaluation>,
  ): Promise<{ repair: ServerRepair | null; usage?: UsageRecord }> => {
    const provider = input.providerForRole(roleForTask('source_repair'))
    if (!provider) return { repair: null }
    let usage: UsageRecord | undefined
    const call = async (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>, index: number): Promise<string> => {
      const plan = model(task, context, false)
      if (plan.mode !== 'model') throw new AutopilotContextError('Popravak izvora nema zadatak modela.')
      const messages = buildAutopilotMessages(input.manuscript, plan, engine)
      const maxOutputTokens = autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id, envelopeChars(messages))
      const run = () => executeBilled(input.billing.db, {
        provider,
        agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system: AUTOPILOT_SYSTEM, messages, maxTokens: maxOutputTokens, effort: effortForTask(task.kind) } },
        execution: executionFor(step), userId: input.userId, projectId: input.projectId,
        requestId: autopilotSourceRepairRequestId(input.runId, step, index),
        agent: 'citation', model: provider.model || provider.id, maxOutputTokens, providerOptions: { structuredEvidence: false },
        authorizeStart: async () => {
          if (!serverWritingEnabled()) throw new CitationCheckNotStarted(CITATION_CHECK_SERVER_OFF)
          if ((await policy()).state !== 'allowed') throw new CitationCheckNotStarted(CITATION_CHECK_POLICY_UNKNOWN)
          const budget = citationCheckBudgetMs(step, now())
          if (budget === null || budget < CITATION_CHECK_MIN_MS) throw new CitationCheckNotStarted(CITATION_CHECK_NO_TIME)
        },
        providerTimeoutMs: () => Math.max(1, citationCheckBudgetMs(step, now()) ?? 1),
      })
      let result: Awaited<ReturnType<typeof run>>
      try { result = await run() } catch (error) {
        if (error instanceof TruncatedAnswerError) usage = addUsage(usage, error.billed.usage)
        if (error instanceof CitationCheckNotStarted || error instanceof TruncatedAnswerError) throw error
        // Izgubljena potvrda: isti ključ vraća izvorni odgovor bez novog poziva modela (kao kod provjere citata).
        result = await run()
      }
      usage = usage ? addUsage(usage, result.usage) : result.usage
      return typeof result.output === 'string' ? result.output : ''
    }
    const spent = input.results.filter((result) => result.runId === input.runId && result.stepId !== step.id).reduce((sum, result) => sum + (result.sourceRepair?.calls ?? 0), 0)
    try {
      const repair = await repairServerChapter({
        manuscript: input.manuscript, sectionId, text, checkOutput, own: autopilotEvidence(input.spec, sectionId), all: Object.values(input.spec.evidence ?? {}).flat(),
        style: manuscriptCitationStyle(input.manuscript.meta, engine.profile, engine.overlay), spent, call,
      })
      return { repair, ...(usage ? { usage } : {}) }
    } catch {
      return { repair: null, ...(usage ? { usage } : {}) }
    }
  }

  /** Pokrivenost dokazima poglavlja (RP1) nad zamrznutim rukopisom i odlomcima koje model za poglavlje dobiva. */
  const coverageFor = (section: ManuscriptV1['sections'][number]): CoverageState =>
    measureCoverage(input.spec.plan, section, input.manuscript.sources, autopilotEvidence(input.spec, section.id))

  /**
   * Zadnji raniji pokusaj ovog koraka s tekstom i blokirajucim nalazom (needs_revision). Spremljeni rezultat se ne
   * mijenja, pa oporavak istog pokusaja vidi isti plan revizije i iste ulaze (isti kljucevi, bez druge naplate).
   */
  const previousAttemptOf = (step: AgentStepRecord, sectionId: string) => {
    const candidates = (input.previousAttempts ?? []).filter((result) => result.runId === input.runId && result.projectId === input.projectId
      && result.stepId === step.id && result.sectionId === sectionId && result.attempt < step.attempt
      && result.verification?.status === 'needs_revision' && result.output.trim() && isAutopilotChecks(result.autopilotChecks))
    const latest = candidates.sort((a, b) => b.attempt - a.attempt)[0]
    return latest?.autopilotChecks ? { attempt: latest.attempt, text: latest.output, checks: latest.autopilotChecks } : null
  }

  /**
   * RP7: nacrt poglavlja po potpoglavlju (ili cijelog poglavlja bez potpoglavlja), deterministicke provjere i
   * najvise jedan ciljani mehanicki popravak. Svaki poziv modela ima vlastiti stabilan kljuc naplate.
   */
  const draftCheckedChapter = async (
    step: AgentStepRecord,
    section: ManuscriptV1['sections'][number],
    chapterPlan: Extract<AutopilotStepPlan, { mode: 'model' }>,
    provider: AgentProvider,
    engine: { profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null },
  ) => {
    // Pravilo 2 (treca kategorija): poglavlje bez ikakve grade ceka autora. Odluka je cista funkcija zamrznutog
    // rukopisa i plana, pa se donosi PRIJE poziva modela: run staje s pitanjima, bez naplate i bez ponavljanja.
    const coverage = coverageFor(section)
    if (coverageBlocks(coverage)) {
      const run = runChapterChecks({ text: '', section, plan: input.spec.plan, parts: null, coverage })
      throw new AgentStepBlockedError('gate_finding', clipIssue(`Treba autora: ${run.questions.join(' ')}`))
    }
    let usage: UsageRecord | undefined
    let newCalls = 0
    let started = false
    /** Napomene nakon teksta iz odgovora ovog koraka (dijelovi, popravak), redom, bez ponavljanja. */
    let notes: string[] = []
    /** Najkasnije kanonsko pokretanje dijela ovog pokusaja (ms); granica odgode zbog necitljivih pravila. */
    let lastPaidAt: number | null = null
    const call = async (plan: Extract<AutopilotStepPlan, { mode: 'model' }>, requestId: string, minMs: number) => {
      // Svjeza evaluacija pravila prije svakog NOVOG poziva (potpoglavlja jednog koraka mogu trajati minutama).
      const fresh = policyReader()
      const messages = buildAutopilotMessages(input.manuscript, plan, engine)
      const maxOutputTokens = autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id, envelopeChars(messages))
      const result = await executeBilled(input.billing.db, {
        provider,
        agentInput: { projectId: input.projectId, runId: input.runId, attempt: step.attempt, payload: { system: AUTOPILOT_SYSTEM, messages, maxTokens: maxOutputTokens } },
        execution: executionFor(step),
        userId: input.userId,
        projectId: input.projectId,
        requestId,
        agent: step.agent,
        model: provider.model || provider.id,
        maxOutputTokens,
        providerOptions: { structuredEvidence: false },
        authorizeStart: async () => {
          if (!serverWritingEnabled()) throw serverWritingOff()
          const evaluation = await fresh()
          if (evaluation.state === 'blocked') throw new AcademicPolicyBlockedError(policyBlockFact(evaluation))
          if (evaluation.state !== 'allowed') throw new FacultyRulesUnavailableError()
          // Dio koji ne stane u ostatak leasea odgada korak na isti pokusaj (gotovi dijelovi se vracaju bez naplate).
          // Prvi novi poziv u izvodenju uvijek krece, da svaki lease donese napredak (nema beskonacnog odgadanja).
          const budget = stepBudgetMs(step, now())
          if (budget !== null && budget < minMs && newCalls > 0) throw new AutopilotStepDeferredError()
          started = true
          newCalls += 1
        },
        providerTimeoutMs: () => {
          const budget = stepBudgetMs(step, now())
          return budget === null ? undefined : Math.max(1, Math.min(PART_MAX_MS, budget))
        },
        onSettled: ({ createdAt }) => {
          const at = createdAt ? Date.parse(createdAt) : NaN
          if (Number.isFinite(at)) lastPaidAt = lastPaidAt === null ? at : Math.max(lastPaidAt, at)
        },
      }).catch((error: unknown) => {
        // Odrezan odgovor je naplacen i kad se odbije: potrosnja ulazi u zbroj koraka.
        if (error instanceof TruncatedAnswerError) usage = addUsage(usage, error.billed.usage)
        throw error
      })
      usage = usage ? addUsage(usage, result.usage) : result.usage
      // Popis napomena nakon teksta (RUCNO PROVJERI) nije dio rada: tijelo ide u poglavlje, napomene uz poglavlje.
      const split = splitAnswerNotes(typeof result.output === 'string' ? result.output : '')
      notes = mergeAnswerNotes(notes, split.notes)
      return { result, output: split.body }
    }

    // Tvrda granica opsega (length-budget): iz plana, građe te raspona poglavlja i rada; dio iznad granice (uz toleranciju)
    // dobiva jedan prolaz skracivanja, naplacen pod vlastitim kljucem. Odbijeno skracivanje ostavlja tekst uz upozorenje.
    const lengthSpec = specForManuscript({ manuscript: input.manuscript, profile: engine.profile, overlay: engine.overlay })
    const chapterOrder = chapterSectionsToWrite(input.manuscript)
    const deliveredBefore = deliveredSections(input.results, { runId: input.runId, projectId: input.projectId, beforeOrder: step.order })
      .filter((item) => isChapterSection(input.manuscript, item.sectionId))
    const writtenBefore = deliveredBefore.reduce((sum, item) => sum + proseWords(item.text), 0)
    const laterMin = chapterOrder.slice(chapterOrder.findIndex((item) => item.id === section.id) + 1).reduce((sum, later) => {
      const match = specSectionFor(lengthSpec, later, input.manuscript.sections)
      return sum + (match && !match.outsideTotal ? match.wordMin : 0)
    }, 0)
    const lengthCap = chapterCap({ sectionMin: specSectionFor(lengthSpec, section, input.manuscript.sections)?.wordMin, sectionMax: specSectionFor(lengthSpec, section, input.manuscript.sections)?.wordMax || null, paperMax: lengthSpec.totalWords.max || null, writtenBefore, laterMin })
    const lengthShare = evidenceShare(coverage)
    const lengthFloor = specFloor(specSectionFor(lengthSpec, section, input.manuscript.sections), lengthCap)
    const lengthTrace: LengthTrace[] = []
    const shorten = async (body: string, ceiling: number, partIndex: number): Promise<string> => {
      const trace: LengthTrace = { part: partIndex, ceiling, before: proseWords(body), after: null, shortened: false }
      lengthTrace.push(trace)
      if (!exceedsCeiling(trace.before, ceiling)) return body
      try {
        const shortenPlan = model({ kind: 'improve', sectionId: section.id, selection: body }, { fixFindings: [shortenFinding(trace.before, ceiling)] }, true)
        if (shortenPlan.mode !== 'model') throw new AutopilotContextError('Skracivanje nema zadatak modela.')
        const run = () => call(shortenPlan, autopilotShortenRequestId(input.runId, step, partIndex), PART_MIN_MS)
        let shortened: Awaited<ReturnType<typeof run>>
        try { shortened = await run() } catch (error) {
          if (!(error instanceof AgentBillingReconciliationError) || error instanceof AutopilotStepDeferredError) throw error
          shortened = await run()
        }
        const verdict = acceptShortened(body, shortened.output, { citationStyle: citationStyleOf(input.manuscript, engine) })
        if (!verdict.safe) { trace.warning = verdict.reasons.join('; ').slice(0, 300); return body }
        trace.after = verdict.words
        trace.shortened = true
        return shortened.output
      } catch (error) {
        // Skracivanje je dodatak vec placenom dijelu: samo odgoda cuva pokusaj, sve ostalo je upozorenje uz isporuceni dio.
        if (error instanceof AutopilotStepDeferredError) throw error
        trace.warning = error instanceof AgentStepBlockedError ? clipIssue(error.message) : 'skraćivanje nije dovršeno'
        return body
      }
    }
    const parts = draftParts(input.spec.plan, section)
    // Dio B: pokusaj nakon blokirajuceg nalaza prepisuje samo potpoglavlja s nalazom (rad-orchestrator: ciljani zahvat).
    const revision = parts ? revisionPlan(parts, previousAttemptOf(step, section.id)) : null
    const revisionTrace: NonNullable<AutopilotChecksV1['revision']> | null = revision ? { fromAttempt: revision.fromAttempt, kept: [...revision.kept.keys()], rewritten: [] } : null
    let written: Array<{ part: DraftPart; text: string }> | null = null
    let unwritten: { parts: DraftPart[]; reason: string } | null = null
    let text: string
    let first: Awaited<ReturnType<typeof call>>['result'] | null = null
    /** Dijelovi ovog pokusaja koje je napisao model (naplaceni ili vraceni iz oporavka); preuzeti se ne broje. */
    let paid = 0
    /** Pisanje je stalo zbog greske nakon placenog dijela (isporucuje se ono sto postoji). */
    let stopped = false
    if (parts) {
      written = []
      /** Stvarne riječi dosad napisanih dijelova (naslov i proza): osnova preraspodjele granica. */
      const partWords: number[] = []
      for (const part of parts) {
        const kept = revision?.kept.get(part.index)
        if (kept !== undefined) {
          // Tekst iz spremljenog rezultata prethodnog pokusaja: sadrzaj rada, ne ponovljena naplata.
          written.push({ part, text: kept })
          partWords.push(headingWords(part.heading) + proseWords(kept))
          continue
        }
        const stitched = stitchParts(written)
        const previous = written.length
          ? { title: `${section.title}, ${written[written.length - 1].part.heading}`, text: previousPartTail(stitched) }
          : chapterPlan.context.previousChapter ?? null
        const evidence = chapterPlan.context.evidence ?? []
        const target = revision?.rewrite.get(part.index)
        const ceiling = nextCeiling(partCeilings(parts.map((item) => item.plannedWords), lengthShare, lengthCap, lengthFloor, parts.map((item) => item.minWords ?? MIN_PART_CEILING_WORDS)), partWords, part.index - 1, lengthCap, part.minWords)
        const partPlan = model({ kind: 'chapter_draft', sectionId: section.id, part: part.index }, {
          plan: ceiling > 0 ? budgetedPlan(input.spec.plan, section, new Map([[part.index, ceiling]])) : input.spec.plan, previousChapter: previous, ...(evidence.length ? { evidence } : {}), ...readInRun(input.spec),
          ...(chapterPlan.context.proposed || stitched ? { proposed: { ...chapterPlan.context.proposed, ...(stitched ? { [section.id]: stitched } : {}) } } : {}),
          ...(target ? { revision: { findings: target.findings, previous: target.previous } } : {}),
        }, true)
        if (partPlan.mode !== 'model') throw new AutopilotContextError('Potpoglavlje nema zadatak modela.')
        try {
          const { result, output } = await call(partPlan, autopilotPartRequestId(input.runId, step, part.index), PART_MIN_MS)
          first ??= result
          paid += 1
          if (target) {
            // verify-rewrite cuva brojke, citate i oznake prethodnog teksta; odbijena revizija ostavlja prethodni tekst.
            const verdict = acceptRevision(target, output, { citationStyle: citationStyleOf(input.manuscript, engine) })
            written.push({ part, text: verdict.safe ? output : target.previous })
            revisionTrace?.rewritten.push({ part: part.index, applied: verdict.safe, reasons: verdict.safe ? [] : rewriteReasons(verdict) })
          } else {
            const body = await shorten(output, ceiling, part.index)
            written.push({ part, text: body })
          }
          partWords.push(headingWords(part.heading) + proseWords(written[written.length - 1].text))
        } catch (error) {
          // Prije prvog dijela koji je model napisao u ovom pokusaju greska ide workeru kao i kod jednog poziva (nista
          // nije placeno). Nakon toga novi pokusaj bi ponovno naplatio gotove dijelove: odgoda i nepoznata naplata
          // cuvaju isti pokusaj, kao i kratko nedostupna pravila fakulteta (FacultyRulesUnavailableError, odgoda na
          // isti pokusaj). Svaka druga greska (blokada pravilom, iskljuceno pisanje, provider) zaustavlja pisanje i
          // isporucuje ono sto je napisano, uz popis nenapisanih potpoglavlja u RUCNO PROVJERI.
          // Odgoda je ogranicena (AUTOPILOT_RULES_DEFERRAL_MAX_MS od zadnjeg placenog dijela): nakon nje placeni dijelovi
          // se isporucuju uz popis nenapisanih. Bez placenog dijela u ovom pokusaju (samo preuzeti) greska ide workeru:
          // ponovni pokusaj bez troska, ograniceno s tri pokusaja.
          // Odrezana revizija je placen poziv, a prethodni tekst poglavlja postoji: isporucuje se on, ne blokada bez teksta.
          if (revision && error instanceof TruncatedAnswerError) {
            first ??= error.billed
            paid += 1
          }
          const rulesUnavailable = error instanceof FacultyRulesUnavailableError
          if (rulesUnavailable && paid && lastPaidAt !== null && now() - lastPaidAt < AUTOPILOT_RULES_DEFERRAL_MAX_MS) throw new AutopilotStepDeferredError(false)
          if (!paid || error instanceof AgentBillingReconciliationError) throw error
          stopped = true
          const reason = error instanceof AgentStepBlockedError ? error.message : rulesUnavailable ? RULES_UNAVAILABLE_PARTIAL : 'AI poziv nije uspio'
          if (revision) {
            // Revizija ne gubi postojeci tekst: ostala potpoglavlja zadrzavaju tekst prethodnog pokusaja (preuzeti ili
            // prethodni tekst cilja); nenapisanim ostaje samo ono sto ni prethodni pokusaj nije imao.
            const rest = revisionRemainder(revision, parts, written.length)
            for (const item of rest) if (item.rewrite) revisionTrace?.rewritten.push({ part: item.part.index, applied: false, reasons: [REVISION_NOT_FINISHED] })
            written.push(...rest.map(({ part, text }) => ({ part, text })))
            const missing = rest.filter((item) => !item.text.trim()).map((item) => item.part)
            if (missing.length) unwritten = { parts: missing, reason }
          } else unwritten = { parts: parts.slice(written.length), reason }
          break
        }
      }
      text = stitchParts(written)
    } else {
      const { result, output } = await call(chapterPlan, autopilotBillingRequestId(input.runId, step), PART_MIN_MS)
      first = result
      const wholeChapter = planChapterFor(input.spec.plan, section)
      const planned = wholeChapter && wholeChapter.pages > 0 ? pagesToWords(wholeChapter.pages) : 0
      text = planned > 0 ? await shorten(output, wholeChapterCeiling(planned, lengthShare, lengthCap, lengthFloor), 0) : output
    }

    const citationStyle = citationStyleOf(input.manuscript, engine)
    // Fusnote ranijih poglavlja (spremljene ili napisane u ovom runu) i izvori rada za provjeru bilježaka.
    const footnoteContext = chapterCheckContext({ manuscript: input.manuscript, sectionId: section.id, drafts: Object.fromEntries(deliveredBefore.map((item) => [item.sectionId, item.text])), profile: engine.profile })
    let checked = runChapterChecks({ text, section, plan: input.spec.plan, parts: written, coverage, citationStyle, ...footnoteContext })
    let fix: AutopilotChecksV1['fix'] = null
    // Najvise jedan ciljani mehanicki popravak (pravilo 2: mehanicko), i samo kad nema strukturnog ni autorova nalaza.
    if (text && worstCategory(checked.findings) === 'mehanicko') {
      const findings = fixFindings(checked.findings)
      const unit = fixUnit(checked.findings, written)
      const target = unit.part !== null && written ? written[unit.part - 1] : null
      const before = target ? target.text : text
      const headings = target ? [] : (written ?? []).map((item) => item.part.heading)
      const fixPlan = model({ kind: 'improve', sectionId: section.id, selection: before }, { fixFindings: findings }, true)
      let outcome: { applied: boolean; reasons: string[] }
      try {
        if (fixPlan.mode !== 'model') throw new AutopilotContextError('Popravak nema zadatak modela.')
        const repair = () => call(fixPlan, autopilotFixRequestId(input.runId, step), PART_MIN_MS)
        let repaired: Awaited<ReturnType<typeof repair>>
        try {
          repaired = await repair()
        } catch (error) {
          // Popravak je dodatak vec placenom nacrtu, kao provjera citata. Zapoceto izvodenje popravka bez spremljenog
          // odgovora (pad providera, istek prozora) kanonski ostaje nerijeseno zauvijek; kad bi ta greska isla workeru,
          // korak bi zapeo u rekoncilijaciji i placeni nacrt nikad ne bi bio isporucen. Isti kljuc se pokusava jos
          // jednom (izgubljena potvrda vraca izvorni odgovor bez novog poziva), zatim je to iskren neuspjeh popravka.
          // Odgoda nije nesigurna naplata: popravak nije pokrenut i korak se nastavlja na istom pokusaju.
          if (!(error instanceof AgentBillingReconciliationError) || error instanceof AutopilotStepDeferredError) throw error
          repaired = await repair()
        }
        const { output } = repaired
        const verdict = acceptFix(before, output, { citationStyle, headings })
        if (verdict.safe) {
          if (target && written) {
            target.text = output
            text = stitchParts(written)
          } else text = output
          outcome = { applied: true, reasons: [] }
        } else outcome = { applied: false, reasons: rewriteReasons(verdict) }
      } catch (error) {
        // Samo odgoda cuva pokusaj; sve ostalo (i nerijesena naplata popravka nakon ponovnog citanja) je iskren
        // neuspjeh popravka uz isporuceni nacrt.
        if (error instanceof AutopilotStepDeferredError) throw error
        if (error instanceof AgentBillingReconciliationError) outcome = { applied: false, reasons: ['popravak nije dovršen: njegov ishod nije potvrđen, pa je ostao izvorni nacrt'] }
        else if (error instanceof AgentStepBlockedError && error.code === 'academic_policy_block') outcome = { applied: false, reasons: ['popravak nije pokrenut: pravila fakulteta ne dopuštaju nove AI korake'] }
        else if (error instanceof AgentStepBlockedError) outcome = { applied: false, reasons: [clipIssue(error.message)] }
        else outcome = { applied: false, reasons: ['popravak nije dovršen'] }
      }
      fix = { attempted: true, ...outcome }
      if (outcome.applied) checked = runChapterChecks({ text, section, plan: input.spec.plan, parts: written, coverage, citationStyle, ...footnoteContext })
    }
    if (unwritten) {
      const { parts: missing, reason } = unwritten
      checked = { ...checked, findings: [...checked.findings, ...missing.map((part) => ({
        id: 'potpoglavlje-prekinuto', source: 'dio' as const, level: 'SIGNAL' as const, part: part.index,
        message: `potpoglavlje nije napisano: ${part.heading}`, advice: clipIssue(`${reason} Napiši ga sam ili pokreni pisanje kad bude moguće.`),
      }))], notRun: [...checked.notRun, `pisanje prekinuto prije ${missing.length} od ${parts?.length ?? missing.length} potpoglavlja`] }
    }
    const shortFloor = Math.min(specSectionFor(lengthSpec, section, input.manuscript.sections)?.wordMin ?? 0, lengthCap ?? Number.POSITIVE_INFINITY)
    const short = stopped || unwritten ? [] : shortChapterFindings(proseWords(text), shortFloor, section.title)
    checked = { ...checked, findings: [...checked.findings, ...lengthFindings(lengthTrace, (index) => (index ? written?.[index - 1]?.part.heading : null) ?? section.title), ...short] }
    const autopilotChecks = summarizeChecks({ text, run: checked, coverage, parts: written, fix, length: lengthTrace, ...(revisionTrace ? { revision: revisionTrace } : {}) })
    return { first: first as NonNullable<typeof first>, text, usage, started, interrupted: stopped || Boolean(unwritten), autopilotChecks, notes }
  }

  /** Cijeli rad u prvom koraku pisanja (lib/agents/whole-paper): odsječci s vlastitim ključevima, isti pokušaj do kraja. */
  const writeWholePaper = async (step: AgentStepRecord, chapterIds: string[], scope: { sectionId?: string; baseRevision?: string }): Promise<Omit<AgentResultV1, 'agent'>> => {
    const writer = input.wholePaper
    const { startedAt } = input.spec
    if (!writer || !startedAt || !step.sectionId) throw new AgentStepBlockedError('provider_capability_unavailable', 'AI model za pisanje cijelog rada nije konfiguriran.')
    const { enabled, ...model } = writer
    const engine = await input.loadEngineProfile(input.manuscript)
    const policy = policyReader()
    const opened = now()
    const remainingMs = () => stepBudgetMs(step, now()) ?? opened + AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - now()
    let started = false
    const { paper, usage } = await runWholePaper({
      db: input.billing.db, execution: executionFor(step), userId: input.userId, projectId: input.projectId, runId: input.runId, attempt: step.attempt,
      requestId: (chunk) => autopilotWholePaperRequestId(input.runId, step, chunk),
      brief: wholePaperBrief({ manuscript: input.manuscript, plan: input.spec.plan, evidence: input.spec.evidence, chapterIds, startedAt, ...engine }),
      writer: model, maxCostUsd: WHOLE_PAPER_MAX_COST_USD[input.manuscript.workType], now, remainingMs,
      authorize: async (last) => {
        if (!serverWritingEnabled() || !enabled()) throw serverWritingOff()
        // Svaki novi odsječak čita pravila iznova; lease traje više minuta.
        const evaluation = await policyReader()()
        if (evaluation.state === 'blocked') throw new AcademicPolicyBlockedError(policyBlockFact(evaluation))
        if (evaluation.state !== 'allowed') {
          if (last === null) throw new FacultyRulesUnavailableError()
          if (now() - Date.parse(last) < WHOLE_PAPER_RULES_DEFERRAL_MAX_MS) throw new AutopilotStepDeferredError(false)
          throw new AgentStepBlockedError('provider_capability_unavailable', RULES_UNAVAILABLE_PARTIAL)
        }
        if (remainingMs() < WHOLE_PAPER_TURN_MIN_MS) throw new AutopilotStepDeferredError()
        started = true
      },
      defer: () => new AutopilotStepDeferredError(false),
    })
    const text = paperChapter(paper, step.sectionId)
    const notice = !started && (await policy()).state === 'blocked' ? { policyNotice: { kind: 'produced_before_policy_block' as const, message: PRODUCED_BEFORE_POLICY_BLOCK } } : {}
    // Prekinut rad smije ostati bez prvog poglavlja; ostala su i dalje u `wholePaper`.
    return { output: text || CHAPTER_NOT_WRITTEN, citations: [], provider: text ? paper.provider : AUTOPILOT_PROVIDER, usage, billingState: 'settled', ...scope, ...notice, wholePaper: paper }
  }

  const execute = async (step: AgentStepRecord): Promise<Omit<AgentResultV1, 'agent'>> => {
    const plan = planAutopilotStep(step, { manuscript: input.manuscript, spec: input.spec, results: input.results, runId: input.runId })
    const section = step.sectionId ? input.manuscript.sections.find((item) => item.id === step.sectionId) : undefined
    const scope = section ? { sectionId: section.id, baseRevision: section.updatedAt } : {}
    if (plan.mode === 'deterministic') {
      // Korak bez modela nema sto oporaviti; iskljucen prekidac zaustavlja run kao i prije.
      if (!serverWritingEnabled()) throw serverWritingOff()
      const result = { output: plan.output, citations: [], provider: plan.provider ?? AUTOPILOT_PROVIDER, usage: { inputTokens: 0, outputTokens: 0 }, ...scope }
      unbilled.add(result)
      return result
    }
    if (plan.mode === 'whole_paper') return writeWholePaper(step, plan.chapterIds, scope)
    const provider = input.providerForRole(plan.role)
    if (!provider) throw new AgentStepBlockedError('provider_capability_unavailable', 'AI model za ovaj korak nije konfiguriran.')
    const engine = await input.loadEngineProfile(input.manuscript)
    if (input.spec.pipelineVersion === AUTOPILOT_PIPELINE_VERSION && plan.task.kind === 'chapter_draft' && section) {
      const policy = policyReader()
      const drafted = await draftCheckedChapter(step, section, plan, provider, engine)
      const notice = (!drafted.started || drafted.interrupted) && (await policyReader()()).state === 'blocked'
        ? { policyNotice: { kind: 'produced_before_policy_block' as const, message: PRODUCED_BEFORE_POLICY_BLOCK } }
        : {}
      const base = { ...drafted.first, output: drafted.text, citations: [], ...scope, usage: drafted.usage ?? drafted.first.usage, autopilotChecks: drafted.autopilotChecks, ...notice, ...(drafted.notes.length ? { answerNotes: drafted.notes } : {}) }
      // AI provjera citata ide nad konacnim tekstom, samo kad je poglavlje isporuceno i ne ceka ponovno pisanje.
      if (drafted.text && !worstCategory(drafted.autopilotChecks.hard)) {
        const checked = await checkCitations(step, section.id, drafted.text, engine, policy)
        const delivered = { ...base, usage: addUsage(base.usage, checked.usage), citationCheck: checked.check }
        if (checked.check.status !== 'done') return delivered
        const { repair, usage } = await repairChapterSources(step, section.id, drafted.text, checked.check.output, engine, policy)
        return {
          ...delivered, ...(usage ? { usage: addUsage(delivered.usage, usage) } : {}),
          ...(repair ? { output: repair.text, citationCheck: { status: 'done' as const, output: repair.checkOutput }, sourceRepair: repair.log } : {}),
        }
      }
      return base
    }
    const messages = buildAutopilotMessages(input.manuscript, plan, engine)
    const maxOutputTokens = autopilotOutputTokens(input.manuscript, plan, engine, provider.model || provider.id, envelopeChars(messages))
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
    // Tekst rada (poglavlje bez RP7, sazetak, summary) bez popisa napomena nakon teksta; napomene idu uz rezultat.
    const writes = plan.task.kind === 'chapter_draft' || plan.task.kind === 'summary' || plan.task.kind === 'summary_en'
    const split = splitAnswerNotes(typeof result.output === 'string' ? result.output : '')
    const output = writes ? split.body : typeof result.output === 'string' ? result.output.trim() : ''
    const answerNotes = writes && split.notes.length ? { answerNotes: split.notes } : {}
    // Oporavljen odgovor nastao je uz `allowed`. Ako pravilo sada blokira, tekst se ne odbacuje (vec
    // je placen) nego isporucuje s oznakom; sljedeci korak koji zove model blokira se kao i inace.
    const notice = !started && (await policy()).state === 'blocked'
      ? { policyNotice: { kind: 'produced_before_policy_block' as const, message: PRODUCED_BEFORE_POLICY_BLOCK } }
      : {}
    if (plan.task.kind === 'chapter_draft' && output && step.sectionId) {
      const checked = await checkCitations(step, step.sectionId, output, engine, policy)
      return { ...result, output, citations: [], ...scope, usage: addUsage(result.usage, checked.usage), citationCheck: checked.check, ...notice, ...answerNotes }
    }
    // Izjava o AI-ju: studentovi izvori zadrzani unatoc probiru relevantnosti i njegovo obrazlozenje, deterministicki iza
    // teksta modela (isto kao /api/chat; lib/server/sources/verdict-token.ts).
    const statementTail = plan.task.kind === 'ai_statement' && output ? overrideStatement(frozenOverrides(input.manuscript, { userId: input.userId, projectId: input.projectId })) : ''
    return { ...result, output: output + statementTail, citations: [], ...scope, ...notice, ...answerNotes }
  }

  const allowUnbilledVerified = (_step: AgentStepRecord, result: Omit<AgentResultV1, 'agent'>) => unbilled.has(result)

  return { execute, allowUnbilledVerified }
}

/**
 * Provjera koraka autopilota (gate_mapping.py nad rezultatom provjera). Razdvaja ISPORUCENO od PROVJERENO:
 * status `verified` znaci da je korak isporucio citljiv tekst bez blokirajuceg nalaza, a je li tekst prosao sve
 * sadrzajne provjere nosi `autopilotChecks.verified` uz poglavlje (student ga i dalje cita, prihvaca ili odbacuje).
 * - nalaz koji samo autor moze rijesiti            -> blocked (run staje s pitanjima, bez ponavljanja);
 * - blokirajuci nalaz (mehanicki ili strukturni)  -> needs_revision; worker treci pokusaj zakljucuje kao blocked
 *                                                    (deadlock guard: MAX_POSJETA_PO_FAZI = 3);
 * - inace                                         -> verified (isporuceno), signali idu u RUCNO PROVJERI.
 */
export function verifyAutopilotResult(result: AgentResultV1, context: { step: Pick<AgentStepRecord, 'agent'> & Partial<Pick<AgentStepRecord, 'attempt'>> }): VerificationResultV1 {
  const output = typeof result.output === 'string' ? result.output.trim() : ''
  if (!output) return { status: 'needs_revision', issues: [{ code: 'invalid_output', message: 'Korak nije vratio tekst. Pokušat ću ponovno.' }], evidence: [] }
  const checks = context.step.agent === 'writing' ? result.autopilotChecks : undefined
  if (checks) {
    const worst = worstCategory(checks.hard)
    if (worst === 'treba_autora') {
      return { status: 'blocked', issues: (checks.questions.length ? checks.questions : ['Poglavlje čeka tvoju odluku.']).slice(0, 5).map((message) => ({ code: 'gate_finding' as const, message: clipIssue(`Treba autora: ${message}`) })), evidence: [] }
    }
    if (worst) {
      const attempt = context.step.attempt ?? 1
      const tail = attempt >= 3 ? 'Ovo je bio treći pokušaj; pisanje ovog poglavlja staje, a zadnji nacrt s nalazima čeka tvoju odluku.' : `Pišem poglavlje ponovno (pokušaj ${attempt + 1} od 3).`
      return {
        status: 'needs_revision',
        issues: checks.hard.slice(0, 5).map((finding) => ({ code: 'gate_finding' as const, message: clipIssue(`${finding.category === 'strukturno' ? 'Rad ne prati plan' : 'Blokirajući nalaz'}: ${finding.message}. ${tail}`) })),
        evidence: [],
      }
    }
  }
  if (context.step.agent === 'review' && !parseAuditResponse(output).ok) {
    return { status: 'needs_revision', issues: [{ code: 'invalid_output', message: 'Završni pregled nije stigao u čitljivom obliku. Pokušat ću ponovno.' }], evidence: [] }
  }
  return { status: 'verified', issues: [], evidence: [] }
}
