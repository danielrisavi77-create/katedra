import { randomBytes } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { screenedSource, TEST_SCREENING_ENV } from '../server/sources/__fixtures__/signed-screen'
import { createManuscript, createSection, plainTextDocument } from '../manuscript/model'
import { parseAuditResponse, type AutopilotPlan } from '../manuscript/autopilot'
import { getModelSpec } from '../server/ai/model-registry'
import type { ManuscriptV1 } from '../manuscript/types'
import { KATEDRA_SYSTEM_BOUNDARY } from '../server/writing-engine/system-boundary'
import { MENTOR_ACK_STATEMENT_VERSION } from '../academic-suite/process-facts'
import { chargeUnitsForUsage } from '../ai/cost-policy'
import { parseCitationCheckResponse } from '../manuscript/citation-check'
import { citationCheckParts } from '../manuscript/citation-chunks'
import { TASK_INPUT_CAP } from '../server/writing-engine/budget'
import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../manuscript/server-autopilot'
import { approvalFingerprint, approvePlan, evaluatePlanGate } from '../academic/plan-gate'
import { isAutopilotChecks, REVISION_NOT_FINISHED, summarizeChecks } from './autopilot-checks'
import {
  AUTOPILOT_OUTPUT_CAPS, AUTOPILOT_PIPELINE_VERSION, AUTOPILOT_PROVIDER, AUTOPILOT_RULES_DEFERRAL_MAX_MS, AUTOPILOT_STEP_LEASE_MS, AutopilotStepDeferredError, autopilotBillingRequestId,
  autopilotCitationRequestId, autopilotCitationReviewRequestId, autopilotFixRequestId, autopilotOutputTokens, autopilotPartRequestId, autopilotShortenRequestId, autopilotSourceRepairRequestId,
  CITATION_CHECK_MAX_MS, CITATION_CHECK_MIN_MS, CITATION_CHECK_RESERVE_MS, citationCheckBudgetMs, createAutopilotExecutor, PART_MAX_MS, planAutopilotStep,
  prepareAutopilotSpec, PRODUCED_BEFORE_POLICY_BLOCK, readAutopilotSpec, stepBudgetMs, verifyAutopilotResult, type AutopilotExecutorInput, type AutopilotRunSpecV1,
} from './autopilot-run'
import { isSourceRepairLog } from '../manuscript/source-repair/record'
import { REPAIR_LIMITS } from '../manuscript/source-repair/types'
import { SOURCE_REPAIR_TASK_LINE } from '../server/writing-engine/source-repair'
import { executeBilledAgentProvider } from './billed-provider-execution'
import type { AgentInput, AgentProvider } from './contracts'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import type { AgentGenerationPolicy, AgentGenerationPolicyEvaluation } from './policy-gate'
import { validateAgentRunContext } from './run-context'
import type { AgentStepRecord } from './run-state'
import type { AgentStepResultPayloadV1 } from './run-result-storage'
import { processClaimedAgentStep } from './worker'
import { CITATION_REVIEW_TASK_LINE } from '../server/writing-engine/citation-review-prompt'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const RUN = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-12-11T10:00:00.000Z'

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: PROJECT, workType: 's', now: NOW })
  const sections = [
    createSection({ title: 'Sažetak', kind: 'frontmatter', order: 0, now: NOW }),
    { ...createSection({ title: '1. Uvod', kind: 'chapter', order: 1, now: NOW }), id: 'sec-uvod', targetWords: 600 },
    { ...createSection({ title: '2. Analiza', kind: 'chapter', order: 2, now: NOW }), id: 'sec-analiza', targetWords: 1500 },
    { ...createSection({ title: '3. Zaključak', kind: 'conclusion', order: 3, now: NOW }), id: 'sec-zakljucak', targetWords: 600 },
    createSection({ title: 'Literatura', kind: 'references', order: 4, now: NOW }),
  ]
  sections[0] = { ...sections[0], id: 'sec-sazetak' }
  return { ...base, title: 'Socijalna Europa u stavovima građana', sections, activeSectionId: 'sec-uvod' }
}

const PLAN: AutopilotPlan = {
  thesis: 'Građani podržavaju socijalnu Europu uvjetno.',
  question: 'Kako građani gledaju na socijalnu Europu?',
  perspectives: [],
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst i pitanje.', visuals: [], sectionId: 'sec-uvod' },
    { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 5, content: 'Analiza stavova.', visuals: [], sectionId: 'sec-analiza' },
    { title: 'Zaključak', role: 'zakljucak', kind: 'conclusion', pages: 2, content: 'Odgovor na pitanje.', visuals: [], sectionId: 'sec-zakljucak' },
  ],
  visuals: [],
  origin: 'ai',
}

/**
 * Testovi ispod opisuju tijek runova pokrenutih prije RP7 (bez pipelineVersion): jedan poziv po poglavlju, isti
 * kljucevi i isti oporavak. Takvi runovi zavrsavaju starim tijekom; tijek RP7 ima vlastite testove na kraju datoteke.
 */
const LEGACY = { legacyPipeline: true } as const

function spec(m = manuscript()): AutopilotRunSpecV1 {
  const prepared = prepareAutopilotSpec(PLAN, m, LEGACY)
  if (prepared.ok === false) throw new Error(prepared.error)
  return prepared.spec
}

function step(overrides: Partial<AgentStepRecord> & Pick<AgentStepRecord, 'agent' | 'order'>): AgentStepRecord {
  return {
    id: `step-${overrides.agent}-${overrides.sectionId ?? overrides.order}`,
    verifier: `${overrides.agent}_verifier` as AgentStepRecord['verifier'],
    attempt: 1,
    status: 'running',
    executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt },
    ...overrides,
  }
}

function delivered(sectionId: string, order: number, output: string): AgentStepResultPayloadV1 {
  return {
    schemaVersion: 1, kind: 'agent-step-result', materialId: `agent-result:step-${sectionId}:1`, projectId: PROJECT, runId: RUN,
    stepId: `step-writing-${sectionId}`, agent: 'writing', verifier: 'writing_verifier', stepOrder: order, sectionId, attempt: 1,
    output, citations: [], verification: { status: 'verified', issues: [], evidence: [] }, provider: 'anthropic',
    usage: { inputTokens: 10, outputTokens: 20 }, createdAt: NOW, expiresAt: '2099-01-01T00:00:00.000Z',
  }
}

function fakeProvider(id = 'anthropic', output = 'Tekst poglavlja iz modela.') {
  const inputs: AgentInput[] = []
  const run = vi.fn(async function* (input: AgentInput) {
    inputs.push(input)
    yield { type: 'completed' as const, value: { output, usage: { inputTokens: 120, outputTokens: 340 } } }
  })
  const provider: AgentProvider = { id, model: `${id}-model`, capabilities: ['text'], run }
  return { provider, run, inputs }
}

function executor(overrides: Partial<AutopilotExecutorInput> & { db: AutopilotExecutorInput['billing']['db'] }) {
  const m = overrides.manuscript ?? manuscript()
  const writer = fakeProvider('anthropic')
  const reviewer = fakeProvider('openai-final_review', '<!-- PREGLED:JSON -->{"findings":[],"summary":"U redu."}<!-- /PREGLED:JSON -->')
  const checker = fakeProvider('anthropic-checks', CHECK_OUTPUT)
  const policy = vi.fn(async (): Promise<AgentGenerationPolicy | AgentGenerationPolicyEvaluation> => 'allowed')
  const built = createAutopilotExecutor({
    projectId: PROJECT, runId: RUN, userId: 'user-1', contextRevision: executionContextFixture.contextRevision,
    manuscript: m, spec: spec(m), results: [],
    providerForRole: (role) => role === 'final_review' ? reviewer.provider : role === 'checks' ? checker.provider : writer.provider,
    loadEngineProfile: async () => ({ profile: null, overlay: null }),
    loadGenerationPolicy: policy,
    billing: { db: overrides.db },
    // Korak je claiman prije 20 s: ostatak leasea dovoljan je za nacrt i provjeru citata.
    now: () => CLAIMED_AT + 20_000,
    ...overrides,
  })
  return { ...built, writer, reviewer, checker, policy }
}

const CLAIMED_AT = Date.parse(executionContextFixture.stepClaimedAt)

/** Nista nije pokrenuto ni rezervirano ni naplaceno (claim bez pokretanja nema troska). */
function expectNothingStarted(fixture: ReturnType<typeof executionRecoveryFixture>) {
  const names = fixture.rpc.mock.calls.map(([name]) => name)
  expect(names.filter((name) => name !== 'claim_agent_provider_execution')).toEqual([])
  expect(fixture.debitCount()).toBe(0)
}

const CHECK_OUTPUT = '<!-- CITATI:JSON -->{"findings":[{"quote":"Tekst poglavlja iz modela.","problem":"izvor_ne_podupire","note":"Izvor ne nosi tvrdnju.","severity":"vazno"}]}<!-- /CITATI:JSON -->'

describe('autopilot spec', () => {
  it('derives the sections to write on the server, chapters first and the summary last', () => {
    const s = spec()
    expect(s.sectionIds).toEqual(['sec-uvod', 'sec-analiza', 'sec-zakljucak', 'sec-sazetak'])
    expect(s.planRevision).toMatch(/^[a-f0-9]{64}$/)
  })

  it('survives the run-context store and load round trip unchanged', () => {
    const m = manuscript()
    const stored = JSON.parse(JSON.stringify({ manuscript: m, autopilot: spec(m) })) as { manuscript: unknown; autopilot: unknown }
    const loaded = validateAgentRunContext(stored, PROJECT)
    if (loaded.ok === false) throw new Error(loaded.error)
    expect(readAutopilotSpec(stored.autopilot, loaded.manuscript)).toEqual(spec(m))
  })

  it('treats a context without a spec as an ordinary agent run', () => {
    expect(readAutopilotSpec(undefined, manuscript())).toBeNull()
  })

  it('rejects a tampered plan or a changed manuscript instead of writing from it (negative controls)', () => {
    const m = manuscript()
    const s = spec(m)
    expect(() => readAutopilotSpec({ ...s, plan: { ...s.plan, thesis: 'Druga teza.' } }, m)).toThrow(/promijenili/)
    expect(() => readAutopilotSpec(s, { ...m, title: 'Drugi naslov' })).toThrow(/promijenili/)
    expect(() => readAutopilotSpec({ ...s, sectionIds: ['sec-uvod'] }, m)).toThrow(/Sekcije/)
    expect(() => readAutopilotSpec({ ...s, schemaVersion: 2 }, m)).toThrow(/verzije/)
  })

  it('refuses to start when nothing is left to write', () => {
    const m = manuscript()
    const written = { ...m, sections: m.sections.map((section) => ({ ...section, content: plainTextDocument('Već napisano.') })) }
    const prepared = prepareAutopilotSpec(PLAN, written, LEGACY)
    expect(prepared.ok).toBe(false)
  })
})

describe('autopilot step plan', () => {
  it('maps the fixed Lekta step layout to writing-engine tasks', () => {
    const m = manuscript()
    const s = spec(m)
    const plan = (agent: AgentStepRecord['agent'], order: number, sectionId?: string, results: AgentStepResultPayloadV1[] = []) =>
      planAutopilotStep({ agent, order, sectionId }, { manuscript: m, spec: s, results, runId: RUN })
    expect(plan('intake', 1).mode).toBe('deterministic')
    expect(plan('planning', 4)).toMatchObject({ mode: 'deterministic', output: expect.stringContaining('"thesis":"Građani podržavaju socijalnu Europu uvjetno."') })
    expect(plan('writing', 5, 'sec-uvod')).toMatchObject({ mode: 'model', role: 'writing', generation: true, task: { kind: 'chapter_draft', sectionId: 'sec-uvod' }, context: { previousChapter: null }, maxOutputTokens: AUTOPILOT_OUTPUT_CAPS.chapter_draft })
    const second = plan('writing', 6, 'sec-analiza', [delivered('sec-uvod', 5, 'Uvodni tekst.')])
    expect(second).toMatchObject({ mode: 'model', context: { previousChapter: { title: '1. Uvod', text: 'Uvodni tekst.' } } })
    expect(plan('writing', 8, 'sec-sazetak')).toMatchObject({ mode: 'deterministic', output: 'Nema poglavlja iz kojih bi se pisao sažetak.' })
    expect(plan('writing', 8, 'sec-sazetak', [delivered('sec-uvod', 5, 'Uvod.')])).toMatchObject({ mode: 'model', task: { kind: 'summary' }, context: { proposed: { 'sec-uvod': 'Uvod.' } } })
    expect(plan('review', 10, undefined, [delivered('sec-uvod', 5, 'Uvod.')])).toMatchObject({ mode: 'model', role: 'final_review', generation: false, task: { kind: 'final_review' } })
    expect(plan('export', 11, undefined, [delivered('sec-uvod', 5, 'Uvod.')])).toMatchObject({ mode: 'model', task: { kind: 'ai_statement' }, context: { draftedChapters: 1, totalChapters: 3 } })
  })

  it('ignores results from later steps, other runs and unverified attempts', () => {
    const m = manuscript()
    const later = delivered('sec-zakljucak', 9, 'Kasnije.')
    const otherRun = { ...delivered('sec-uvod', 5, 'Drugi run.'), runId: 'other' }
    const rejected = { ...delivered('sec-uvod', 5, 'Odbijeno.'), verification: { status: 'needs_revision' as const, issues: [], evidence: [] } }
    const result = planAutopilotStep({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }, { manuscript: m, spec: spec(m), results: [later, otherRun, rejected], runId: RUN })
    expect(result).toMatchObject({ mode: 'model', context: { previousChapter: null } })
  })
})

