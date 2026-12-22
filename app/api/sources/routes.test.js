import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveOwnedProjectResult: vi.fn(),
  discoverSources: vi.fn(),
  ingestOpenFullText: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/academic-suite/repositories/projects', () => ({ resolveOwnedProjectResult: mocks.resolveOwnedProjectResult }))
vi.mock('@/lib/server/sources', () => ({ discoverSources: mocks.discoverSources }))
vi.mock('@/lib/server/sources/fulltext', () => ({ ingestOpenFullText: mocks.ingestOpenFullText }))

import { resetSourceLimitsForTests, SOURCE_LIMITS } from '@/lib/server/sources/rate-limit'
import { specFromProfile, resolveEngineProfile } from '@/lib/server/writing-engine'
import { studyLanguages } from '@/lib/server/sources/study-language'
import * as packProfile from '@/lib/agents/pack-profile.server'
import { POST as discover } from './discover/route'
import { POST as fetchRoute } from './fetch/route'
import { linkKey, signWebAnswer } from '@/lib/server/sources/source-link'

const post = (url, body, headers = {}) => new Request(`http://localhost/api/sources/${url}`, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', ...headers }, body: JSON.stringify(body),
})
const VALID = { projectId: 'p1', topic: 'Euroskepticizam u Hrvatskoj', discipline: 'drustvene', workType: 'd' }

beforeEach(() => {
  resetSourceLimitsForTests()
  mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } })
  mocks.resolveOwnedProjectResult.mockResolvedValue({ ok: true, value: { projectId: 'p1' } })
  mocks.discoverSources.mockResolvedValue({ candidates: [], coverage: [], warnings: [] })
})
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

