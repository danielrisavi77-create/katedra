/**
 * OECD (WP-C1): SDMX REST na sdmx.oecd.org/public/rest/ (redak registra `oecd`). Odgovori se traže kao
 * `Accept: application/json` (SDMX-JSON), jer su SDMX vrste sadržaja (application/vnd.sdmx.*) izvan
 * dopuštenih vrsta retka.
 *
 * Skup se zadaje kao "AGENCIJA,DSD@DF,VERZIJA" (npr. "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0").
 * Pretraga nudi samo tokove OECD-ovih agencija (agencyID "OECD..."): tokovi drugih agencija u katalogu
 * (npr. ESTAT, IAEG-SDGs) nose uvjete te agencije, a ne OECD-ove. Oznaka isExternalReference se ne
 * koristi jer je uz detail=allstubs postavljena na svim tokovima.
 */
import type { DatasetDimensionInfo, DatasetMetadata, DatasetSearchHit, TidyDataset, TidyObservation } from '../../../empirical/types'
import {
  asRecord,
  asString,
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

export const OECD_BASE = 'https://sdmx.oecd.org/public/rest'
const ID = 'oecd' as const
const CATALOGUE_MAX_BYTES = 8 * 1024 * 1024
const STRUCTURE_MAX_BYTES = 2 * 1024 * 1024
const SERIES_MAX_BYTES = 16 * 1024 * 1024
const PART = /^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,79}$/
const VERSION = /^(?:\d{1,3}(?:\.\d{1,3}){0,2}|latest)$/
const TIME = 'TIME_PERIOD'

export interface OecdFlowRef { agency: string; id: string; version: string }

/** Samo OECD-ove agencije: tokovi drugih agencija na istom hostu (ESTAT, IAEG-SDGs) nose tuđe uvjete. */
const OECD_AGENCY = /^OECD(?:\.|$)/

export function parseOecdFlow(code: string): OecdFlowRef {
  const parts = typeof code === 'string' ? code.split(',') : []
  if (parts.length !== 3 || !PART.test(parts[0]) || !PART.test(parts[1]) || !VERSION.test(parts[2])) {
    throw new EmpiricalRequestError('OECD skup se zadaje kao "AGENCIJA,DSD@DF,VERZIJA".')
  }
  if (!OECD_AGENCY.test(parts[0])) throw new EmpiricalRequestError('Konektor OECD-a prima samo tokove OECD-ovih agencija (agencija "OECD..."); tok druge agencije nosi njezine uvjete, ne OECD-ove.')
  return { agency: parts[0], id: parts[1], version: parts[2] }
}

const flowCode = (ref: OecdFlowRef) => `${ref.agency},${ref.id},${ref.version}`

/** Katalog: samo tokovi OECD-ovih agencija (kod "AGENCIJA,ID,VERZIJA"). null za neočekivan oblik. */
export function oecdCatalogue(data: unknown): CatalogueEntry[] | null {
  const flows = asRecord(asRecord(data)?.data)?.dataflows
  if (!Array.isArray(flows)) return null
  const entries: CatalogueEntry[] = []
  for (const raw of flows) {
    const flow = asRecord(raw)
    const agency = asString(flow?.agencyID)
    const id = asString(flow?.id)
    const version = asString(flow?.version)
    const name = asString(flow?.name)
    if (!agency || !id || !version || !name || !OECD_AGENCY.test(agency)) continue
    if (!PART.test(agency) || !PART.test(id) || !VERSION.test(version)) continue
    entries.push({ code: `${agency},${id},${version}`, title: name, updated: null })
  }
  return entries
}

async function search(query: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetSearchHit[]>> {
  const q = assertSearchQuery(query)
  const run = new Collection(ID, 'search', null, ctx)
  const entries = await run.catalogue(`${OECD_BASE}/dataflow/all?detail=allstubs`, { maxBytes: CATALOGUE_MAX_BYTES, timeoutMs: 45_000 }, oecdCatalogue)
  return entries ? run.done(searchCatalogue(ID, entries, q)) : run.fail()
}

interface FlowStructure { title: string; description: string | null; dimensions: DatasetDimensionInfo[] }

/** Tok i struktura (DSD): naziv, opis i redoslijed dimenzija u ključu serije. */
async function readStructure(run: Collection, ref: OecdFlowRef): Promise<FlowStructure | null> {
  const got = await run.json(`${OECD_BASE}/dataflow/${ref.agency}/${ref.id}/${ref.version}?references=datastructure`, { maxBytes: STRUCTURE_MAX_BYTES })
  if (!got) return null
  const data = asRecord(asRecord(got.data)?.data)
  const flow = Array.isArray(data?.dataflows) ? asRecord(data.dataflows.find((f) => asRecord(f)?.id === ref.id)) : null
  const dsd = Array.isArray(data?.dataStructures) ? asRecord(data.dataStructures[0]) : null
  const list = asRecord(asRecord(dsd?.dataStructureComponents)?.dimensionList)
  const name = asString(flow?.name)
  if (!flow || !name || !list || !Array.isArray(list.dimensions) || asString(flow.agencyID) !== ref.agency) { run.reject('unexpected_shape', got.finalUrl); return null }
  const dimensions: DatasetDimensionInfo[] = []
  for (const raw of list.dimensions) {
    const dim = asRecord(raw)
    const id = asString(dim?.id)
    const position = dim?.position
    if (!id || !PART.test(id) || !Number.isInteger(position)) { run.reject('unexpected_shape', got.finalUrl); return null }
    dimensions.push({ id, label: null, position: position as number })
  }
  // SDMX-JSON 2.0 kod OECD-a daje timeDimension kao popis s jednim članom; prihvaća se i objekt.
  const time = asRecord(Array.isArray(list.timeDimension) ? list.timeDimension[0] : list.timeDimension)
  const timeId = asString(time?.id)
  if (timeId && PART.test(timeId)) dimensions.push({ id: timeId, label: null, position: Number.isInteger(time?.position) ? (time?.position as number) : null })
  // Struktura bez dimenzija ključa ne opisuje tok (viđeno jednom uživo); ključ serije se ne može složiti.
  if (!dimensions.some((d) => d.id !== TIME)) { run.reject('unexpected_shape', got.finalUrl); return null }
  dimensions.sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER))
  run.accept(got)
  return { title: name, description: asString(flow.description), dimensions }
}

