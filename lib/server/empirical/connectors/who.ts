/**
 * Svjetska zdravstvena organizacija (WP-C1): Global Health Observatory OData API.
 *
 * Dokumentirani strojni pristup GHO-a je https://ghoapi.azureedge.net/api (stranica WHO-a "GHO OData
 * API"), a redak registra `who` (12. 12. 2026.) pokriva samo data.who.int. Konektor zato sada svaki
 * dohvat dobiva kao `not_in_policy` iz registra: uključuje ga tek novi redak registra (WP-A2) s
 * provjerenim uvjetima za taj host. Konektor ne zaobilazi registar ni ne mijenja host.
 *
 * Provjera uvjeta pri pregledu PR-a #130 (12. 12. 2026.), zašto redak za GHO host NIJE dodan:
 * - stranica "GHO OData API" (who.int/data/gho/info/gho-odata-api) navodi adresu API-ja, ali nema ni
 *   licence ni uvjeta uporabe ni ograničenja učestalosti;
 * - uvjeti data.who.int (CC BY 4.0, termsUrl retka `who`) spominju "naše API-je" općenito, ali ne imenuju
 *   GHO ni host ghoapi.azureedge.net;
 * - uvjeti za WHO podatkovne kompilacije na who.int (gdje GHO živi) nisu CC BY 4.0: pravo uporabe "for
 *   public health purposes", izmjene osim manjih stilskih traže pisano odobrenje WHO-a, bez promocije
 *   komercijalnog subjekta.
 * Koji uvjeti vrijede za GHO OData nije jednoznačno, a dva kandidata se bitno razlikuju (izmjena podataka
 * je upravo ono što tidy skup radi). To je odluka vlasnika (EMPIRIJSKI_MODUL.md, odjeljak 14), ne
 * pretpostavka u registru. Redak `who` istog dana se ne može ni dopuniti (otisak zaključan, dvostruki
 * redak za isti dan ruši validateRegister), pa novi redak nosi datum stvarne nove provjere.
 *
 * Uvjet retka: zabrana deanonimizacije i spajanja s osobnim podacima; GHO daje samo agregate po
 * državi i skupini, a konektor ne prima ništa osobno.
 */
import type { DatasetMetadata, DatasetSearchHit, TidyDataset, TidyObservation } from '../../../empirical/types'
import {
  asRecord,
  asString,
  assertDatasetCode,
  assertSearchQuery,
  buildTidyDataset,
  Collection,
  EmpiricalRequestError,
  MAX_OBSERVATIONS,
  MAX_SEARCH_HITS,
  normalizeSeriesRequest,
  observationsMatchQuery,
  type ConnectorContext,
  type ConnectorResult,
  type SeriesRequest,
  type StatisticalConnector,
} from './core'

export const WHO_GHO_BASE = 'https://ghoapi.azureedge.net/api'
const ID = 'who' as const
const SEARCH_MAX_BYTES = 1024 * 1024
const SERIES_MAX_BYTES = 8 * 1024 * 1024
const ISO3 = /^[A-Z]{3}$/
const YEAR = /^\d{4}$/
/** Upit pretrage ulazi u OData niz: samo slova, brojke, razmak i , . ( ) % -. */
const SEARCH_TEXT = /^[\p{L}\p{N} ,.()%-]+$/u
const DIMENSIONS = new Set(['country', 'Dim1', 'Dim2', 'Dim3'])

/** OData literal niza: jednostruki navodnik se udvostručuje. */
function odataString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function odataUrl(path: string, filter: string): string {
  // URLSearchParams kodira razmak kao "+", a OData traži %20; filter se zato kodira ručno.
  return `${WHO_GHO_BASE}/${path}?$filter=${encodeURIComponent(filter)}`
}

function rows(data: unknown): unknown[] | null {
  const root = asRecord(data)
  if (!root || !Array.isArray(root.value)) return null
  // Odgovor u nastavcima (@odata.nextLink) se ne slijedi: skup bi bio nepotpun bez zapisa o tome.
  if (typeof root['@odata.nextLink'] === 'string') return null
  return root.value
}

