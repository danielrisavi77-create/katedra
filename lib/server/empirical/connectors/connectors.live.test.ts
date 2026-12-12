// Provjera konektora prema stvarnim API-jima. Nikad u CI-ju: radi samo uz KATEDRA_EMPIRICAL_LIVE=1 i
// KATEDRA_CONTACT_EMAIL. Uz KATEDRA_EMPIRICAL_RECORD_DIR snima sirove odgovore (izvor za __fixtures__).
// Pokretanje iza proxyja: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=<ca> KATEDRA_EMPIRICAL_LIVE=1 \
//   KATEDRA_CONTACT_EMAIL=<adresa> npx vitest run lib/server/empirical/connectors/connectors.live.test.ts
// Ovdje se koristi globalni fetch (proxy); zadani put konektora je createGuardedFetch (safe-fetch).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { SOURCE_POLICY_ROWS, SOURCE_REGISTER, type SourceRegister } from '../../../empirical/source-policy'
import type { ConnectorContext } from './core'
import { STATISTICAL_CONNECTORS } from './index'

const LIVE = process.env.KATEDRA_EMPIRICAL_LIVE === '1' && !!process.env.KATEDRA_CONTACT_EMAIL
const RECORD = process.env.KATEDRA_EMPIRICAL_RECORD_DIR

function liveContext(register: SourceRegister = SOURCE_REGISTER): ConnectorContext {
  const env = { ...process.env, KATEDRA_EMPIRICAL_MODULE: 'true' }
  let n = 0
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init)
    if (!RECORD || response.status !== 200) return response
    const bytes = new Uint8Array(await response.arrayBuffer())
    mkdirSync(RECORD, { recursive: true })
    n += 1
    const name = `${Date.now()}-${n}`
    writeFileSync(join(RECORD, `${name}.body`), bytes)
    writeFileSync(join(RECORD, `${name}.json`), JSON.stringify({ url: String(input), status: response.status, contentType: response.headers.get('content-type'), recordedAt: new Date().toISOString() }))
    return new Response(bytes, { status: response.status, headers: response.headers })
  }) as typeof fetch
  return { env, register, fetchImpl, robotsCache: new Map() }
}

// Pretpostavljeni redak WHO-a za GHO OData host, SAMO za ovu provjeru: stvarni redak registra pokriva
// data.who.int, a novi redak s provjerenim uvjetima za ghoapi.azureedge.net je posao WP-A2.
const whoHypothetical: SourceRegister = {
  deny: SOURCE_REGISTER.deny,
  rows: SOURCE_POLICY_ROWS.map((row) => (row.id === 'who' ? { ...row, access: { ...row.access, domains: ['ghoapi.azureedge.net'], pathPrefixes: ['/api/'] } } : row)),
}

describe.skipIf(!LIVE)('statistički konektori uživo', () => {
  it('Eurostat: pretraga, metapodaci i serija', async () => {
    const c = STATISTICAL_CONNECTORS.eurostat
    const found = await c.search('gross domestic product main components', liveContext())
    expect(found.log).toEqual([])
    expect(found.ok && found.value.some((h) => h.code === 'NAMA_10_GDP')).toBe(true)
    const meta = await c.metadata('nama_10_gdp', liveContext())
    expect(meta.ok && meta.value.doi).toBe('10.2908/NAMA_10_GDP')
    const series = await c.fetchSeries({ dataset: 'nama_10_gdp', dimensions: { geo: ['HR', 'SI'], unit: ['CP_MEUR'], na_item: ['B1GQ'], freq: ['A'] }, timeFrom: '2022', timeTo: '2025' }, liveContext())
    expect(series.log).toEqual([])
    expect(series.ok && series.value.observations.length).toBeGreaterThan(0)
  }, 120_000)

  it('Svjetska banka: pretraga, metapodaci i serija', async () => {
    const c = STATISTICAL_CONNECTORS.worldbank
    const found = await c.search('GDP current US$', liveContext())
    expect(found.ok && found.value.some((h) => h.code === 'NY.GDP.MKTP.CD')).toBe(true)
    const meta = await c.metadata('NY.GDP.MKTP.CD', liveContext())
    expect(meta.ok && meta.value.sourceLicence).toBe('CC BY-4.0')
    const series = await c.fetchSeries({ dataset: 'NY.GDP.MKTP.CD', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2021', timeTo: '2023' }, liveContext())
    expect(series.log).toEqual([])
    expect(series.ok && series.value.observations.length).toBe(6)
  }, 120_000)

  it('OECD: pretraga, metapodaci i serija', async () => {
    const c = STATISTICAL_CONNECTORS.oecd
    const found = await c.search('consumer price indices', liveContext())
    expect(found.log).toEqual([])
    expect(found.ok && found.value.some((h) => h.code.startsWith('OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,'))).toBe(true)
    const meta = await c.metadata('OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0', liveContext())
    expect(meta.log).toEqual([])
    expect(meta.ok && meta.value.dimensions.map((d) => d.id)).toContain('REF_AREA')
    const series = await c.fetchSeries({ dataset: 'OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0', dimensions: { REF_AREA: ['DEU', 'FRA'], FREQ: ['A'], METHODOLOGY: ['N'], MEASURE: ['CPI'], UNIT_MEASURE: ['PA'], EXPENDITURE: ['_T'], ADJUSTMENT: ['N'], TRANSFORMATION: ['GY'] }, timeFrom: '2021', timeTo: '2023' }, liveContext())
    expect(series.log).toEqual([])
    expect(series.ok && series.value.observations.length).toBe(6)
  }, 120_000)

  it('WHO: stvarni registar odbija GHO host; uz pretpostavljeni redak konektor radi', async () => {
    const c = STATISTICAL_CONNECTORS.who
    const refused = await c.search('Life expectancy', liveContext())
    expect(refused.ok).toBe(false)
    expect(refused.log[0]).toMatchObject({ reason: 'not_in_policy' })
    const found = await c.search('Life expectancy', liveContext(whoHypothetical))
    expect(found.ok && found.value.some((h) => h.code === 'WHOSIS_000001')).toBe(true)
    const series = await c.fetchSeries({ dataset: 'WHOSIS_000001', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2019', timeTo: '2021' }, liveContext(whoHypothetical))
    expect(series.log).toEqual([])
    expect(series.ok && series.value.observations.length).toBeGreaterThan(0)
  }, 120_000)

  it('DZS: bez automatskog dohvata', async () => {
    const result = await STATISTICAL_CONNECTORS.dzs.search('plaće', liveContext())
    expect(result.ok).toBe(false)
    expect(result.log[0]).toMatchObject({ reason: 'not_in_policy', code: 'student_only' })
  })
})
