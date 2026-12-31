import contract from './gate-contract.json'
import { describe, expect, it, vi } from 'vitest'

import type { AgentResultV1, VerificationResultV1 } from './contracts'
import type { AgentStepRecord } from './run-state'
import type { ManuscriptV1 } from '../manuscript/types'
import { buildPlanReview } from './plan-approval'
import { AgentBillingReconciliationError, AgentInputUnavailableError } from './billing-errors'
import { processClaimedAgentStep } from './worker'
import { GATE_EXCLUDED_STEPS, callGateVerifier, createGateBackedVerifier, gateBoundaryViolations, gateClaims, gateSummaryForStorage, mergeVerification, resolveGateVerifierConfig, type GateVerifierResponse } from './gate-verifier'

const manuscript = { version: 1, id: 'm', title: 't', workType: 'd', meta: {}, sections: [], sources: [] } as unknown as ManuscriptV1
const step = { id: 'step-1', agent: 'writing', attempt: 1, order: 5 } as unknown as AgentStepRecord
const result: AgentResultV1 = { agent: 'writing', output: 'x', citations: [], provider: 'p', usage: { inputTokens: 1, outputTokens: 1 } }
const ok: VerificationResultV1 = { status: 'verified', issues: [], evidence: [] }

describe('gate-verifier', () => {
  it('bez konfiguracije: preskok s informacijom, ili needs_revision kad je obavezan', async () => {
    const soft = createGateBackedVerifier({ config: {}, runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }) })
    expect((await soft(result, { step })).status).toBe('verified')
    expect((await soft(result, { step })).issues[0]?.code).toBe('gate_step_skipped')
    const hard = createGateBackedVerifier({ config: { required: true }, runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }) })
    expect((await hard(result, { step })).status).toBe('needs_revision')
  })

  it('zove servis s wait=1 i tokenom, spaja status i issues', async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://gate.example/v1/verify?wait=1')
      expect((init.headers as Record<string, string>)['x-katedra-worker-token']).toBe('tok')
      const body = JSON.parse(String(init.body))
      expect(body.agent).toBe('writing')
      expect(body.planApproved).toBe(false)
      return new Response(JSON.stringify({ status: 'done', result: { status: 'needs_revision', issues: [{ code: 'gate_finding', step: 'argument', message: 'nema teze', blocking: true }], gate: { faza: 'pisanje', prolaz: false, koraci: [{ korak: 'argument', naziv: 'teza', stanje: 'nalaz', blokira: true }] }, gateExitCode: 1 } }), { status: 200 })
    })
    const summaries: Record<string, unknown>[] = []
    const verify = createGateBackedVerifier({
      config: { url: 'https://gate.example', token: 'tok', fetchImpl: fetchImpl as unknown as typeof fetch },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }), onGateResult: (s) => summaries.push(s),
    })
    const merged = await verify(result, { step })
    expect(merged.status).toBe('needs_revision')
    expect(merged.issues[0]).toMatchObject({ code: 'gate_finding', message: '[gate:argument] nema teze' })
    expect(summaries[0]).toMatchObject({ faza: 'pisanje', prolaz: false })
    expect(JSON.stringify(summaries[0])).not.toContain('nema teze')
  })

  it('pad servisa ne ruši korak: needs_revision s verifier_error', async () => {
    const verify = createGateBackedVerifier({
      config: { url: 'https://gate.example', token: 'tok', fetchImpl: (async () => new Response('x', { status: 503 })) as unknown as typeof fetch },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }),
    })
    const out = await verify(result, { step })
    expect(out.status).toBe('needs_revision')
    expect(out.issues[0]?.code).toBe('verifier_error')
  })

  it('mergeVerification: stroži status pobjeđuje, base failed se ne poziva dalje', () => {
    expect(mergeVerification({ status: 'needs_revision', issues: [], evidence: [] }, { status: 'verified', issues: [] }).status).toBe('needs_revision')
    expect(mergeVerification(ok, { status: 'blocked', issues: [] }).status).toBe('blocked')
    expect(gateSummaryForStorage({ status: 'verified', issues: [] })).toMatchObject({ prolaz: false })
  })

  it('config iz env', () => {
    const c = resolveGateVerifierConfig({ KATEDRA_GATE_VERIFIER_URL: 'https://x', KATEDRA_GATE_VERIFIER_TOKEN: 't', KATEDRA_GATE_VERIFIER_REQUIRED: 'true' })
    expect(c).toMatchObject({ url: 'https://x', token: 't', required: true })
  })
})


