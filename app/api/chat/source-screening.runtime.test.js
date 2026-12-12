import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  resolveOwnedProject: vi.fn(),
  resolveOwnedProjectResult: vi.fn(async (...args) => ({ ok: true, value: await mocks.resolveOwnedProject(...args) })),
  resolveProjectCapability: vi.fn(),
  validateChatRequest: vi.fn(),
  countChatInputChars: vi.fn(),
  countChatAttachmentChars: vi.fn(),
  isDistributedRateLimitConfigured: vi.fn(),
  releaseRateLimitReservation: vi.fn(async (reservation, onError) => {
    try {
      await reservation.release()
      return true
    } catch (error) {
      onError?.(error, 1)
      return false
    }
  }),
  reserveDistributedRequest: vi.fn(),
  reserveUserRequest: vi.fn(),
  ensureFreeStarterGrant: vi.fn(),
  resolveCapability: vi.fn(),
  loadProcessFactsFromDisk: vi.fn(),
  lookupActiveProjectPass: vi.fn(),
  buildBillingConsumeParams: vi.fn(),
  resolveBillingOutcome: vi.fn(),
  authorizeProjectAiRequest: vi.fn(),
  isAdminOverrideUser: vi.fn(),
  validateCostCeiling: vi.fn(),
  estimateChatCharge: vi.fn(),
  maxAffordableOutputTokens: vi.fn(),
  AI_COST_LIMITS: { maxInputChars: 60_000, maxDailyCharge: 100_000 },
  packReadFails: false,
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
// Stvarni paket profila; samo test prolaznog pada (RP11) ga privremeno obara.
vi.mock('@/lib/agents/pack-profile.server', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, packProfileRecord: async (...args) => {
    if (mocks.packReadFails) throw Object.assign(new Error('EIO'), { code: 'EIO' })
    return actual.packProfileRecord(...args)
  } }
})
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProject: mocks.resolveOwnedProject, resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))
vi.mock('@/lib/product/server-capabilities', () => ({ resolveProjectCapability: mocks.resolveProjectCapability }))
vi.mock('@/lib/chat/validation', () => ({
  validateChatRequest: mocks.validateChatRequest,
  countChatInputChars: mocks.countChatInputChars,
  countChatAttachmentChars: mocks.countChatAttachmentChars,
}))
vi.mock('@/lib/ai/rate-limit', () => ({
  isDistributedRateLimitConfigured: mocks.isDistributedRateLimitConfigured,
  releaseRateLimitReservation: mocks.releaseRateLimitReservation,
  reserveDistributedRequest: mocks.reserveDistributedRequest,
  reserveUserRequest: mocks.reserveUserRequest,
}))
vi.mock('@/lib/limits', () => ({ MIN_BALANCE: 100 }))
vi.mock('@/lib/katedra-free-starter', () => ({ ensureFreeStarterGrant: mocks.ensureFreeStarterGrant }))
vi.mock('@/lib/academic-suite/process-facts', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveCapability: mocks.resolveCapability,
}))
vi.mock('@/lib/academic-suite/process-facts.server', () => ({ loadProcessFactsFromDisk: mocks.loadProcessFactsFromDisk }))
vi.mock('@/lib/academic-suite/repositories/entitlements', () => ({ lookupActiveProjectPass: mocks.lookupActiveProjectPass }))
vi.mock('@/lib/ai/billing-contract', () => ({ buildBillingConsumeParams: mocks.buildBillingConsumeParams, resolveBillingOutcome: mocks.resolveBillingOutcome }))
vi.mock('@/lib/ai/project-access', () => ({ authorizeProjectAiRequest: mocks.authorizeProjectAiRequest }))
vi.mock('@/lib/auth/admin-access', () => ({ isAdminOverrideUser: mocks.isAdminOverrideUser }))
vi.mock('@/lib/ai/cost-policy', async (importOriginal) => ({
  ...(await importOriginal()),
  AI_COST_LIMITS: mocks.AI_COST_LIMITS,
  estimateChatCharge: mocks.estimateChatCharge,
  maxAffordableOutputTokens: mocks.maxAffordableOutputTokens,
  validateCostCeiling: mocks.validateCostCeiling,
}))