describe('autopilot executor', () => {
  it('sends writing-engine messages with the product boundary, plain text output and the step output cap', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db })
    const result = await built.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(result).toMatchObject({ output: 'Tekst poglavlja iz modela.', provider: 'anthropic', sectionId: 'sec-uvod', billingState: 'settled' })
    const payload = built.writer.inputs[0].payload as { system: string; messages: Array<{ role: string; content: string }>; maxTokens: number }
    expect(payload.system).toBe(KATEDRA_SYSTEM_BOUNDARY)
    expect(payload.system).not.toContain('JSON')
    expect(payload.maxTokens).toBe(AUTOPILOT_OUTPUT_CAPS.chapter_draft)
    expect(payload.messages[0].content).toContain('Uvod')
    // Nacrt i provjera citata: dva naplacena izvodenja istog koraka, svako sa svojim kljucem.
    expect(fixture.debitCount()).toBe(2)
  })

  it('never calls a provider or bills for deterministic steps', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db })
    const result = await built.execute(step({ agent: 'structure', order: 3 }))
    expect(result).toMatchObject({ provider: AUTOPILOT_PROVIDER, usage: { inputTokens: 0, outputTokens: 0 } })
    expect(built.writer.run).not.toHaveBeenCalled()
    expect(fixture.rpc).not.toHaveBeenCalled()
    expect(built.allowUnbilledVerified(step({ agent: 'structure', order: 3 }), result)).toBe(true)
    // Negativna kontrola: isti oblik rezultata koji nije proizveo ovaj izvrsitelj ne prolazi.
    expect(built.allowUnbilledVerified(step({ agent: 'structure', order: 3 }), { ...result })).toBe(false)
  })

  it('replays the original response after a crash instead of writing and charging again', async () => {
    const fixture = executionRecoveryFixture()
    const first = executor({ db: fixture.db })
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(writingStep)).rejects.toThrow()
    expect(first.writer.run).toHaveBeenCalledTimes(1)

    // Novi poziv workera nakon isteka leasea: isti korak i pokusaj, novi proces.
    const resumed = executor({ db: fixture.db })
    const result = await resumed.execute(writingStep)
    expect(resumed.writer.run).not.toHaveBeenCalled()
    expect(result.output).toBe('Tekst poglavlja iz modela.')
    expect(fixture.debitCount()).toBe(2)
  })

  it('settles a completed step once even when the worker runs it twice', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    const first = executor({ db: fixture.db })
    const second = executor({ db: fixture.db })
    const a = await first.execute(writingStep)
    const b = await second.execute(writingStep)
    expect(a.output).toBe(b.output)
    expect(first.writer.run).toHaveBeenCalledTimes(1)
    expect(second.writer.run).not.toHaveBeenCalled()
    expect(second.checker.run).not.toHaveBeenCalled()
    expect(b.citationCheck).toEqual(a.citationCheck)
    expect(fixture.debitCount()).toBe(2)
    expect(autopilotBillingRequestId(RUN, writingStep)).toBe(`${RUN}:${writingStep.id}:1`)
  })

  it('stops a writing step when the faculty rule blocks generation, without a provider call or charge', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'blocked' })
    await expect(built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))).rejects.toMatchObject({ code: 'academic_policy_block' })
    expect(built.writer.run).not.toHaveBeenCalled()
    // Jedini poziv je kanonski claim kljuca (trazi postojeci odgovor); nista nije pokrenuto ni naplaceno.
    expectNothingStarted(fixture)
  })

  it('stops review and statement steps under a block too, so their prompt never depends on the live rule', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'blocked', results: [delivered('sec-uvod', 5, 'Uvodni tekst.')] })
    await expect(built.execute(step({ agent: 'review', order: 10 }))).rejects.toMatchObject({ code: 'academic_policy_block' })
    await expect(built.execute(step({ agent: 'export', order: 11 }))).rejects.toMatchObject({ code: 'academic_policy_block' })
    expect(built.reviewer.run).not.toHaveBeenCalled()
    expectNothingStarted(fixture)
  })

  it('replays a review step after a crash although the rule state changed in between (same input, no conflict)', async () => {
    const fixture = executionRecoveryFixture()
    const reviewStep = step({ agent: 'review', order: 10 })
    const results = [delivered('sec-uvod', 5, 'Uvodni tekst.')]
    const first = executor({ db: fixture.db, results })
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(reviewStep)).rejects.toThrow()
    // Mentor je potvrdu povukao i ponovno dao (nova evaluacija, isto stanje): ulaz mora ostati isti.
    const resumed = executor({ db: fixture.db, results, loadGenerationPolicy: async () => ({ state: 'allowed', decision: { effective: 'allowed', mentorUnlockable: true, mentorUnlocked: true } }) })
    const result = await resumed.execute(reviewStep)
    expect(resumed.reviewer.run).not.toHaveBeenCalled()
    expect(result.output).toContain('PREGLED:JSON')
    expect((first.reviewer.inputs[0].payload as { system: string }).system).toBe(KATEDRA_SYSTEM_BOUNDARY)
    expect(fixture.debitCount()).toBe(1)
  })

  it('treats an unreadable policy as a temporary stop, never as permission', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'unavailable', results: [delivered('sec-uvod', 5, 'Uvodni tekst.')] })
    await expect(built.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))).rejects.toMatchObject({ retryable: true })
    // Pregled ne ide s drugacijim uputama (zastita u promptu) nego ceka: ulaz koraka ostaje isti za oporavak.
    await expect(built.execute(step({ agent: 'review', order: 10 }))).rejects.toMatchObject({ retryable: true })
    expect(built.writer.run).not.toHaveBeenCalled()
    expect(built.reviewer.run).not.toHaveBeenCalled()
    expectNothingStarted(fixture)
  })

  it('carries the blocking rule and statement version so the studio can offer the mentor confirmation', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => ({
      state: 'blocked',
      resolved: { capability: 'generate_large_sections', stance: 'banned', effective: 'blocked', sourceFactId: 'fpzg-ai-2026' },
      decision: { effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false },
    }) })
    await expect(built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))).rejects.toMatchObject({
      code: 'academic_policy_block',
      policy: { capability: 'generate_large_sections', stance: 'banned', sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true, statementVersion: MENTOR_ACK_STATEMENT_VERSION },
    })
    // Bez id-a pravila potvrda ne bi bila prihvacena: cinjenica postoji, ali se ne nudi otkljucavanje.
    const anonymous = executor({ db: fixture.db, loadGenerationPolicy: async () => ({
      state: 'blocked',
      resolved: { capability: 'generate_large_sections', stance: 'banned', effective: 'blocked' },
      decision: { effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false },
    }) })
    await expect(anonymous.execute(step({ agent: 'writing', order: 7, sectionId: 'sec-zakljucak' }))).rejects.toMatchObject({ policy: { sourceFactId: null, mentorUnlockable: false } })
    expectNothingStarted(fixture)
  })
})

describe('autopilot citation check per chapter', () => {
  it('checks each delivered chapter with the checks model as a second billed operation and stores it with the chapter', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db })
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    const result = await built.execute(writingStep)
    expect(result.citationCheck).toEqual({ status: 'done', output: CHECK_OUTPUT })
    expect(built.checker.run).toHaveBeenCalledTimes(1)
    const payload = built.checker.inputs[0].payload as { system: string; messages: Array<{ content: string }>; maxTokens: number }
    expect(payload.system).toBe(KATEDRA_SYSTEM_BOUNDARY)
    // Lažni model nije u registru, pa granica ostaje zadana (8.192); razmišljanje uz poznati model provjerava test niže.
    expect(payload).toMatchObject({ maxTokens: AUTOPILOT_OUTPUT_CAPS.citation_check, effort: 'low' })
    expect(payload.messages.map((message) => message.content).join('\n')).toContain('Tekst poglavlja iz modela.')
    // Usage koraka zbraja oba poziva; naplata ide po vlastitom kljucu provjere.
    expect(result.usage).toEqual({ inputTokens: 240, outputTokens: 680 })
    const claims = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string; operation: string } }).p_identity)
    expect(claims.map((identity) => identity.requestId)).toEqual([autopilotBillingRequestId(RUN, writingStep), autopilotCitationRequestId(RUN, writingStep)])
    expect(claims.every((identity) => identity.operation === 'provider')).toBe(true)
    expect(autopilotCitationRequestId(RUN, writingStep)).toBe(`${RUN}:${writingStep.id}:1:citati`)
    expect(fixture.debitCount()).toBe(2)
  })

  it('tvrdnja bez izvora ide na drugi pogled pod vlastitim ključem: zaključak nestaje, a neuspio pregled ostavlja nalaz', async () => {
    const unsourced = CHECK_OUTPUT.replace('izvor_ne_podupire', 'bez_izvora')
    const run = async (review: () => string) => {
      const fixture = executionRecoveryFixture()
      const inputs: string[] = []
      const checker: AgentProvider = { id: 'anthropic-checks', model: 'anthropic-checks-model', capabilities: ['text'], run: async function* (input) {
        const prompt = (input.payload as { messages: Array<{ content: string }> }).messages.map((message) => message.content).join('\n')
        inputs.push(prompt)
        yield { type: 'completed' as const, value: { output: prompt.includes(CITATION_REVIEW_TASK_LINE) ? review() : unsourced, usage: { inputTokens: 1, outputTokens: 1 } } }
      } }
      const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
      const result = await executor({ db: fixture.db, providerForRole: (role) => role === 'checks' ? checker : fakeProvider('anthropic').provider }).execute(writingStep)
      const ids = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)
      expect(ids).toContain(autopilotCitationReviewRequestId(RUN, writingStep, 1))
      expect(inputs[1]).toContain('1. REČENICA: Tekst poglavlja iz modela.')
      return result.citationCheck
    }
    expect(await run(() => '{"ocjene":[{"n":1,"razlog":"zaključak","izvor":"nije_potreban"}]}')).toEqual({ status: 'done', output: '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->' })
    expect(await run(() => { throw new Error('pružatelj ne radi') })).toEqual({ status: 'done', output: unsourced })
  })

  it('does not check summaries, review or statement steps', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, results: [delivered('sec-uvod', 5, 'Uvod.')] })
    const summary = await built.execute(step({ agent: 'writing', order: 8, sectionId: 'sec-sazetak' }))
    expect(summary.citationCheck).toBeUndefined()
    expect(built.checker.run).not.toHaveBeenCalled()
  })

  it('records a missing checks model as a visible failure without failing or re-charging the chapter', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, providerForRole: (role) => role === 'checks' ? undefined : fakeProvider('anthropic').provider })
    const result = await built.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(result.output).toBe('Tekst poglavlja iz modela.')
    expect(result.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining('lokalne provjere') })
    expect(fixture.debitCount()).toBe(1)
  })

  it('replays the original check under the same key when only its settlement acknowledgement was lost', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    const first = executor({ db: fixture.db })
    // Prvo settle (nacrt) prolazi, drugo (provjera) gubi potvrdu.
    let settles = 0
    const rpc = fixture.rpc.getMockImplementation()!
    fixture.rpc.mockImplementation(async (name: string, params: Record<string, unknown>) => {
      if (name === 'settle_agent_provider_execution' && ++settles === 2) fixture.faults.add('settle_agent_provider_execution:after')
      return rpc(name, params)
    })
    const result = await first.execute(writingStep)
    expect(first.checker.run).toHaveBeenCalledTimes(1)
    expect(result.citationCheck).toEqual({ status: 'done', output: CHECK_OUTPUT })
    expect(fixture.debitCount()).toBe(2)
    // Kasniji oporavak koraka vraca oba izvorna odgovora bez novog poziva i naplate.
    fixture.rpc.mockImplementation(rpc)
    const resumed = executor({ db: fixture.db })
    const replayed = await resumed.execute(writingStep)
    expect(resumed.writer.run).not.toHaveBeenCalled()
    expect(resumed.checker.run).not.toHaveBeenCalled()
    expect(replayed.citationCheck).toEqual(result.citationCheck)
    expect(fixture.debitCount()).toBe(2)
  })

})

describe('autopilot continuation without rewriting delivered sections', () => {
  it('skips sections the previous run delivered and freezes that choice in the run context', () => {
    const m = manuscript()
    const prepared = prepareAutopilotSpec(PLAN, m, { ...LEGACY, excludeSectionIds: ['sec-uvod', 'unknown-section'] })
    if (prepared.ok === false) throw new Error(prepared.error)
    expect(prepared.spec.sectionIds).toEqual(['sec-analiza', 'sec-zakljucak', 'sec-sazetak'])
    expect(prepared.spec.excludeSectionIds).toEqual(['sec-uvod'])
    const stored = JSON.parse(JSON.stringify(prepared.spec)) as AutopilotRunSpecV1
    expect(readAutopilotSpec(stored, m)).toEqual(prepared.spec)
    // Negativne kontrole: izmijenjen popis preskocenih sekcija ili spec bez njega ne prolazi.
    expect(() => readAutopilotSpec({ ...stored, excludeSectionIds: [] }, m)).toThrow(/Sekcije/)
    expect(() => readAutopilotSpec({ ...stored, excludeSectionIds: undefined }, m)).toThrow(/Sekcije/)
    expect(prepareAutopilotSpec(PLAN, m, { ...LEGACY, excludeSectionIds: 'sec-uvod' }).ok).toBe(false)
    expect(prepareAutopilotSpec(PLAN, m, { ...LEGACY, excludeSectionIds: ['sec-uvod', 'sec-analiza', 'sec-zakljucak', 'sec-sazetak'] }).ok).toBe(false)
  })
})

describe('autopilot through the worker', () => {
  function workerDb(fixture: ReturnType<typeof executionRecoveryFixture>, claimed: Record<string, unknown> | null, options: { cancelOnComplete?: boolean } = {}) {
    const completions: Array<Record<string, unknown>> = []
    const rpc = vi.fn(async (name: string, params: Record<string, unknown>) => {
      if (name === 'claim_agent_step') return { data: claimed }
      if (name === 'complete_agent_step') {
        completions.push(params)
        if (options.cancelOnComplete) return { data: null, error: { message: 'Agent run is no longer active' } }
        return { data: { status: params.p_status } }
      }
      return fixture.rpc(name, params)
    })
    return { rpc, completions }
  }
  const claimedRow = (agent: string, order: number, sectionId?: string) => ({
    step_id: `step-${agent}-${sectionId ?? order}`, agent, verifier: `${agent}_verifier`, section_id: sectionId ?? null, step_order: order,
    attempt: 1, status: 'running', lease_owner: executionContextFixture.workerId, claimed_at: executionContextFixture.stepClaimedAt,
  })

  it('verifies a deterministic step only through the executor hook (negative control without it)', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('intake', 1))
    const built = executor({ db: fixture.db })
    const verified = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    expect(verified.status).toBe('verified')

    const control = workerDb(fixture, claimedRow('intake', 1))
    const unhooked = await processClaimedAgentStep({ db: control, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: executor({ db: fixture.db }).execute, verify: verifyAutopilotResult })
    expect(unhooked.status).toBe('failed')
    expect(control.completions[0]).toMatchObject({ p_status: 'failed' })
  })

  it('blocks the run on a policy block mid-run with a reason the studio can show', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 6, 'sec-analiza'))
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'blocked' })
    const result = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    expect(result.status).toBe('blocked')
    expect(db.completions[0]).toMatchObject({ p_status: 'blocked', p_usage: { inputTokens: 0, outputTokens: 0 } })
    expect((db.completions[0].p_verification as { issues: Array<{ code: string }> }).issues[0].code).toBe('academic_policy_block')
  })

  it('stores the blocking rule in the step issue so the studio opens the mentor dialog at once', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 6, 'sec-analiza'))
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => ({
      state: 'blocked',
      resolved: { capability: 'generate_large_sections', stance: 'conditional', effective: 'blocked', sourceFactId: 'fpzg-ai-2026' },
      decision: { effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false },
    }) })
    await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    const issue = (db.completions[0].p_verification as { issues: Array<Record<string, unknown>> }).issues[0]
    expect(issue).toMatchObject({ code: 'academic_policy_block', policy: { sourceFactId: 'fpzg-ai-2026', capability: 'generate_large_sections', mentorUnlockable: true, statementVersion: MENTOR_ACK_STATEMENT_VERSION } })
  })

  it('requeues a temporary policy read failure without charging', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'))
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'unavailable' })
    const result = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    expect(result.status).toBe('retrying')
    expect(db.completions[0]).toMatchObject({ p_status: 'failed', p_requeue: true })
    expect(fixture.debitCount()).toBe(0)
  })

  it('delivers the paid chapter with a visible check failure when the check call itself fails, and recovery does not hang', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'))
    const failing = fakeProvider('anthropic-checks', CHECK_OUTPUT)
    failing.run.mockImplementation(async function* () { throw new Error('overloaded') })
    const built = executor({ db: fixture.db, providerForRole: (role) => role === 'checks' ? failing.provider : fakeProvider('anthropic').provider })
    const outcome = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    // Staro ponasanje: reconciliation_pending, a zapoceta provjera bez odgovora ostaje nerijesena zauvijek.
    expect(outcome.status).toBe('verified')
    expect(db.completions[0]).toMatchObject({ p_status: 'verified' })
    expect(failing.run).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
    // Isti pokusaj ponovno (npr. oporavak nakon pada pohrane): nacrt se vraca, provjera se ne poziva ponovno.
    const again = executor({ db: fixture.db })
    const replayed = await again.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(again.writer.run).not.toHaveBeenCalled()
    expect(again.checker.run).not.toHaveBeenCalled()
    expect(replayed.output).toBe('Tekst poglavlja iz modela.')
    expect(replayed.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining('nije dovršena') })
    expect(fixture.debitCount()).toBe(1)
  })

  it('does not execute anything once the student cancelled the run', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, { status: 'cancelled' })
    const built = executor({ db: fixture.db })
    const execute = vi.fn(built.execute)
    const result = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    expect(result.status).toBe('cancelled')
    expect(execute).not.toHaveBeenCalled()
  })

  it('does not publish a step finished after a cancel and does not charge it twice on a later claim', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'), { cancelOnComplete: true })
    const built = executor({ db: fixture.db })
    const result = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    expect(result.status).toBe('failed')
    expect(fixture.debitCount()).toBe(2)
    const again = executor({ db: fixture.db })
    await again.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(again.writer.run).not.toHaveBeenCalled()
    expect(again.checker.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(2)
  })
})

