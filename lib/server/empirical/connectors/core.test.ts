import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { provenanceIdMatches, provenanceProblems } from '../../../empirical/provenance'
import { SOURCE_POLICY_ROWS } from '../../../empirical/source-policy'
import { createThrottleState } from '../../sources/http'
import { createGuardedFetch } from '../../sources/safe-fetch'
import { contactEmail, empiricalUserAgent, fetchRegistered, isBotChallenge, normalizeSeriesRequest, observationsMatchQuery, periodRange, type RegisteredFetchOutcome, type RobotsEntry } from './core'
import { fixtureBytes, NO_ROBOTS, testContext, type FakeRoutes } from './testing'

const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?format=JSON&lang=EN&geo=HR'
const ROBOTS = 'https://ec.europa.eu/robots.txt'
const JSON_BODY = '{"version":"2.0","class":"dataset"}'
const ok = { status: 200, headers: { 'content-type': 'application/json' }, body: JSON_BODY }
const eurostatRobots = { status: 200, headers: { 'content-type': 'text/plain; charset=UTF-8' }, body: fixtureBytes('ec-europa-robots.txt') }
const opts = { operation: 'series' as const, datasetCode: 'nama_10_gdp', accept: 'application/json', maxBytes: 1024 * 1024 }

function failure(outcome: RegisteredFetchOutcome) {
  if (outcome.ok) throw new Error('očekivan pad')
  return (outcome as Extract<RegisteredFetchOutcome, { ok: false }>).log
}

async function run(routes: FakeRoutes, url = API, extra = {}) {
  const { ctx, log, sleeps } = testContext(routes, extra)
  const outcome = await fetchRegistered('eurostat', url, opts, ctx)
  return { outcome, log, sleeps }
}

describe('preduvjeti: bez zastavice, kontakta ili retka registra nema zahtjeva', () => {
  it('isključena zastavica: module_disabled, nula zahtjeva', async () => {
    const { outcome, log } = await run({ [API]: ok }, API, { env: { KATEDRA_CONTACT_EMAIL: 'kontakt@katedra.test' } })
    expect(failure(outcome)).toMatchObject({ reason: 'module_disabled' })
    expect(log).toHaveLength(0)
  })

  it('bez KATEDRA_CONTACT_EMAIL: contact_missing, nula zahtjeva', async () => {
    for (const env of [{ KATEDRA_EMPIRICAL_MODULE: 'true' }, { KATEDRA_EMPIRICAL_MODULE: 'true', KATEDRA_CONTACT_EMAIL: '  ' }, { KATEDRA_EMPIRICAL_MODULE: 'true', KATEDRA_CONTACT_EMAIL: 'nije-adresa' }]) {
      const { outcome, log } = await run({ [API]: ok }, API, { env })
      expect(failure(outcome)).toMatchObject({ reason: 'contact_missing' })
      expect(log).toHaveLength(0)
    }
  })

  it('host izvan registra: not_in_policy, nula zahtjeva', async () => {
    const url = 'https://example.org/eurostat/api/dissemination/x'
    const { outcome, log } = await run({ [url]: ok }, url)
    expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', code: 'not_in_policy', host: 'example.org' })
    expect(log).toHaveLength(0)
  })

  it('zabranjeni izvor (novinski portal): not_in_policy s razlogom forbidden', async () => {
    const url = 'https://www.index.hr/vijesti/clanak.aspx'
    const { outcome, log } = await run({ [url]: ok }, url)
    expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', code: 'forbidden' })
    expect(log).toHaveLength(0)
  })

  it('URL drugog izvora iz registra ne ide kroz konektor Eurostata', async () => {
    const url = 'https://api.worldbank.org/v2/indicator/NY.GDP.MKTP.CD?format=json'
    const { outcome, log } = await run({ [url]: ok }, url)
    expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', code: 'other_source' })
    expect(log).toHaveLength(0)
  })

  it('putanja izvan prefiksa istog hosta: not_in_policy (path_not_allowed)', async () => {
    const url = 'https://ec.europa.eu/eurostat/web/main/data'
    const { outcome, log } = await run({ [url]: ok }, url)
    expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', code: 'path_not_allowed' })
    expect(log).toHaveLength(0)
  })
})