import { POST } from './route'
import { screenedSource, TEST_SCREENING_ENV, TEST_SCREENING_KEY } from '@/lib/server/sources/__fixtures__/signed-screen'
import { admitSources, verifyVerdict } from '@/lib/server/sources/verdict-token'
import { VERDICT_FRAME_TYPE } from '@/lib/manuscript/source-verdict'

// Probir relevantnosti na serveru (odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora): presudu daje i potpisuje samo
// ruta nakon naplate, a svaki zadatak s izvorima odbija izvor bez valjanog potpisa za korisnika, projekt i temu.

const project = { projectId: '11111111-1111-4111-8111-111111111111', guestProjectId: 'guest-1' }
const USER = 'user-1'
const TITLE = 'Turizam i održivi razvoj'
const BIND = { userId: USER, projectId: project.projectId }
const registry = { id: 'doi:10.1000/r1', title: 'Održivi turizam u Hrvatskoj', year: '2020', origin: 'registry', verified: false }
const student = { id: 'source-moj', title: 'Moj intervju s ministrom', origin: 'student', verified: false }
const JUSTIFICATION = 'Intervju je primarni izvor o politici turizma koji tema rada izravno analizira.'

/** Snimak izvora kakav šalje klijent (sourceSnapshots): token i obrazloženje, bez prikaznih polja. */
const wire = (source) => {
  const { screening, ...rest } = source
  return screening ? { ...rest, screening: { token: screening.token, ...(screening.override ? { override: screening.override.justification } : {}) } } : rest
}
const manuscript = (sources, title = TITLE) => ({
  title,
  workType: 'z',
  sections: [
    { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: 'Istraživačko pitanje ovog rada.' },
    { id: 'analiza', title: '2. Analiza', kind: 'chapter', text: 'Tekst poglavlja (Horvat, 2020).' },
  ],
  sources: sources.map(wire),
  meta: {},
})
const body = (task, sources, extra = {}, title = TITLE) => ({ projectId: project.projectId, task, context: { manuscript: manuscript(sources, title), ...extra } })
function request(payload) {
  return new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(payload) })
}
const encoder = new TextEncoder()
const sse = (...frames) => new Response(new ReadableStream({
  start(controller) {
    for (const frame of frames) controller.enqueue(encoder.encode(frame))
    controller.close()
  },
}), { status: 200, headers: { 'content-type': 'text/event-stream' } })
const modelText = (text) => sse(
  'data: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":0}}}\n\n',
  `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}\n\n`,
  'data: {"type":"message_delta","usage":{"output_tokens":4}}\n\n',
  'data: {"type":"message_stop"}\n\n',
)
const frames = (raw) => raw.split('\n\n').map((block) => block.split('\n').find((line) => line.startsWith('data:'))).filter(Boolean).map((line) => JSON.parse(line.slice(5)))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-anthropic-key')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('GEMINI_API_KEY', '')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', TEST_SCREENING_ENV.SUPABASE_SERVICE_ROLE_KEY)
  mocks.resolveOwnedProjectResult.mockImplementation(async (...args) => ({ ok: true, value: await mocks.resolveOwnedProject(...args) }))
  mocks.isAdminOverrideUser.mockReturnValue(false)
  mocks.estimateChatCharge.mockReturnValue(1_000)
  mocks.maxAffordableOutputTokens.mockReturnValue(8_192)
  mocks.countChatAttachmentChars.mockReturnValue(0)
  mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, code: 'allowed' })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('POST /api/chat: izvori samo uz potpisanu presudu probira', () => {
  function setupStreaming() {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const rpc = vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null })
    const db = {
      rpc,
      from(table) {
        const query = {
          select() { return query },
          eq() { return query },
          async maybeSingle() {
            if (table === 'katedra_wallets') return { data: { balance: 50_000 }, error: null }
            return { data: { unit_id: 'fpzg', gen: {} }, error: null }
          },
        }
        return query
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
    mocks.loadProcessFactsFromDisk.mockResolvedValue({})
    mocks.resolveCapability.mockReturnValue({ effective: 'allowed', condition: {}, sourceFactId: 'test', stance: 'allowed' })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({
      p_request_id: input.requestId, p_charged: input.charged, p_model: input.model, p_in: input.inputTokens, p_out: input.outputTokens,
    }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const consumed = () => rpc.mock.calls.filter(([name]) => name === 'katedra_consume').map(([, params]) => params)
    return { release, rpc, consumed }
  }

  it('odbija svaki zadatak pisanja s izvorom iz registra bez presude (409, prije rezervacije, bez poziva modela)', async () => {
    for (const task of [{ kind: 'plan' }, { kind: 'chapter_draft', sectionId: 'analiza' }, { kind: 'citation_check', sectionId: 'analiza' }, { kind: 'question', sectionId: 'uvod', instruction: 'Što dalje?' }]) {
      setupStreaming()
      vi.stubGlobal('fetch', vi.fn())
      const response = await POST(request(body(task, [registry], task.kind === 'citation_check' ? { chapterText: 'Tekst poglavlja (Horvat, 2020).' } : {})))
      expect(response.status, task.kind).toBe(409)
      expect(await response.json()).toMatchObject({ reason: 'source_screening_required', sources: [{ id: registry.id, code: 'unscreened' }] })
      expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
      expect(globalThis.fetch).not.toHaveBeenCalled()
      vi.clearAllMocks()
    }
  })

  it('negativna kontrola: isti zadatak s valjanim "da" za korisnika, projekt i temu prolazi', async () => {
    setupStreaming()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelText('Nacrt.')))
    const response = await POST(request(body({ kind: 'chapter_draft', sectionId: 'analiza' }, [screenedSource(registry, TITLE, 'yes', BIND)])))
    expect(response.status).toBe(200)
    await response.text()
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('odbija presudu za drugi projekt, drugog korisnika, drugu temu i izmijenjen ili krivotvoren token', async () => {
    const good = screenedSource(registry, TITLE, 'yes', BIND)
    const flip = (token) => { const parts = token.split('.'); const mac = Buffer.from(parts[2], 'base64url'); mac[0] ^= 1; return `${parts[0]}.${parts[1]}.${mac.toString('base64url')}` }
    const forgedPayload = (token) => { const parts = token.split('.'); return `${parts[0]}.${Buffer.from(JSON.stringify({ d: 'yes', m: 'x', at: '2026-12-12' })).toString('base64url')}.${parts[2]}` }
    const cases = [
      ['drugi projekt', [screenedSource(registry, TITLE, 'yes', { ...BIND, projectId: '22222222-2222-4222-8222-222222222222' })], TITLE],
      ['drugi korisnik', [screenedSource(registry, TITLE, 'yes', { ...BIND, userId: 'user-2' })], TITLE],
      ['druga tema', [good], 'Migracije i tržište rada'],
      ['izmijenjen potpis', [{ ...good, screening: { ...good.screening, token: flip(good.screening.token) } }], TITLE],
      ['krivotvoreni podaci tokena', [{ ...good, screening: { ...good.screening, token: forgedPayload(good.screening.token) } }], TITLE],
      ['izmijenjen naslov izvora', [{ ...good, title: 'Nešto sasvim drugo' }], TITLE],
      ['token prenesen na drugi izvor', [{ ...registry, id: 'doi:10.1000/r2', screening: good.screening }], TITLE],
      ['izvor iz registra preimenovan u studentov', [{ ...good, origin: 'student', screening: { ...good.screening, override: { justification: JUSTIFICATION, at: '' } } }], TITLE],
    ]
    for (const [label, sources, title] of cases) {
      setupStreaming()
      vi.stubGlobal('fetch', vi.fn())
      const response = await POST(request(body({ kind: 'chapter_draft', sectionId: 'analiza' }, sources, {}, title)))
      expect(response.status, label).toBe(409)
      expect(globalThis.fetch, label).not.toHaveBeenCalled()
      vi.clearAllMocks()
    }
  })

  it('izvor iz registra s presudom "ne" ili "možda" nikad ne prolazi, ni uz obrazloženje', async () => {
    for (const verdict of ['no', 'maybe']) {
      setupStreaming()
      vi.stubGlobal('fetch', vi.fn())
      const screened = screenedSource(registry, TITLE, verdict, BIND)
      const response = await POST(request(body({ kind: 'plan' }, [{ ...screened, screening: { ...screened.screening, override: { justification: JUSTIFICATION, at: '' } } }])))
      expect(response.status, verdict).toBe(409)
      expect((await response.json()).sources).toEqual([{ id: registry.id, code: 'not_relevant' }])
      vi.clearAllMocks()
    }
  })

  it('studentov izvor s "ne" prolazi samo uz pisano obrazloženje, a izjava o AI-ju ga deterministički navodi', async () => {
    const blocked = screenedSource(student, TITLE, 'no', BIND)
    setupStreaming()
    vi.stubGlobal('fetch', vi.fn())
    expect((await POST(request(body({ kind: 'plan' }, [blocked])))).status).toBe(409)
    vi.clearAllMocks()

    setupStreaming()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelText('Koristio sam Katedrin AI asistent.')))
    const kept = { ...blocked, screening: { ...blocked.screening, override: { justification: JUSTIFICATION, at: '' } } }
    const response = await POST(request(body({ kind: 'ai_statement' }, [kept], { draftedChapters: 1, totalChapters: 2 })))
    expect(response.status).toBe(200)
    const text = frames(await response.text()).filter((f) => f.type === 'content_block_delta').map((f) => f.delta.text).join('')
    expect(text).toContain('Koristio sam Katedrin AI asistent.')
    expect(text).toContain(`„${student.title}"`)
    expect(text).toContain(JUSTIFICATION)
  })

  it('bez ključa potpisa: probir i zadaci s izvorima 503 (fail closed); zadatak bez izvora radi', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    setupStreaming()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelText('Plan.')))
    expect((await POST(request(body({ kind: 'source_screen' }, [], { sourceScreen: { topic: TITLE, candidates: [{ id: registry.id, title: registry.title }] } })))).status).toBe(503)
    expect((await POST(request(body({ kind: 'plan' }, [screenedSource(registry, TITLE, 'yes', BIND)])))).status).toBe(503)
    expect(globalThis.fetch).not.toHaveBeenCalled()
    const free = await POST(request(body({ kind: 'plan' }, [])))
    expect(free.status).toBe(200)
    await free.text()
  })
})

