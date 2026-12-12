/**
 * Svjetska banka (WP-C1): Indicators API v2 (redak registra `worldbank`, prefiks /v2/).
 *
 * Uvjet iz registra: "dio podataka trećih strana se ne smije redistribuirati; to piše u metapodacima
 * pokazatelja, koji se čitaju i poštuju". Zato serija najprije čita metapodatke serije (`License_Type`)
 * i dohvaća podatke samo kad je licenca serije CC BY 4.0; drukčija ili nepoznata licenca je odbijanje
 * u dnevniku, ne tiha pretpostavka.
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
  normalizeSeriesRequest,
  observationsMatchQuery,
  searchCatalogue,
  type CatalogueEntry,
  type CollectionLogEntry,
  type ConnectorContext,
  type ConnectorResult,
  type SeriesRequest,
  type StatisticalConnector,
} from './core'

export const WORLDBANK_BASE = 'https://api.worldbank.org/v2'
const ID = 'worldbank' as const
/** World Development Indicators; pretraga ide po ovom izvoru (oko 1.500 pokazatelja, 1,5 MB). */
export const WORLDBANK_DEFAULT_SOURCE = '2'
const CATALOGUE_MAX_BYTES = 8 * 1024 * 1024
const METADATA_MAX_BYTES = 1024 * 1024
const PAGE_MAX_BYTES = 4 * 1024 * 1024
const PER_PAGE = 1000
export const WORLDBANK_MAX_PAGES = 10
const ISO3 = /^[A-Z0-9]{3}$/
const YEAR = /^\d{4}$/
const LICENCE_OK = /^CC[ -]?BY[ -]?4\.0$/i

/** Odgovor je [stranica, redci]; poruka greške API-ja je [{ message: [...] }] i to sa statusom 200. */
function pageOf(data: unknown): { meta: Record<string, unknown>; rows: unknown[] } | null {
  if (!Array.isArray(data) || data.length !== 2) return null
  const meta = asRecord(data[0])
  if (!meta || 'message' in meta || !Array.isArray(data[1])) return null
  return { meta, rows: data[1] }
}

interface IndicatorInfo { id: string; name: string; sourceId: string; sourceName: string | null; note: string | null; organization: string | null }

function indicatorOf(data: unknown, code: string): IndicatorInfo | null {
  const page = pageOf(data)
  const row = asRecord(page?.rows[0])
  const id = asString(row?.id)
  const name = asString(row?.name)
  const source = asRecord(row?.source)
  const sourceId = asString(source?.id)
  if (!id || !name || !sourceId || id !== code || !/^\d{1,4}$/.test(sourceId)) return null
  return { id, name, sourceId, sourceName: asString(source?.value), note: asString(row?.sourceNote), organization: asString(row?.sourceOrganization) }
}

/** metatype iz metapodataka serije: id na vrijednost (License_Type, Unitofmeasure, ...). */
function seriesMetatypes(data: unknown, code: string): Record<string, string> | null {
  const root = asRecord(data)
  const source = Array.isArray(root?.source) ? asRecord(root.source[0]) : null
  const concept = Array.isArray(source?.concept) ? asRecord(source.concept[0]) : null
  const variable = Array.isArray(concept?.variable) ? asRecord(concept.variable[0]) : null
  if (!variable || asString(variable.id) !== code || !Array.isArray(variable.metatype)) return null
  const out: Record<string, string> = {}
  for (const raw of variable.metatype) {
    const entry = asRecord(raw)
    const id = asString(entry?.id)
    const value = asString(entry?.value)
    if (id && value !== null) out[id] = value.trim()
  }
  return out
}

function refusal(run: Collection, code: string): void {
  const entry: CollectionLogEntry = { at: (run.ctx.now ?? (() => new Date()))().toISOString(), sourcePolicyId: ID, operation: run.operation, datasetCode: run.datasetCode, reason: 'not_in_policy', code, httpStatus: null, host: 'api.worldbank.org', redirected: false }
  run.log.push(entry)
}