describe('autopilot recovery before the faculty rule (one charge per step)', () => {
  function workerDb(fixture: ReturnType<typeof executionRecoveryFixture>, claimed: Record<string, unknown>) {
    const completions: Array<Record<string, unknown>> = []
    const rpc = vi.fn(async (name: string, params: Record<string, unknown>) => {
      if (name === 'claim_agent_step') return { data: claimed }
      if (name === 'complete_agent_step') { completions.push(params); return { data: { status: params.p_status } } }
      return fixture.rpc(name, params)
    })
    return { rpc, completions }
  }
  const claimedRow = (agent: string, order: number, sectionId?: string) => ({
    step_id: `step-${agent}-${sectionId ?? order}`, agent, verifier: `${agent}_verifier`, section_id: sectionId ?? null, step_order: order,
    attempt: 1, status: 'running', lease_owner: executionContextFixture.workerId, claimed_at: executionContextFixture.stepClaimedAt,
  })
  const BLOCKED: AgentGenerationPolicyEvaluation = {
    state: 'blocked',
    resolved: { capability: 'generate_large_sections', stance: 'banned', effective: 'blocked', sourceFactId: 'fpzg-ai-2026' },
    decision: { effective: 'blocked', mentorUnlockable: true, mentorUnlocked: false },
  }

  /** Prvi pokusaj: nacrt je generiran i naplacen, ali potvrda naplate se izgubila (pad prije zakljucenja koraka). */
  async function chargedThenLost(fixture: ReturnType<typeof executionRecoveryFixture>, agentStep: AgentStepRecord, results: AgentStepResultPayloadV1[] = []) {
    const first = executor({ db: fixture.db, results })
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(agentStep)).rejects.toThrow()
    expect(fixture.debitCount()).toBe(1)
    return first
  }

  it('replays the charged draft when the rule is unreadable on recovery, on the same attempt and without a second charge', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    const first = await chargedThenLost(fixture, writingStep)
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'))
    const resumed = executor({ db: fixture.db, loadGenerationPolicy: async () => 'unavailable' })
    const outcome = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: resumed.execute, verify: verifyAutopilotResult, allowUnbilledVerified: resumed.allowUnbilledVerified })
    // Staro ponasanje: RetryableAgentProviderError prije claima, p_requeue=true, pokusaj 2 pod novim
    // kljucem ponovno pise i naplacuje isto poglavlje.
    expect(outcome.status).toBe('verified')
    expect(db.completions).toHaveLength(1)
    expect(db.completions[0]).toMatchObject({ p_status: 'verified', p_attempt: 1, p_requeue: false })
    expect(first.writer.run).toHaveBeenCalledTimes(1)
    expect(resumed.writer.run).not.toHaveBeenCalled()
    // Nova provjera citata se ne pokrece bez citljivog pravila; razlog je vidljiv uz poglavlje.
    expect(resumed.checker.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
  })

  it('keeps the same attempt when it cannot tell whether a response already exists', async () => {
    const fixture = executionRecoveryFixture()
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'))
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'unavailable' })
    fixture.faults.add('claim_agent_provider_execution:before')
    const outcome = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId },
      { execute: built.execute, verify: verifyAutopilotResult, allowUnbilledVerified: built.allowUnbilledVerified })
    // Staro ponasanje: 'retrying' s p_requeue=true (novi pokusaj i novi kljuc). Sada nema zakljucenja:
    // lease istjece i isti pokusaj se ponovno claima pod istim kljucem.
    expect(outcome.status).toBe('reconciliation_pending')
    expect(db.completions).toEqual([])
    expect(built.writer.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(0)
  })

  it('delivers the charged draft marked as produced before the block instead of discarding it', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    await chargedThenLost(fixture, writingStep)
    const db = workerDb(fixture, claimedRow('writing', 5, 'sec-uvod'))
    const stored: Array<Record<string, unknown>> = []
    const resumed = executor({ db: fixture.db, loadGenerationPolicy: async () => BLOCKED })
    const outcome = await processClaimedAgentStep({
      db, runId: RUN, workerId: executionContextFixture.workerId,
      storeResult: async ({ result }) => { stored.push(result as unknown as Record<string, unknown>); return { manifestId: 'manifest-1' } },
    }, { execute: resumed.execute, verify: verifyAutopilotResult, allowUnbilledVerified: resumed.allowUnbilledVerified })
    // Staro ponasanje: AcademicPolicyBlockedError, korak blokiran, placeni tekst odbacen.
    expect(outcome.status).toBe('verified')
    expect(stored[0]).toMatchObject({
      output: 'Tekst poglavlja iz modela.',
      policyNotice: { kind: 'produced_before_policy_block', message: PRODUCED_BEFORE_POLICY_BLOCK },
      citationCheck: { status: 'failed', message: expect.stringContaining('pravila fakulteta') },
    })
    expect(resumed.writer.run).not.toHaveBeenCalled()
    expect(resumed.checker.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
    // Negativna kontrola: svjeze pokretanje pod blokadom i dalje blokira bez poziva i naplate.
    await expect(resumed.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))).rejects.toMatchObject({ code: 'academic_policy_block' })
    expect(fixture.debitCount()).toBe(1)
  })

  it('does not mark a draft whose rule is still allowed on recovery', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    await chargedThenLost(fixture, writingStep)
    const resumed = executor({ db: fixture.db })
    const result = await resumed.execute(writingStep)
    expect(result.policyNotice).toBeUndefined()
    expect(result.citationCheck).toEqual({ status: 'done', output: CHECK_OUTPUT })
    expect(fixture.debitCount()).toBe(2)
  })

  it.each([
    ['unavailable', async () => 'unavailable' as const, false],
    ['blocked', async () => BLOCKED, true],
  ])('replays a charged review and statement when the rule is %s on recovery', async (_label, loadGenerationPolicy, marked) => {
    const fixture = executionRecoveryFixture()
    const results = [delivered('sec-uvod', 5, 'Uvodni tekst.')]
    const reviewStep = step({ agent: 'review', order: 10 })
    const exportStep = step({ agent: 'export', order: 11 })
    await chargedThenLost(fixture, reviewStep, results)
    const first = executor({ db: fixture.db, results })
    await first.execute(exportStep)
    expect(fixture.debitCount()).toBe(2)
    const resumed = executor({ db: fixture.db, results, loadGenerationPolicy })
    const review = await resumed.execute(reviewStep)
    const statement = await resumed.execute(exportStep)
    expect(review.output).toContain('PREGLED:JSON')
    expect(statement.output).toBe('Tekst poglavlja iz modela.')
    expect(resumed.reviewer.run).not.toHaveBeenCalled()
    expect(resumed.writer.run).not.toHaveBeenCalled()
    expect(Boolean(review.policyNotice)).toBe(marked)
    expect(Boolean(statement.policyNotice)).toBe(marked)
    expect(fixture.debitCount()).toBe(2)
  })
})

