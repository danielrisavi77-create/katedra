// Hrčak: parsiranje OAI-PMH fixturea, indeks i pretraga po pojmovima teme, bez mreže.
// Fixture: prvih pet zapisa je snimljeno (Politička misao, 2026-12-12), zapis 990001 je SINTETSKI (vidi komentar u XML-u).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import { parseListRecords, parseSets } from '../../../../scripts/sources/hrcak-oai.mjs'
import { discoverSources } from '../discover'
import { resolvePaperSpec } from '../../writing-engine/paper-spec'
import type { ProviderId, SourceConnector } from '../types'
import { candidateToManuscriptSource } from '../types'
import { createHrcakConnector, HRCAK_ATTRIBUTION, loadHrcakIndex, prepareIndex, searchHrcakIndex, type HrcakIndexFile, type HrcakIndexRecord } from './hrcak'

const NOW = new Date('2026-12-12T10:00:00Z')
const xml = readFileSync(path.join(__dirname, '..', '__fixtures__', 'hrcak-oai-listrecords.xml'), 'utf8')
const page = parseListRecords(xml)
const records = page.records as unknown as HrcakIndexRecord[]
const file: HrcakIndexFile = { version: 1, harvestedAt: '2026-12-12T06:00:00.000Z', source: { name: 'Hrčak', url: 'https://hrcak.srce.hr/', attribution: HRCAK_ATTRIBUTION }, journals: { 'journal:176': 'Politička misao' }, records }
const index = prepareIndex(file)
const INTERGOV = 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike EU'

describe('parsiranje OAI-PMH (oai_dc)', () => {
  it('cita zapise, resumptionToken i ne ostavlja nevidljive oznake smjera u sažetku', () => {
    expect(page.records).toHaveLength(6)
    expect(page.resumptionToken).toBe('SINTETSKI-TOKEN-1')
    expect(page.error).toBeNull()
    const army = page.records.find((r: { title: string }) => r.title.startsWith('Vojska Europske unije'))
    expect(army).toMatchObject({ authors: ['Grgić, Lovro'], year: 2025, language: 'hrv', type: 'article', url: expect.stringMatching(/^https:\/\/hrcak\.srce\.hr\/\d+$/) })
    expect(army.titleAlt).toBe('Army of the European Union from a Kantian Perspective')
    expect(army.abstract).not.toMatch(/[‎‏]/)
    expect(army.journalName).toContain('Politička misao')
  })
  it('DOI iz identifikatora, svezak i broj iz dc:source, obrisan zapis i OAI greska', () => {
    const synthetic = page.records.find((r: { id: string }) => r.id === '990001')
    expect(synthetic).toMatchObject({ doi: '10.20901/pm.99.9.99', volume: '62', issue: '3', keywords: ['intergovernmentalizam', 'ZVSP'] })
    expect(parseListRecords('<OAI-PMH><ListRecords><record><header status="deleted"><identifier>oai:hrcak.srce.hr:5</identifier></header></record></ListRecords></OAI-PMH>')).toMatchObject({ records: [], skipped: 1 })
    expect(parseListRecords('<OAI-PMH><error code="noRecordsMatch">nema</error></OAI-PMH>').error).toEqual({ code: 'noRecordsMatch', message: 'nema' })
  })
  it('ListSets: samo casopisi', () => {
    const sets = parseSets('<ListSets><set><setSpec>journal:176</setSpec><setName>Politička misao</setName></set><set><setSpec>driver</setSpec><setName>x</setName></set></ListSets>')
    expect(sets).toEqual({ 'journal:176': 'Politička misao' })
  })
})