/** Katalog pokazatelja izvora (jedna stranica). null za grešku API-ja ili više stranica. */
export function worldbankCatalogue(data: unknown): CatalogueEntry[] | null {
  const page = pageOf(data)
  if (!page || Number(page.meta.pages) > 1) return null
  const entries: CatalogueEntry[] = []
  for (const raw of page.rows) {
    const row = asRecord(raw)
    const code = asString(row?.id)
    const title = asString(row?.name)
    if (code && title) entries.push({ code, title, updated: null })
  }
  return entries
}

async function search(query: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetSearchHit[]>> {
  const q = assertSearchQuery(query)
  const run = new Collection(ID, 'search', null, ctx)
  const entries = await run.catalogue(`${WORLDBANK_BASE}/sources/${WORLDBANK_DEFAULT_SOURCE}/indicators?format=json&per_page=2000`, { maxBytes: CATALOGUE_MAX_BYTES, timeoutMs: 45_000 }, worldbankCatalogue)
  return entries ? run.done(searchCatalogue(ID, entries, q)) : run.fail()
}

/** Metapodaci pokazatelja i serije; zajedničko za `metadata` i `fetchSeries`. */
async function readMetadata(run: Collection, code: string): Promise<{ info: IndicatorInfo; metatypes: Record<string, string> } | null> {
  const indicator = await run.json(`${WORLDBANK_BASE}/indicator/${encodeURIComponent(code)}?format=json`, { maxBytes: METADATA_MAX_BYTES })
  if (!indicator) return null
  const info = indicatorOf(indicator.data, code)
  if (!info) { run.reject(pageOf(indicator.data) ? 'query_mismatch' : 'source_error', indicator.finalUrl); return null }
  run.accept(indicator)
  const series = await run.json(`${WORLDBANK_BASE}/sources/${info.sourceId}/series/${encodeURIComponent(code)}/metadata?format=json`, { maxBytes: METADATA_MAX_BYTES })
  if (!series) return null
  const metatypes = seriesMetatypes(series.data, code)
  if (!metatypes) { run.reject('unexpected_shape', series.finalUrl); return null }
  run.accept(series)
  return { info, metatypes }
}

function licenceNotes(metatypes: Record<string, string>): string[] {
  const notes: string[] = []
  if (metatypes.License_Type) notes.push(`Licenca serije prema metapodacima Svjetske banke: ${metatypes.License_Type}${metatypes.License_URL ? ` (${metatypes.License_URL})` : ''}.`)
  if (metatypes.Source) notes.push(`Izvor serije: ${metatypes.Source}`)
  return notes
}

async function metadata(code: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetMetadata>> {
  assertDatasetCode(code)
  const run = new Collection(ID, 'metadata', code, ctx)
  const meta = await readMetadata(run, code)
  if (!meta) return run.fail()
  const { info, metatypes } = meta
  return run.done({
    sourcePolicyId: ID,
    code: info.id,
    title: info.name,
    description: info.note,
    updated: null,
    doi: null,
    dimensions: [{ id: 'country', label: 'Država ili skupina (ISO3)', position: null }],
    sourceLicence: metatypes.License_Type ?? null,
    notes: licenceNotes(metatypes),
  })
}

function observationField(observation: TidyObservation, dimension: string): string | null | undefined {
  return dimension === 'country' ? observation.geo : observation.dimensions[dimension]
}

async function fetchSeries(request: SeriesRequest, ctx: ConnectorContext = {}): Promise<ConnectorResult<TidyDataset>> {
  const query = normalizeSeriesRequest(request, ['country'])
  const extra = Object.keys(query.dimensions).filter((key) => key !== 'country')
  if (extra.length) throw new EmpiricalRequestError(`Svjetska banka ima samo dimenziju "country"; nepoznato: ${extra.join(', ')}.`)
  if (query.dimensions.country.some((c) => !ISO3.test(c))) throw new EmpiricalRequestError('Država se zadaje troznakovnim kodom (ISO3 ili kod skupine), velikim slovima.')
  if ((query.timeFrom === null) !== (query.timeTo === null)) throw new EmpiricalRequestError('Razdoblje Svjetske banke zadaje se s oba kraja ili bez njih.')
  if ((query.timeFrom && !YEAR.test(query.timeFrom)) || (query.timeTo && !YEAR.test(query.timeTo))) throw new EmpiricalRequestError('Razdoblje Svjetske banke zadaje se godinama (GGGG).')
  const code = request.dataset
  const run = new Collection(ID, 'series', code, ctx)
  const meta = await readMetadata(run, code)
  if (!meta) return run.fail()
  const licence = meta.metatypes.License_Type
  if (!licence) { refusal(run, 'licence_unknown'); return run.fail() }
  if (!LICENCE_OK.test(licence)) { refusal(run, 'licence_restricted'); return run.fail() }

  const observations: TidyObservation[] = []
  for (let pageNo = 1; pageNo <= WORLDBANK_MAX_PAGES; pageNo += 1) {
    const url = new URL(`${WORLDBANK_BASE}/country/${query.dimensions.country.join(';')}/indicator/${encodeURIComponent(code)}`)
    url.searchParams.set('format', 'json')
    url.searchParams.set('per_page', String(PER_PAGE))
    if (pageNo > 1) url.searchParams.set('page', String(pageNo))
    if (query.timeFrom && query.timeTo) url.searchParams.set('date', `${query.timeFrom}:${query.timeTo}`)
    // Izvor čija je licenca provjerena: pokazatelj može postojati u više izvora, a bez `source` API bira sam.
    url.searchParams.set('source', meta.info.sourceId)
    const got = await run.json(url.toString(), { maxBytes: PAGE_MAX_BYTES })
    if (!got) return run.fail()
    const page = pageOf(got.data)
    if (!page) { run.reject('source_error', got.finalUrl); return run.fail() }
    // Stranica mora biti tražena stranica poznatog ukupnog broja stranica, iz izvora provjerene licence;
    // inače se skup ne zna dovršiti ili su podaci iz drugog izvora (zatvoreno pri kvaru, bez tihog skraćivanja).
    const pages = Number(page.meta.pages)
    if (!Number.isInteger(pages) || pages < 1 || Number(page.meta.page) !== pageNo) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
    if (String(page.meta.sourceid ?? '') !== meta.info.sourceId) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
    for (const raw of page.rows) {
      const row = asRecord(raw)
      const indicator = asString(asRecord(row?.indicator)?.id)
      const country = asRecord(row?.country)
      const geo = asString(row?.countryiso3code) || asString(country?.id)
      const time = asString(row?.date)
      if (indicator !== code || !geo || !time) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
      const value = row?.value
      observations.push({
        geo,
        geoLabel: asString(country?.value),
        time,
        unit: asString(row?.unit) || null,
        unitLabel: meta.metatypes.Unitofmeasure || null,
        value: typeof value === 'number' && Number.isFinite(value) ? value : null,
        status: asString(row?.obs_status) || null,
        dimensions: { indicator: code },
      })
    }
    if (observations.length > MAX_OBSERVATIONS) { run.reject('too_many_observations', got.finalUrl); return run.fail() }
    run.accept(got, { archive: true })
    if (pageNo >= pages) {
      if (!observationsMatchQuery(observations, query, observationField)) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
      const notes = licenceNotes(meta.metatypes)
      if (!meta.metatypes.Unitofmeasure) notes.push('Metapodaci serije ne navode jedinicu; jedinica je dio naziva pokazatelja.')
      return run.done(buildTidyDataset({ policy: got.policy, datasetCode: code, title: meta.info.name, query, dimensionLabels: { country: 'Država ili skupina', indicator: 'Pokazatelj' }, observations, provenance: run.provenance, notes }))
    }
  }
  run.reject('too_many_pages', null)
  return run.fail()
}

export const worldbankConnector: StatisticalConnector = { id: ID, automated: true, search, metadata, fetchSeries }
