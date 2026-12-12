/**
 * Eurostat (WP-C1): Statistics API (JSON-stat 2.0) za serije i SDMX 2.1 dataflow u JSON obliku za
 * pretragu i metapodatke, sve pod /eurostat/api/dissemination/ (redak registra `eurostat`).
 * Strukturni SDMX odgovori (application/vnd.sdmx.structure+xml) nisu među dopuštenim vrstama sadržaja
 * retka, pa se ne koriste; dimenzije i kodovi vide se u odgovoru serije.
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
  type ConnectorContext,
  type ConnectorResult,
  type SeriesRequest,
  type StatisticalConnector,
} from './core'

export const EUROSTAT_BASE = 'https://ec.europa.eu/eurostat/api/dissemination'
const ID = 'eurostat' as const
/** Katalog svih skupova (JSON) ima oko 20 MB. */
export const EUROSTAT_CATALOGUE_MAX_BYTES = 32 * 1024 * 1024
const EUROSTAT_CATALOGUE_TIMEOUT_MS = 90_000
const METADATA_MAX_BYTES = 1024 * 1024
const SERIES_MAX_BYTES = 16 * 1024 * 1024
/** Parametri upita koje postavlja konektor; zahtjev ih ne smije zadati kao dimenzije. */
const RESERVED = new Set(['format', 'lang', 'time', 'sincetimeperiod', 'untiltimeperiod', 'lasttimeperiod'])

interface Annotation { type?: string; title?: string; text?: string; date?: string }

function annotations(extension: Record<string, unknown> | null): Annotation[] {
  const list = extension?.annotation
  return Array.isArray(list) ? (list.filter((a) => asRecord(a)) as Annotation[]) : []
}

function annotationValue(list: Annotation[], type: string): string | null {
  const found = list.find((a) => a.type === type)
  return found ? (asString(found.date) ?? asString(found.title) ?? asString(found.text)) : null
}

function doiOf(list: Annotation[]): string | null {
  const xml = annotationValue(list, 'DISSEMINATION_DOI_XML') ?? ''
  return /10\.2908\/[A-Za-z0-9_.-]+/.exec(xml)?.[0] ?? null
}

/** Napomene iz uvjeta Eurostata koje ovise o skupu (izvori izvan Eurostata). */
function institutionNotes(list: Annotation[]): string[] {
  const institutions = annotationValue(list, 'SOURCE_INSTITUTIONS')
  if (!institutions || institutions.trim() === 'Eurostat') return []
  return [`Izvorne institucije skupa: ${institutions.trim()}. Podaci izvora izvan Eurostata smiju se ponovno koristiti samo nekomercijalno (uvjeti Eurostata).`]
}

interface JsonStatDimension { id: string; label: string | null; codes: string[]; labels: Record<string, string> }