describe('pretraga indeksa po pojmovima teme', () => {
  it('tema o intergovernmentalizmu i ZVSP-u nalazi hrvatski clanak s URL-om i atribucijom Hrcka', () => {
    const hits = searchHrcakIndex(index, INTERGOV, { limit: 10, now: NOW })
    expect(hits[0]).toMatchObject({ id: 'doi:10.20901/pm.99.9.99', language: 'hr', provider: ['hrcak'], attribution: HRCAK_ATTRIBUTION, url: 'https://hrcak.srce.hr/990001', venue: expect.stringContaining('Politička misao') })
    expect(hits[0].authors).toEqual([{ family: 'Primjerić', given: 'Čedomil' }, { family: 'Uzorak', given: 'Đurđica Ana' }])
    expect(hits.map((h) => h.title)).not.toContain('Politička nada između utopije i političke eshatologije')
  })
  it('negativna kontrola: nepovezana tema nema pogodaka; hrvatski clanak izvan teme nije pogodak', () => {
    expect(searchHrcakIndex(index, 'kvantna kromodinamika i kvarkovi', { limit: 10, now: NOW })).toEqual([])
    const hope = searchHrcakIndex(index, 'politička nada utopija', { limit: 10, now: NOW })
    expect(hope.map((h) => h.title)).toEqual(['Politička nada između utopije i političke eshatologije'])
    expect(hope[0].authors).toEqual([{ family: 'Špehar', given: 'Hrvoje' }])
    expect(searchHrcakIndex(index, INTERGOV, { limit: 10, now: NOW }).some((h) => h.authors[0]?.family === 'Špehar')).toBe(false)
  })
  it('filtar godine i ogranicenje broja', () => {
    expect(searchHrcakIndex(index, INTERGOV, { limit: 10, yearFrom: 2030, now: NOW })).toEqual([])
    expect(searchHrcakIndex(index, 'Europska unija suverenost', { limit: 1, now: NOW }).length).toBeLessThanOrEqual(1)
  })
  it('rad s URL-om Hrcka u rukopisu nosi atribuciju', () => {
    const src = candidateToManuscriptSource(searchHrcakIndex(index, INTERGOV, { limit: 1, now: NOW })[0])
    expect(src.notes).toBe(`${HRCAK_ATTRIBUTION}: https://hrcak.srce.hr/990001`)
    expect(src).toMatchObject({ origin: 'registry', verified: false })
  })
})

describe('konektor i ucitavanje s diska', () => {
  it('bez indeksa vraca poveznicu, ne baca', async () => {
    const c = createHrcakConnector(() => null)
    const res = await c.search('euroskepticizam', { http: undefined as never, env: {}, limit: 5, now: NOW })
    expect(res).toMatchObject({ candidates: [], manualLink: 'https://hrcak.srce.hr/' })
  })
  it('ucitava gzip indeks iz KATEDRA_HRCAK_INDEX', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'hrcak-'))
    try {
      const f = path.join(dir, 'idx.json.gz')
      writeFileSync(f, gzipSync(JSON.stringify(file)))
      expect(loadHrcakIndex({ KATEDRA_HRCAK_INDEX: f })?.prepared).toHaveLength(6)
      expect(loadHrcakIndex({ KATEDRA_HRCAK_INDEX: path.join(dir, 'nema.gz') })).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('otkrivanje izvora: Hrcak za sve plan baze, kroz filter relevantnosti', () => {
  const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: INTERGOV })
  const none = (id: ProviderId): SourceConnector => ({ id, label: id, async search() { return { candidates: [] } } })
  const others = Object.fromEntries((['openalex', 'crossref', 'semanticscholar', 'pubmed', 'europepmc', 'core', 'doaj'] as ProviderId[]).map((id) => [id, none(id)]))

  it('hrvatski clanak o temi ulazi u popis s atribucijom, a clanak izvan teme ne', async () => {
    const res = await discoverSources({ spec, topic: INTERGOV, now: NOW, http: undefined as never, env: {}, connectors: { ...others, hrcak: createHrcakConnector(() => index) } })
    expect(res.coverage.some((r) => r.connector === 'hrcak' && r.hits > 0)).toBe(true)
    const all = [...res.candidates, ...res.maybe]
    expect(all.some((c) => c.url === 'https://hrcak.srce.hr/990001')).toBe(true)
    expect(all.find((c) => c.url === 'https://hrcak.srce.hr/990001')).toMatchObject({ attribution: HRCAK_ATTRIBUTION })
    expect(all.some((c) => c.title.startsWith('Politička nada'))).toBe(false)
  })
  it('bez indeksa pretraga prolazi, a Hrcak nema pogodaka', async () => {
    const res = await discoverSources({ spec, topic: INTERGOV, now: NOW, http: undefined as never, env: {}, connectors: { ...others, hrcak: createHrcakConnector(() => null) } })
    expect(res.coverage.filter((r) => r.connector === 'hrcak').every((r) => r.hits === 0)).toBe(true)
  })
})

it('ranks a bilingual title with Croatian author and year before a later namesake', () => {
  const article = records.find(r=>r.title.startsWith('Vojska Europske unije'))!
  const other = { ...article, id:'888888', year:2026, authors:['Drugi, Marko'], title:'Istovjetan prijevod' }
  const index = prepareIndex({ ...file, records:[other,article] })
  const q = 'Grgic (2025). ' + article.titleAlt
  expect(searchHrcakIndex(index,q,{limit:1,now:NOW})[0]?.title).toBe(article.title)
  expect(searchHrcakIndex(index,q,{limit:1,now:NOW,yearFrom:2026})[0]?.title).not.toBe(article.title)
})