describe('POST /api/sources/discover', () => {
  it('odbija zahtjev iz tudeg izvora prije svega ostalog', async () => {
    const res = await discover(post('discover', VALID, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))
    expect(res.status).toBe(403)
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('traži prijavu', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } })
    expect((await discover(post('discover', VALID))).status).toBe(401)
    expect(mocks.discoverSources).not.toHaveBeenCalled()
  })

  it.each([
    [{ ...VALID, topic: 'ab' }],
    [{ ...VALID, discipline: 'astrologija' }],
    [{ ...VALID, workType: 'x' }],
    [{ ...VALID, limit: 1000 }],
    [{ ...VALID, extraQueries: Array(6).fill('a b c') }],
    [{ ...VALID, extraQueries: [42] }],
    [{ ...VALID, researchQuestion: 42 }],
    [{ ...VALID, researchQuestion: 'x'.repeat(501) }],
    [{ ...VALID, projectId: '' }],
    [[]],
  ])('validira ulaz: %j', async (body) => {
    const res = await discover(post('discover', body))
    expect(res.status).toBe(400)
    expect(mocks.discoverSources).not.toHaveBeenCalled()
  })

  it('projekt mora pripadati korisniku (404) i provjera ne smije biti nedostupna (503)', async () => {
    mocks.resolveOwnedProjectResult.mockResolvedValueOnce({ ok: true, value: null })
    expect((await discover(post('discover', VALID))).status).toBe(404)
    mocks.resolveOwnedProjectResult.mockResolvedValueOnce({ ok: false })
    expect((await discover(post('discover', VALID))).status).toBe(503)
    expect(mocks.discoverSources).not.toHaveBeenCalled()
  })

  it('vraca kandidate i zapis pretrage; spec se gradi na serveru iz teme, struke i vrste rada', async () => {
    const res = await discover(post('discover', { ...VALID, extraQueries: ['populizam'], limit: 20 }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).toMatchObject({ candidates: [], coverage: [], projectId: 'p1' })
    const arg = mocks.discoverSources.mock.calls[0][0]
    expect(arg.topic).toBe(VALID.topic)
    expect(arg.limit).toBe(20)
    expect(arg.extraQueries).toEqual(['populizam'])
    expect(arg.spec.researchPlan.databases.length).toBeGreaterThan(0)
    expect(arg.researchQuestion).toBeUndefined()
  })

  it('istrazivacko pitanje ide u pretragu, a odgovor nosi najmanji broj izvora iz speca na serveru', async () => {
    const res = await discover(post('discover', { ...VALID, researchQuestion: '  Koliko   populizma?  ' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    const arg = mocks.discoverSources.mock.calls[0][0]
    expect(arg.researchQuestion).toBe('Koliko populizma?')
    expect(body.minSources).toBe(arg.spec.minSources.total)
    expect(body.minSources).toBeGreaterThan(0)
  })

  it('profil fakulteta daje minimum izvora iz profila (kao engine), a bez profila i s nepoznatim profilom ostaje zadano struke', async () => {
    const base = await (await discover(post('discover', VALID))).json()
    const withProfile = await (await discover(post('discover', { ...VALID, profileId: 'fpzg-politologija-diplomski', unitId: 'fpzg' }))).json()
    expect(withProfile.minSources).toBe(15)
    expect(mocks.discoverSources.mock.calls[1][0].spec.minSources.total).toBe(15)
    expect(mocks.discoverSources.mock.calls[1][0].spec.minSources.total).not.toBe(base.minSources)
    // Negativne kontrole: nepoznat profil i prazan profil daju isto kao bez profila.
    const unknown = await (await discover(post('discover', { ...VALID, profileId: 'nema-takvog-profila' }))).json()
    expect(unknown.minSources).toBe(base.minSources)
    expect(mocks.discoverSources.mock.calls[2][0].studyText).toBeUndefined()
    expect(mocks.discoverSources.mock.calls[0][0].studyText).toBeUndefined()
    expect(mocks.discoverSources.mock.calls[2][0].spec).toEqual(mocks.discoverSources.mock.calls[0][0].spec)
  })

  it('profil bez minimuma u paketu (efos-zavrsni) prima sloj fakulteta kao engine', async () => {
    const body = { ...VALID, workType: 'z', discipline: 'ekonomija' }
    const plain = await (await discover(post('discover', body))).json()
    const efos = await (await discover(post('discover', { ...body, profileId: 'efos-zavrsni', unitId: 'efos' }))).json()
    const expected = specFromProfile({ ...(await resolveEngineProfile({ profileId: 'efos-zavrsni', unitId: 'efos' })), discipline: 'ekonomija', workType: 'z', topic: VALID.topic })
    expect(efos.minSources).toBe(expected.minSources.total)
    expect(plain.minSources).toBeGreaterThan(0)
  })

  it('studyText nosi profil, oznaku i program, pa studij francuskog daje francuski jezik', async () => {
    await discover(post('discover', { ...VALID, profileId: 'unizd-francuski-diplomski', unitId: 'unizd', program: 'Francuski i frankofonski studiji' }))
    const { studyText } = mocks.discoverSources.mock.calls[0][0]
    expect(studyText).toContain('unizd-francuski-diplomski')
    expect(studyText).toContain('Francuski i frankofonski studiji')
    expect(studyLanguages(studyText).map((l) => l.code)).toEqual(['fr'])
  })

  it('predug ili neispravan profileId odbija s 400 prije pretrage', async () => {
    for (const extra of [{ profileId: 'x'.repeat(301) }, { profileId: 42 }, { unitId: 'x'.repeat(301) }, { program: ['a'] }]) {
      expect((await discover(post('discover', { ...VALID, ...extra }))).status).toBe(400)
    }
    expect(mocks.discoverSources).not.toHaveBeenCalled()
  })

  it('prolazni pad paketa profila je 503 prije rezervacije i pretrage', async () => {
    const spy = vi.spyOn(packProfile, 'packProfileRecord').mockRejectedValueOnce(new Error('EIO'))
    const res = await discover(post('discover', { ...VALID, profileId: 'efos-zavrsni' }))
    spy.mockRestore()
    expect(res.status).toBe(503)
    expect(mocks.discoverSources).not.toHaveBeenCalled()
  })

  it('ogranicava ucestalost po korisniku (429)', async () => {
    for (let i = 0; i < SOURCE_LIMITS.discover.max; i += 1) expect((await discover(post('discover', VALID))).status).toBe(200)
    expect((await discover(post('discover', VALID))).status).toBe(429)
  })

  it('pad registara daje kontrolirani 502 bez curenja detalja', async () => {
    mocks.discoverSources.mockRejectedValueOnce(new Error('secret internal detail'))
    const res = await discover(post('discover', VALID))
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
  })
})

describe('POST /api/sources/fetch', () => {
  it('traži prijavu i projekt', async () => {
    mocks.createClient.mockResolvedValueOnce({ auth: { getUser: async () => ({ data: { user: null } }) } })
    expect((await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))).status).toBe(401)
    mocks.resolveOwnedProjectResult.mockResolvedValueOnce({ ok: true, value: null })
    expect((await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))).status).toBe(404)
  })

  it.each([[{ projectId: 'p1', dois: [] }], [{ projectId: 'p1', dois: ['10.1/a', '10.1/b', '10.1/c'] }], [{ projectId: 'p1', dois: ['nije-doi'] }], [{ projectId: 'p1', dois: [{ url: 'http://x' }] }], [{ projectId: 'p1' }]])('validira ulaz: %j', async (body) => {
    expect((await fetchRoute(post('fetch', body))).status).toBe(400)
    expect(mocks.ingestOpenFullText).not.toHaveBeenCalled()
  })

  it('prima samo DOI: klijentova adresa se ne koristi (trustCandidateUrl=false), uspjeh vraca odlomke i OA podatke', async () => {
    mocks.ingestOpenFullText
      .mockResolvedValueOnce({ ok: true, record: { sourceId: 'src_1', passages: [] }, retrievedAt: 't', pagination: 'listed', location: { via: 'unpaywall', license: 'cc-by', oaStatus: 'gold', version: 'publishedVersion', url: 'https://hidden' } })
      .mockResolvedValueOnce({ ok: false, code: 'not_open_access', attempts: [] })
    const res = await fetchRoute(post('fetch', { projectId: 'p1', dois: ['https://doi.org/10.1000/A', '10.1000/b'], oaPdfUrl: 'https://evil.example/x.pdf' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.results[0]).toMatchObject({ doi: '10.1000/a', ok: true, openAccess: { via: 'unpaywall', license: 'cc-by', pagination: 'listed' } })
    expect(JSON.stringify(json)).not.toContain('hidden')
    expect(json.results[1]).toEqual({ doi: '10.1000/b', ok: false, code: 'not_open_access' })
    for (const [candidate, options] of mocks.ingestOpenFullText.mock.calls) {
      expect(candidate.oaPdfUrl).toBeNull()
      expect(options).toMatchObject({ trustCandidateUrl: false })
    }
    // Jedan zajednicki rok za sve DOI-je, unutar maxDuration (60 s).
    const deadlines = mocks.ingestOpenFullText.mock.calls.map(([, options]) => options.deadline)
    expect(deadlines[0]).toBeTypeOf('number')
    expect(deadlines[1]).toBe(deadlines[0])
    expect(deadlines[0] - Date.now()).toBeLessThanOrEqual(45_000)
  })

  it('djelo bez DOI-ja: prima samo OpenAlex ID, adresu uz njega ignorira, a neispravan ID odbija bez dohvata', async () => {
    mocks.ingestOpenFullText.mockResolvedValue({ ok: false, code: 'not_open_access', attempts: [] })
    const res = await fetchRoute(post('fetch', { projectId: 'p1', works: ['W2605989063'], oaPdfUrl: 'https://evil.example/x.pdf' }))
    expect((await res.json()).results).toEqual([{ openalex: 'W2605989063', ok: false, code: 'not_open_access' }])
    const [candidate, options] = mocks.ingestOpenFullText.mock.calls[0]
    expect(candidate).toEqual({ doi: null, openalexId: 'W2605989063', oaPdfUrl: null, title: '' })
    expect(options).toMatchObject({ trustCandidateUrl: false })
    mocks.ingestOpenFullText.mockClear()
    expect((await fetchRoute(post('fetch', { projectId: 'p1', works: ['https://evil.example/W1'] }))).status).toBe(400)
    expect(mocks.ingestOpenFullText).not.toHaveBeenCalled()
  })

  it('PDF sluzbene domene ide u dohvat s oznakom adrese od klijenta; ostale adrese odbijaju se porukom, bez dohvata', async () => {
    mocks.ingestOpenFullText.mockResolvedValue({ ok: false, code: 'robots_disallowed', attempts: [] })
    const title = 'Smjernice o nadzoru radnika'
    const good = 'https://azop.hr/s.pdf'
    const res = await fetchRoute(post('fetch', { projectId: 'p1', pdfs: [{ url: 'http://169.254.169.254/latest', title }, { url: good, title, type: 'report' }] }))
    expect(res.status).toBe(200)
    const { results } = await res.json()
    expect(results[0]).toMatchObject({ url: 'http://169.254.169.254/latest', ok: false, code: 'forbidden_url', error: expect.stringContaining('Adresa nije dopuštena') })
    expect(results[1]).toEqual({ url: good, ok: false, code: 'robots_disallowed' })
    expect(mocks.ingestOpenFullText).toHaveBeenCalledTimes(1)
    expect(mocks.ingestOpenFullText.mock.calls[0]).toMatchObject([{ doi: null, oaPdfUrl: null, title, type: 'report', webPdfUrl: good }, { trustCandidateUrl: false, clientWebPdf: true }])
  })

  it('neocekivana greska dohvata daje privatni 502 JSON i oslobada mjesto', async () => {
    mocks.ingestOpenFullText.mockRejectedValueOnce(new Error('boom /secret/path'))
    const res = await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
    mocks.ingestOpenFullText.mockResolvedValueOnce({ ok: false, code: 'not_open_access', attempts: [] })
    expect((await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))).status).toBe(200)
  })

  it('ogranicava ucestalost (429)', async () => {
    mocks.ingestOpenFullText.mockResolvedValue({ ok: false, code: 'not_open_access', attempts: [] })
    for (let i = 0; i < SOURCE_LIMITS.fetch.max; i += 1) expect((await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))).status).toBe(200)
    expect((await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'] }))).status).toBe(429)
  })
})