describe('izjava o AI-ju na serveru navodi studentove izvore zadržane unatoč probiru', () => {
  beforeEach(() => { vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', TEST_SCREENING_ENV.SUPABASE_SERVICE_ROLE_KEY) })
  afterEach(() => { vi.unstubAllEnvs() })
  it('dodaje obrazloženje deterministički iza teksta modela; bez obrazloženja izjava je samo tekst modela', async () => {
    const justification = 'Intervju je primarni izvor o politici turizma koji rad izravno analizira.'
    const base = manuscript()
    const bind = { userId: 'user-1', projectId: PROJECT }
    const blocked = screenedSource({ id: 'source-moj', title: 'Moj intervju', origin: 'student' as const, verified: false }, base.title, 'no', bind)
    const kept = { ...base, sources: [...base.sources, { ...blocked, screening: { ...blocked.screening!, override: { justification, at: '' } } }] }
    const results = [delivered('sec-uvod', 5, 'Uvodni tekst.')]
    const withOverride = await executor({ db: executionRecoveryFixture().db, manuscript: kept, results }).execute(step({ agent: 'export', order: 11 }))
    expect(withOverride.output).toContain('Tekst poglavlja iz modela.')
    expect(withOverride.output).toContain('„Moj intervju"')
    expect(withOverride.output).toContain(justification)
    // Prikazna presuda nije potpisana: "yes" u zapisu uz potpisano "ne" ne skriva obrazloženje (nalaz pregleda PR-a 137).
    const lying = { ...base, sources: [...base.sources, { ...blocked, screening: { ...blocked.screening!, verdict: 'yes' as const, override: { justification, at: '' } } }] }
    const disclosed = await executor({ db: executionRecoveryFixture().db, manuscript: lying, results }).execute(step({ agent: 'export', order: 11 }))
    expect(disclosed.output).toContain(justification)
    // Negativna kontrola: potpisano "da" ne treba obrazloženje i ne ide u izjavu.
    const admitted = screenedSource({ id: 'source-moj', title: 'Moj intervju', origin: 'student' as const, verified: false }, base.title, 'yes', bind)
    const fine = { ...base, sources: [...base.sources, { ...admitted, screening: { ...admitted.screening, override: { justification, at: '' } } }] }
    expect((await executor({ db: executionRecoveryFixture().db, manuscript: fine, results }).execute(step({ agent: 'export', order: 11 }))).output).toBe('Tekst poglavlja iz modela.')
    // Negativna kontrola: blokiran izvor bez obrazloženja nije u izjavi.
    const plain = await executor({ db: executionRecoveryFixture().db, manuscript: { ...base, sources: [...base.sources, blocked] }, results }).execute(step({ agent: 'export', order: 11 }))
    expect(plain.output).toBe('Tekst poglavlja iz modela.')
  })
})

describe('autopilot citation check within the step lease', () => {
  const writingStep = (lease?: Partial<NonNullable<AgentStepRecord['executionLease']>>) => step({
    agent: 'writing', order: 5, sectionId: 'sec-uvod',
    executionLease: { workerId: executionContextFixture.workerId, claimedAt: executionContextFixture.stepClaimedAt, ...lease },
  })

  it('gives the check only what the draft left of the lease, minus the reserve for settlement and completion', () => {
    expect(citationCheckBudgetMs(writingStep(), CLAIMED_AT + 20_000)).toBe(CITATION_CHECK_MAX_MS)
    expect(citationCheckBudgetMs(writingStep(), CLAIMED_AT + 200_000)).toBe(AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - 200_000)
    // Lease iz baze ima prednost pred izracunom iz claimedAt.
    const explicit = writingStep({ leaseExpiresAt: new Date(CLAIMED_AT + 120_000).toISOString() })
    expect(citationCheckBudgetMs(explicit, CLAIMED_AT + 20_000)).toBe(120_000 - CITATION_CHECK_RESERVE_MS - 20_000)
    expect(citationCheckBudgetMs(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod', executionLease: undefined }), CLAIMED_AT)).toBeNull()
  })

  it('skips the check with a stated reason when the remaining lease is too short, and still delivers the paid draft', async () => {
    const fixture = executionRecoveryFixture()
    const late = CLAIMED_AT + AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - CITATION_CHECK_MIN_MS + 1_000
    const built = executor({ db: fixture.db, now: () => late })
    const result = await built.execute(writingStep())
    expect(result.output).toBe('Tekst poglavlja iz modela.')
    expect(result.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining('nema dovoljno vremena') })
    expect(built.checker.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
    // Negativna kontrola: s dovoljno vremena ista provjera se pokrece.
    const early = executor({ db: executionRecoveryFixture().db })
    expect((await early.execute(writingStep())).citationCheck).toMatchObject({ status: 'done' })
  })

  it('bounds the check call by the remaining lease, not by the fixed provider timeout', async () => {
    const fixture = executionRecoveryFixture()
    const at = CLAIMED_AT + 200_000
    const timeouts: Array<number | undefined> = []
    const executeBilled: typeof executeBilledAgentProvider = (db, billed) => {
      timeouts.push(billed.providerTimeoutMs?.())
      return executeBilledAgentProvider(db, billed)
    }
    const built = executor({ db: fixture.db, now: () => at, executeBilled })
    await built.execute(writingStep())
    // Nacrt nema ogranicenje (prvi u leaseu); provjera dobiva ostatak umjesto punih 150 s.
    expect(timeouts).toEqual([undefined, AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - 200_000])
    expect(built.checker.inputs[0].payload).toHaveProperty('signal')
  })
})

describe('autopilot verification', () => {
  it('asks for another attempt on empty text or an unreadable final review', () => {
    expect(verifyAutopilotResult({ agent: 'writing', output: '  ', citations: [], provider: 'anthropic' }, { step: { agent: 'writing' } }).status).toBe('needs_revision')
    expect(verifyAutopilotResult({ agent: 'review', output: 'Rad je dobar.', citations: [], provider: 'openai' }, { step: { agent: 'review' } }).status).toBe('needs_revision')
    expect(verifyAutopilotResult({ agent: 'review', output: '<!-- PREGLED:JSON -->{"findings":[]}<!-- /PREGLED:JSON -->', citations: [], provider: 'openai' }, { step: { agent: 'review' } }).status).toBe('verified')
    expect(verifyAutopilotResult({ agent: 'writing', output: 'Tekst.', citations: [], provider: 'anthropic' }, { step: { agent: 'writing' } }).status).toBe('verified')
  })
})

describe('autopilot spec in the run context payload', () => {
  it('is returned by the context loader next to the manuscript and nothing else changes', async () => {
    const { loadRunContextSnapshot } = await import('./run-context-loader')
    const m = manuscript()
    const body = new TextEncoder().encode(JSON.stringify({ manuscript: m, contextRevision: '50000000-0000-4000-8000-000000000001', autopilot: spec(m) }))
    const snapshot = await loadRunContextSnapshot({ download: async () => body }, { storagePath: 'x', projectId: PROJECT })
    expect(readAutopilotSpec(snapshot.autopilot, snapshot.manuscript)).toEqual(spec(m))
    const plain = await loadRunContextSnapshot({ download: async () => new TextEncoder().encode(JSON.stringify({ manuscript: m })) }, { storagePath: 'x', projectId: PROJECT })
    expect('autopilot' in plain).toBe(false)
  })
})

describe('dugo poglavlje na serveru: granica izlaza i provjera citata po dijelovima', () => {
  function longChapter(chars: number): string {
    const paragraphs: string[] = []
    for (let n = 1; paragraphs.join('\n\n').length < chars; n += 1) {
      paragraphs.push(Array.from({ length: 8 }, (_, s) => `Tvrdnja ${n}.${s + 1} o stavovima građana oslanja se na anketu (Horvat, 2020, str. ${s + 1}).`).join(' '))
    }
    return paragraphs.join('\n\n')
  }
  // Dulje od CITATION_SINGLE_MAX_CHARS (46.500 od granice ulaza od 60.000 znakova), pa provjera ide u dijelovima.
  const LONG = longChapter(90_000)
  const PARTS = citationCheckParts(LONG)

  /** Provjera koja vraća prvu rečenicu dijela koji je dobila (dio je doslovno u poruci). */
  function partChecker() {
    const inputs: AgentInput[] = []
    const run = vi.fn(async function* (input: AgentInput) {
      inputs.push(input)
      const content = (input.payload as { messages: Array<{ content: string }> }).messages[0].content
      const part = PARTS.find((candidate) => content.includes(candidate)) ?? ''
      const quote = part.split(/(?<=\)\.)\s/)[0]
      yield { type: 'completed' as const, value: { output: `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote, problem: 'provjeri_stranicu', note: 'Provjeri.', severity: 'sitno' }] })}<!-- /CITATI:JSON -->`, usage: { inputTokens: 100, outputTokens: 50 } } }
    })
    const provider: AgentProvider = { id: 'anthropic-checks', model: 'claude-haiku-5-5', capabilities: ['text'], run }
    return { provider, run, inputs }
  }

  function longExecutor(db: AutopilotExecutorInput['billing']['db'], writerModel = 'claude-opus-5-6') {
    const writer = fakeProvider('anthropic', LONG)
    writer.provider.model = writerModel
    const checker = partChecker()
    const built = executor({ db, providerForRole: (role) => role === 'checks' ? checker.provider : writer.provider })
    return { ...built, longWriter: writer, partChecker: checker }
  }

  const citationClaims = (fixture: ReturnType<typeof executionRecoveryFixture>) => fixture.rpc.mock.calls
    .filter(([name]) => name === 'claim_agent_provider_execution')
    .map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)

  it('provjerava svaki dio zasebnim naplaćenim izvođenjem s vlastitim ključem i spaja nalaze u jedan blok', async () => {
    expect(PARTS.length).toBeGreaterThan(1)
    const fixture = executionRecoveryFixture()
    const built = longExecutor(fixture.db)
    const writingStep = step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' })
    const result = await built.execute(writingStep)
    expect(result.output).toBe(LONG.trim())
    expect(built.partChecker.run).toHaveBeenCalledTimes(PARTS.length)
    expect(new Set(citationClaims(fixture))).toEqual(new Set([
      autopilotBillingRequestId(RUN, writingStep),
      ...PARTS.map((_, index) => autopilotCitationRequestId(RUN, writingStep, index + 1)),
    ]))
    expect(autopilotCitationRequestId(RUN, writingStep, 2)).toBe(`${RUN}:${writingStep.id}:1:citati:2`)
    expect(fixture.debitCount()).toBe(1 + PARTS.length)
    for (const input of built.partChecker.inputs) {
      const payload = input.payload as { messages: Array<{ content: string }>; maxTokens: number }
      expect(payload).toMatchObject({ maxTokens: AUTOPILOT_OUTPUT_CAPS.citation_check! + 6_144, effort: 'low' })
      expect(payload.messages[0].content.length).toBeLessThanOrEqual(TASK_INPUT_CAP)
    }
    if (result.citationCheck?.status !== 'done') throw new Error('provjera nije dovršena')
    const parsed = parseCitationCheckResponse(result.citationCheck.output, String(result.output))
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings).toHaveLength(PARTS.length)
    expect(parsed.findings.every((finding) => finding.located)).toBe(true)
    expect(result.usage).toEqual({ inputTokens: 120 + 100 * PARTS.length, outputTokens: 340 + 50 * PARTS.length })
  })

  it('oporavak nakon izgubljene potvrde jednog dijela vraća iste odgovore bez novog poziva i naplate', async () => {
    const fixture = executionRecoveryFixture()
    const writingStep = step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' })
    let settles = 0
    const rpc = fixture.rpc.getMockImplementation()!
    fixture.rpc.mockImplementation(async (name: string, params: Record<string, unknown>) => {
      // 1. settle je nacrt, 3. je drugi dio provjere.
      if (name === 'settle_agent_provider_execution' && ++settles === 3) fixture.faults.add('settle_agent_provider_execution:after')
      return rpc(name, params)
    })
    const first = longExecutor(fixture.db)
    const result = await first.execute(writingStep)
    expect(result.citationCheck?.status).toBe('done')
    expect(fixture.debitCount()).toBe(1 + PARTS.length)
    fixture.rpc.mockImplementation(rpc)
    const resumed = longExecutor(fixture.db)
    const replayed = await resumed.execute(writingStep)
    expect(resumed.longWriter.run).not.toHaveBeenCalled()
    expect(resumed.partChecker.run).not.toHaveBeenCalled()
    expect(replayed.citationCheck).toEqual(result.citationCheck)
    expect(fixture.debitCount()).toBe(1 + PARTS.length)
  })

  it('kratko poglavlje zadržava jedan poziv i izvorni ključ bez broja dijela (runovi od prije dijeljenja)', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db })
    const writingStep = step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' })
    await built.execute(writingStep)
    expect(citationClaims(fixture)).toEqual([autopilotBillingRequestId(RUN, writingStep), autopilotCitationRequestId(RUN, writingStep)])
    expect(autopilotCitationRequestId(RUN, writingStep)).toBe(`${RUN}:${writingStep.id}:1:citati`)
  })

  it('nečitljiv odgovor jednog dijela je vidljiv neuspjeh provjere, poglavlje ostaje isporučeno', async () => {
    const fixture = executionRecoveryFixture()
    const writer = fakeProvider('anthropic', LONG)
    let calls = 0
    const checker: AgentProvider = {
      id: 'anthropic-checks', model: 'claude-haiku-5-5', capabilities: ['text'],
      run: vi.fn(async function* () {
        calls += 1
        yield { type: 'completed' as const, value: { output: calls === 2 ? 'nije JSON' : '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->', usage: { inputTokens: 1, outputTokens: 1 } } }
      }),
    }
    const built = executor({ db: fixture.db, providerForRole: (role) => role === 'checks' ? checker : writer.provider })
    const result = await built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))
    expect(result.output).toBe(LONG.trim())
    expect(result.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining(`dio 2 od ${PARTS.length}`) })
  })

  it('dio koji ne stane u ostatak leasea se ne pokreće: vidljiv neuspjeh s brojem provjerenih dijelova, bez naplate ostatka', async () => {
    const fixture = executionRecoveryFixture()
    const writer = fakeProvider('anthropic', LONG)
    const checker = partChecker()
    // Prvi dio stigne na vrijeme; nakon njega ostaje premalo leasea za novo pokretanje.
    const built = executor({
      db: fixture.db,
      providerForRole: (role) => role === 'checks' ? checker.provider : writer.provider,
      now: () => CLAIMED_AT + (checker.run.mock.calls.length >= 1 ? AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - CITATION_CHECK_MIN_MS + 1 : 20_000),
    })
    const result = await built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))
    expect(result.output).toBe(LONG.trim())
    expect(checker.run).toHaveBeenCalledTimes(1)
    expect(result.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining(`Provjereno 1 od ${PARTS.length} dijelova`) })
    expect(fixture.debitCount()).toBe(2)
  })

  it('granica izlaza nacrta raste s opsegom dijela do najvećeg izlaza modela; nepoznat model ostaje na 8192', () => {
    const m = manuscript()
    // FPZG završni: teorijski okvir cilj 4250, raspon do 5100 riječi.
    const fpzg: ManuscriptV1 = { ...m, workType: 'z', sections: m.sections.map((section) => section.id === 'sec-analiza' ? { ...section, title: '2. Teorijski okvir' } : section) }
    const s = spec(fpzg)
    const plan = planAutopilotStep({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }, { manuscript: fpzg, spec: s, results: [], runId: RUN })
    if (plan.mode !== 'model') throw new Error('plan')
    const engine = { profile: null, overlay: null }
    const sized = autopilotOutputTokens(fpzg, plan, engine, 'claude-opus-5-6')
    expect(sized).toBeGreaterThanOrEqual(Math.ceil(5100 * 2.2))
    expect(sized).toBeLessThanOrEqual(128_000)
    expect(autopilotOutputTokens(fpzg, plan, engine, 'nepoznat-model')).toBe(AUTOPILOT_OUTPUT_CAPS.chapter_draft)
    // Isti ulaz, isti broj (oporavak vidi istu rezervaciju i isti payload).
    expect(autopilotOutputTokens(fpzg, plan, engine, 'claude-opus-5-6')).toBe(sized)
    const review = planAutopilotStep({ agent: 'review', order: 10 }, { manuscript: fpzg, spec: s, results: [delivered('sec-uvod', 5, 'Uvod.')], runId: RUN })
    if (review.mode !== 'model') throw new Error('review')
    expect(autopilotOutputTokens(fpzg, review, engine, 'claude-opus-5-6')).toBe(AUTOPILOT_OUTPUT_CAPS.final_review)
    // Uz poznat ulaz i kratki koraci dobivaju prostor za razmišljanje modela.
    expect(autopilotOutputTokens(fpzg, review, engine, 'claude-opus-5-6', 30_000)).toBe(AUTOPILOT_OUTPUT_CAPS.final_review! + 6_144)
  })

  it('izvršitelj šalje istu veličinu u payload i u rezervaciju naplate', async () => {
    const fixture = executionRecoveryFixture()
    const m = manuscript()
    const fpzg: ManuscriptV1 = { ...m, workType: 'z', sections: m.sections.map((section) => section.id === 'sec-analiza' ? { ...section, title: '2. Teorijski okvir' } : section) }
    const writer = fakeProvider('anthropic')
    writer.provider.model = 'claude-opus-5-6'
    const built = executor({ db: fixture.db, manuscript: fpzg, spec: spec(fpzg), providerForRole: (role) => role === 'checks' ? fakeProvider('anthropic-checks', CHECK_OUTPUT).provider : writer.provider })
    await built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))
    const payload = writer.inputs[0].payload as { maxTokens: number }
    expect(payload.maxTokens).toBeGreaterThan(AUTOPILOT_OUTPUT_CAPS.chapter_draft!)
    // Rezervacija nacrta pokriva naplatu punog izlaza do te granice (naplata nikad iznad rezervacije);
    // negativna kontrola: rezervacija po staroj granici bila bi manja od te naplate.
    const reserve = fixture.rpc.mock.calls.find(([name, params]) => name === 'katedra_reserve_request' && (params as { p_request_id: string }).p_request_id === autopilotBillingRequestId(RUN, step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' })))
    const reserved = (reserve?.[1] as { p_estimated_charge: number }).p_estimated_charge
    const fullOutput = chargeUnitsForUsage('claude-opus-5-6', { inputTokens: 1, outputTokens: payload.maxTokens }, new Date(), 5)
    expect(reserved).toBeGreaterThanOrEqual(fullOutput)
    expect(chargeUnitsForUsage('claude-opus-5-6', { inputTokens: 1, outputTokens: AUTOPILOT_OUTPUT_CAPS.chapter_draft! }, new Date(), 5)).toBeLessThan(fullOutput)
  })
})

// ---------------------------------------------------------------------------------------------------- RP7
// Ozicenje u autopilot: pisanje po potpoglavlju, deterministicke provjere, jedan popravak, pitanja za autora.

const SOURCE_WITH_ABSTRACT = {
  id: 'src-1', title: 'Socijalna Europa i građani', authors: 'Horvat, Ana', year: '2020', verified: true,
  abstract: 'Rad analizira stavove građana prema socijalnoj Europi na reprezentativnom uzorku. Potpora je uvjetna i ovisi o povjerenju u institucije te o procjeni vlastitog položaja na tržištu rada, a razlike među skupinama su umjerene.',
}

function manuscript7(sources: ManuscriptV1['sources'] = [SOURCE_WITH_ABSTRACT]): ManuscriptV1 {
  return { ...manuscript(), sources }
}

const PLAN7_DRAFT: AutopilotPlan = {
  thesis: 'Građani podržavaju socijalnu Europu uvjetno.',
  question: 'Kako građani gledaju na socijalnu Europu?',
  perspectives: [],
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 1, content: 'Kontekst i pitanje.', visuals: [], sources: ['I1'], sectionId: 'sec-uvod' },
    {
      title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: 'Analiza stavova.', visuals: [], sources: ['I1'], sectionId: 'sec-analiza',
      subchapters: [
        { title: 'Stavovi građana', words: 300, content: 'Što građani misle.', sources: ['I1'] },
        { title: 'Uvjetna potpora', words: 300, content: 'O čemu potpora ovisi.', sources: ['I1'] },
      ],
    },
    { title: 'Zaključak', role: 'zakljucak', kind: 'conclusion', pages: 1, content: 'Odgovor na pitanje.', visuals: [], sectionId: 'sec-zakljucak' },
  ],
  visuals: [],
  origin: 'ai',
}

function approved(plan: AutopilotPlan = PLAN7_DRAFT): AutopilotPlan {
  const value = approvePlan(plan, 's', NOW)
  if (!value) throw new Error(`plan ne prolazi PLAN GATE: ${evaluatePlanGate(plan, 's').reasons.join('; ')}`)
  return value
}

describe('autopilot: plan s vrstom istraživanja prolazi poslužiteljsku provjeru odobrenja', () => {
  it('odobrenje plana s research zapisom ostaje valjano nakon parsiranja na serveru', () => {
    const plan = approved({ ...PLAN7_DRAFT, research: { kind: 'teorijski', basis: 'nema jasnog signala' } })
    const prepared = prepareAutopilotSpec(plan, manuscript7(), {})
    expect(prepared.ok).toBe(true)
    if (prepared.ok) expect(prepared.spec.plan.research).toEqual({ kind: 'teorijski', basis: 'nema jasnog signala' })
  })

  it('kontrola: promijenjena vrsta u planu poništava odobrenje', () => {
    const plan = approved({ ...PLAN7_DRAFT, research: { kind: 'teorijski', basis: 'x' } })
    const prepared = prepareAutopilotSpec({ ...plan, research: { kind: 'empirijski', basis: 'x' } }, manuscript7(), {})
    expect(prepared).toMatchObject({ ok: false, status: 409 })
  })
})

function spec7(m = manuscript7(), plan = approved(), evidence?: unknown): AutopilotRunSpecV1 {
  const prepared = prepareAutopilotSpec(plan, m, evidence === undefined ? {} : { evidence })
  if (prepared.ok === false) throw new Error(prepared.error)
  return prepared.spec
}

const PART_ONE = 'Građani podržavaju socijalnu Europu (Horvat, 2020). Potpora je u uzorku od 1200 ispitanika uvjetna.'

const PART_TWO = 'Potpora ovisi o povjerenju u institucije (Horvat, 2020). Razlike među skupinama su umjerene.'
const WHOLE = 'Zaključak odgovara na pitanje: potpora je uvjetna i ovisi o povjerenju.'