async function metadata(code: string, ctx: ConnectorContext = {}): Promise<ConnectorResult<DatasetMetadata>> {
  const ref = parseOecdFlow(code)
  const run = new Collection(ID, 'metadata', flowCode(ref), ctx)
  const structure = await readStructure(run, ref)
  if (!structure) return run.fail()
  return run.done({
    sourcePolicyId: ID,
    code: flowCode(ref),
    title: structure.title,
    description: structure.description ? structure.description.replace(/<[^>]*>/g, '').trim() : null,
    updated: null,
    doi: null,
    dimensions: structure.dimensions,
    sourceLicence: null,
    notes: ['Serija se traži po dimenzijama ključa redom iz strukture; dimenzija koja nije zadana vraća sve vrijednosti.'],
  })
}

interface SdmxComponent { id: string; name: string | null; values: Array<{ id: string; name: string | null }> }

function components(list: unknown): SdmxComponent[] | null {
  if (!Array.isArray(list)) return null
  const out: SdmxComponent[] = []
  for (const raw of list) {
    const c = asRecord(raw)
    const id = asString(c?.id)
    if (!id || !Array.isArray(c?.values)) return null
    out.push({ id, name: asString(c?.name), values: c.values.map((v) => ({ id: String(asRecord(v)?.id ?? ''), name: asString(asRecord(v)?.name) })) })
  }
  return out
}

/** SDMX-JSON s dimensionAtObservation=AllDimensions: opažanja "i:j:k" i atributi opažanja po položaju. */
export function parseSdmxJson(data: unknown): { title: string; dimensions: SdmxComponent[]; observations: Array<{ codes: string[]; value: number | null; attributes: Record<string, string | null> }>; datasetAttributes: Record<string, string | null> } | null {
  const root = asRecord(data)
  const structure = asRecord(root?.structure)
  // Točno jedan skup: drugi skup u istom odgovoru inače bi se tiho izostavio.
  const dataSet = Array.isArray(root?.dataSets) && root.dataSets.length === 1 ? asRecord(root.dataSets[0]) : null
  const dims = components(asRecord(structure?.dimensions)?.observation)
  const attributes = asRecord(structure?.attributes)
  const obsAttributes = components(attributes?.observation ?? []) ?? []
  const dsAttributes = components(attributes?.dataSet ?? []) ?? []
  const raw = asRecord(dataSet?.observations)
  if (!dims || !dataSet || !raw) return null
  const datasetAttributes: Record<string, string | null> = {}
  const dsValues = Array.isArray(dataSet.attributes) ? dataSet.attributes : []
  dsAttributes.forEach((a, i) => {
    const idx = dsValues[i]
    datasetAttributes[a.id] = typeof idx === 'number' && a.values[idx] ? a.values[idx].id : null
  })
  const observations: Array<{ codes: string[]; value: number | null; attributes: Record<string, string | null> }> = []
  for (const [key, arr] of Object.entries(raw)) {
    const positions = key.split(':').map(Number)
    if (positions.length !== dims.length || !Array.isArray(arr)) return null
    const codes: string[] = []
    for (let d = 0; d < dims.length; d += 1) {
      const value = dims[d].values[positions[d]]
      if (!Number.isInteger(positions[d]) || !value?.id) return null
      codes.push(value.id)
    }
    const attrs: Record<string, string | null> = {}
    obsAttributes.forEach((a, i) => {
      const idx = arr[i + 1]
      attrs[a.id] = typeof idx === 'number' && a.values[idx] ? a.values[idx].id : null
    })
    const value = arr[0]
    observations.push({ codes, value: typeof value === 'number' && Number.isFinite(value) ? value : null, attributes: attrs })
  }
  return { title: asString(structure?.name) ?? '', dimensions: dims, observations, datasetAttributes }
}

