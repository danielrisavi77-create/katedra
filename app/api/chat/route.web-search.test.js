// /api/chat, zadatak source_web_search: rezervacija s naknadom za pretrage, samo Anthropic model bez prelaska na skuplji,
// klijentu ide samo provjereni JSON (poveznice iz stvarnih rezultata alata), naplata stvarnih tokena i pretraga.
// Tok providera je snimka slozena po dokumentiranom obliku API-ja (lib/server/sources/__fixtures__/web-search/README.md).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  resolveOwnedProject: vi.fn(),
  resolveProjectCapability: vi.fn(),
  reserveDistributedRequest: vi.fn(),
  lookupActiveProjectPass: vi.fn(),
  loadProcessFactsFromDisk: vi.fn(),
  resolveCapability: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({
  resolveOwnedProject: mocks.resolveOwnedProject,
  resolveOwnedProjectResult: async (...args) => ({ ok: true, value: await mocks.resolveOwnedProject(...args) }),
}))
vi.mock('@/lib/product/server-capabilities', () => ({ resolveProjectCapability: mocks.resolveProjectCapability }))
vi.mock('@/lib/ai/rate-limit', () => ({
  isDistributedRateLimitConfigured: () => true,
  releaseRateLimitReservation: async (reservation) => { await reservation.release(); return true },
  reserveDistributedRequest: mocks.reserveDistributedRequest,
  reserveUserRequest: vi.fn(),
}))
vi.mock('@/lib/katedra-free-starter', () => ({ ensureFreeStarterGrant: vi.fn() }))
vi.mock('@/lib/academic-suite/process-facts', async (importOriginal) => ({ ...(await importOriginal()), resolveCapability: mocks.resolveCapability }))
vi.mock('@/lib/academic-suite/process-facts.server', () => ({ loadProcessFactsFromDisk: mocks.loadProcessFactsFromDisk }))
vi.mock('@/lib/academic-suite/repositories/entitlements', () => ({ lookupActiveProjectPass: mocks.lookupActiveProjectPass }))
vi.mock('@/lib/auth/admin-access', () => ({ isAdminOverrideUser: () => false }))

import { POST } from './route'
import { chargeUnitsForUsage } from '@/lib/ai/cost-policy'
import { provenHits } from '@/lib/server/sources/source-link'
import { webSearchFeeUnits, webSearchReservationUsage, WEB_SEARCH_MAX_OUTPUT_TOKENS, WEB_SEARCH_MAX_USES } from '@/lib/server/sources/web-search'

const SSE = readFileSync(path.join(process.cwd(), 'lib/server/sources/__fixtures__/web-search/intergovernmentalizam.sse'), 'utf8')
const project = { projectId: '11111111-1111-4111-8111-111111111111', guestProjectId: 'guest-1' }
const TOPIC = 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike EU'

const manuscript = {
  title: TOPIC, workType: 'd',
  sections: [{ id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' }],
  sources: [], meta: {},
}
const webTask = () => ({
  projectId: project.projectId,
  task: { kind: 'source_web_search' },
  context: { manuscript, sourceScreen: { topic: TOPIC, researchQuestion: 'Kako države članice oblikuju ZVSP?', concepts: ['intergovernmentalizam', 'ZVSP'], language: 'hr' } },
})
const request = (body) => new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) })
const sse = (text) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close() } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })

/** Tekst svih text_delta okvira odgovora rute. */
function deltas(body) {
  return body.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5).trim())).filter((e) => e.delta?.type === 'text_delta').map((e) => e.delta.text)
}