/** Pisac koji odgovara po vrsti poziva (potpoglavlje 1 ili 2, popravak, cijelo poglavlje). */
function writer7(outputs: { one?: string; two?: string; fix?: string; whole?: string; shorten?: string } = {}) {
  const calls: string[] = []
  const run = vi.fn(async function* (input: AgentInput) {
    const payload = input.payload as { messages: Array<{ content: string }> }
    const content = payload.messages.map((message) => message.content).join('\n')
    const kind = content.includes('SKRAĆIVANJE, jedan prolaz') ? 'shorten' : content.includes('MEHANIČKI POPRAVAK') ? 'fix' : content.includes('PISANJE PO POTPOGLAVLJU (1. od 2)') ? 'one' : content.includes('PISANJE PO POTPOGLAVLJU (2. od 2)') ? 'two' : 'whole'
    calls.push(kind)
    const output = kind === 'shorten' ? outputs.shorten ?? '' : kind === 'fix' ? outputs.fix ?? '' : kind === 'one' ? outputs.one ?? PART_ONE : kind === 'two' ? outputs.two ?? PART_TWO : outputs.whole ?? WHOLE
    yield { type: 'completed' as const, value: { output, usage: { inputTokens: 100, outputTokens: 200 } } }
  })
  const provider: AgentProvider = { id: 'anthropic', model: 'anthropic-model', capabilities: ['text'], run }
  return { provider, run, calls, inputs: () => run.mock.calls.map(([input]) => input) }
}

function executor7(db: AutopilotExecutorInput['billing']['db'], options: { writer?: ReturnType<typeof writer7>; m?: ManuscriptV1; plan?: AutopilotPlan; now?: () => number; policy?: () => Promise<AgentGenerationPolicy | AgentGenerationPolicyEvaluation>; evidence?: unknown; previousAttempts?: AgentStepResultPayloadV1[] } = {}) {
  const m = options.m ?? manuscript7()
  const writer = options.writer ?? writer7()
  const checker = fakeProvider('anthropic-checks', CHECK_OUTPUT)
  const built = createAutopilotExecutor({
    projectId: PROJECT, runId: RUN, userId: 'user-1', contextRevision: executionContextFixture.contextRevision,
    manuscript: m, spec: spec7(m, options.plan ?? approved(), options.evidence), results: [],
    providerForRole: (role) => role === 'checks' ? checker.provider : writer.provider,
    loadEngineProfile: async () => ({ profile: null, overlay: null }),
    loadGenerationPolicy: options.policy ?? (async () => 'allowed'),
    billing: { db },
    now: options.now ?? (() => CLAIMED_AT + 20_000),
    ...(options.previousAttempts ? { previousAttempts: options.previousAttempts } : {}),
  })
  return { ...built, writer, checker }
}

const analizaStep = (attempt: 1 | 2 | 3 = 1) => step({ agent: 'writing', order: 6, sectionId: 'sec-analiza', attempt })

describe('RP7: plan mora biti odobren i na serveru (plan_gate.py approval_is_valid)', () => {
  it('pokreće run samo s odobrenim planom i zapisuje tijek RP7 u zamrznuti spec', () => {
    const m = manuscript7()
    const prepared = prepareAutopilotSpec(approved(), m)
    expect(prepared).toMatchObject({ ok: true, spec: { pipelineVersion: AUTOPILOT_PIPELINE_VERSION } })
    if (prepared.ok === false) return
    expect(readAutopilotSpec(prepared.spec, m)).toEqual(prepared.spec)
  })

  it('odbija plan bez odobrenja, plan promijenjen nakon odobrenja i plan koji ne prolazi PLAN GATE (negativne kontrole)', () => {
    const m = manuscript7()
    expect(prepareAutopilotSpec(PLAN7_DRAFT, m)).toMatchObject({ ok: false, status: 409 })
    const changed = { ...approved(), thesis: 'Građani odbacuju socijalnu Europu.' }
    expect(prepareAutopilotSpec(changed, m)).toMatchObject({ ok: false, status: 409 })
    // Otisak bez PLAN GATE-a: plan bez potpoglavlja ne prolazi ni s "ispravnim" otiskom.
    const noOutline = { ...PLAN, approval: { actor: 'student' as const, at: NOW, fingerprint: approvalFingerprint(PLAN, 's') } }
    expect(prepareAutopilotSpec(noOutline, m)).toMatchObject({ ok: false, status: 409 })
  })

  it('odbija zamrznuti kontekst RP7 kojem je odobrenje uklonjeno ili krivotvoreno, a stari run bez polja čita bez provjere', () => {
    const m = manuscript7()
    const s = spec7(m)
    const { approval: _approval, ...withoutApproval } = s.plan
    void _approval
    expect(() => readAutopilotSpec({ ...s, plan: withoutApproval }, m)).toThrow(/odobren/)
    expect(() => readAutopilotSpec({ ...s, plan: { ...s.plan, approval: { ...s.plan.approval, fingerprint: 'plan1:0000000000000000' } } }, m)).toThrow(/odobren/)
    expect(() => readAutopilotSpec({ ...s, pipelineVersion: 3 }, m)).toThrow(/verzije/)
    const legacy = prepareAutopilotSpec(PLAN, m, LEGACY)
    if (legacy.ok === false) throw new Error(legacy.error)
    expect(legacy.spec.pipelineVersion).toBeUndefined()
    expect(readAutopilotSpec(legacy.spec, m)).toEqual(legacy.spec)
  })
})

describe('RP7: pisanje po potpoglavlju (pisanje.md §1.2)', () => {
  it('piše svako potpoglavlje zasebnim naplaćenim pozivom, s krajem prethodnog dijela kao kontekstom, i složi ih deterministički', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db)
    const result = await built.execute(analizaStep())
    expect(built.writer.calls).toEqual(['one', 'two'])
    expect(result.output).toBe(`2.1. Stavovi građana\n\n${PART_ONE}\n\n2.2. Uvjetna potpora\n\n${PART_TWO}`)
    const second = (built.writer.inputs()[1].payload as { messages: Array<{ content: string }> }).messages[0].content
    expect(second).toContain('Prethodni dio ovog poglavlja')
    expect(second).toContain('1200 ispitanika')
    // Granica izlaza po potpoglavlju: 300 riječi iz plana, ne opseg cijelog poglavlja.
    const caps = built.writer.inputs().map((input) => (input.payload as { maxTokens: number }).maxTokens)
    expect(caps[0]).toBe(caps[1])
    const claims = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)
    expect(claims).toEqual(expect.arrayContaining([autopilotPartRequestId(RUN, analizaStep(), 1), autopilotPartRequestId(RUN, analizaStep(), 2), autopilotCitationRequestId(RUN, analizaStep())]))
    expect(claims).not.toContain(autopilotBillingRequestId(RUN, analizaStep()))
    // Dva potpoglavlja i jedna provjera citata.
    expect(fixture.debitCount()).toBe(3)
    expect(result.autopilotChecks?.parts).toEqual([
      { title: '2.1. Stavovi građana', words: expect.any(Number), plannedWords: 300 },
      { title: '2.2. Uvjetna potpora', words: expect.any(Number), plannedWords: 300 },
    ])
  })

  describe('tvrda granica opsega potpoglavlja', () => {
    const VOCAB = ['stranka', 'program', 'institucija', 'povjerenje', 'koalicija', 'izbor', 'sloboda', 'solidarnost', 'tržište', 'država', 'mirovina', 'zdravstvo', 'obrazovanje', 'migracija', 'sigurnost', 'razvoj', 'regija', 'zajednica', 'pravda', 'jednakost']
    const sentence = (i: number) => `Pojam ${VOCAB[i % 20]} objašnjava ponašanje birača u kontekstu ${VOCAB[(i + 7) % 20]} politike i ${VOCAB[(i + 13) % 20]} reforme.`
    const LONG = `Građani podržavaju socijalnu Europu (Horvat, 2020). ${Array.from({ length: 60 }, (_, i) => sentence(i)).join(' ')}`
    const SHORT = `Građani podržavaju socijalnu Europu (Horvat, 2020). ${Array.from({ length: 15 }, (_, i) => sentence(i)).join(' ')}`
    const claimsOf = (fixture: ReturnType<typeof executionRecoveryFixture>) => fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)

    it('predugo potpoglavlje: točno jedan prolaz skraćivanja pod vlastitim ključem; kraći tekst s istim citatom ulazi u poglavlje', async () => {
      const fixture = executionRecoveryFixture()
      const built = executor7(fixture.db, { writer: writer7({ one: LONG, shorten: SHORT }) })
      const result = await built.execute(analizaStep())
      expect(built.writer.calls).toEqual(['one', 'shorten', 'two'])
      expect(claimsOf(fixture)).toContain(autopilotShortenRequestId(RUN, analizaStep(), 1))
      expect(result.output).toContain(SHORT)
      expect(result.output).not.toContain(LONG)
      expect(result.autopilotChecks?.length?.[0]).toMatchObject({ part: 1, shortened: true })
      const first = (built.writer.inputs()[0].payload as { messages: Array<{ content: string }> }).messages.map((m) => m.content).join('\n')
      expect(first).toContain('ČVRSTA GRANICA OPSEGA: najviše')
    })

    it('negativna kontrola: skraćeni tekst koji izgubi citat se odbija, ostaje izvorni dio uz upozorenje i bez drugog prolaza', async () => {
      const fixture = executionRecoveryFixture()
      const built = executor7(fixture.db, { writer: writer7({ one: LONG, shorten: SHORT.replace(' (Horvat, 2020)', '') }) })
      const result = await built.execute(analizaStep())
      expect(built.writer.calls.filter((kind) => kind === 'shorten')).toHaveLength(1)
      expect(result.output).toContain(LONG)
      expect(result.autopilotChecks?.length?.[0]).toMatchObject({ part: 1, shortened: false })
      expect(result.autopilotChecks?.manual.some((item) => item.id === 'opseg-preko-granice' && item.part === 1)).toBe(true)
    })
  })

  it('poglavlje bez potpoglavlja i dalje ide jednim pozivom pod izvornim ključem', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db)
    const zakljucak = step({ agent: 'writing', order: 7, sectionId: 'sec-zakljucak' })
    const result = await built.execute(zakljucak)
    expect(built.writer.calls).toEqual(['whole'])
    expect(result.output).toBe(WHOLE)
    const claims = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)
    expect(claims[0]).toBe(autopilotBillingRequestId(RUN, zakljucak))
  })

  it('oporavak nakon pada vraća oba potpoglavlja pod istim ključevima, bez novog poziva i bez druge naplate', async () => {
    const fixture = executionRecoveryFixture()
    const first = executor7(fixture.db)
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(analizaStep())).rejects.toThrow()
    expect(first.writer.calls).toEqual(['one'])
    const second = executor7(fixture.db)
    const result = await second.execute(analizaStep())
    // Prvi dio se vraca (izvorni odgovor), drugi se pise prvi put.
    expect(second.writer.calls).toEqual(['two'])
    const third = executor7(fixture.db)
    const replayed = await third.execute(analizaStep())
    expect(third.writer.run).not.toHaveBeenCalled()
    expect(third.checker.run).not.toHaveBeenCalled()
    expect(replayed.output).toBe(result.output)
    expect(fixture.debitCount()).toBe(3)
  })

  it('dio koji ne stane u ostatak leasea odgađa korak na isti pokušaj; nastavak ne naplaćuje gotov dio ponovno', async () => {
    const fixture = executionRecoveryFixture()
    let clock = CLAIMED_AT + 20_000
    const writer = writer7()
    const first = executor7(fixture.db, { writer, now: () => clock })
    writer.run.mockImplementationOnce(async function* () {
      clock = CLAIMED_AT + 230_000
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    await expect(first.execute(analizaStep())).rejects.toBeInstanceOf(AutopilotStepDeferredError)
    expect(writer.run).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
    // Kratki lease claima odbijenog dijela istjece (bez rezervacije i naplate); novi lease koraka, isti pokusaj.
    for (const [key, execution] of fixture.executions) if (execution.status === 'claimed') fixture.executions.delete(key)
    const resumed = executor7(fixture.db)
    const result = await resumed.execute(analizaStep())
    expect(resumed.writer.calls).toEqual(['two'])
    expect(result.output).toContain(PART_ONE)
    expect(fixture.debitCount()).toBe(3)
  })

  it('dio se ne pokreće kad cijeli prozor providera ne stane u ostatak leasea (prekid nakon starta bi ostao nerijesen zauvijek)', async () => {
    const fixture = executionRecoveryFixture()
    let clock = CLAIMED_AT + 20_000
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      // Ostaje 140 s budzeta: vise od starog praga (60 s), manje od prozora providera (150 s).
      clock = CLAIMED_AT + 130_000
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    const built = executor7(fixture.db, { writer, now: () => clock })
    expect(stepBudgetMs(analizaStep(), CLAIMED_AT + 130_000)).toBeLessThan(PART_MAX_MS)
    await expect(built.execute(analizaStep())).rejects.toMatchObject({ name: 'AutopilotStepDeferredError', plannedPause: true })
    expect(writer.run).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })

  it('worker odgodu ostavlja na istom pokušaju (bez zaključenja i bez p_requeue)', async () => {
    const fixture = executionRecoveryFixture()
    let clock = CLAIMED_AT + 20_000
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      clock = CLAIMED_AT + 230_000
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    const built = executor7(fixture.db, { writer, now: () => clock })
    const db = rp7WorkerDb(fixture, rp7Row(1))
    const outcome = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId }, { execute: built.execute, verify: verifyAutopilotResult })
    // Planirana stanka bez greske: ruta je ne javlja kao kvar (503).
    expect(outcome).toEqual({ status: 'deferred', stepId: expect.any(String) })
    expect(db.completions).toHaveLength(0)
  })

  it('pravilo fakulteta između potpoglavlja: isporučuje plaćeni dio s oznakom i popisom nenapisanog, bez nove naplate', async () => {
    const fixture = executionRecoveryFixture()
    let state: 'allowed' | 'blocked' = 'allowed'
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      state = 'blocked'
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    // Pravilo se cita jednom po izvodenju koraka: novo izvodenje vidi blokadu.
    const built = executor7(fixture.db, { writer, policy: async () => state })
    const result = await built.execute(analizaStep())
    expect(writer.run).toHaveBeenCalledTimes(1)
    expect(result.output).toBe(`2.1. Stavovi građana\n\n${PART_ONE}`)
    expect(result.autopilotChecks?.manual).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'potpoglavlje-prekinuto', part: 2 })]))
    expect(result.autopilotChecks?.verified).toBe(false)
    expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep() }).status).toBe('verified')
  })
})

function rp7WorkerDb(fixture: ReturnType<typeof executionRecoveryFixture>, claimed: Record<string, unknown>) {
  const completions: Array<Record<string, unknown>> = []
  const rpc = vi.fn(async (name: string, params: Record<string, unknown>) => {
    if (name === 'claim_agent_step') return { data: claimed }
    if (name === 'complete_agent_step') { completions.push(params); return { data: { status: params.p_status } } }
    return fixture.rpc(name, params)
  })
  return { rpc, completions }
}

const rp7Row = (attempt: 1 | 2 | 3, sectionId = 'sec-analiza', order = 6) => ({
  step_id: `step-writing-${sectionId}`, agent: 'writing', verifier: 'writing_verifier', section_id: sectionId, step_order: order,
  attempt, status: 'running', lease_owner: executionContextFixture.workerId, claimed_at: executionContextFixture.stepClaimedAt,
})