describe('potpisana poveznica: discover pa fetch', () => {
  const PAGE = 'https://udruga.example.org/vodic'
  const TITLE = 'Vodič za nadzor radnika na radnom mjestu'
  const hit = { url: PAGE, title: TITLE, authors: [], year: 2024, venue: null, doi: null, language: 'hr', type: 'izvjestaj', why: 'x' }
  const cand = { id: 'web:x', title: TITLE, authors: [], provider: ['web'], type: 'report', doi: null, url: PAGE, webPageUrl: PAGE }
  const signedHit = (over = {}) => signWebAnswer({ hits: [hit], rejected: 0, searches: 1, queries: [] }, { userId: 'u1', projectId: 'p1', ...over }, linkKey()).hits[0]
  const search = async (web) => {
    mocks.discoverSources.mockResolvedValue({ candidates: [cand], reserve: [], maybe: [], coverage: [], warnings: [] })
    return (await (await discover(post('discover', { ...VALID, web }))).json()).candidates[0]
  }
  const link = (found, over = {}) => ({ ...found.readLink, title: found.title, type: found.type, ...over })
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'tajna-samo-za-test')
    mocks.ingestOpenFullText.mockResolvedValue({ ok: false, code: 'robots_disallowed', attempts: [] })
  })

  it('pogodak iz naše pretrage smije se pročitati s bilo kojeg hosta', async () => {
    const found = await search([signedHit()])
    expect(found.readLink.url).toBe(PAGE)
    expect(found).not.toHaveProperty('webPageUrl')
    const res = await fetchRoute(post('fetch', { projectId: 'p1', links: [link(found)] }))
    expect((await res.json()).results).toEqual([{ url: PAGE, ok: false, code: 'robots_disallowed' }])
    expect(mocks.ingestOpenFullText.mock.calls[0]).toMatchObject([{ doi: null, title: TITLE, type: 'report', webPdfUrl: PAGE }, { trustCandidateUrl: false, signedLink: true }])
  })

  it('otvoreni proxy: adresa bez potpisa, s tuđim ili prerađenim potpisom ne dobiva zahtjev', async () => {
    const found = await search([signedHit()])
    const evil = 'https://napadac.example/x'
    const attempts = [link(found, { url: evil }), link(found, { title: 'Nešto sasvim drugo' }), link(found, { type: 'book' }), link(found, { doi: '10.1000/a' })]
    for (const item of attempts) {
      const { results } = await (await fetchRoute(post('fetch', { projectId: 'p1', links: [item] }))).json()
      expect(results[0]).toMatchObject({ ok: false, code: 'unproven_link' })
    }
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u2' } } }) } })
    expect((await (await fetchRoute(post('fetch', { projectId: 'p1', links: [link(found)] }))).json()).results[0].code).toBe('unproven_link')
    expect((await fetchRoute(post('fetch', { projectId: 'p1', links: [{ url: evil, title: 'Naslov rada' }] }))).status).toBe(400)
    expect(mocks.ingestOpenFullText).not.toHaveBeenCalled()
  })

  it('pogodak koji je klijent sam upisao u pretragu ne postaje poveznica za čitanje', async () => {
    expect(await search([hit])).not.toHaveProperty('readLink')
    expect(await search([signedHit({ userId: 'u2' })])).not.toHaveProperty('readLink')
  })

  it('bez tajne na poslužitelju nema poveznica, a DOI i PDF službenog tijela rade kao prije', async () => {
    const found = await search([signedHit()])
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    expect(await search([hit])).not.toHaveProperty('readLink')
    const res = await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a'], pdfs: [{ url: 'https://azop.hr/s.pdf', title: TITLE }], links: [link(found)] }))
    expect((await res.json()).results.map((r) => r.code)).toEqual(['robots_disallowed', 'robots_disallowed', 'unproven_link'])
    expect(mocks.ingestOpenFullText).toHaveBeenCalledTimes(2)
  })

  it('izvori jednog zahtjeva čitaju se usporedno, a rezultati ostaju redom', async () => {
    let active = 0
    let most = 0
    mocks.ingestOpenFullText.mockImplementation(async () => { active += 1; most = Math.max(most, active); await new Promise((r) => setTimeout(r, 10)); active -= 1; return { ok: false, code: 'not_open_access', attempts: [] } })
    const { results } = await (await fetchRoute(post('fetch', { projectId: 'p1', dois: ['10.1000/a', '10.1000/b', '10.1000/c'] }))).json()
    expect(most).toBe(3)
    expect(results.map((r) => r.doi)).toEqual(['10.1000/a', '10.1000/b', '10.1000/c'])
  })
})
