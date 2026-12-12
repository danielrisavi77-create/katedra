import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { provenanceProblems } from '../../../empirical/provenance'
import { SOURCE_POLICY_ROWS, SOURCE_REGISTER, type SourceRegister } from '../../../empirical/source-policy'
import { EmpiricalRequestError, type CachedCatalogue, type ConnectorResult } from './core'
import { dzsConnector } from './dzs'
import { EUROSTAT_CATALOGUE_MAX_BYTES, EUROSTAT_CATALOGUE_URL, eurostatConnector, parseJsonStat } from './eurostat'
import { statisticalConnector, STATISTICAL_CONNECTORS } from './index'
import { oecdConnector, parseSdmxJson } from './oecd'
import { NO_ROBOTS, recorded, TEST_ENV, testContext, type FakeResponse, type FakeRoutes } from './testing'
import { whoConnector } from './who'
import { worldbankConnector } from './worldbank'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const row = (id: string) => SOURCE_POLICY_ROWS.find((r) => r.id === id)!

/** Rute iz snimki RECORDED.json (točan URL koji je konektor sagradio uživo) i robots.txt hostova. */
function routes(...names: string[]): FakeRoutes {
  const out: FakeRoutes = {
    'https://ec.europa.eu/robots.txt': recorded('ec-europa-robots').response,
    'https://api.worldbank.org/robots.txt': NO_ROBOTS,
    'https://sdmx.oecd.org/robots.txt': NO_ROBOTS,
    'https://ghoapi.azureedge.net/robots.txt': NO_ROBOTS,
  }
  for (const name of names) { const r = recorded(name); out[r.url] = r.response }
  return out
}

function value<T>(result: ConnectorResult<T>): T {
  if (result.ok !== true) throw new Error(`očekivan uspjeh, dnevnik: ${JSON.stringify(result.log)}`)
  return (result as Extract<ConnectorResult<T>, { ok: true }>).value
}

function expectAllProvenanceComplete(result: ConnectorResult<unknown>) {
  expect(result.provenance.length).toBeGreaterThan(0)
  for (const record of result.provenance) expect(provenanceProblems(record)).toEqual([])
}

const EUROSTAT_SERIES = { dataset: 'nama_10_gdp', dimensions: { geo: ['HR', 'SI'], unit: ['CP_MEUR'], na_item: ['B1GQ'], freq: ['A'] }, timeFrom: '2022', timeTo: '2025' }