/** JSON-stat 2.0 (Eurostat): dimenzije i ćelije s vrijednošću ili statusom. null za neočekivan oblik. */
export function parseJsonStat(data: unknown): { title: string; dimensions: JsonStatDimension[]; cells: Array<{ codes: string[]; value: number | null; status: string | null }>; extension: Record<string, unknown> | null } | null {
  const root = asRecord(data)
  if (!root || root.class !== 'dataset') return null
  const ids = root.id
  const sizes = root.size
  const dimensionMap = asRecord(root.dimension)
  if (!Array.isArray(ids) || !Array.isArray(sizes) || ids.length !== sizes.length || !dimensionMap) return null
  const dimensions: JsonStatDimension[] = []
  for (let d = 0; d < ids.length; d += 1) {
    const id = ids[d]
    const size = sizes[d]
    const dim = asRecord(dimensionMap[String(id)])
    const category = asRecord(dim?.category)
    if (typeof id !== 'string' || !Number.isInteger(size) || size < 1 || !category) return null
    const index = category.index
    const codes: string[] = new Array(size)
    if (Array.isArray(index)) {
      if (index.length !== size) return null
      index.forEach((code, i) => { codes[i] = String(code) })
    } else if (asRecord(index)) {
      for (const [code, pos] of Object.entries(index as Record<string, unknown>)) {
        if (!Number.isInteger(pos) || (pos as number) < 0 || (pos as number) >= size) return null
        codes[pos as number] = code
      }
    } else if (size === 1 && asRecord(category.label)) {
      codes[0] = Object.keys(category.label as Record<string, unknown>)[0]
    } else return null
    if (codes.some((c) => typeof c !== 'string')) return null
    const labels: Record<string, string> = {}
    for (const [code, label] of Object.entries(asRecord(category.label) ?? {})) if (typeof label === 'string') labels[code] = label
    dimensions.push({ id, label: asString(dim?.label), codes, labels })
  }
  const total = (sizes as number[]).reduce((a, b) => a * b, 1)
  const values = root.value
  const status = root.status
  const indices = new Set<number>()
  const valueAt = (i: number): unknown => (Array.isArray(values) ? values[i] : asRecord(values)?.[String(i)])
  const statusAt = (i: number): string | null => {
    if (typeof status === 'string') return status
    const raw = Array.isArray(status) ? status[i] : asRecord(status)?.[String(i)]
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null
  }
  if (Array.isArray(values)) values.forEach((v, i) => { if (v !== null && v !== undefined) indices.add(i) })
  else if (asRecord(values)) for (const key of Object.keys(values as object)) indices.add(Number(key))
  else return null
  if (Array.isArray(status)) status.forEach((s, i) => { if (s) indices.add(i) })
  else if (asRecord(status)) for (const key of Object.keys(status as object)) indices.add(Number(key))
  const cells: Array<{ codes: string[]; value: number | null; status: string | null }> = []
  for (const flat of [...indices].sort((a, b) => a - b)) {
    if (!Number.isInteger(flat) || flat < 0 || flat >= total) return null
    const codes: string[] = new Array(dimensions.length)
    let rest = flat
    for (let d = dimensions.length - 1; d >= 0; d -= 1) {
      const size = dimensions[d].codes.length
      codes[d] = dimensions[d].codes[rest % size]
      rest = Math.floor(rest / size)
    }
    const raw = valueAt(flat)
    cells.push({ codes, value: typeof raw === 'number' && Number.isFinite(raw) ? raw : null, status: statusAt(flat) })
  }
  return { title: asString(root.label) ?? '', dimensions, cells, extension: asRecord(root.extension) }
}

function seriesUrl(code: string, dimensions: Readonly<Record<string, readonly string[]>>, timeFrom: string | null, timeTo: string | null): string {
  const url = new URL(`${EUROSTAT_BASE}/statistics/1.0/data/${encodeURIComponent(code.toLowerCase())}`)
  url.searchParams.set('format', 'JSON')
  url.searchParams.set('lang', 'EN')
  for (const [key, values] of Object.entries(dimensions)) for (const value of values) url.searchParams.append(key, value)
  if (timeFrom) url.searchParams.set('sinceTimePeriod', timeFrom)
  if (timeTo) url.searchParams.set('untilTimePeriod', timeTo)
  return url.toString()
}

function observationField(observation: TidyObservation, dimension: string): string | null | undefined {
  if (dimension === 'geo') return observation.geo
  if (dimension === 'unit') return observation.unit
  return observation.dimensions[dimension]
}

/** Katalog: stavke dataflowa (kod, naziv, zadnje ažuriranje podataka). null za neočekivan oblik. */
export function eurostatCatalogue(data: unknown): CatalogueEntry[] | null {
  const items = asRecord(asRecord(data)?.link)?.item
  if (!Array.isArray(items)) return null
  const entries: CatalogueEntry[] = []
  for (const raw of items) {
    const item = asRecord(raw)
    const extension = asRecord(item?.extension)
    const code = asString(extension?.id)
    const title = asString(item?.label)
    if (code && title) entries.push({ code, title, updated: annotationValue(annotations(extension), 'UPDATE_DATA') })
  }
  return entries
}