describe('gate failure invariants', () => {
  it.each(['unconfigured', 'unavailable'] as const)('preserves blocked citations when the gate is %s', async (failure) => {
    const verify = createGateBackedVerifier({
      config: failure === 'unconfigured' ? { required: true } : {
        url: 'https://gate.example', token: 'tok', fetchImpl: vi.fn().mockRejectedValue(new Error('private manuscript text')),
      },
      runId: 'r', baseVerify: () => ({ ...ok, status: 'blocked', issues: [{ code: 'unverified_source', message: 'Unverified citation' }] }),
      loadContext: async () => ({ manuscript, artifacts: [] }),
    })
    const merged = await verify(result, { step })
    expect(merged.status).toBe('blocked')
    expect(merged.issues).toHaveLength(2)
    expect(JSON.stringify(merged)).not.toContain('private manuscript text')
  })

  it('rejects malformed issue entries instead of accepting a verified response', async () => {
    const verify = createGateBackedVerifier({
      config: { url: 'https://gate.example', token: 'tok', fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: { status: 'verified', issues: [null] } }))) },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }),
    })
    const merged = await verify(result, { step })
    expect(merged.status).toBe('blocked')
    expect(JSON.stringify(merged)).not.toContain('Cannot read')
  })
})


it('sends chapter scope and a legacy plan mapped to manuscript section IDs', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'done', result: passingReport() })))
  const legacyManuscript = { ...manuscript, workType: 's' as const, sections: [{ id: 'chapter-1', kind: 'chapter', title: 'Uvod', order: 0, content: '', targetWords: 600 }] } as unknown as ManuscriptV1
  await callGateVerifier({ url: 'https://gate.example', token: 'fixture', fetchImpl }, {
    runId: 'r', step: { ...step, sectionId: 'chapter-1' }, result, manuscript: legacyManuscript,
    artifacts: [{ artifactId: 'structure', stepId: 'structure', agent: 'structure', verifier: 'structure_verifier', stepOrder: 2, attempt: 1, citations: [],
      output: 'Teza: A test thesis.\n<!-- STRUKTURA:POCETAK -->\n| 1. | Uvod | 2 | Chapter program | source-1 |\n<!-- STRUKTURA:KRAJ -->',
    }],
  })
  const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
  expect(body.sectionId).toBe('chapter-1')
  expect(body.planApproved).toBe(false)
  expect(body.planReady).toBe(true)
  expect(body.plan.chapters).toEqual([{ sectionId: 'chapter-1', title: 'Uvod', pages: 2, content: 'Chapter program', sources: ['source-1'] }])
})

it('aborts a timed-out service and retains the blocking citation result', async () => {
  const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('private upstream timeout detail')), { once: true })
  }))
  const verify = createGateBackedVerifier({
    config: { url: 'https://gate.example', token: 'fixture', timeoutMs: 5, fetchImpl },
    runId: 'r', baseVerify: () => ({ ...ok, status: 'blocked' }), loadContext: async () => ({ manuscript, artifacts: [] }),
  })
  const merged = await verify(result, { step })
  expect(merged.status).toBe('blocked')
  expect(merged.issues[0].code).toBe('verifier_error')
  expect(JSON.stringify(merged)).not.toContain('private upstream')
})