describe('RP7: provjere nakon nacrta i jedan ciljani popravak', () => {
  const NOTE = 'Napomena za studenta: dopuni ovo primjerom iz Hrvatske.'

  it('pokrivenost bez ikakve građe zaustavlja run s pitanjima prije poziva modela (treba_autora, bez naplate)', async () => {
    const fixture = executionRecoveryFixture()
    const m = manuscript7([{ ...SOURCE_WITH_ABSTRACT, abstract: undefined }])
    const built = executor7(fixture.db, { m })
    await expect(built.execute(analizaStep())).rejects.toMatchObject({ code: 'gate_finding', message: expect.stringContaining('[I1] Horvat (2020)') })
    expect(built.writer.run).not.toHaveBeenCalled()
    expect(fixture.rpc).not.toHaveBeenCalled()

    const db = rp7WorkerDb(fixture, rp7Row(1))
    const outcome = await processClaimedAgentStep({ db, runId: RUN, workerId: executionContextFixture.workerId }, { execute: executor7(fixture.db, { m }).execute, verify: verifyAutopilotResult })
    // Bez ponavljanja (deadlock guard): blokada, ne novi pokusaj.
    expect(outcome.status).toBe('blocked')
    expect(db.completions[0]).toMatchObject({ p_status: 'blocked', p_requeue: false })
    expect(fixture.debitCount()).toBe(0)
  })

  it('negativna kontrola: isti rad s građom (sažetak) piše poglavlje', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db)
    const result = await built.execute(analizaStep())
    expect(result.autopilotChecks).toMatchObject({ status: 'isporuceno', delivered: true, verified: false, coverage: { verdict: 'smanjen_opseg' } })
  })

  it('mehanički nalaz popravlja jednim pozivom koji verify-rewrite prihvaća; poglavlje je isporučeno bez blokade', async () => {
    const fixture = executionRecoveryFixture()
    const writer = writer7({ one: `${PART_ONE} ${NOTE}`, fix: PART_ONE })
    const built = executor7(fixture.db, { writer })
    const result = await built.execute(analizaStep())
    expect(writer.calls).toEqual(['one', 'two', 'fix'])
    expect(result.output).not.toContain('Napomena za studenta')
    expect(result.output).toContain('2.1. Stavovi građana')
    expect(result.autopilotChecks).toMatchObject({ hard: [], fix: { attempted: true, applied: true } })
    // Popravak samo potpoglavlja s nalazom, s vlastitim kljucem.
    const fixInput = (writer.inputs()[2].payload as { messages: Array<{ content: string }> }).messages[0].content
    expect(fixInput).toContain('napomena autoru stoji usred proze rada')
    expect(fixInput).not.toContain(PART_TWO)
    const claims = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)
    expect(claims).toContain(autopilotFixRequestId(RUN, analizaStep()))
    expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep() }).status).toBe('verified')
  })

  it('popravak koji gubi citat ili brojku se odbija; nalaz ostaje i korak ide na ponovno pisanje (needs_revision)', async () => {
    const fixture = executionRecoveryFixture()
    const writer = writer7({ one: `${PART_ONE} ${NOTE}`, fix: 'Građani podržavaju socijalnu Europu. Potpora je uvjetna.' })
    const built = executor7(fixture.db, { writer })
    const result = await built.execute(analizaStep())
    expect(writer.calls).toEqual(['one', 'two', 'fix'])
    expect(result.output).toContain(NOTE)
    expect(result.output).toContain('(Horvat, 2020)')
    expect(result.autopilotChecks?.fix).toMatchObject({ attempted: true, applied: false, reasons: expect.arrayContaining([expect.stringContaining('citati odstupaju'), expect.stringContaining('brojke odstupaju')]) })
    expect(result.autopilotChecks?.status).toBe('mehanicko')
    // AI provjera citata se ne pokrece nad tekstom koji ide na ponovno pisanje.
    expect(built.checker.run).not.toHaveBeenCalled()
    const verification = verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep() })
    expect(verification).toMatchObject({ status: 'needs_revision', issues: [expect.objectContaining({ code: 'gate_finding', message: expect.stringContaining('pokušaj 2 od 3') })] })
  })

  it('popravak čiji ishod ostane nepotvrđen (pad providera nakon starta) ne zadržava plaćeni nacrt: isporučen je uz iskren neuspjeh popravka', async () => {
    const fixture = executionRecoveryFixture()
    const writer = writer7({ one: `${PART_ONE} ${NOTE}` })
    const draft = writer.run.getMockImplementation()
    writer.run.mockImplementation(async function* (input: AgentInput) {
      const content = (input.payload as { messages: Array<{ content: string }> }).messages.map((message) => message.content).join('\n')
      if (content.includes('MEHANIČKI POPRAVAK')) { writer.calls.push('fix'); throw new Error('provider prekinut nakon starta') }
      yield* draft!(input)
    })
    const built = executor7(fixture.db, { writer })
    const result = await built.execute(analizaStep())
    expect(writer.calls).toEqual(['one', 'two', 'fix'])
    expect(result.output).toContain(PART_ONE)
    expect(result.autopilotChecks?.fix).toMatchObject({ attempted: true, applied: false, reasons: [expect.stringContaining('nije potvrđen')] })
    // Dva potpoglavlja naplacena jednom; popravak se ne pokrece ponovno pod istim kljucem.
    expect(fixture.debitCount()).toBe(2)

    // Oporavak istog pokusaja (npr. izgubljena pohrana rezultata) daje isti ishod bez novog poziva i bez naplate.
    const replay = executor7(fixture.db, { writer: writer7({ one: `${PART_ONE} ${NOTE}` }) })
    const again = await replay.execute(analizaStep())
    expect(replay.writer.run).not.toHaveBeenCalled()
    expect(again.output).toBe(result.output)
    expect(again.autopilotChecks?.fix).toEqual(result.autopilotChecks?.fix)
    expect(fixture.debitCount()).toBe(2)
  })

  it('najviše jedan popravak: drugi popravak se ne poziva ni kad i popravljeni tekst ima nalaz', async () => {
    const fixture = executionRecoveryFixture()
    const writer = writer7({ one: `${PART_ONE} ${NOTE}`, fix: `${PART_ONE} ${NOTE}` })
    const built = executor7(fixture.db, { writer })
    const result = await built.execute(analizaStep())
    expect(writer.calls.filter((kind) => kind === 'fix')).toHaveLength(1)
    expect(result.autopilotChecks?.status).toBe('mehanicko')
  })

  it('kroz worker: blokirajući nalaz traži novi pokušaj, a treći pokušaj staje (deadlock guard)', async () => {
    const fixture = executionRecoveryFixture()
    const writer = writer7({ one: `${PART_ONE} ${NOTE}`, fix: 'Prazan odgovor bez citata.' })
    const first = rp7WorkerDb(fixture, rp7Row(1))
    const retried = await processClaimedAgentStep({ db: first, runId: RUN, workerId: executionContextFixture.workerId }, { execute: executor7(fixture.db, { writer }).execute, verify: verifyAutopilotResult })
    expect(retried.status).toBe('retrying')
    expect(first.completions[0]).toMatchObject({ p_status: 'failed', p_requeue: true })

    const third = rp7WorkerDb(fixture, rp7Row(3))
    const stopped = await processClaimedAgentStep({ db: third, runId: RUN, workerId: executionContextFixture.workerId }, { execute: executor7(fixture.db, { writer }).execute, verify: verifyAutopilotResult })
    expect(stopped.status).toBe('blocked')
    expect(third.completions[0]).toMatchObject({ p_status: 'blocked', p_requeue: false })
    expect(JSON.stringify(third.completions[0].p_verification)).toContain('treći pokušaj')
  })

  it('razdvaja isporučeno od provjerenog: okvir bez izvora prolazi sve provjere, poglavlje sa samo sažetkom je samo isporučeno', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db)
    const zakljucak = await built.execute(step({ agent: 'writing', order: 7, sectionId: 'sec-zakljucak' }))
    expect(zakljucak.autopilotChecks).toMatchObject({ status: 'provjereno', delivered: true, verified: true, coverage: { verdict: 'ne_trazi_se' } })
    const analiza = await built.execute(analizaStep())
    expect(analiza.autopilotChecks).toMatchObject({ status: 'isporuceno', delivered: true, verified: false })
    for (const result of [zakljucak, analiza]) expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep() }).status).toBe('verified')
  })

  it('sprema zapis provjera uz rezultat i odbacuje krivotvoreni zapis', () => {
    const checks = summarizeChecks({ text: 'Tekst.', run: { findings: [], questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null })
    expect(isAutopilotChecks(checks)).toBe(true)
    expect(isAutopilotChecks({ ...checks, status: 'odobreno' })).toBe(false)
    expect(isAutopilotChecks({ ...checks, hard: [{ id: 'x' }] })).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------- dokazi svugdje
// Odlomci punog teksta iz koraka izvora zamrzavaju se uz run, pa poglavlje na serveru piše iz njih i može biti provjereno.

const PASSAGE_A = 'Potpora socijalnoj Europi u uzorku od 1200 ispitanika uvjetna je i ovisi o povjerenju u institucije.'
const PASSAGE_B = 'Razlike među skupinama su umjerene, a procjena vlastitog položaja na tržištu rada pojačava potporu.'
const passage = (text: string, n: number, sourceId = 'src-1') => ({ sourceId, pageLabel: String(10 + n), pageKind: 'printed' as const, passage: n, text })
const EVIDENCE = { 'sec-analiza': [passage(PASSAGE_A, 1), passage(PASSAGE_B, 2)] }
const payloadText = (input: AgentInput) => (input.payload as { messages: Array<{ content: string }> }).messages.map((message) => message.content).join('\n')

describe('dokazi svugdje: odlomci iz koraka izvora na serveru', () => {
  it('zamrzava odlomke po poglavlju u kanonskom obliku; isti zapis prolazi spremanje i čitanje konteksta nepromijenjen', () => {
    const m = manuscript7()
    const s = spec7(m, approved(), EVIDENCE)
    expect(s.evidence).toEqual(EVIDENCE)
    const stored = JSON.parse(JSON.stringify({ manuscript: m, autopilot: s })) as { manuscript: ManuscriptV1; autopilot: unknown }
    const context = validateAgentRunContext(stored, PROJECT)
    if (context.ok === false) throw new Error(context.error)
    expect(readAutopilotSpec(stored.autopilot, context.manuscript)).toEqual(s)
    // Bez odlomaka spec ostaje istog oblika kao prije (runovi bez polja čitaju se jednako).
    expect('evidence' in spec7(m)).toBe(false)
    expect('evidence' in spec7(m, approved(), {})).toBe(false)
  })

  it('odbija odlomke za sekciju koju run ne piše, izvor kojeg nema na popisu, krivi oblik i prevelik zapis (negativne kontrole)', () => {
    const m = manuscript7()
    const plan = approved()
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-sazetak': [passage(PASSAGE_A, 1)] } })).toMatchObject({ ok: false, status: 400 })
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-nema': [passage(PASSAGE_A, 1)] } })).toMatchObject({ ok: false, status: 400 })
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-analiza': [passage(PASSAGE_A, 1, 'src-tudji')] } })).toMatchObject({ ok: false, status: 400 })
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-analiza': [{ ...passage(PASSAGE_A, 1), pageKind: 'izmisljeno' }] } })).toMatchObject({ ok: false, status: 400 })
    expect(prepareAutopilotSpec(plan, m, { evidence: [passage(PASSAGE_A, 1)] })).toMatchObject({ ok: false, status: 400 })
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-analiza': [passage('x'.repeat(WRITING_TASK_LIMITS.evidenceChars + 1), 1)] } })).toMatchObject({ ok: false, status: 413 })
    const many = Array.from({ length: WRITING_TASK_LIMITS.evidencePassages + 1 }, (_, index) => passage(PASSAGE_A, index))
    expect(prepareAutopilotSpec(plan, m, { evidence: { 'sec-analiza': many } })).toMatchObject({ ok: false, status: 413 })
    // Zbroj preko granice runa: svaka sekcija je unutar granice zahtjeva, ali ukupno ne stane.
    const chunk = [passage('y'.repeat(WRITING_TASK_LIMITS.evidenceChars - 1), 1)]
    const count = Math.floor(SERVER_AUTOPILOT_EVIDENCE_CHARS / (WRITING_TASK_LIMITS.evidenceChars - 1)) + 1
    const sections = Array.from({ length: count }, (_, index) => ({ ...m.sections[2], id: `sec-dio-${index}`, title: `${index + 2}. Dio`, order: 10 + index }))
    const big = { ...m, sections: [...m.sections, ...sections] }
    const prepared = prepareAutopilotSpec(plan, big, { evidence: Object.fromEntries(sections.map((section) => [section.id, chunk])) })
    expect(prepared).toMatchObject({ ok: false, status: 413 })
  })

  it('odbija zamrznuti kontekst s izmijenjenim ili nekanonskim odlomcima', () => {
    const m = manuscript7()
    const s = spec7(m, approved(), EVIDENCE)
    expect(() => readAutopilotSpec({ ...s, evidence: { 'sec-analiza': [passage(PASSAGE_A, 1, 'src-tudji')] } }, m)).toThrow()
    expect(() => readAutopilotSpec({ ...s, evidence: { 'sec-analiza': [] } }, m)).toThrow(/Odlomci/)
    expect(readAutopilotSpec({ ...s, evidence: { 'sec-analiza': [passage(PASSAGE_A, 1)] } }, m)?.evidence).toEqual({ 'sec-analiza': [passage(PASSAGE_A, 1)] })
  })

  it('poglavlje s punim tekstom svih planiranih izvora je provjereno; isti rad bez odlomaka samo isporučen (negativna kontrola)', async () => {
    const withPassages = await executor7(executionRecoveryFixture().db, { evidence: EVIDENCE }).execute(analizaStep())
    expect(withPassages.autopilotChecks).toMatchObject({ status: 'provjereno', delivered: true, verified: true, coverage: { verdict: 'dovoljno' } })
    const without = await executor7(executionRecoveryFixture().db).execute(analizaStep())
    expect(without.autopilotChecks).toMatchObject({ status: 'isporuceno', verified: false, coverage: { verdict: 'smanjen_opseg' } })
  })

  it('odlomci idu u svako potpoglavlje i u provjeru citata tog poglavlja, ne u druga poglavlja', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { evidence: EVIDENCE })
    await built.execute(analizaStep())
    const parts = built.writer.inputs().map(payloadText)
    expect(parts).toHaveLength(2)
    for (const text of parts) expect(text).toContain(PASSAGE_A)
    expect(payloadText(built.checker.run.mock.calls[0][0])).toContain(PASSAGE_A)
    const zakljucak = executor7(executionRecoveryFixture().db, { evidence: EVIDENCE })
    await zakljucak.execute(step({ agent: 'writing', order: 7, sectionId: 'sec-zakljucak' }))
    expect(payloadText(zakljucak.writer.inputs()[0])).not.toContain(PASSAGE_A)
  })

  it('oporavak s odlomcima vraća naplaćeni dio pod istim ključem i istim ulazom, bez druge naplate', async () => {
    const fixture = executionRecoveryFixture()
    const first = executor7(fixture.db, { evidence: EVIDENCE })
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(analizaStep())).rejects.toThrow()
    const second = executor7(fixture.db, { evidence: EVIDENCE })
    const result = await second.execute(analizaStep())
    expect(second.writer.calls).toEqual(['two'])
    const third = executor7(fixture.db, { evidence: EVIDENCE })
    const replayed = await third.execute(analizaStep())
    expect(third.writer.run).not.toHaveBeenCalled()
    expect(third.checker.run).not.toHaveBeenCalled()
    expect(replayed.output).toBe(result.output)
    expect(replayed.autopilotChecks?.status).toBe('provjereno')
    expect(fixture.debitCount()).toBe(3)
  })

  it('korak izvora kaže za koliko poglavlja su odlomci zamrznuti; poglavlje bez odlomaka zadržava stari oblik konteksta', () => {
    const m = manuscript7()
    const s = spec7(m, approved(), EVIDENCE)
    const sources = planAutopilotStep({ agent: 'sources', sectionId: undefined, order: 2 }, { manuscript: m, spec: s, results: [], runId: RUN })
    expect(sources.mode === 'deterministic' && sources.output).toContain('Odlomci punog teksta zamrznuti su za 1 od 3 poglavlja.')
    const uvod = planAutopilotStep({ agent: 'writing', sectionId: 'sec-uvod', order: 5 }, { manuscript: m, spec: s, results: [], runId: RUN })
    expect(uvod.mode === 'model' && 'evidence' in uvod.context).toBe(false)
    const analiza = planAutopilotStep({ agent: 'writing', sectionId: 'sec-analiza', order: 6 }, { manuscript: m, spec: s, results: [], runId: RUN })
    expect(analiza.mode === 'model' && analiza.context.evidence).toEqual(EVIDENCE['sec-analiza'])
  })
})