function observationField(observation: TidyObservation, dimension: string): string | null | undefined {
  if (dimension === 'REF_AREA') return observation.geo
  if (dimension === 'UNIT_MEASURE') return observation.unit
  return observation.dimensions[dimension]
}

async function fetchSeries(request: SeriesRequest, ctx: ConnectorContext = {}): Promise<ConnectorResult<TidyDataset>> {
  const ref = parseOecdFlow(request.dataset)
  const query = normalizeSeriesRequest({ ...request, dataset: ref.id })
  if (query.dimensions[TIME]) throw new EmpiricalRequestError('Razdoblje se zadaje kroz timeFrom i timeTo, ne kao dimenzija.')
  // U SDMX ključu "." odvaja dimenzije, a "+" vrijednosti: vrijednost s točkom pomaknula bi ključ.
  for (const values of Object.values(query.dimensions)) if (values.some((v) => v.includes('.'))) throw new EmpiricalRequestError('Vrijednost dimenzije OECD-a ne smije sadržavati točku.')
  const code = flowCode(ref)
  const run = new Collection(ID, 'series', code, ctx)
  const structure = await readStructure(run, ref)
  if (!structure) return run.fail()
  const keyDimensions = structure.dimensions.filter((d) => d.id !== TIME)
  const unknown = Object.keys(query.dimensions).filter((k) => !keyDimensions.some((d) => d.id === k))
  if (unknown.length) { run.reject('unknown_dimension', null); return run.fail() }
  const key = keyDimensions.map((d) => (query.dimensions[d.id] ?? []).join('+')).join('.')
  const url = new URL(`${OECD_BASE}/data/${code}/${key}`)
  url.searchParams.set('dimensionAtObservation', 'AllDimensions')
  if (query.timeFrom) url.searchParams.set('startPeriod', query.timeFrom)
  if (query.timeTo) url.searchParams.set('endPeriod', query.timeTo)
  const got = await run.json(url.toString(), { maxBytes: SERIES_MAX_BYTES })
  if (!got) return run.fail()
  const parsed = parseSdmxJson(got.data)
  if (!parsed) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  if (parsed.observations.length > MAX_OBSERVATIONS) { run.reject('too_many_observations', got.finalUrl); return run.fail() }
  const at = (id: string) => parsed.dimensions.findIndex((d) => d.id === id)
  const geoAt = at('REF_AREA')
  const timeAt = at(TIME)
  const unitAt = at('UNIT_MEASURE')
  if (timeAt < 0) { run.reject('unexpected_shape', got.finalUrl); return run.fail() }
  const label = (d: number, code: string) => parsed.dimensions[d].values.find((v) => v.id === code)?.name ?? null
  const multipliers = new Set<string>()
  const observations: TidyObservation[] = parsed.observations.map((o) => {
    const dims: Record<string, string> = {}
    parsed.dimensions.forEach((d, i) => { if (i !== geoAt && i !== timeAt && i !== unitAt) dims[d.id] = o.codes[i] })
    const attrs = { ...parsed.datasetAttributes, ...o.attributes }
    let unit: string | null = unitAt >= 0 ? o.codes[unitAt] : attrs.UNIT_MEASURE ?? null
    const multiplier = attrs.UNIT_MULT ?? null
    if (multiplier !== null) { dims.UNIT_MULT = multiplier; if (multiplier !== '0') multipliers.add(multiplier) }
    if (unit === '') unit = null
    return {
      geo: geoAt >= 0 ? o.codes[geoAt] : null,
      geoLabel: geoAt >= 0 ? label(geoAt, o.codes[geoAt]) : null,
      time: o.codes[timeAt],
      unit,
      unitLabel: unit !== null && unitAt >= 0 ? label(unitAt, unit) : null,
      value: o.value,
      status: attrs.OBS_STATUS ?? null,
      dimensions: dims,
    }
  })
  observations.sort((a, b) => (a.geo ?? '').localeCompare(b.geo ?? '') || a.time.localeCompare(b.time) || JSON.stringify(a.dimensions).localeCompare(JSON.stringify(b.dimensions)))
  if (!observationsMatchQuery(observations, query, observationField)) { run.reject('query_mismatch', got.finalUrl); return run.fail() }
  run.accept(got, { archive: true })
  const dimensionLabels: Record<string, string> = {}
  for (const d of parsed.dimensions) if (d.name) dimensionLabels[d.id] = d.name
  const notes: string[] = []
  if (multipliers.size) notes.push(`Množitelj jedinice (UNIT_MULT, potencija broja 10) nije 0: ${[...multipliers].join(', ')}; vrijednosti su u tim jedinicama.`)
  if (unitAt < 0 && observations.every((o) => o.unit === null)) notes.push('Odgovor ne navodi jedinicu kao dimenziju ni atribut.')
  return run.done(buildTidyDataset({ policy: got.policy, datasetCode: code, title: parsed.title || structure.title, query, dimensionLabels, observations, provenance: run.provenance, notes }))
}

export const oecdConnector: StatisticalConnector = { id: ID, automated: true, search, metadata, fetchSeries }