it('sends approval only when stored owner, run and plan revision match the current verified plan', async () => {
  const current = { ...manuscript, projectId: 'project-1', workType: 's' as const }
  const artifacts = [{ artifactId: 'plan-1', stepId: 'planning', agent: 'planning' as const, verifier: 'planning_verifier' as const, stepOrder: 3, attempt: 1 as const, citations: [],
    output: '<!-- PLAN:JSON -->{"thesis":"Thesis","chapters":[{"sectionId":"s1","content":"Program","sources":["src1"]}]}<!-- /PLAN:JSON -->' }]
  const review = buildPlanReview(current, artifacts)
  const planApproval = { schemaVersion: 1, projectId: 'project-1', runId: 'r', approvedBy: 'user-1', planRevision: review.planRevision, approvedAt: '2026-09-01T00:00:00Z' }
  const fetchImpl = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ status: 'done', result: passingReport() })))
  const input = { runId: 'r', userId: 'user-1', step, result, manuscript: current, artifacts, planApproval }
  await callGateVerifier({ url: 'https://gate.example', token: 'fixture', fetchImpl }, input)
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ planReady: true, planApproved: true, planRevision: review.planRevision, planApproval })
  await callGateVerifier({ url: 'https://gate.example', token: 'fixture', fetchImpl }, { ...input, userId: 'other-user' })
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toMatchObject({ planReady: true, planApproved: false, planApproval: null })
})


// RP11: granica Lekte (ISKLJUCENI_KORACI) i sučelje claims_bridgea.
function serviceReturning(response: GateVerifierResponse) {
  return vi.fn().mockImplementation(async () => new Response(JSON.stringify({ status: 'done', result: response })))
}
function passingReport(): GateVerifierResponse {
  const koraci = Object.entries(contract.phases.pisanje).map(([korak, blokira]) => ({
    korak, naziv: korak, blokira, stanje: GATE_EXCLUDED_STEPS[korak] ? 'iskljuceno' : 'ok',
  }))
  return {
    status: 'verified', gateExitCode: 0,
    issues: [{ code: 'gate_step_excluded', step: 'revizije', message: 'forma: Lekta', blocking: false }],
    gate: { schemaVersion: 1, faza: 'pisanje', prolaz: true, koraci,
      sazetak: { ok: koraci.filter((k) => k.stanje === 'ok').length, nalaz: 0, pukao: 0, preskoceno: 0, blokira: [], nepokrenuto: [] } },
  }
}

it('odbija nepotpune i proturječne potvrde bez novog plaćenog pokušaja', async () => {
  const good = passingReport()
  const gate = good.gate!
  const invalid: GateVerifierResponse[] = [
    { status: 'verified', issues: [] },
    { ...good, gateExitCode: 1 },
    { ...good, gate: { ...gate,
      koraci: gate.koraci.map(k => k.blokira && k.stanje === 'ok' ? { ...k, stanje: 'neprimjenjivo' } : k),
      sazetak: { ...gate.sazetak, ok: gate.koraci.filter(k => !k.blokira && k.stanje === 'ok').length },
    } },
    { ...good, gate: { ...gate, schemaVersion: 2 } },
    { ...good, gate: { ...gate, faza: 'predaja' } },
    { ...good, gate: { ...gate, koraci: [] } },
    { ...good, gate: { ...gate, koraci: gate.koraci.slice(1) } },
    { ...good, gate: { ...gate, koraci: gate.koraci.map((k) => k.korak === 'evidence' ? { ...k, stanje: 'planirano' } : k) } },
    { ...good, gate: { ...gate, sazetak: { ...gate.sazetak, blokira: ['evidence'] } } },
    { ...good, issues: [{ code: 'gate_finding', message: 'test', blocking: true }] },
  ]
  for (const bad of invalid) {
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl: serviceReturning(bad) },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }) })
    expect((await verify(result, { step })).status).toBe('blocked')
  }
})

const excludedPravila = passingReport()