describe('Eurostat (snimljeni odgovori)', () => {
  it('pretraga kataloga nalazi skup i bilježi podrijetlo kataloga', async () => {
    const { ctx, log } = testContext(routes('eurostat-catalogue'), { catalogueCache: new Map() })
    const result = await eurostatConnector.search('gross domestic product main components', ctx)
    expect(value(result).map((h) => h.code)).toEqual(['NAMA_10_GDP'])
    // Katalog je dataflow sa stubovima (oko 1,5 MB), ne puni dataflow od 20 MB; datum ažuriranja daje metadata.
    expect(value(result)[0].updated).toBeNull()
    expect(log.map((l) => l.url)).toContain(EUROSTAT_CATALOGUE_URL)
    expect(EUROSTAT_CATALOGUE_URL).toMatch(/[?&]detail=allstubs(?:&|$)/)
    expect(EUROSTAT_CATALOGUE_MAX_BYTES).toBeLessThanOrEqual(4 * 1024 * 1024)
    expectAllProvenanceComplete(result)
  })

  it('katalog iz predmemorije: bez novog zahtjeva, ali zastavica i registar vrijede i tada', async () => {
    const cache = new Map<string, CachedCatalogue>()
    const first = testContext(routes('eurostat-catalogue'), { catalogueCache: cache })
    await eurostatConnector.search('gross domestic product', first.ctx)
    const second = testContext(routes('eurostat-catalogue'), { catalogueCache: cache })
    const again = await eurostatConnector.search('HICP annual', second.ctx)
    expect(value(again).map((h) => h.code)).toEqual(['PRC_HICP_AIND'])
    expect(second.log).toHaveLength(0)
    const off = testContext(routes('eurostat-catalogue'), { catalogueCache: cache, env: { KATEDRA_CONTACT_EMAIL: TEST_ENV.KATEDRA_CONTACT_EMAIL } })
    const refused = await eurostatConnector.search('gross domestic product', off.ctx)
    expect(refused.ok).toBe(false)
    expect(refused.log[0]).toMatchObject({ reason: 'module_disabled' })
    const noContact = testContext(routes('eurostat-catalogue'), { catalogueCache: cache, env: { KATEDRA_EMPIRICAL_MODULE: 'true' } })
    expect((await eurostatConnector.search('gross domestic product', noContact.ctx)).log[0]).toMatchObject({ reason: 'contact_missing' })
  })

  it('metapodaci: naslov, DOI i ažuriranje iz dataflowa', async () => {
    const { ctx } = testContext(routes('eurostat-dataflow'))
    const meta = value(await eurostatConnector.metadata('nama_10_gdp', ctx))
    expect(meta).toMatchObject({ code: 'NAMA_10_GDP', doi: '10.2908/NAMA_10_GDP', sourcePolicyId: 'eurostat' })
    expect(meta.title).toMatch(/^Gross domestic product/)
    expect(meta.description).toMatch(/^Razdoblje podataka u izvoru: \d{4} do \d{4}\.$/)
  })

  it('serija: uredna tablica s jedinicom, vremenom, teritorijem, statusom, navodom i licencom iz registra', async () => {
    const { ctx } = testContext(routes('eurostat-data'))
    const result = await eurostatConnector.fetchSeries(EUROSTAT_SERIES, ctx)
    const data = value(result)
    expect(data.observations).toHaveLength(8)
    expect(data.observations[0]).toEqual({ geo: 'HR', geoLabel: 'Croatia', time: '2022', unit: 'CP_MEUR', unitLabel: 'Current prices, million euro', value: 68145.8, status: null, dimensions: { freq: 'A', na_item: 'B1GQ' } })
    expect(data.observations[3]).toMatchObject({ geo: 'HR', time: '2025', status: 'p' })
    expect(data).toMatchObject({
      sourcePolicyId: 'eurostat',
      datasetCode: 'NAMA_10_GDP',
      citation: 'Izvor: Eurostat, NAMA_10_GDP, preuzeto 12. 12. 2026.',
      licence: row('eurostat').licence,
      policyVerifiedAt: row('eurostat').verifiedAt,
      query: { dimensions: { freq: ['A'], geo: ['HR', 'SI'], na_item: ['B1GQ'], unit: ['CP_MEUR'] }, timeFrom: '2022', timeTo: '2025' },
    })
    expect(data.conditions).toEqual(row('eurostat').conditions)
    // Jedan odgovor: jedan zapis podrijetla s hashem sirovih bajtova snimke i arhivska kopija istih bajtova.
    const fixture = recorded('eurostat-data').response.body as Uint8Array
    expect(result.provenance).toHaveLength(1)
    expect(result.provenance[0].sha256).toBe(sha(fixture))
    expect(data.provenanceItemIds).toEqual([result.provenance[0].itemId])
    expect(result.archives).toHaveLength(1)
    expect(sha(result.archives[0].bytes)).toBe(sha(fixture))
    expectAllProvenanceComplete(result)
  })

  it('robots.txt se dohvaća jednom po pozivu konektora, ne prije svakog zahtjeva', async () => {
    const { ctx, log } = testContext(routes('worldbank-indicator', 'worldbank-series-metadata', 'worldbank-data'))
    await worldbankConnector.fetchSeries({ dataset: 'NY.GDP.MKTP.CD', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2021', timeTo: '2023' }, ctx)
    expect(log.filter((l) => l.url.endsWith('/robots.txt'))).toHaveLength(1)
    expect(log).toHaveLength(4)
  })

  it('isti ulaz daje isti skup (dvostruki prolaz)', async () => {
    const a = value(await eurostatConnector.fetchSeries(EUROSTAT_SERIES, testContext(routes('eurostat-data')).ctx))
    const b = value(await eurostatConnector.fetchSeries(EUROSTAT_SERIES, testContext(routes('eurostat-data')).ctx))
    expect(b).toEqual(a)
  })

  it('odgovor koji ne odgovara upitu (višak teritorija) se ne koristi: query_mismatch bez podrijetla', async () => {
    const recordedData = recorded('eurostat-data')
    const narrow = { ...EUROSTAT_SERIES, dimensions: { ...EUROSTAT_SERIES.dimensions, geo: ['HR'] } }
    const url = recordedData.url.replace('&geo=SI', '')
    const { ctx } = testContext({ ...routes(), [url]: recordedData.response })
    const result = await eurostatConnector.fetchSeries(narrow, ctx)
    expect(result.ok).toBe(false)
    expect(result.log).toEqual([expect.objectContaining({ reason: 'fetch_failed', code: 'query_mismatch' })])
    expect(result.provenance).toEqual([])
    expect(result.archives).toEqual([])
  })

  it('razdoblje nije dimenzija; neispravan kod skupa se odbija prije dohvata', async () => {
    const { ctx, log } = testContext(routes())
    await expect(eurostatConnector.fetchSeries({ dataset: 'nama_10_gdp', dimensions: { time: ['2020'] } }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    await expect(eurostatConnector.metadata('nama/../x', ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    expect(log).toHaveLength(0)
  })
})

describe('Svjetska banka (snimljeni odgovori)', () => {
  const SERIES = { dataset: 'NY.GDP.MKTP.CD', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2021', timeTo: '2023' }

  it('pretraga kataloga WDI-ja', async () => {
    const { ctx } = testContext(routes('worldbank-catalogue'), { catalogueCache: new Map() })
    expect(value(await worldbankConnector.search('GDP current US$', ctx)).map((h) => h.code)).toEqual(['NY.GDP.MKTP.CD'])
  })

  it('metapodaci nose licencu serije iz metapodataka Svjetske banke', async () => {
    const { ctx } = testContext(routes('worldbank-indicator', 'worldbank-series-metadata'))
    const meta = value(await worldbankConnector.metadata('NY.GDP.MKTP.CD', ctx))
    expect(meta).toMatchObject({ title: 'GDP (current US$)', sourceLicence: 'CC BY-4.0' })
  })

  it('serija: šest opažanja s jedinicom iz metapodataka serije i tri zapisa podrijetla', async () => {
    const { ctx } = testContext(routes('worldbank-indicator', 'worldbank-series-metadata', 'worldbank-data'))
    const result = await worldbankConnector.fetchSeries(SERIES, ctx)
    const data = value(result)
    expect(data.observations).toHaveLength(6)
    expect(data.observations.map((o) => o.geo).sort()).toEqual(['HRV', 'HRV', 'HRV', 'SVN', 'SVN', 'SVN'])
    expect(data.observations[0]).toMatchObject({ geo: 'HRV', geoLabel: 'Croatia', time: '2023', unitLabel: 'current US$', status: null })
    expect(typeof data.observations[0].value).toBe('number')
    expect(data.citation).toBe('Izvor: Svjetska banka, NY.GDP.MKTP.CD, preuzeto 12. 12. 2026. (CC BY 4.0).')
    expect(result.provenance).toHaveLength(3)
    expect(result.archives).toHaveLength(1)
    expectAllProvenanceComplete(result)
  })

  it('licenca serije koja nije CC BY 4.0 (ili je nema) zaustavlja dohvat podataka', async () => {
    for (const [replacement, code] of [['"value":"CC BY-4.0"', 'licence_restricted'], ['', 'licence_unknown']] as const) {
      const meta = recorded('worldbank-series-metadata')
      const text = new TextDecoder().decode(meta.response.body as Uint8Array)
      const changed = replacement ? text.replace('"value":"CC BY-4.0"', '"value":"Custom (third party, no redistribution)"') : text.replace('"id":"License_Type"', '"id":"License_Removed"')
      expect(changed).not.toBe(text)
      const { ctx, log } = testContext({ ...routes('worldbank-indicator', 'worldbank-data'), [meta.url]: { ...meta.response, body: changed } })
      const result = await worldbankConnector.fetchSeries(SERIES, ctx)
      expect(result.ok).toBe(false)
      expect(result.log).toEqual([expect.objectContaining({ reason: 'not_in_policy', code })])
      expect(log.map((l) => l.url)).not.toContain(recorded('worldbank-data').url)
    }
  })

  it('poruka greške API-ja sa statusom 200 nije stavka: fetch_failed bez podrijetla', async () => {
    const indicator = recorded('worldbank-indicator')
    const { ctx } = testContext({ ...routes(), [indicator.url]: { status: 200, headers: { 'content-type': 'application/json;charset=utf-8' }, body: '[{"message":[{"id":"120","key":"Invalid value","value":"The provided parameter value is not valid"}]}]' } })
    const result = await worldbankConnector.metadata('NY.GDP.MKTP.CD', ctx)
    expect(result.ok).toBe(false)
    expect(result.log).toEqual([expect.objectContaining({ reason: 'fetch_failed', code: 'source_error' })])
    expect(result.provenance).toEqual([])
  })

  it('država se zadaje kodom ISO3; razdoblje s oba kraja', async () => {
    const { ctx } = testContext(routes())
    await expect(worldbankConnector.fetchSeries({ ...SERIES, dimensions: { country: ['HR'] } }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    await expect(worldbankConnector.fetchSeries({ ...SERIES, timeTo: null }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    await expect(worldbankConnector.fetchSeries({ ...SERIES, dimensions: { country: ['HRV'], sex: ['F'] } }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
  })
})

describe('OECD (snimljeni odgovori)', () => {
  const FLOW = 'OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0'
  const SERIES = { dataset: FLOW, dimensions: { REF_AREA: ['DEU', 'FRA'], FREQ: ['A'], METHODOLOGY: ['N'], MEASURE: ['CPI'], UNIT_MEASURE: ['PA'], EXPENDITURE: ['_T'], ADJUSTMENT: ['N'], TRANSFORMATION: ['GY'] }, timeFrom: '2021', timeTo: '2023' }

  it('pretraga nudi samo tokove OECD-ovih agencija', async () => {
    const { ctx } = testContext(routes('oecd-catalogue'), { catalogueCache: new Map() })
    expect(value(await oecdConnector.search('consumer price indices', ctx)).map((h) => h.code)).toEqual([FLOW])
    // Kontrola: tok ESTAT-a i IAEG-SDGs postoji u snimci, ali se ne nudi.
    expect(value(await oecdConnector.search('air emissions accounts', ctx))).toEqual([])
    expect(value(await oecdConnector.search('SDG dataflow', ctx))).toEqual([])
    const drought = value(await oecdConnector.search('drought', ctx)).map((h) => h.code)
    expect(drought).toHaveLength(1)
    expect(drought[0]).toMatch(/^OECD\.CFE\.EDS,DSD_FUA_CLIM@DF_DROUGHT,\d/)
  })

  it('metapodaci: dimenzije ključa redom', async () => {
    const { ctx } = testContext(routes('oecd-structure'))
    const meta = value(await oecdConnector.metadata(FLOW, ctx))
    expect(meta.dimensions.map((d) => d.id)).toEqual(['REF_AREA', 'FREQ', 'METHODOLOGY', 'MEASURE', 'UNIT_MEASURE', 'EXPENDITURE', 'ADJUSTMENT', 'TRANSFORMATION', 'TIME_PERIOD'])
    expect(meta.title).toBe('Consumer price indices (CPIs, HICPs), COICOP 1999')
  })

  it('serija: ključ iz strukture, jedinica i status iz SDMX-JSON-a', async () => {
    const { ctx, log } = testContext(routes('oecd-structure', 'oecd-data'))
    const result = await oecdConnector.fetchSeries(SERIES, ctx)
    const data = value(result)
    expect(log.map((l) => l.url)).toContain(recorded('oecd-data').url)
    expect(data.observations).toHaveLength(6)
    expect(data.observations[0]).toMatchObject({ geo: 'DEU', geoLabel: 'Germany', time: '2021', unit: 'PA', unitLabel: 'Percent per annum', status: 'A' })
    expect(data.observations[0].dimensions).toMatchObject({ MEASURE: 'CPI', TRANSFORMATION: 'GY' })
    expect(data.citation).toBe(`Izvor: OECD, ${FLOW}, preuzeto 12. 12. 2026.`)
    expect(result.provenance).toHaveLength(2)
    expectAllProvenanceComplete(result)
  })

  it('nepoznata dimenzija se ne šalje izvoru', async () => {
    const { ctx, log } = testContext(routes('oecd-structure', 'oecd-data'))
    const result = await oecdConnector.fetchSeries({ ...SERIES, dimensions: { ...SERIES.dimensions, SEX: ['F'] } }, ctx)
    expect(result.log).toEqual([expect.objectContaining({ code: 'unknown_dimension' })])
    expect(log.map((l) => l.url)).not.toContain(recorded('oecd-data').url)
    await expect(oecdConnector.metadata('DF_PRICES_ALL', ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
  })
})

// Pretpostavljeni redak samo za test: stvarni redak `who` pokriva data.who.int, a GHO OData je na
// ghoapi.azureedge.net. Novi redak s provjerenim uvjetima za taj host je posao WP-A2.
const WHO_TEST_REGISTER: SourceRegister = {
  deny: SOURCE_REGISTER.deny,
  rows: SOURCE_POLICY_ROWS.map((r) => (r.id === 'who' ? { ...r, access: { ...r.access, domains: ['ghoapi.azureedge.net'], pathPrefixes: ['/api/'] } } : r)),
}

describe('WHO GHO (snimljeni odgovori)', () => {
  it('stvarni registar ne pokriva GHO host: not_in_policy, nula zahtjeva', async () => {
    const { ctx, log } = testContext(routes('who-search', 'who-indicator', 'who-data'))
    for (const result of [await whoConnector.search('Life expectancy', ctx), await whoConnector.metadata('WHOSIS_000001', ctx), await whoConnector.fetchSeries({ dataset: 'WHOSIS_000001', dimensions: { country: ['HRV'] } }, ctx)]) {
      expect(result.ok).toBe(false)
      expect(result.log[0]).toMatchObject({ reason: 'not_in_policy', code: 'not_in_policy' })
    }
    expect(log).toHaveLength(0)
  })

  it('uz pretpostavljeni redak: pretraga, metapodaci i serija', async () => {
    const { ctx } = testContext(routes('who-search', 'who-indicator', 'who-data'), { register: WHO_TEST_REGISTER })
    expect(value(await whoConnector.search('Life expectancy', ctx)).map((h) => h.code)).toContain('WHOSIS_000001')
    expect(value(await whoConnector.metadata('WHOSIS_000001', ctx)).title).toBe('Life expectancy at birth (years)')
    const result = await whoConnector.fetchSeries({ dataset: 'WHOSIS_000001', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2019', timeTo: '2021' }, ctx)
    const data = value(result)
    expect(data.observations).toHaveLength(18)
    expect(new Set(data.observations.map((o) => o.dimensions.Dim1))).toEqual(new Set(['SEX_BTSX', 'SEX_FMLE', 'SEX_MLE']))
    expect(data.dimensionLabels.Dim1).toBe('SEX')
    expect(data.licence).toBe(row('who').licence)
    expectAllProvenanceComplete(result)
  })

  it('upit pretrage s navodnikom ili znakovima OData izraza se odbija', async () => {
    const { ctx } = testContext(routes(), { register: WHO_TEST_REGISTER })
    await expect(whoConnector.search("x') or true or ('", ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
  })
})

describe('DZS: bez potvrđenog strojnog pristupa', () => {
  it('svaki poziv je odbijanje bez zahtjeva', async () => {
    const { ctx, log } = testContext(routes())
    for (const result of [await dzsConnector.search('plaće', ctx), await dzsConnector.metadata('x', ctx), await dzsConnector.fetchSeries({ dataset: 'x', dimensions: { a: ['b'] } }, ctx)]) {
      expect(result.ok).toBe(false)
      expect(result.log[0]).toMatchObject({ sourcePolicyId: 'dzs', reason: 'not_in_policy', code: 'student_only' })
    }
    expect(log).toHaveLength(0)
    const off = testContext(routes(), { env: {} })
    expect((await dzsConnector.search('plaće', off.ctx)).log[0]).toMatchObject({ reason: 'module_disabled' })
  })
})

describe('popis konektora', () => {
  it('pet konektora, nepoznat id i naslijeđena svojstva daju null', () => {
    expect(Object.keys(STATISTICAL_CONNECTORS).sort()).toEqual(['dzs', 'eurostat', 'oecd', 'who', 'worldbank'])
    for (const [id, connector] of Object.entries(STATISTICAL_CONNECTORS)) expect(connector.id).toBe(id)
    expect(statisticalConnector('eurostat')).toBe(eurostatConnector)
    expect(statisticalConnector('index')).toBeNull()
    expect(statisticalConnector('__proto__')).toBeNull()
    expect(statisticalConnector('toString')).toBeNull()
  })
})

// Regresije iz pregleda PR-a #130: svaki test pada na kodu prije popravka.
describe('pregled #130: Eurostat JSON-stat', () => {
  const json = (body: unknown): FakeResponse => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const request = { dataset: 'demo_x', dimensions: { geo: ['HR'] }, timeFrom: '2020', timeTo: '2021' }
  const url = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_x?format=JSON&lang=EN&geo=HR&sinceTimePeriod=2020&untilTimePeriod=2021'
  const dataset = (extra: Record<string, unknown> = {}, geo: string[] = ['HR']) => ({
    version: '2.0', class: 'dataset', label: 'Demo', id: ['geo', 'time'], size: [geo.length, 2],
    dimension: { geo: { label: 'geo', category: { index: Object.fromEntries(geo.map((g, i) => [g, i])) } }, time: { label: 'time', category: { index: { 2020: 0, 2021: 1 } } } },
    value: [42, null], ...extra,
  })

  it('ćelija bez vrijednosti ostaje opažanje s value null (gusti i rijetki zapis)', async () => {
    for (const value of [[42, null], { 0: 42 }]) {
      const { ctx } = testContext({ ...routes(), [url]: json(dataset({ value })) })
      const data = (await eurostatConnector.fetchSeries(request, ctx))
      expect(data.ok, JSON.stringify(data.log)).toBe(true)
      if (!data.ok) continue
      expect(data.value.observations.map((o) => [o.time, o.value])).toEqual([['2020', 42], ['2021', null]])
    }
  })

  it('indeks dimenzije s rupom je unexpected_shape u dnevniku, ne iznimka', async () => {
    const holey = dataset({ value: [1, 2] })
    ;(holey.dimension.time.category as { index: Record<string, number> }).index = { 2020: 0, 2021: 0 }
    const { ctx } = testContext({ ...routes(), [url]: json(holey) })
    const result = await eurostatConnector.fetchSeries(request, ctx)
    expect(result.ok).toBe(false)
    expect(result.log).toEqual([expect.objectContaining({ reason: 'fetch_failed', code: 'unexpected_shape' })])
    expect(result.provenance).toEqual([])
    // Vrijednost izvan ćelija koje dimenzije određuju i prevelika veličina bez kodova su isto neočekivan oblik.
    expect(parseJsonStat(dataset({ value: { 7: 1 } }))).toBeNull()
    expect(parseJsonStat({ ...dataset(), size: [1, 1e9] })).toBeNull()
  })

  it('teritorij izvan EU, EFTA-e i kandidatkinja nosi napomenu o nekomercijalnoj uporabi', async () => {
    const wide = { ...request, dimensions: { geo: ['HR', 'US', 'EU27_2020', 'HR03'] } }
    const wideUrl = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_x?format=JSON&lang=EN&geo=HR&geo=US&geo=EU27_2020&geo=HR03&sinceTimePeriod=2020&untilTimePeriod=2021'
    const { ctx } = testContext({ ...routes(), [wideUrl]: json(dataset({ value: [1, 2, 3, 4, 5, 6, 7, 8] }, ['HR', 'US', 'EU27_2020', 'HR03'])) })
    const data = value(await eurostatConnector.fetchSeries(wide, ctx))
    expect(data.notes.filter((n) => n.includes('nekomercijalno'))).toEqual([expect.stringContaining('(US)')])
    // Kontrola: samo EU teritorij, agregat i NUTS regija nemaju napomenu.
    const eu = testContext({ ...routes(), [url]: json(dataset()) })
    expect(value(await eurostatConnector.fetchSeries(request, eu.ctx)).notes.some((n) => n.includes('izvan EU'))).toBe(false)
  })

  it('razdoblje opažanja uspoređuje se u punoj granulaciji (tromjesečje, mjesec)', async () => {
    const quarterly = { ...request, timeFrom: '2023-Q3', timeTo: '2023-Q4' }
    const qUrl = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_x?format=JSON&lang=EN&geo=HR&sinceTimePeriod=2023-Q3&untilTimePeriod=2023-Q4'
    const body = (periods: string[]) => json({ ...dataset(), dimension: { ...dataset().dimension, time: { label: 'time', category: { index: Object.fromEntries(periods.map((p, i) => [p, i])) } } } })
    const wrong = testContext({ ...routes(), [qUrl]: body(['2023-Q1', '2023-Q3']) })
    expect((await eurostatConnector.fetchSeries(quarterly, wrong.ctx)).log).toEqual([expect.objectContaining({ code: 'query_mismatch' })])
    const right = testContext({ ...routes(), [qUrl]: body(['2023-Q3', '2023-Q4']) })
    expect((await eurostatConnector.fetchSeries(quarterly, right.ctx)).ok).toBe(true)
  })
})

describe('pregled #130: Svjetska banka', () => {
  const SERIES = { dataset: 'NY.GDP.MKTP.CD', dimensions: { country: ['HRV', 'SVN'] }, timeFrom: '2021', timeTo: '2023' }
  const data = recorded('worldbank-data')
  const withMeta = (change: (meta: Record<string, unknown>) => void): FakeResponse => {
    const parsed = JSON.parse(new TextDecoder().decode(data.response.body as Uint8Array)) as [Record<string, unknown>, unknown[]]
    change(parsed[0])
    return { ...data.response, body: JSON.stringify(parsed) }
  }

  it('dohvat podataka traži izvor provjerene licence (source)', () => {
    expect(new URL(data.url).searchParams.get('source')).toBe('2')
  })

  it('stranica bez broja stranica, kriva stranica ili drugi izvor ne daju skup', async () => {
    for (const [change, code] of [
      [(m: Record<string, unknown>) => { delete m.pages }, 'unexpected_shape'],
      [(m: Record<string, unknown>) => { m.page = 2 }, 'unexpected_shape'],
      [(m: Record<string, unknown>) => { m.sourceid = '11' }, 'query_mismatch'],
    ] as const) {
      const { ctx } = testContext({ ...routes('worldbank-indicator', 'worldbank-series-metadata'), [data.url]: withMeta(change) })
      const result = await worldbankConnector.fetchSeries(SERIES, ctx)
      expect(result.ok).toBe(false)
      expect(result.log).toEqual([expect.objectContaining({ reason: 'fetch_failed', code })])
      expect(result.archives).toEqual([])
    }
  })
})

describe('pregled #130: OECD', () => {
  const SERIES = { dataset: 'OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0', dimensions: { REF_AREA: ['DEU'] } }

  it('tok druge agencije (ESTAT) se odbija prije dohvata, i za metapodatke i za seriju', async () => {
    const { ctx, log } = testContext(routes('oecd-structure', 'oecd-data'))
    await expect(oecdConnector.metadata('ESTAT,SEEA_AEA_A,1.4', ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    await expect(oecdConnector.fetchSeries({ ...SERIES, dataset: 'IAEG-SDGs,DF_SDG_ALL,1.0' }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    expect(log).toHaveLength(0)
  })

  it('vrijednost s točkom ne pomiče SDMX ključ', async () => {
    const { ctx, log } = testContext(routes('oecd-structure', 'oecd-data'))
    await expect(oecdConnector.fetchSeries({ ...SERIES, dimensions: { REF_AREA: ['DEU.A'] } }, ctx)).rejects.toBeInstanceOf(EmpiricalRequestError)
    expect(log).toHaveLength(0)
  })

  it('odgovor s više skupova podataka je neočekivan oblik', () => {
    const parsed = JSON.parse(new TextDecoder().decode(recorded('oecd-data').response.body as Uint8Array)) as Record<string, unknown[]>
    expect(parseSdmxJson(parsed)).not.toBeNull()
    expect(parseSdmxJson({ ...parsed, dataSets: [parsed.dataSets[0], parsed.dataSets[0]] })).toBeNull()
  })
})

describe('pregled #130: DZS dnevnik', () => {
  it('slobodan tekst umjesto koda skupa ne ulazi u dnevnik', async () => {
    const { ctx } = testContext(routes())
    const result = await dzsConnector.metadata('https://web.dzs.hr/PXWeb/api/v1/hr/?q=tajno', ctx)
    expect(result.log[0].datasetCode).toBeNull()
    expect((await dzsConnector.metadata('PC_AXIS_1', ctx)).log[0].datasetCode).toBe('PC_AXIS_1')
  })
})