// ------------------------------------------------------------------------------------- ciljana revizija (dio B)
// Pokušaj nakon blokirajućeg nalaza prepisuje samo potpoglavlje s nalazom; ostala preuzima iz spremljenog rezultata.

const REV_NOTE = 'Napomena za studenta: dopuni ovo primjerom iz Hrvatske.'
const PREVIOUS_TEXT = `2.1. Stavovi građana\n\n${PART_ONE}\n\n2.2. Uvjetna potpora\n\n${PART_TWO} ${REV_NOTE}`

function previousAttempt(findings: Array<Record<string, unknown>>, overrides: Partial<AgentStepResultPayloadV1> = {}): AgentStepResultPayloadV1 {
  const checks = summarizeChecks({ text: PREVIOUS_TEXT, run: { findings: findings as never, questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null })
  return {
    schemaVersion: 1, kind: 'agent-step-result', materialId: `agent-result:${analizaStep().id}:1`, projectId: PROJECT, runId: RUN,
    stepId: analizaStep().id, agent: 'writing', verifier: 'writing_verifier', stepOrder: 6, sectionId: 'sec-analiza', attempt: 1,
    output: PREVIOUS_TEXT, citations: [], verification: { status: 'needs_revision', issues: [], evidence: [] }, provider: 'anthropic',
    usage: { inputTokens: 10, outputTokens: 20 }, createdAt: NOW, expiresAt: '2099-01-01T00:00:00.000Z', autopilotChecks: checks, ...overrides,
  }
}
const NOTE_FINDING = { id: 'napomena-autoru', source: 'stil', level: 'HARD', category: 'mehanicko', message: 'napomena autoru stoji usred proze rada', excerpt: REV_NOTE, part: 2 }
const claimedKeys = (fixture: ReturnType<typeof executionRecoveryFixture>) => fixture.rpc.mock.calls
  .filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => (params as { p_identity: { requestId: string } }).p_identity.requestId)

// Zivi test kvalitete: popis napomena nakon teksta (RUCNO PROVJERI) ostajao je u tekstu poglavlja (opseg, stil, jedan
// dio provjere citata sa samim napomenama). Napomene se odvajaju od tijela u svakom odgovoru pisanja.
describe('napomene nakon teksta odvojene od poglavlja', () => {
  const NOTES_ONE = '\n\nRUČNO PROVJERI:\n- [PROVJERI STR.] uz Horvat (2020): tvrdnja je iz sažetka.'
  const NOTES_TWO = '\n\nNAKON TEKSTA (RUČNO PROVJERI):\n- [TREBA IZVOR] za podatak o institucijama.'

  it('tijelo ide u poglavlje i provjere, napomene uz rezultat (oba dijela, redom)', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { writer: writer7({ one: PART_ONE + NOTES_ONE, two: PART_TWO + NOTES_TWO }) })
    const result = await built.execute(analizaStep())
    expect(result.output).not.toContain('RUČNO PROVJERI')
    expect(result.output).not.toContain('NAKON TEKSTA')
    expect(result.output).toContain(PART_ONE)
    expect(result.output).toContain(PART_TWO)
    expect(result.answerNotes).toEqual(['[PROVJERI STR.] uz Horvat (2020): tvrdnja je iz sažetka.', '[TREBA IZVOR] za podatak o institucijama.'])
    // Opseg potpoglavlja broji samo tijelo, a provjera citata ne vidi napomene.
    expect(result.autopilotChecks?.parts.map((part) => part.words)).toEqual([PART_ONE, PART_TWO].map((text) => text.split(/\s+/).length))
    expect(payloadText(built.checker.run.mock.calls[0][0])).not.toContain('tvrdnja je iz sažetka')
  })

  it('negativna kontrola: odgovor bez popisa nema napomena ni promjene teksta', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db)
    const result = await built.execute(analizaStep())
    expect(result).not.toHaveProperty('answerNotes')
    expect(result.output).toContain(PART_ONE)
  })
})

describe('dio B: revizija koja stane usred poglavlja', () => {
  it('ne gubi prethodni tekst nedovršenog cilja ni preuzeta potpoglavlja (nalaz pregleda PR-a #118)', async () => {
    const fixture = executionRecoveryFixture()
    let state: 'allowed' | 'unavailable' = 'allowed'
    let clock = CLAIMED_AT + 20_000
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      // Prvi cilj je napisan i placen; za drugi pravila fakulteta ostaju necitljiva dulje od granice odgode.
      state = 'unavailable'
      clock = Date.now() + AUTOPILOT_RULES_DEFERRAL_MAX_MS + 1
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    const findings = [{ ...NOTE_FINDING, id: 'prvi-dio', excerpt: '1200 ispitanika', part: 1 }, NOTE_FINDING]
    const built = executor7(fixture.db, { writer, policy: async () => ({ state }), now: () => clock, previousAttempts: [previousAttempt(findings)] })
    const result = await built.execute(analizaStep(2))
    expect(writer.run).toHaveBeenCalledTimes(1)
    expect(result.output).toBe(PREVIOUS_TEXT)
    expect(result.autopilotChecks?.manual.some((item) => item.id === 'potpoglavlje-prekinuto')).toBe(false)
    expect(result.autopilotChecks?.revision?.rewritten).toEqual([
      { part: 1, applied: true, reasons: [] },
      { part: 2, applied: false, reasons: [REVISION_NOT_FINISHED] },
    ])
    expect(fixture.debitCount()).toBe(1)
  })
})

describe('dio B: ciljana revizija umjesto slijepog ponovnog pisanja', () => {
  it('drugi pokušaj prepisuje samo potpoglavlje s nalazom; prvo ostaje iz prethodnog pokušaja bez poziva i bez naplate', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { previousAttempts: [previousAttempt([NOTE_FINDING])] })
    const result = await built.execute(analizaStep(2))
    expect(built.writer.calls).toEqual(['two'])
    expect(result.output).toBe(`2.1. Stavovi građana\n\n${PART_ONE}\n\n2.2. Uvjetna potpora\n\n${PART_TWO}`)
    const payload = payloadText(built.writer.inputs()[0])
    expect(payload).toContain('CILJANA REVIZIJA')
    expect(payload).toContain('napomena autoru stoji usred proze rada')
    expect(payload).toContain(REV_NOTE)
    // Kraj preuzetog prvog dijela je kontekst drugog, kao da je upravo napisan.
    expect(payload).toContain('1200 ispitanika')
    const keys = claimedKeys(fixture)
    expect(keys).toContain(autopilotPartRequestId(RUN, analizaStep(2), 2))
    expect(keys).not.toContain(autopilotPartRequestId(RUN, analizaStep(2), 1))
    expect(fixture.debitCount()).toBe(2)
    expect(result.autopilotChecks?.revision).toEqual({ fromAttempt: 1, kept: [1], rewritten: [{ part: 2, applied: true, reasons: [] }] })
    expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep(2) }).status).toBe('verified')
  })

  it('negativna kontrola: bez prethodnog pokušaja, uz nalaz bez mjesta ili uz tuđi rezultat poglavlje se piše cijelo', async () => {
    for (const previousAttempts of [[], [previousAttempt([{ ...NOTE_FINDING, part: undefined }])], [previousAttempt([NOTE_FINDING], { stepId: 'drugi-korak' })], [previousAttempt([NOTE_FINDING], { attempt: 2 })]]) {
      const built = executor7(executionRecoveryFixture().db, { previousAttempts })
      await built.execute(analizaStep(2))
      expect(built.writer.calls).toEqual(['one', 'two'])
    }
  })

  it('revizija koja izgubi citat se odbija: ostaje prethodni tekst potpoglavlja i nalaz traži sljedeći pokušaj', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { writer: writer7({ two: 'Potpora ovisi o povjerenju u institucije. Razlike među skupinama su umjerene.' }), previousAttempts: [previousAttempt([NOTE_FINDING])] })
    const result = await built.execute(analizaStep(2))
    expect(result.output).toBe(PREVIOUS_TEXT)
    expect(result.autopilotChecks?.revision?.rewritten).toEqual([{ part: 2, applied: false, reasons: expect.arrayContaining([expect.stringContaining('citati')]) }])
  })

  it('oporavak revizije vraća isti odgovor pod istim ključem i istim ulazom, bez druge naplate', async () => {
    const fixture = executionRecoveryFixture()
    const previousAttempts = [previousAttempt([NOTE_FINDING])]
    const first = executor7(fixture.db, { previousAttempts })
    fixture.faults.add('settle_agent_provider_execution:after')
    await expect(first.execute(analizaStep(2))).rejects.toThrow()
    const second = executor7(fixture.db, { previousAttempts })
    const result = await second.execute(analizaStep(2))
    expect(second.writer.run).not.toHaveBeenCalled()
    const third = executor7(fixture.db, { previousAttempts })
    expect((await third.execute(analizaStep(2))).output).toBe(result.output)
    expect(third.writer.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(2)
  })

  it('kratko nedostupna pravila fakulteta između potpoglavlja odgađaju korak na isti pokušaj umjesto prekida poglavlja', async () => {
    const fixture = executionRecoveryFixture()
    let state: 'allowed' | 'unavailable' = 'allowed'
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      state = 'unavailable'
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    const first = executor7(fixture.db, { writer, policy: async () => ({ state }) })
    await expect(first.execute(analizaStep())).rejects.toBeInstanceOf(AutopilotStepDeferredError)
    expect(fixture.debitCount()).toBe(1)
    // Kratki lease claima odbijenog dijela istjece (bez rezervacije i naplate); nastavak istog pokusaja kad su pravila
    // opet citljiva: prvi dio se vraca bez naplate, pise se samo drugi.
    for (const [key, execution] of fixture.executions) if (execution.status === 'claimed') fixture.executions.delete(key)
    state = 'allowed'
    const resumed = executor7(fixture.db, { policy: async () => ({ state }) })
    const result = await resumed.execute(analizaStep())
    expect(resumed.writer.calls).toEqual(['two'])
    expect(result.autopilotChecks?.manual.some((item) => item.id === 'potpoglavlje-prekinuto')).toBe(false)
    expect(fixture.debitCount()).toBe(3)
  })

  it('odgoda zbog necitljivih pravila je ograničena: nakon granice plaćeni dio se isporučuje uz popis nenapisanih', async () => {
    const fixture = executionRecoveryFixture()
    let state: 'allowed' | 'unavailable' = 'allowed'
    let clock = CLAIMED_AT + 20_000
    const writer = writer7()
    writer.run.mockImplementationOnce(async function* () {
      state = 'unavailable'
      // Pravila ostaju necitljiva dulje od granice, mjereno od kanonskog pokretanja placenog dijela.
      clock = Date.now() + AUTOPILOT_RULES_DEFERRAL_MAX_MS + 1
      yield { type: 'completed' as const, value: { output: PART_ONE, usage: { inputTokens: 100, outputTokens: 200 } } }
    })
    const built = executor7(fixture.db, { writer, policy: async () => ({ state }), now: () => clock })
    const result = await built.execute(analizaStep())
    expect(writer.run).toHaveBeenCalledTimes(1)
    expect(result.output).toContain(PART_ONE)
    const missing = result.autopilotChecks?.manual.find((item) => item.id === 'potpoglavlje-prekinuto')
    expect(missing?.advice).toContain('Pravila fakulteta dulje vrijeme nije moguće provjeriti')
    expect(fixture.debitCount()).toBe(1)
  })

  it('odgoda zbog pravila bez plaćenog dijela u pokušaju (samo preuzeti) ide workeru kao ponovni pokušaj bez troška', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { policy: async () => ({ state: 'unavailable' }), previousAttempts: [previousAttempt([NOTE_FINDING])] })
    const error = await built.execute(analizaStep(2)).catch((caught: unknown) => caught)
    expect(error).not.toBeInstanceOf(AutopilotStepDeferredError)
    expect((error as { retryable?: boolean }).retryable).toBe(true)
    expect(fixture.debitCount()).toBe(0)
  })

  it('negativna kontrola: nedostupna pravila prije prvog dijela ostaju ponovni pokušaj bez troška', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { policy: async () => ({ state: 'unavailable' }) })
    const error = await built.execute(analizaStep()).catch((caught: unknown) => caught)
    expect(error).not.toBeInstanceOf(AutopilotStepDeferredError)
    expect((error as { retryable?: boolean }).retryable).toBe(true)
    expect(fixture.debitCount()).toBe(0)
  })
})