describe('gate: granica Lekte (ISKLJUCENI_KORACI)', () => {
  it('koraci forme su isključeni, a ostali koraci sadržaja nisu', () => {
    for (const step of ['pravila', 'odlomci', 'fusnote', 'literatura', 'prikazi', 'metapodaci']) expect(GATE_EXCLUDED_STEPS[step]).toBe('forma: Lekta')
    expect(Object.keys(GATE_EXCLUDED_STEPS)).toEqual(expect.arrayContaining(['revizije', 'motor', 'motor_audit', 'izmjene']))
    for (const step of ['argument', 'evidence', 'plan', 'stil']) expect(Object.hasOwn(GATE_EXCLUDED_STEPS, step)).toBe(false)
    expect(Object.isFrozen(GATE_EXCLUDED_STEPS)).toBe(true)
  })

  it('isključen korak forme ne postaje Katedrin nalaz ni verifier_error', async () => {
    expect(gateBoundaryViolations(excludedPravila)).toEqual([])
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl: serviceReturning(excludedPravila) },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }) })
    const merged = await verify(result, { step })
    expect(merged).toEqual({ status: 'verified', issues: [], evidence: [] })
  })

  it('negativna kontrola: servis koji pokrene korak forme ne daje rezultat, korak staje bez novog plaćenog pokušaja', async () => {
    const ranForm: GateVerifierResponse = { ...excludedPravila, issues: [], gate: { ...excludedPravila.gate!, koraci: [
      { korak: 'pravila', naziv: 'pravila fakulteta', stanje: 'ok', blokira: true },
      { korak: 'argument', naziv: 'teza', stanje: 'ok', blokira: true },
    ] } }
    expect(gateBoundaryViolations(ranForm)).toEqual(['pravila'])
    const summaries: Record<string, unknown>[] = []
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl: serviceReturning(ranForm) },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }), onGateResult: (s) => summaries.push(s) })
    const merged = await verify(result, { step })
    // Kvar konfiguracije, ne prolazni pad: needs_revision bi requeueao korak (novi plaćeni poziv, isti ishod).
    expect(merged.status).toBe('blocked')
    expect(merged.issues).toEqual([{ code: 'verifier_error', message: expect.stringContaining('pripada Lekti') }])
    expect(summaries).toHaveLength(1)
  })

  it('negativna kontrola: nalaz o literaturi iz servisa je prijelaz granice, ne nalaz', () => {
    const literatura: GateVerifierResponse = { status: 'needs_revision', issues: [{ code: 'gate_finding', step: 'literatura', message: 'x', blocking: true }] }
    expect(gateBoundaryViolations(literatura)).toEqual(['literatura'])
    expect(gateBoundaryViolations({ ...literatura, issues: [{ ...literatura.issues[0], step: 'argument' }] })).toEqual([])
  })

  it('blokiran citatni sloj ostaje blokiran i kad servis prijeđe granicu', async () => {
    const ranForm: GateVerifierResponse = { status: 'verified', issues: [{ code: 'gate_finding', step: 'fusnote', message: 'x', blocking: true }] }
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl: serviceReturning(ranForm) },
      runId: 'r', baseVerify: () => ({ ...ok, status: 'blocked' }), loadContext: async () => ({ manuscript, artifacts: [] }) })
    expect((await verify(result, { step })).status).toBe('blocked')
  })
})

describe('gate: profil fakulteta je deterministički ulaz gatea', () => {
  it('pad čitanja profila ne šalje gate bez profila i ne traži reviziju: isti pokušaj čeka, servis se ne zove', async () => {
    const fetchImpl = serviceReturning(passingReport())
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }),
      loadProfileHint: async () => { throw new Error('EIO private path') } })
    const failure = await verify(result, { step }).catch((error: unknown) => error)
    // needs_revision bi requeueao korak: novi, ponovno naplaćen poziv zbog prolaznog pada datoteke.
    expect(failure).toBeInstanceOf(AgentInputUnavailableError)
    expect(failure).toBeInstanceOf(AgentBillingReconciliationError)
    expect(String((failure as Error).message)).not.toContain('EIO')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('worker zadržava isti pokušaj kad profil gatea nije čitljiv: bez completea i bez requeuea', async () => {
    const rpc = vi.fn(async (name: string) => name === 'claim_agent_step'
      ? { data: { step_id: 'step-1', agent: 'writing', verifier: 'writing_verifier', status: 'running', step_order: 4, attempt: 1 }, error: null }
      : { data: { status: 'retrying' }, error: null })
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl: serviceReturning(passingReport()) },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }),
      loadProfileHint: async () => { throw new Error('EIO') } })
    const out = await processClaimedAgentStep({ db: { rpc }, workerId: 'w', runId: 'r' }, {
      execute: async () => ({ output: 'x', citations: [], provider: 'p', usage: { inputTokens: 1, outputTokens: 1 } }), verify })
    expect(out.status).toBe('reconciliation_pending')
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['claim_agent_step'])
  })

  it('negativna kontrola: učitan profil ide servisu', async () => {
    const fetchImpl = serviceReturning(passingReport())
    const verify = createGateBackedVerifier({ config: { url: 'https://gate.example', token: 'tok', fetchImpl },
      runId: 'r', baseVerify: () => ok, loadContext: async () => ({ manuscript, artifacts: [] }),
      loadProfileHint: async () => ({ citation: 'fpzg' }) })
    expect((await verify(result, { step })).status).toBe('verified')
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).profile).toEqual({ citation: 'fpzg' })
  })
})