async function search(query: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetSearchHit[]>> {
  const q = assertSearchQuery(query)
  const run = new Collection(ID, 'search', null, ctx)
  const entries = await run.catalogue(`${EUROSTAT_BASE}/sdmx/2.1/dataflow/ESTAT/all?format=JSON&lang=en`, { maxBytes: EUROSTAT_CATALOGUE_MAX_BYTES, timeoutMs: EUROSTAT_CATALOGUE_TIMEOUT_MS }, eurostatCatalogue)
  return entries ? run.done(searchCatalogue(ID, entries, q)) : run.fail()
}

async function metadata(code: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetMetadata>> {
  assertDatasetCode(code)
  const run = new Collection(ID, 'metadata', code, ctx)
  const got = await run.json(`${EUROSTAT_BASE}/sdmx/2.1/dataflow/ESTAT/${encodeURIComponent(code.toLowerCase())}?format=JSON&lang=en`, { maxBytes: METADATA_MAX_BYTES })
  if (!got) return run.fail()
  const root = asRecord(got.data)
  const extension = asRecord(root?.extension)
  const id = asString(extension?.id)
  const title = asString(root?.label)
  if (!id || !title) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  if (id.toLowerCase() !== code.toLowerCase()) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
  run.accept(got)
  const list = annotations(extension)
  const oldest = annotationValue(list, 'OBS_PERIOD_OVERALL_OLDEST')
  const latest = annotationValue(list, 'OBS_PERIOD_OVERALL_LATEST')
  return run.done({
    sourcePolicyId: ID,
    code: id,
    title,
    description: oldest && latest ? `Razdoblje podataka u izvoru: ${oldest} do ${latest}.` : null,
    updated: annotationValue(list, 'UPDATE_DATA'),
    doi: doiOf(list),
    dimensions: [],
    sourceLicence: null,
    notes: [...institutionNotes(list), 'Dimenzije i kodovi vrijednosti vide se u odgovoru serije (strukturni SDMX nije dopuštena vrsta sadržaja retka).'],
  })
}

async function fetchSeries(request: SeriesRequest, ctx: ConnectorContext = {}): Promise<ConnectorResult<TidyDataset>> {
  const query = normalizeSeriesRequest(request)
  for (const key of Object.keys(query.dimensions)) {
    if (RESERVED.has(key.toLowerCase())) throw new EmpiricalRequestError(`"${key}" nije dimenzija; razdoblje se zadaje kroz timeFrom i timeTo.`)
  }
  const code = request.dataset
  const run = new Collection(ID, 'series', code, ctx)
  const got = await run.json(seriesUrl(code, query.dimensions, query.timeFrom, query.timeTo), { maxBytes: SERIES_MAX_BYTES })
  if (!got) return run.fail()
  const parsed = parseJsonStat(got.data)
  if (!parsed) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  const datasetId = asString(parsed.extension?.id)
  if (datasetId && datasetId.toLowerCase() !== code.toLowerCase()) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
  if (parsed.cells.length > MAX_OBSERVATIONS) { run.reject('too_many_observations', got.finalUrl); return run.fail() }
  const position = (id: string) => parsed.dimensions.findIndex((d) => d.id === id)
  const geoAt = position('geo')
  const timeAt = position('time')
  const unitAt = position('unit')
  if (timeAt < 0) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  const observations: TidyObservation[] = parsed.cells.map((cell) => {
    const dims: Record<string, string> = {}
    parsed.dimensions.forEach((d, i) => { if (i !== geoAt && i !== timeAt && i !== unitAt) dims[d.id] = cell.codes[i] })
    const geo = geoAt >= 0 ? cell.codes[geoAt] : null
    const unit = unitAt >= 0 ? cell.codes[unitAt] : null
    return {
      geo,
      geoLabel: geo !== null ? parsed.dimensions[geoAt].labels[geo] ?? null : null,
      time: cell.codes[timeAt],
      unit,
      unitLabel: unit !== null ? parsed.dimensions[unitAt].labels[unit] ?? null : null,
      value: cell.value,
      status: cell.status,
      dimensions: dims,
    }
  })
  if (!observationsMatchQuery(observations, query, observationField)) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
  run.accept(got, { archive: true })
  const dimensionLabels: Record<string, string> = {}
  for (const d of parsed.dimensions) if (d.label) dimensionLabels[d.id] = d.label
  const notes = institutionNotes(annotations(parsed.extension))
  if (unitAt < 0) notes.push('Skup nema dimenziju jedinice; jedinica je dio naziva skupa ili pokazatelja.')
  return run.done(buildTidyDataset({ policy: got.policy, datasetCode: datasetId ?? code, title: parsed.title, query, dimensionLabels, observations, provenance: run.provenance, notes }))
}

export const eurostatConnector: StatisticalConnector = { id: ID, automated: true, search, metadata, fetchSeries }