describe('popravak izvora na serveru', () => {
  const WRONG = 'Potpora uvijek ovisi o povjerenju u institucije (Horvat, 2020).'
  const NARROW = 'Potpora često ovisi o povjerenju u institucije (Horvat, 2020).'
  const finding = `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote: WRONG, problem: 'izvor_ne_podupire', relation: 'contextualizes', source: 'I1', note: 'Preširoko.', severity: 'vazno' }] })}<!-- /CITATI:JSON -->`
  const clean = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
  function checkerFor(second = clean) {
    const kinds: string[] = []
    const run = vi.fn(async function* (input: AgentInput) {
      const content = (input.payload as { messages: Array<{ content: string }> }).messages.map((message) => message.content).join('\n')
      const repair = content.includes(SOURCE_REPAIR_TASK_LINE)
      kinds.push(repair ? 'popravak' : 'provjera')
      const output = repair ? JSON.stringify({ popravci: [{ id: 1, radnja: 'ublazi', odlomak: 'P1', recenica: 'Potpora često ovisi o povjerenju u institucije ⟦1⟧.', traziti: true }] }) : kinds.length === 1 ? finding : second
      yield { type: 'completed' as const, value: { output, usage: { inputTokens: 10, outputTokens: 5 } } }
    })
    return { kinds, run, provider: { id: 'anthropic-checks', model: 'checks-model', capabilities: ['text'], run } as AgentProvider }
  }
  function build(fixture: ReturnType<typeof executionRecoveryFixture>, checker: ReturnType<typeof checkerFor>, over: Partial<AutopilotExecutorInput> = {}) {
    const m = manuscript7()
    const writer = writer7({ two: PART_TWO.replace('Potpora ovisi', 'Potpora uvijek ovisi') })
    return createAutopilotExecutor({
      projectId: PROJECT, runId: RUN, userId: 'user-1', contextRevision: executionContextFixture.contextRevision, manuscript: m, spec: spec7(m), results: [],
      providerForRole: (role) => (role === 'checks' ? checker.provider : writer.provider), loadEngineProfile: async () => ({ profile: null, overlay: null }), loadGenerationPolicy: async () => 'allowed',
      billing: { db: fixture.db as unknown as AutopilotExecutorInput['billing']['db'] }, now: () => CLAIMED_AT + 20_000, ...over,
    })
  }

  it('popravi rečenicu, ponovi provjeru i isporuči zapis uz poglavlje, svaki poziv pod svojim ključem', async () => {
    const fixture = executionRecoveryFixture()
    const checker = checkerFor()
    const result = await build(fixture, checker).execute(analizaStep())
    expect(checker.kinds).toEqual(['provjera', 'popravak', 'provjera'])
    expect(result.output).toContain(NARROW)
    expect(result.output).not.toContain(WRONG)
    expect(result.sourceRepair).toMatchObject({ calls: 2, searches: 0, repairs: [{ action: 'ublazeno', before: WRONG, after: NARROW }] })
    expect(isSourceRepairLog(JSON.parse(JSON.stringify(result.sourceRepair)))).toBe(true)
    expect(result.citationCheck).toMatchObject({ status: 'done' })
    expect(parseCitationCheckResponse((result.citationCheck as { output: string }).output, String(result.output))).toEqual({ ok: true, findings: [] })
    const keys = fixture.rpc.mock.calls.filter(([name]) => name === 'claim_agent_provider_execution').map(([, params]) => JSON.stringify(params))
    for (const index of [1, 2]) expect(keys.some((key) => key.includes(autopilotSourceRepairRequestId(RUN, analizaStep(), index)))).toBe(true)
  })

  it('oporavak istog koraka vraća isti tekst bez novog poziva modela', async () => {
    const fixture = executionRecoveryFixture()
    const checker = checkerFor()
    const first = await build(fixture, checker).execute(analizaStep())
    const again = await build(fixture, checker).execute(analizaStep())
    expect(again.output).toBe(first.output)
    expect(again.sourceRepair).toEqual(first.sourceRepair)
    expect(checker.run).toHaveBeenCalledTimes(3)
  })

  it('bez poboljšanja vraća nacrt; granica rada zbraja se iz ranijih poglavlja (negativne kontrole)', async () => {
    const worse = await build(executionRecoveryFixture(), checkerFor(finding.replace(WRONG, NARROW))).execute(analizaStep())
    expect(worse.output).toContain(WRONG)
    expect(worse.sourceRepair?.repairs).toEqual([])
    const checker = checkerFor()
    const earlier = { ...delivered('sec-uvod', 5, 'Uvod.'), sourceRepair: { repairs: [], open: [], calls: REPAIR_LIMITS.callsPerWork, searches: 0 } }
    const capped = await build(executionRecoveryFixture(), checker, { results: [earlier] }).execute(analizaStep())
    expect(checker.kinds).toEqual(['provjera'])
    expect(capped.output).toContain(WRONG)
    expect(capped.sourceRepair).toMatchObject({ calls: 0, stoppedBy: 'granica' })
  })

  it('kad pravilo fakulteta ne dopušta nove pozive ili vremena nema, poglavlje se isporučuje nepromijenjeno', async () => {
    const checker = checkerFor()
    let at = CLAIMED_AT + 20_000
    const late = build(executionRecoveryFixture(), { ...checker, provider: { ...checker.provider, run: async function* (input: AgentInput) { yield* checker.run(input); at = CLAIMED_AT + AUTOPILOT_STEP_LEASE_MS - CITATION_CHECK_RESERVE_MS - 1_000 } } }, { now: () => at })
    const result = await late.execute(analizaStep())
    expect(checker.kinds).toEqual(['provjera'])
    expect(result.output).toContain(WRONG)
    expect(result.citationCheck).toMatchObject({ status: 'done' })
  })
})


describe('odrezan odgovor modela na serveru', () => {
  function cutProvider(output: string) {
    const run = vi.fn(async function* () {
      yield { type: 'completed' as const, value: { output, usage: { inputTokens: 120, outputTokens: 340 }, truncated: true } }
    })
    return { run, provider: { id: 'anthropic-checks', model: 'anthropic-checks-model', capabilities: ['text'], run } as AgentProvider }
  }

  it('korak staje s porukom: naplaćen poziv se namiri, tekst ne ulazi u rad i ne piše se ponovno', async () => {
    const fixture = executionRecoveryFixture()
    const cut = cutProvider('Pola izjav')
    const built = executor({ db: fixture.db, results: [delivered('sec-uvod', 5, 'Uvodni tekst.')], providerForRole: () => cut.provider })
    const exportStep = step({ agent: 'export', order: 11 })
    await expect(built.execute(exportStep)).rejects.toMatchObject({ name: 'TruncatedAnswerError', code: 'invalid_output' })
    // Oporavak istog ključa vraća isti odrezan odgovor: opet odbijen, bez novog poziva i druge naplate.
    await expect(built.execute(exportStep)).rejects.toMatchObject({ name: 'TruncatedAnswerError' })
    expect(cut.run).toHaveBeenCalledTimes(1)
    expect(fixture.debitCount()).toBe(1)
  })

  it('odrezana provjera citata nije nalaz, a plaćeni nacrt se isporučuje', async () => {
    const fixture = executionRecoveryFixture()
    const cut = cutProvider(CHECK_OUTPUT)
    const writer = fakeProvider('anthropic')
    const built = executor({ db: fixture.db, providerForRole: (role) => role === 'checks' ? cut.provider : writer.provider })
    const result = await built.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(result.output).toBe('Tekst poglavlja iz modela.')
    expect(result.citationCheck).toMatchObject({ status: 'failed', message: expect.stringContaining('odrezan') })
    expect(cut.run).toHaveBeenCalledTimes(1)
    // Odrezana provjera je naplaćena, pa se vidi u potrošnji koraka.
    expect(result.usage?.outputTokens).toBeGreaterThanOrEqual(340)
  })

  function cutWriter(cutCalls: number[]) {
    const writer = writer7()
    const whole = writer.run.getMockImplementation()!
    let call = 0
    writer.run.mockImplementation(async function* (input: AgentInput) {
      call += 1
      for await (const event of whole(input)) yield cutCalls.includes(call) ? { ...event, value: { ...event.value, output: 'Pola reče', truncated: true } } : event
    })
    return writer
  }

  it('odrezana ciljana revizija ne blokira korak bez teksta: isporučuje se prethodno poglavlje', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { writer: cutWriter([1]), previousAttempts: [previousAttempt([NOTE_FINDING])] })
    const result = await built.execute(analizaStep(2))
    expect(result.output).toBe(PREVIOUS_TEXT)
    // Odrezani poziv i jedan mehanički popravak (vlastiti ključ, kao i nakon odbijene revizije): svaki naplaćen jednom.
    expect(result).toMatchObject({ provider: 'anthropic', usage: { inputTokens: 200, outputTokens: 400 } })
    expect(built.writer.calls).toEqual(['two', 'fix'])
    expect(result.autopilotChecks?.revision?.rewritten).toEqual([{ part: 2, applied: false, reasons: [REVISION_NOT_FINISHED] }])
    expect(fixture.debitCount()).toBe(2)
    // Nalaz i dalje vrijedi: korak ide na sljedeći pokušaj (najviše tri), ne prolazi kao provjeren.
    expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: analizaStep(2) }).status).toBe('needs_revision')
  })

  it('odrezano drugo potpoglavlje: prvo se isporučuje, odrezan tekst ne, a potrošnja broji oba poziva', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor7(fixture.db, { writer: cutWriter([2]) })
    const result = await built.execute(analizaStep())
    expect(result.output).toContain(PART_ONE)
    expect(result.output).not.toContain('Pola reče')
    expect(result.autopilotChecks?.manual.some((item) => item.id === 'potpoglavlje-prekinuto')).toBe(true)
    expect(result.usage?.outputTokens).toBeGreaterThanOrEqual(400)
  })

  it('negativna kontrola: odrezano prvo potpoglavlje bez ranijeg teksta blokira korak i nosi samo potrošnju', async () => {
    const built = executor7(executionRecoveryFixture().db, { writer: cutWriter([1]) })
    const failure = await built.execute(analizaStep()).catch((error: unknown) => error)
    expect(failure).toMatchObject({ name: 'TruncatedAnswerError', billed: { output: '', provider: 'anthropic', usage: { inputTokens: 100, outputTokens: 200 } } })
    expect(JSON.stringify(failure)).not.toContain('Pola reče')
  })
})

describe('autopilot: cijeli rad u jednom razgovoru (pipelineVersion 3)', () => {
  const STARTED = '2026-09-08T17:59:00.000Z'
  const spec3 = (m = manuscript7(), options: Parameters<typeof prepareAutopilotSpec>[2] = {}) => {
    const prepared = prepareAutopilotSpec(approved(), m, { wholePaper: { startedAt: STARTED }, ...options })
    if (prepared.ok === false) throw new Error(prepared.error)
    return prepared.spec
  }
  const PAPER = {
    schemaVersion: 1 as const, provider: 'anthropic', status: 'incomplete' as const, sourceIds: ['src-1'], sources: [], changes: [],
    texts: [{ sectionId: 'sec-uvod', text: 'Uvod iz rada.' }, { sectionId: 'sec-analiza', text: 'Analiza iz rada.' }],
    unchecked: [{ place: '', reason: 'Pisanje je prekinuto prije kraja.' }, { place: 'Udio je 40 %.', reason: 'Izvor nije dostupan.' }],
  }
  const first = (): AgentStepResultPayloadV1 => ({ ...delivered('sec-uvod', 5, 'Uvod iz rada.'), wholePaper: PAPER })
  const run3 = (results: AgentStepResultPayloadV1[], over: Partial<AutopilotExecutorInput> = {}) => {
    const fixture = executionRecoveryFixture()
    const m = manuscript7()
    return { fixture, ...executor({ db: fixture.db as never, manuscript: m, spec: spec3(m), results, ...over }) }
  }

  it('bira se samo kad je uključen i kad run piše cijeli rad', () => {
    expect(spec3()).toMatchObject({ pipelineVersion: 3, startedAt: STARTED })
    expect(spec7()).toMatchObject({ pipelineVersion: 2 })
    expect(spec3(manuscript7(), { wholePaper: null }).pipelineVersion).toBe(2)
    expect(spec3(manuscript7(), { excludeSectionIds: ['sec-uvod'] })).toMatchObject({ pipelineVersion: 2 })
    // Rad s više vlastitih izvora nego što ih zapis rada prima odbija se prije trošenja, ne pri pohrani.
    const full = manuscript7()
    full.sources = Array.from({ length: 151 }, (_, n) => ({ ...full.sources[0], id: `izvor-${n}` }))
    expect(spec3(full).pipelineVersion).toBe(2)
  })

  it('zamrznuti zapis čita se jednako, a krivotvoren trenutak ili tijek odbija', () => {
    const m = manuscript7()
    const stored = JSON.parse(JSON.stringify(spec3(m)))
    expect(readAutopilotSpec(stored, m)).toEqual(stored)
    expect(() => readAutopilotSpec({ ...stored, startedAt: 'jučer' }, m)).toThrow()
    expect(() => readAutopilotSpec({ ...stored, pipelineVersion: 4 }, m)).toThrow()
  })

  it('ostala poglavlja uzimaju svoj tekst iz rada bez modela i naplate', async () => {
    const { execute, allowUnbilledVerified, fixture, writer } = run3([first()])
    const current = step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' })
    const result = await execute(current)
    expect(result).toMatchObject({ output: 'Analiza iz rada.', provider: 'anthropic', usage: { inputTokens: 0, outputTokens: 0 } })
    expect(allowUnbilledVerified(current, result)).toBe(true)
    expectNothingStarted(fixture)
    expect(writer.run).not.toHaveBeenCalled()
  })

  it('nenapisano poglavlje nije tekst rada, a završni pregled ga navodi uz nepotvrđena mjesta', async () => {
    const { execute } = run3([first()])
    expect(await execute(step({ agent: 'writing', order: 7, sectionId: 'sec-zakljucak' }))).toMatchObject({ provider: AUTOPILOT_PROVIDER })
    const review = await execute(step({ agent: 'review', order: 10 }))
    const audit = parseAuditResponse(String(review.output))
    expect(audit).toMatchObject({ ok: true, findings: [{ severity: 'kriticno', place: '3. Zaključak' }, { place: 'Cijeli rad' }, { quote: 'Udio je 40 %.' }] })
  })

  it('pravila povučena usred leasea zaustavljaju sljedeći odsječak', async () => {
    const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0, cacheWriteInputTokens: 0 }
    // Dug nesažimljiv odgovor popuni odsječak, pa sljedeći potez traži novi.
    const noise = randomBytes(600_000).toString('hex')
    const turn = vi.fn(async () => ({ ok: true as const, stop: 'tool_use' as const, usage, searches: 0, content: [{ type: 'text', text: noise }, { type: 'tool_use', id: '1', name: 'predaj_dio', input: { naslov: 'Uvod', tekst: 'Uvodni tekst.' } }] }))
    const loadGenerationPolicy = vi.fn(async () => (loadGenerationPolicy.mock.calls.length > 1 ? 'unavailable' as const : 'allowed' as const))
    const { execute, fixture } = run3([], { loadGenerationPolicy, wholePaper: { model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '', turn, enabled: () => true } })
    // Nedostupna pravila nisu planirana stanka, pa ostaju vidljiva rasporedivacu.
    await expect(execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))).rejects.toMatchObject({ name: 'AutopilotStepDeferredError', plannedPause: false })
    expect(loadGenerationPolicy).toHaveBeenCalledTimes(2)
    expect(fixture.debitCount()).toBe(1)
  })

  it('isključena zastavica ne pokreće ni ne naplaćuje pisanje', async () => {
    const turn = vi.fn()
    const { execute, fixture } = run3([], { wholePaper: { model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '', turn, enabled: () => false } })
    await expect(execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))).rejects.toMatchObject({ code: 'provider_capability_unavailable' })
    expect(turn).not.toHaveBeenCalled()
    expectNothingStarted(fixture)
  })

  it('prvi korak predaje cijeli rad, a pisac dobiva studentove izvore i plan', async () => {
    const hand = (id: string, naslov: string, tekst: string) => ({ type: 'tool_use', id, name: 'predaj_dio', input: { naslov, tekst } })
    const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0, cacheWriteInputTokens: 0 }
    const long = Array(6000).fill('riječ').join(' ')
    const requests: string[] = []
    const turns = [
      { ok: true as const, stop: 'tool_use' as const, usage, searches: 0, content: [hand('1', 'Uvod', 'Uvodni tekst.'), hand('2', 'Analiza', long), hand('3', 'Zaključak', 'Zaključni tekst.')] },
      { ok: true as const, stop: 'end_turn' as const, usage, searches: 0, content: [{ type: 'text', text: 'gotovo' }] },
      { ok: true as const, stop: 'end_turn' as const, usage, searches: 0, content: [{ type: 'text', text: '{"neprovjereno":[]}' }] },
    ]
    const { execute, fixture } = run3([], { wholePaper: {
      model: getModelSpec('claude-opus-5-6')!, apiKey: 'k', read: async () => '', enabled: () => true,
      turn: async (request) => { requests.push(JSON.stringify(request.messages[0])); return turns.shift()! },
    } })
    const result = await execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(result).toMatchObject({ output: 'Uvodni tekst.', provider: 'anthropic', sectionId: 'sec-uvod', wholePaper: { status: 'checked', texts: [{}, { sectionId: 'sec-analiza' }, { sectionId: 'sec-zakljucak' }] } })
    expect(requests[0]).toContain('Socijalna Europa i građani')
    expect(requests[0]).toContain('Uvjetna potpora')
    expect(fixture.debitCount()).toBe(1)
    expect(verifyAutopilotResult({ ...result, agent: 'writing' }, { step: { agent: 'writing' } }).status).toBe('verified')
  })
})