describe('preusmjeravanja: sourceAccessGuard na svakom skoku', () => {
  const redirect = (location: string) => ({ status: 302, headers: { location } })

  it('preusmjeravanje izvan prefiksa ruši dohvat prije drugog zahtjeva', async () => {
    const target = 'https://ec.europa.eu/eurostat/web/main/data'
    const { outcome, log } = await run({ [ROBOTS]: eurostatRobots, [API]: redirect(target), [target]: ok })
    expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', code: 'path_not_allowed', redirected: true })
    expect(log.map((l) => l.url)).not.toContain(target)
  })

  it('preusmjeravanje na drugi host, na http i na kodiranu putanju se odbija', async () => {
    for (const target of [
      'https://evil.example/eurostat/api/dissemination/x',
      'http://ec.europa.eu/eurostat/api/dissemination/x',
      'https://ec.europa.eu/eurostat/api/dissemination/..%2f..%2fweb/x',
      'https://api.worldbank.org/v2/indicator/X?format=json',
    ]) {
      const { outcome, log } = await run({ [ROBOTS]: eurostatRobots, [API]: redirect(target), [target]: ok })
      expect(failure(outcome)).toMatchObject({ reason: 'not_in_policy', redirected: true })
      expect(log.map((l) => l.url)).not.toContain(new URL(target).toString())
    }
  })

  it('kontrola: preusmjeravanje unutar prefiksa prolazi, podrijetlo je za zadnji skok', async () => {
    const target = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?format=JSON&lang=EN&geo=HR&x=1'
    const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: redirect(target), [target]: ok })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.provenance.url).toContain('x=1')
  })
})

describe('odgovor: podrijetlo samo za 200 s nepraznim tijelom dopuštene vrste', () => {
  it('uspjeh: zapis podrijetla s licencom iz registra, hash sirovih bajtova i robots stanjem', async () => {
    const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: ok })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const row = SOURCE_POLICY_ROWS.find((r) => r.id === 'eurostat')!
    const record = outcome.provenance
    expect(record).toMatchObject({ sourcePolicyId: 'eurostat', policyVerifiedAt: row.verifiedAt, licence: row.licence, httpStatus: 200, robots: 'allowed', bytes: JSON_BODY.length, archive: null, retrievedAt: '2026-12-12T10:00:00.000Z' })
    expect(record.sha256).toBe(createHash('sha256').update(JSON_BODY).digest('hex'))
    expect(provenanceProblems(record)).toEqual([])
    expect(await provenanceIdMatches(record)).toBe(true)
  })

  it('robots.txt 404 daje stanje not_found', async () => {
    const { outcome } = await run({ [ROBOTS]: NO_ROBOTS, [API]: ok })
    expect(outcome.ok && outcome.provenance.robots).toBe('not_found')
  })

  it('robots.txt koji zabranjuje putanju: robots_disallowed, API se ne dohvaća', async () => {
    const { outcome, log } = await run({ [ROBOTS]: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /eurostat/api/\n' }, [API]: ok })
    expect(failure(outcome)).toMatchObject({ reason: 'robots_disallowed' })
    expect(log.map((l) => l.url)).toEqual([ROBOTS])
  })

  it('robots.txt nedostupan (500): fetch_failed, zatvoreno pri kvaru', async () => {
    const { outcome, log } = await run({ [ROBOTS]: { status: 500, body: 'x' }, [API]: ok })
    expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'robots_unavailable' })
    expect(log.map((l) => l.url)).toEqual([ROBOTS])
  })

  it('non-200 (500, 404, 206) je fetch_failed bez podrijetla', async () => {
    for (const status of [500, 404, 206]) {
      const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status, headers: { 'content-type': 'application/json' }, body: JSON_BODY } })
      expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', httpStatus: status })
    }
    // 2xx koji nije 200 (djelomičan ili nepotvrđen sadržaj) zaustavlja provjera statusa, prije podrijetla.
    for (const status of [203, 206]) {
      const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status, headers: { 'content-type': 'application/json' }, body: JSON_BODY } })
      expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'non_200', httpStatus: status })
    }
  })

  it('prazno tijelo uz 200 je fetch_failed (empty_body)', async () => {
    const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status: 200, headers: { 'content-type': 'application/json' }, body: '' } })
    expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'empty_body' })
  })

  it('WAF izazov (202 bez tijela, x-amzn-waf-action) se ne rješava: fetch_failed waf_challenge', async () => {
    const { outcome, log } = await run({ [ROBOTS]: eurostatRobots, [API]: { status: 202, headers: { 'x-amzn-waf-action': 'challenge', 'content-type': 'text/html' }, body: '' } })
    expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'waf_challenge', httpStatus: 202 })
    // Nema ponovnog pokušaja ni drugog zahtjeva prema API-ju.
    expect(log.filter((l) => l.url.startsWith(API))).toHaveLength(1)
  })

  it('Cloudflare izazov (403 ili 200 s cf-mitigated) je waf_challenge', async () => {
    for (const status of [403, 200]) {
      const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, body: '<html>Just a moment</html>' } })
      expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'waf_challenge' })
    }
  })

  it('HTML umjesto podataka (vrsta sadržaja izvan retka) je wrong_content_type', async () => {
    const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<html></html>' } })
    expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'wrong_content_type' })
  })

  it('pad mreže je redak dnevnika, ne iznimka', async () => {
    const { ctx } = testContext({}, { fetchImpl: (async () => { throw new TypeError('fetch failed') }) as typeof fetch })
    const outcome = await fetchRegistered('eurostat', API, opts, ctx)
    expect(failure(outcome)).toMatchObject({ reason: 'fetch_failed', code: 'robots_unavailable' })
    const robotsOnly = (async (input: RequestInfo | URL) => {
      if (String(input) === ROBOTS) return new Response(eurostatRobots.body as BodyInit, { status: 200, headers: eurostatRobots.headers })
      throw new TypeError('fetch failed')
    }) as typeof fetch
    const second = testContext({}, { fetchImpl: robotsOnly })
    expect(failure(await fetchRegistered('eurostat', API, opts, second.ctx))).toMatchObject({ reason: 'fetch_failed', code: 'network', httpStatus: null })
  })

  it('dnevnik nema URL s upitom ni sadržaj odgovora', async () => {
    const { outcome } = await run({ [ROBOTS]: eurostatRobots, [API]: { status: 500, body: 'tajni sadržaj' } })
    const text = JSON.stringify(failure(outcome))
    expect(text).not.toContain('?')
    expect(text).not.toContain('tajni')
    expect(text).not.toContain('geo=HR')
  })
})

