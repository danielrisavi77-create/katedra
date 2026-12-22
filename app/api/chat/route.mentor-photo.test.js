// /api/chat, zadatak mentor_photo: slika ide provideru bez metapodataka, rezervacija po dimenzijama, naplata kao ostali
// zadaci, a odbijena slika ne troši ni rezervaciju ni poziv providera. Bez mreže.
import { afterEach, describe, expect, it, vi } from 'vitest'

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
import { AI_COST_LIMITS, chargeUnitsForUsage } from '@/lib/ai/cost-policy'
import { JPEG_WITH_GPS } from '@/lib/manuscript/__fixtures__/jpeg'

const project = { projectId: '11111111-1111-4111-8111-111111111111', guestProjectId: 'guest-1' }
const manuscript = { title: 'Naslov', workType: 'd', sections: [{ id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [], meta: {} }
const request = (data = JPEG_WITH_GPS) => new Request('http://localhost/api/chat', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
  body: JSON.stringify({ projectId: project.projectId, task: { kind: 'mentor_photo' }, context: { manuscript, photo: { mediaType: 'image/jpeg', data } } }),
})
const ANSWER = '{"primjedbe":[],"ima_jos":false}'
const provider = () => vi.fn(async () => new Response([
  { type: 'message_start', message: { usage: { input_tokens: 3000 } } },
  { type: 'content_block_delta', delta: { type: 'text_delta', text: ANSWER } },
  { type: 'message_delta', usage: { output_tokens: 200 } },
  { type: 'message_stop' },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')))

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

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

function start() {
  const state = setup()
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-anthropic-key')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('GEMINI_API_KEY', '')
  const fetchMock = provider()
  vi.stubGlobal('fetch', fetchMock)
  return { ...state, fetchMock }
}

describe('POST /api/chat mentor_photo', () => {
  it('šalje jednu očišćenu sliku i naplaćuje stvarnu potrošnju', async () => {
    const { fetchMock, consumed, release } = start()
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(JSON.stringify(ANSWER))
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    const [image, text] = sent.messages[0].content
    expect(image).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } })
    const bytes = Buffer.from(image.source.data, 'base64')
    expect(bytes.includes('KAMERA-TEST') || bytes.includes('Exif')).toBe(false)
    expect(text.text).toContain('P1: 1. Uvod')
    expect(consumed()).toHaveLength(1)
    expect(consumed()[0].p_charged).toBe(chargeUnitsForUsage(sent.model, { inputTokens: 3000, outputTokens: 200 }))
    expect(release).toHaveBeenCalled()
  })

  it('velika slika ne troši dnevni strop: rezervacija je po dimenzijama, ne po duljini zapisa', async () => {
    start()
    // Isti JPEG s ICC segmentima (ostaju u slici): oko 1,3 MB zapisa uz iste dimenzije.
    const raw = Buffer.from(JPEG_WITH_GPS, 'base64')
    const segment = Buffer.alloc(65_004)
    segment.set([0xff, 0xe2, 0xfd, 0xea])
    segment.write('ICC_PROFILE\0', 4, 'latin1')
    const large = Buffer.concat([raw.subarray(0, 2), ...Array(15).fill(segment), raw.subarray(2)]).toString('base64')
    expect(large.length).toBeGreaterThan(1_200_000)
    await (await POST(request())).text()
    await (await POST(request(large))).text()
    const [small, big] = mocks.reserveDistributedRequest.mock.calls.map((call) => call[1].estimatedCharge)
    expect(big).toBe(small)
    expect(big).toBeLessThan(AI_COST_LIMITS.maxDailyCharge / 4)
  })

  it('odbijena slika: bez rezervacije, poziva providera i naplate', async () => {
    const { fetchMock, consumed } = start()
    const response = await POST(request(Buffer.from('%PDF-1.7 nije slika').toString('base64')))
    expect(response.status).toBe(400)
    expect(mocks.reserveDistributedRequest).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(consumed()).toEqual([])
  })

  it('kvota i pristup vrijede i ovdje: odbijena mogućnost staje prije providera', async () => {
    const { fetchMock } = start()
    mocks.resolveProjectCapability.mockResolvedValue({ allowed: false, code: 'pass_required' })
    expect((await POST(request())).status).toBe(402)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
