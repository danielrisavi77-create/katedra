import { describe, expect, it, vi } from 'vitest'

import { createManuscript, createSection, plainTextDocument } from '../manuscript/model'
import type { AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptV1 } from '../manuscript/types'
import { KATEDRA_SYSTEM_BOUNDARY, ACADEMIC_POLICY_GUARD } from '../server/writing-engine/system-boundary'
import {
  AUTOPILOT_OUTPUT_CAPS, AUTOPILOT_PROVIDER, autopilotBillingRequestId, createAutopilotExecutor, planAutopilotStep,
  prepareAutopilotSpec, readAutopilotSpec, verifyAutopilotResult, type AutopilotExecutorInput, type AutopilotRunSpecV1,
} from './autopilot-run'
import type { AgentInput, AgentProvider } from './contracts'
import { executionContextFixture, executionRecoveryFixture } from './execution-recovery.fixture'
import type { AgentGenerationPolicy } from './policy-gate'
import { validateAgentRunContext } from './run-context'
import type { AgentStepRecord } from './run-state'
import type { AgentStepResultPayloadV1 } from './run-result-storage'
import { processClaimedAgentStep } from './worker'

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

function spec(m = manuscript()): AutopilotRunSpecV1 {
  const prepared = prepareAutopilotSpec(PLAN, m)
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
  const policy = vi.fn(async (): Promise<AgentGenerationPolicy> => 'allowed')
  const built = createAutopilotExecutor({
    projectId: PROJECT, runId: RUN, userId: 'user-1', contextRevision: executionContextFixture.contextRevision,
    manuscript: m, spec: spec(m), results: [],
    providerForRole: (role) => role === 'final_review' ? reviewer.provider : writer.provider,
    loadEngineProfile: async () => ({ profile: null, overlay: null }),
    loadGenerationPolicy: policy,
    billing: { db: overrides.db },
    ...overrides,
  })
  return { ...built, writer, reviewer, policy }
}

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
    const prepared = prepareAutopilotSpec(PLAN, written)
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
    expect(fixture.debitCount()).toBe(1)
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
    expect(fixture.debitCount()).toBe(1)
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
    expect(fixture.debitCount()).toBe(1)
    expect(autopilotBillingRequestId(RUN, writingStep)).toBe(`${RUN}:${writingStep.id}:1`)
  })

  it('stops a writing step when the faculty rule blocks generation, without a provider call or charge', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'blocked' })
    await expect(built.execute(step({ agent: 'writing', order: 6, sectionId: 'sec-analiza' }))).rejects.toMatchObject({ code: 'academic_policy_block' })
    expect(built.writer.run).not.toHaveBeenCalled()
    expect(fixture.rpc).not.toHaveBeenCalled()
  })

  it('keeps a review step running under a block but adds the institutional guard, like /api/chat', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'blocked', results: [delivered('sec-uvod', 5, 'Uvodni tekst.')] })
    await built.execute(step({ agent: 'review', order: 10 }))
    const payload = built.reviewer.inputs[0].payload as { system: string }
    expect(payload.system).toBe(`${KATEDRA_SYSTEM_BOUNDARY}\n\n${ACADEMIC_POLICY_GUARD}`)
  })

  it('treats an unreadable policy as a temporary stop, never as permission', async () => {
    const fixture = executionRecoveryFixture()
    const built = executor({ db: fixture.db, loadGenerationPolicy: async () => 'unavailable' })
    await expect(built.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))).rejects.toMatchObject({ retryable: true })
    expect(built.writer.run).not.toHaveBeenCalled()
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
    expect(fixture.debitCount()).toBe(1)
    const again = executor({ db: fixture.db })
    await again.execute(step({ agent: 'writing', order: 5, sectionId: 'sec-uvod' }))
    expect(again.writer.run).not.toHaveBeenCalled()
    expect(fixture.debitCount()).toBe(1)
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