describe('User-Agent i razmak zahtjeva', () => {
  it('svaki zahtjev (i robots.txt) nosi "Katedra/1.0 (+mailto:kontakt)"', async () => {
    const { log } = await run({ [ROBOTS]: eurostatRobots, [API]: ok })
    expect(log).toHaveLength(2)
    for (const entry of log) expect(entry.headers['user-agent']).toBe('Katedra/1.0 (+mailto:kontakt@katedra.test)')
    expect(empiricalUserAgent('a@b.hr')).toBe('Katedra/1.0 (+mailto:a@b.hr)')
    expect(contactEmail({ KATEDRA_CONTACT_EMAIL: ' a@b.hr ' })).toBe('a@b.hr')
    expect(contactEmail({ KATEDRA_CONTACT_EMAIL: 'a@b.hr) evil' })).toBeNull()
  })

  it('razmak između zahtjeva istom izvoru je minIntervalMs retka', async () => {
    const row = SOURCE_POLICY_ROWS.find((r) => r.id === 'eurostat')!
    const { ctx, sleeps } = testContext({ [ROBOTS]: eurostatRobots, [API]: ok })
    await fetchRegistered('eurostat', API, opts, ctx)
    await fetchRegistered('eurostat', API, opts, ctx)
    // robots, API, (robots iz predmemorije nema), API: svaki sljedeći zahtjev čeka puni razmak retka.
    expect(sleeps.length).toBeGreaterThanOrEqual(2)
    for (const ms of sleeps) expect(ms).toBe(row.access.minIntervalMs)
  })
})