describe('gate: claims_bridge (sučelje za RP7)', () => {
  const verified = { status: 'verified' as const, claimSupported: 'supported' as const, method: 'independent_gateway' as const, checkedAt: '2026-12-01T00:00:00Z' }
  const claims = [
    { id: 'c1', text: 'Tvrdnja s potvrđenim odlomkom.', citationIds: ['s1'], support: [{ citationId: 's1', quote: 'potvrđeni odlomak', locator: 'str. 4', verification: verified }] },
    { id: 'c2', text: 'Tvrdnja s odlomkom koji je napisao model.', citationIds: ['s2'], support: [{ citationId: 's2', quote: 'izmišljen odlomak' }] },
    { id: 'c3', text: 'Tvrdnja s odbijenim odlomkom.', citationIds: ['s3'], support: [{ citationId: 's3', quote: 'odbijen', verification: { ...verified, status: 'blocked' as const } }] },
  ]

  it('servisu ide samo odlomak koji je passage verifikacija potvrdila; ostale tvrdnje idu bez supporta', () => {
    expect(gateClaims(claims)).toEqual([
      { id: 'c1', text: claims[0].text, citationIds: ['s1'], support: [{ citationId: 's1', quote: 'potvrđeni odlomak', locator: 'str. 4', verification: verified }] },
      { id: 'c2', text: claims[1].text, citationIds: ['s2'], support: [] },
      { id: 'c3', text: claims[2].text, citationIds: ['s3'], support: [] },
    ])
    expect(gateClaims(undefined)).toEqual([])
  })

  it('tijelo zahtjeva nosi prevedene tvrdnje; tvrdnje iz RP7 zamjenjuju one iz rezultata', async () => {
    const fetchImpl = serviceReturning(passingReport())
    await callGateVerifier({ url: 'https://gate.example', token: 'tok', fetchImpl }, { runId: 'r', step, result: { ...result, claims }, manuscript, artifacts: [] })
    const sent = JSON.parse(fetchImpl.mock.calls[0][1].body).agentResult.claims
    expect(sent.map((c: { support: unknown[] }) => c.support.length)).toEqual([1, 0, 0])
    expect(JSON.stringify(sent)).not.toContain('izmišljen odlomak')
    await callGateVerifier({ url: 'https://gate.example', token: 'tok', fetchImpl }, { runId: 'r', step, result: { ...result, claims }, manuscript, artifacts: [], claims: [claims[0]] })
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).agentResult.claims.map((c: { id: string }) => c.id)).toEqual(['c1'])
  })

  it('negativna kontrola: bez prijevoda bi modelov odlomak stigao servisu kao dokaz', () => {
    expect(JSON.stringify({ ...result, claims })).toContain('izmišljen odlomak')
    expect(JSON.stringify({ ...result, claims: gateClaims(claims) })).not.toContain('izmišljen odlomak')
  })
})

it('ne prenosi nepotpunu ili samo formalno potvrđenu potporu preko mosta', () => {
  const support = { citationId: 's1', quote: 'Izvorni odlomak', locator: 'str. 2',
    verification: { status: 'verified' as const, method: 'independent_gateway' as const, checkedAt: '2026-01-01' } }
  const claim = { id: 'q', text: 'Zaključak.', citationIds: ['s1'], support: [support] }
  expect(gateClaims([claim])[0].support).toEqual([])
  expect(gateClaims([{ ...claim, citationIds: ['s1','s2'], support: [{ ...support,
    verification: { ...support.verification, claimSupported: 'supported' } }] }])[0].support).toEqual([])
})