describe('POST /api/chat source_screen: potpisane presude nakon naplate', () => {
  function setupStreaming() {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
    vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
    const release = vi.fn().mockResolvedValue(undefined)
    const rpc = vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null })
    const db = {
      rpc,
      from(table) {
        const query = {
          select() { return query },
          eq() { return query },
          async maybeSingle() {
            if (table === 'katedra_wallets') return { data: { balance: 50_000 }, error: null }
            return { data: { unit_id: 'fpzg', gen: {} }, error: null }
          },
        }
        return query
      },
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
    mocks.createAdminClient.mockReturnValue(db)
    mocks.resolveOwnedProject.mockResolvedValue(project)
    mocks.validateChatRequest.mockReturnValue({ ok: true })
    mocks.countChatInputChars.mockReturnValue(3)
    mocks.validateCostCeiling.mockReturnValue({ ok: true })
    mocks.isDistributedRateLimitConfigured.mockReturnValue(true)
    mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
    mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
    mocks.loadProcessFactsFromDisk.mockResolvedValue({})
    mocks.resolveCapability.mockReturnValue({ effective: 'allowed', condition: {}, sourceFactId: 'test', stance: 'allowed' })
    mocks.buildBillingConsumeParams.mockImplementation((input) => ({
      p_request_id: input.requestId, p_charged: input.charged, p_model: input.model, p_in: input.inputTokens, p_out: input.outputTokens,
    }))
    mocks.resolveBillingOutcome.mockReturnValue({ state: 'settled', retry: false })
    const consumed = () => rpc.mock.calls.filter(([name]) => name === 'katedra_consume').map(([, params]) => params)
    return { release, rpc, consumed }
  }

  const answer = JSON.stringify({ ocjene: [
    { id: 'doi:10.1000/r1', ocjena: 'da', razlog: 'teorijski okvir održivog turizma' },
    { id: 'doi:10.1000/r2', ocjena: 'ne', razlog: 'druga tema (migracije)' },
    { id: 'doi:10.1000/r3', ocjena: 'da', razlog: 'ok' },
    { id: 'doi:10.1000/izmisljen', ocjena: 'da', razlog: 'model je dodao izvor koji nije dan' },
  ] })
  const candidates = [
    { id: 'doi:10.1000/r1', title: 'Održivi turizam u Hrvatskoj', year: 2020 },
    { id: 'doi:10.1000/r2', title: 'Migracije radne snage', year: 2019 },
    { id: 'doi:10.1000/r3', title: 'Turizam i obala', year: 2018 },
    { id: 'doi:10.1000/r4', title: 'Neocijenjen rad', year: 2017 },
  ]
  const screen = (topic = TITLE) => request(body({ kind: 'source_screen' }, [], { sourceScreen: { topic, candidates } }))

  it('šalje okvir s potpisanim presudama tek nakon naplate; "da" bez razloga postaje "možda", izmišljen i neocijenjen id nemaju presudu', async () => {
    const { rpc } = setupStreaming()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelText(answer)))
    const response = await POST(screen())
    expect(response.status).toBe(200)
    const all = frames(await response.text())
    const frame = all.find((f) => f.type === VERDICT_FRAME_TYPE)
    expect(all.at(-1).type).toBe('message_stop')
    expect(rpc.mock.calls.some(([name]) => name === 'katedra_consume')).toBe(true)
    expect(frame.verdicts.map((v) => [v.id, v.verdict])).toEqual([['doi:10.1000/r1', 'yes'], ['doi:10.1000/r2', 'no'], ['doi:10.1000/r3', 'maybe']])
    // Token iz okvira vrijedi za isti izvor u rukopisu (isti korisnik, projekt, tema) i rukopis s njim prolazi provjeru.
    const r1 = { ...registry, screening: { token: frame.verdicts[0].token, topicKey: frame.topicKey } }
    expect(verifyVerdict(TEST_SCREENING_KEY, { ...BIND, title: TITLE }, r1, r1.screening.token)).toMatchObject({ d: 'yes', m: 'claude-haiku-5-5' })
    expect(admitSources({ title: TITLE, sources: [r1] }, BIND, TEST_SCREENING_KEY)).toEqual({ ok: true, overrides: [] })
    // Negativna kontrola: isti token za drugi projekt ne vrijedi.
    expect(admitSources({ title: TITLE, sources: [r1] }, { ...BIND, projectId: 'drugi' }, TEST_SCREENING_KEY).ok).toBe(false)
  })

  it('pad naplate: nema okvira presuda (izvor ne ulazi), tok završava greškom', async () => {
    const { rpc } = setupStreaming()
    rpc.mockImplementation(async (name) => name === 'katedra_consume' ? { data: null, error: { code: 'XX000' } } : { data: { status: 'pending_reconciliation' }, error: null })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelText(answer)))
    const response = await POST(screen())
    let raw = ''
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    await expect((async () => { for (;;) { const { done, value } = await reader.read(); if (done) break; raw += decoder.decode(value) } })()).rejects.toBeDefined()
    expect(raw).not.toContain(VERDICT_FRAME_TYPE)
  })

  it('tema probira mora biti naslov rada: druga tema 400 prije rezervacije', async () => {
    setupStreaming()
    vi.stubGlobal('fetch', vi.fn())
    const response = await POST(screen('Neka druga tema'))
    expect(response.status).toBe(400)
    expect((await response.json()).reason).toBe('source_screening_topic')
    expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
  })
})