describe('provjera zahtjeva serije', () => {
  it('traži izričite dimenzije i valjane kodove', () => {
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: {} })).toThrow(/izričite/)
    expect(() => normalizeSeriesRequest({ dataset: 'x/../y', dimensions: { geo: ['HR'] } })).toThrow()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR&unit=X'] } })).toThrow()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: [] } })).toThrow()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: JSON.parse('{"__proto__":["A"]}') })).toThrow()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR'] }, timeFrom: '2024', timeTo: '2020' })).toThrow()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR'] }, timeFrom: '24' })).toThrow()
    expect(normalizeSeriesRequest({ dataset: 'x', dimensions: { unit: ['A'], geo: ['HR', 'HR'] }, timeFrom: '2020' })).toEqual({ dimensions: { geo: ['HR'], unit: ['A'] }, timeFrom: '2020', timeTo: null })
  })

  it('isBotChallenge prepoznaje AWS i Cloudflare izazov, a obični 200 nije izazov', () => {
    expect(isBotChallenge(202, new Headers())).toBe(true)
    expect(isBotChallenge(200, new Headers({ 'x-amzn-waf-action': 'captcha' }))).toBe(true)
    expect(isBotChallenge(200, new Headers({ 'content-type': 'application/json' }))).toBe(false)
  })
})

// Regresije iz pregleda PR-a #130.
describe('pregled #130: robots.txt samo iz pravog odgovora', () => {
  it('izazov zaštite od botova ili HTML umjesto robots.txt: robots_unavailable, API se ne dohvaća', async () => {
    for (const robots_ of [
      [{ status: 202, headers: { 'x-amzn-waf-action': 'challenge' }, body: '' }, 'waf_challenge'],
      [{ status: 200, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, body: '<html>Just a moment</html>' }, 'waf_challenge'],
      [{ status: 200, headers: { 'content-type': 'text/html' }, body: '<html>prijava</html>' }, 'robots_unavailable'],
      [{ status: 404, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, body: '' }, 'waf_challenge'],
    ] as const) {
      const [robots, code] = [robots_[0], robots_[1]]
      const { outcome, log } = await run({ [ROBOTS]: robots, [API]: ok })
      expect(failure(outcome), JSON.stringify(robots.headers)).toMatchObject({ reason: 'fetch_failed', code })
      expect(log.map((l) => l.url)).not.toContain(API)
    }
    // Kontrola: pravi robots.txt (200, text/plain) i obični 404 propuštaju dohvat.
    expect((await run({ [ROBOTS]: eurostatRobots, [API]: ok })).outcome.ok).toBe(true)
    expect((await run({ [ROBOTS]: NO_ROBOTS, [API]: ok })).outcome.ok).toBe(true)
  })

  it('preusmjeravanje robots.txt na port, korisničke podatke ili upit se odbija', async () => {
    for (const location of ['https://ec.europa.eu:8443/robots.txt', 'https://u:p@ec.europa.eu/robots.txt', 'https://ec.europa.eu/robots.txt?x=1']) {
      const { outcome, log } = await run({ [ROBOTS]: { status: 302, headers: { location } }, [API]: ok })
      expect(failure(outcome), location).toMatchObject({ code: 'robots_unavailable' })
      expect(log).toHaveLength(1)
    }
  })
})