function setup() {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('KATEDRA_PROJECT_LOCKS_ENABLED', 'true')
  vi.stubEnv('KATEDRA_BILLING_RPC_CONTRACT', 'v2')
  const release = vi.fn().mockResolvedValue(undefined)
  const rpc = vi.fn().mockResolvedValue({ data: { status: 'settled' }, error: null })
  const db = {
    rpc,
    from(table) {
      const query = { select() { return query }, eq() { return query }, async maybeSingle() { return table === 'katedra_wallets' ? { data: { balance: 500_000 }, error: null } : { data: { unit_id: 'fpzg', gen: {} }, error: null } } }
      return query
    },
  }
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) } })
  mocks.createAdminClient.mockReturnValue(db)
  mocks.resolveOwnedProject.mockResolvedValue(project)
  mocks.resolveProjectCapability.mockResolvedValue({ allowed: true, code: 'allowed' })
  mocks.reserveDistributedRequest.mockResolvedValue({ allowed: true, release })
  mocks.lookupActiveProjectPass.mockResolvedValue({ ok: true, active: true })
  mocks.loadProcessFactsFromDisk.mockResolvedValue({})
  mocks.resolveCapability.mockReturnValue({ effective: 'allowed', condition: {}, sourceFactId: 'test', stance: 'allowed' })
  const consumed = () => rpc.mock.calls.filter(([name]) => name === 'katedra_consume').map(([, params]) => params)
  return { release, consumed }
}

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-anthropic-key')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key')
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/chat source_web_search', () => {
  it('rezervira tokene svih koraka I naknadu za sve dopustene pretrage, prije poziva providera', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const response = await POST(request(webTask()))
    await response.text()
    const reserved = mocks.reserveDistributedRequest.mock.calls[0][1].estimatedCharge
    const floor = chargeUnitsForUsage('claude-haiku-5-5', webSearchReservationUsage(0, WEB_SEARCH_MAX_OUTPUT_TOKENS)) + webSearchFeeUnits(WEB_SEARCH_MAX_USES)
    expect(reserved).toBeGreaterThan(floor)
    expect(mocks.reserveDistributedRequest.mock.invocationCallOrder[0]).toBeLessThan(globalThis.fetch.mock.invocationCallOrder[0])
  })

  it('zove samo Anthropic model uloge checks s alatom web_search', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const response = await POST(request(webTask()))
    await response.text()
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body)
    expect(globalThis.fetch.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/messages')
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.tools).toEqual([expect.objectContaining({ type: 'web_search_20250305', name: 'web_search', max_uses: WEB_SEARCH_MAX_USES })])
    expect(body.output_config).toEqual({ effort: 'low' })
    expect(body.max_tokens).toBe(WEB_SEARCH_MAX_OUTPUT_TOKENS + 6_144)
    expect(response.headers.get('x-katedra-task')).toBe('source_web_search')
  })

  it('klijentu ide jedan okvir s provjerenim JSON-om: bez izmisljene, ubacene ni blokirane poveznice i bez sirovog teksta modela', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const response = await POST(request(webTask()))
    const text = deltas(await response.text())
    expect(text).toHaveLength(1)
    const answer = JSON.parse(text[0])
    expect(answer.hits.map((h) => h.url)).toContain('https://hrcak.srce.hr/clanak/312345')
    expect(answer).toMatchObject({ searches: 2, rejected: 4 })
    expect(text[0]).not.toMatch(/evil\.example|clanak\/999999|wikipedia|Pretražit ću|"admin":true/)
  })

  it('svaki pogodak nosi potpis podrijetla za ovog korisnika i projekt; bez tajne potpisa nema, a pogoci ostaju', async () => {
    setup()
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'tajna-samo-za-test')
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const run = async () => JSON.parse(deltas(await (await POST(request(webTask()))).text())[0]).hits
    const hits = await run()
    const binding = { userId: 'user-1', projectId: project.projectId }
    expect(hits.length).toBeGreaterThan(0)
    expect(provenHits(hits, binding).size).toBe(hits.length)
    expect(provenHits(hits, { ...binding, userId: 'user-2' }).size).toBe(0)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const plain = await run()
    expect(plain.map((h) => h.url)).toEqual(hits.map((h) => h.url))
    expect(plain.every((h) => h.token === undefined)).toBe(true)
  })

  it('negativna kontrola: isti tok kao obicno pitanje prosljeduje sirovi tekst modela (zato web pretraga skuplja i provjerava)', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const response = await POST(request({ projectId: project.projectId, capability: 'contextual_ai', messages: [{ role: 'user', content: 'Bok' }] }))
    expect(deltas(await response.text()).join('')).toContain('evil.example')
  })

  it('naplacuje stvarne tokene i stvarne pretrage (2, neuspjela se ne broji), nikad iznad rezervacije', async () => {
    const { consumed, release } = setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(SSE)))
    const response = await POST(request(webTask()))
    await response.text()
    const expected = chargeUnitsForUsage('claude-haiku-5-5', { inputTokens: 38_450, outputTokens: 1_210 }) + webSearchFeeUnits(2)
    expect(consumed()).toEqual([expect.objectContaining({ p_model: 'claude-haiku-5-5', p_in: 38_450, p_out: 1_210, p_charged: expected })])
    expect(expected).toBeLessThanOrEqual(mocks.reserveDistributedRequest.mock.calls[0][1].estimatedCharge)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('ne prelazi na skuplji ni drugi model kad Haiku padne prije prvog bajta; rezervacija se oslobada', async () => {
    const { release, consumed } = setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('overloaded', { status: 529 })))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await POST(request(webTask()))
    expect(response.status).toBe(502)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(consumed()).toEqual([])
  })

  it('bez Anthropic kljuca: 503 prije rezervacije, nikad Gemini s alatom', async () => {
    setup()
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    vi.stubGlobal('fetch', vi.fn())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await POST(request(webTask()))
    expect(response.status).toBe(503)
    expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('premali budzet: 402 prije poziva providera (naknada se ne smanjuje kracim izlazom)', async () => {
    setup()
    mocks.createAdminClient.mockReturnValue({
      rpc: vi.fn(),
      from(table) {
        const query = { select() { return query }, eq() { return query }, async maybeSingle() { return table === 'katedra_wallets' ? { data: { balance: 10_000 }, error: null } : { data: { unit_id: 'fpzg', gen: {} }, error: null } } }
        return query
      },
    })
    vi.stubGlobal('fetch', vi.fn())
    const response = await POST(request(webTask()))
    expect(response.status).toBe(402)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})

describe('POST /api/chat odrezan odgovor', () => {
  it('javlja katedra_truncated bez message_stop i rezultata, a potrošnju naplaćuje kao i inače', async () => {
    const { consumed } = setup()
    const cut = SSE.replace('"stop_reason": "end_turn"', '"stop_reason": "max_tokens"')
    expect(cut).not.toBe(SSE)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => sse(cut)))
    const body = await (await POST(request(webTask()))).text()
    expect(body).toContain('katedra_truncated')
    expect(body).not.toContain('message_stop')
    expect(deltas(body)).toEqual([])
    expect(consumed()).toEqual([expect.objectContaining({ p_in: 38_450, p_out: 1_210 })])
  })
})