async function search(query: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetSearchHit[]>> {
  const q = assertSearchQuery(query)
  if (!SEARCH_TEXT.test(q)) throw new EmpiricalRequestError('Upit pretrage WHO-a smije imati samo slova, brojke, razmak i znakove , . ( ) % -.')
  const run = new Collection(ID, 'search', null, ctx)
  const got = await run.json(odataUrl('Indicator', `contains(IndicatorName,${odataString(q)})`), { maxBytes: SEARCH_MAX_BYTES })
  if (!got) return run.fail()
  const list = rows(got.data)
  if (!list) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  run.accept(got)
  const hits: DatasetSearchHit[] = []
  for (const raw of list) {
    const row = asRecord(raw)
    const code = asString(row?.IndicatorCode)
    const title = asString(row?.IndicatorName)
    if (!code || !title) continue
    hits.push({ sourcePolicyId: ID, code, title, updated: null })
    if (hits.length >= MAX_SEARCH_HITS) break
  }
  return run.done(hits)
}

async function readIndicator(run: Collection, code: string): Promise<string | null> {
  const got = await run.json(odataUrl('Indicator', `IndicatorCode eq ${odataString(code)}`), { maxBytes: SEARCH_MAX_BYTES })
  if (!got) return null
  const list = rows(got.data)
  const row = list && list.length === 1 ? asRecord(list[0]) : null
  const name = asString(row?.IndicatorName)
  if (!row || !name || asString(row.IndicatorCode) !== code) { run.reject(list ? 'query_mismatch' : 'unexpected_shape', got.finalUrl); return null }
  run.accept(got)
  return name
}

async function metadata(code: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetMetadata>> {
  assertDatasetCode(code)
  const run = new Collection(ID, 'metadata', code, ctx)
  const name = await readIndicator(run, code)
  if (name === null) return run.fail()
  return run.done({
    sourcePolicyId: ID,
    code,
    title: name,
    description: null,
    updated: null,
    doi: null,
    dimensions: [
      { id: 'country', label: 'Država (ISO3, SpatialDim)', position: null },
      { id: 'Dim1', label: 'Prva dodatna dimenzija (vrsta u Dim1Type, npr. SEX)', position: null },
      { id: 'Dim2', label: 'Druga dodatna dimenzija', position: null },
      { id: 'Dim3', label: 'Treća dodatna dimenzija', position: null },
    ],
    sourceLicence: null,
    notes: ['Jedinica nije zasebno polje GHO-a; navedena je u nazivu pokazatelja.'],
  })
}

function observationField(observation: TidyObservation, dimension: string): string | null | undefined {
  return dimension === 'country' ? observation.geo : observation.dimensions[dimension]
}

async function fetchSeries(request: SeriesRequest, ctx: ConnectorContext = {}): Promise<ConnectorResult<TidyDataset>> {
  const query = normalizeSeriesRequest(request, ['country'])
  const unknown = Object.keys(query.dimensions).filter((k) => !DIMENSIONS.has(k))
  if (unknown.length) throw new EmpiricalRequestError(`WHO GHO dimenzije su country, Dim1, Dim2 i Dim3; nepoznato: ${unknown.join(', ')}.`)
  if (query.dimensions.country.some((c) => !ISO3.test(c))) throw new EmpiricalRequestError('Država se zadaje kodom ISO3 velikim slovima.')
  if ((query.timeFrom && !YEAR.test(query.timeFrom)) || (query.timeTo && !YEAR.test(query.timeTo))) throw new EmpiricalRequestError('Razdoblje WHO-a zadaje se godinama (GGGG).')
  const code = request.dataset
  const run = new Collection(ID, 'series', code, ctx)
  const name = await readIndicator(run, code)
  if (name === null) return run.fail()
  const clauses: string[] = []
  const anyOf = (field: string, values: readonly string[]) => `(${values.map((v) => `${field} eq ${odataString(v)}`).join(' or ')})`
  clauses.push(anyOf('SpatialDim', query.dimensions.country))
  for (const dim of ['Dim1', 'Dim2', 'Dim3']) if (query.dimensions[dim]) clauses.push(anyOf(dim, query.dimensions[dim]))
  if (query.timeFrom) clauses.push(`TimeDim ge ${Number(query.timeFrom)}`)
  if (query.timeTo) clauses.push(`TimeDim le ${Number(query.timeTo)}`)
  const got = await run.json(odataUrl(encodeURIComponent(code), clauses.join(' and ')), { maxBytes: SERIES_MAX_BYTES })
  if (!got) return run.fail()
  const list = rows(got.data)
  if (!list) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  if (list.length > MAX_OBSERVATIONS) { run.reject('too_many_observations', got.finalUrl); return run.fail() }
  const dimensionLabels: Record<string, string> = { country: 'Država' }
  const observations: TidyObservation[] = []
  for (const raw of list) {
    const row = asRecord(raw)
    const geo = asString(row?.SpatialDim)
    const time = row?.TimeDim
    if (asString(row?.IndicatorCode) !== code || !geo || (typeof time !== 'number' && typeof time !== 'string')) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
    const dims: Record<string, string> = {}
    for (const dim of ['Dim1', 'Dim2', 'Dim3']) {
      const value = asString(row?.[dim])
      const type = asString(row?.[`${dim}Type`])
      if (value) dims[dim] = value
      if (value && type) dimensionLabels[dim] = type
    }
    const spatialType = asString(row?.SpatialDimType)
    if (spatialType) dims.SpatialDimType = spatialType
    const value = row?.NumericValue
    observations.push({
      geo,
      geoLabel: null,
      time: String(time),
      unit: null,
      unitLabel: null,
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
      status: null,
      dimensions: dims,
    })
  }
  if (!observationsMatchQuery(observations, query, observationField)) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
  run.accept(got, { archive: true })
  const notes = [
    'Jedinica nije zasebno polje GHO-a; navedena je u nazivu pokazatelja.',
    'Granice intervala (Low, High) i izvorni zapis vrijednosti ostaju u arhivskoj kopiji odgovora.',
  ]
  return run.done(buildTidyDataset({ policy: got.policy, datasetCode: code, title: name, query, dimensionLabels, observations, provenance: run.provenance, notes }))
}

export const whoConnector: StatisticalConnector = { id: ID, automated: true, search, metadata, fetchSeries }