describe('pregled #130: razdoblja u punoj granulaciji', () => {
  const obs = (time: string) => ({ geo: 'HR', geoLabel: null, time, unit: null, unitLabel: null, value: 1, status: null, dimensions: {} })
  const geo = (o: { geo: string | null }, d: string) => (d === 'geo' ? o.geo : undefined)
  const q = (timeFrom: string | null, timeTo: string | null) => ({ dimensions: { geo: ['HR'] }, timeFrom, timeTo })

  it('tromjesečje, mjesec i godina prema granicama', () => {
    expect(observationsMatchQuery([obs('2023-Q1')], q('2023-Q3', '2023-Q4'), geo)).toBe(false)
    expect(observationsMatchQuery([obs('2023-Q3'), obs('2023-Q4')], q('2023-Q3', '2023-Q4'), geo)).toBe(true)
    expect(observationsMatchQuery([obs('2023-06')], q('2023-07', null), geo)).toBe(false)
    expect(observationsMatchQuery([obs('2023M07')], q('2023-07', '2023-07'), geo)).toBe(true)
    expect(observationsMatchQuery([obs('2021'), obs('2023')], q('2021', '2023'), geo)).toBe(true)
    expect(observationsMatchQuery([obs('2024')], q('2021', '2023'), geo)).toBe(false)
    // Nepoznat zapis razdoblja uz zadane granice: ne zna se je li unutar, pa se odbija.
    expect(observationsMatchQuery([obs('zadnja')], q('2021', null), geo)).toBe(false)
    expect(observationsMatchQuery([obs('zadnja')], q(null, null), geo)).toBe(true)
  })

  it('periodRange: ISO tjedan, nemoguć mjesec i tjedan, mješovite granice', () => {
    const day = (iso: string) => Date.parse(iso) / 86_400_000
    expect(periodRange('2026-W01')).toEqual([day('2025-12-29'), day('2026-01-04')])
    expect(periodRange('2020-W53')).not.toBeNull()
    expect(periodRange('2021-W53')).toBeNull()
    expect(periodRange('2023-13')).toBeNull()
    expect(periodRange('2023-02-30')).toBeNull()
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR'] }, timeFrom: '2023-13' })).toThrow()
    expect(normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR'] }, timeFrom: '2023-Q3', timeTo: '2023' }).timeFrom).toBe('2023-Q3')
    expect(() => normalizeSeriesRequest({ dataset: 'x', dimensions: { geo: ['HR'] }, timeFrom: '2024-Q1', timeTo: '2023' })).toThrow()
  })
})

describe('pregled #130: SSRF s pravim klijentom i safe-fetch', () => {
  const seeded = () => new Map<string, RobotsEntry>([['https://ec.europa.eu', { state: 'allowed', text: '' }]])

  it('host iz registra koji se razrješava u privatnu adresu: forbidden_url, nema veze', async () => {
    for (const address of ['169.254.169.254', '10.0.0.5', '127.0.0.1', '::1', '::ffff:192.168.1.1']) {
      const fetchImpl = createGuardedFetch({ resolve: async () => [{ address, family: address.includes(':') ? 6 : 4 }] })
      const { ctx } = testContext({}, { fetchImpl, robotsCache: seeded() })
      expect(failure(await fetchRegistered('eurostat', API, opts, ctx)), address).toMatchObject({ reason: 'fetch_failed', code: 'forbidden_url' })
      // Bez predmemorije robots.txt isti gard zaustavlja već robots.txt (zatvoreno pri kvaru).
      const cold = testContext({}, { fetchImpl })
      expect(failure(await fetchRegistered('eurostat', API, opts, cold.ctx))).toMatchObject({ code: 'robots_unavailable' })
    }
  })

  it('negativna kontrola: s gardom koji sve dopušta ista adresa nije forbidden_url', async () => {
    const fetchImpl = createGuardedFetch({ resolve: async () => [{ address: '127.0.0.1', family: 4 }], isAllowed: () => true })
    const { ctx } = testContext({}, { fetchImpl, robotsCache: seeded(), timeoutMs: 2000 })
    const log = failure(await fetchRegistered('eurostat', API, opts, ctx))
    expect(log.reason).toBe('fetch_failed')
    expect(log.code).not.toBe('forbidden_url')
  })
})

describe('pregled #130: razmak zahtjeva dijeli se između istodobnih poziva', () => {
  it('dva istodobna poziva s različitim kontekstima, zajedničko stanje: drugi API zahtjev čeka puni razmak', async () => {
    const row = SOURCE_POLICY_ROWS.find((r) => r.id === 'eurostat')!
    let clock = 5_000_000
    const at: Array<{ url: string; t: number }> = []
    const throttleState = createThrottleState()
    const base = { [ROBOTS]: eurostatRobots, [API]: ok }
    const make = () => {
      const { ctx } = testContext(base, { throttleState, clock: () => clock, sleep: async (ms: number) => { clock += ms } })
      const inner = ctx.fetchImpl!
      return { ...ctx, robotsCache: new Map([['https://ec.europa.eu', { state: 'allowed' as const, text: '' }]]), fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => { at.push({ url: String(input), t: clock }); return inner(input, init) }) as typeof fetch }
    }
    const [a, b] = await Promise.all([fetchRegistered('eurostat', API, opts, make()), fetchRegistered('eurostat', API, opts, make())])
    expect(a.ok && b.ok).toBe(true)
    expect(at).toHaveLength(2)
    expect(at[1].t - at[0].t).toBeGreaterThanOrEqual(row.access.minIntervalMs)
    // Negativna kontrola: zasebna stanja (kao da stanje nije zajedničko) ne čekaju.
    at.length = 0
    const separate = () => ({ ...make(), throttleState: createThrottleState() })
    await Promise.all([fetchRegistered('eurostat', API, opts, separate()), fetchRegistered('eurostat', API, opts, separate())])
    expect(at[1].t - at[0].t).toBe(0)
  })
})
