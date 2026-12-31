// Skupljač Hrčka: razmak, resumptionToken, Retry-After, zaustavljanje na 429/izazovu i nastavak, sve bez mreže.
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createThrottle, harvest, HarvestStop, MIN_INTERVAL_MS, retryAfterMs, userAgent } from './hrcak-harvest.mjs'

const fixture = readFileSync(path.join(__dirname, '../../lib/server/sources/__fixtures__/hrcak-oai-listrecords.xml'), 'utf8')
const page1 = fixture
const page2 = `<OAI-PMH><ListRecords><record><header><identifier>oai:hrcak.srce.hr:777</identifier><datestamp>2026-01-01</datestamp></header><metadata><oai_dc:dc xmlns:oai_dc="x" xmlns:dc="y"><dc:title>Drugi list</dc:title><dc:creator>Test, Ana</dc:creator><dc:identifier>https://hrcak.srce.hr/777</dc:identifier></oai_dc:dc></metadata></record></ListRecords></OAI-PMH>`
const resp = (body, status = 200, headers = {}) => new Response(body, { status, headers })

function setup(responder) {
  const calls = []
  const sleeps = []
  let t = 1_000_000
  const sleep = async (ms) => { sleeps.push(ms); t += ms }
  const fetchImpl = async (url, init) => { calls.push({ url: String(url), ua: init.headers['User-Agent'] }); t += 5; return responder(String(url), calls.length) }
  return { calls, sleeps, opts: { fetchImpl, sleep, now: () => t, headers: { 'User-Agent': userAgent({}) } } }
}

describe('uljudan skupljac Hrcka', () => {
  it('User-Agent je iskren, kontakt samo iz okoline', () => {
    expect(userAgent({})).toBe('KatedraHarvester/1.0 (+https://github.com/danielrisavi77-create/katedra)')
    expect(userAgent({ KATEDRA_CONTACT_EMAIL: 'a@b.hr' })).toContain('contact: a@b.hr')
    expect(userAgent({})).not.toMatch(/Mozilla|Chrome|Safari/)
  })
  it('najmanje 1 zahtjev u sekundi i Retry-After', async () => {
    const waits = []
    let t = 0
    const throttle = createThrottle({ sleep: async (ms) => { waits.push(ms); t += ms }, now: () => t })
    await throttle(); await throttle(); await throttle()
    expect(waits.every((w) => w >= MIN_INTERVAL_MS)).toBe(true)
    expect(MIN_INTERVAL_MS).toBeGreaterThanOrEqual(1000)
    expect(retryAfterMs('7')).toBe(7000)
    expect(retryAfterMs(null)).toBeNull()
  })
  it('slijedi resumptionToken do kraja i sprema zapise po setu', async () => {
    const { calls, opts } = setup((url) => resp(url.includes('resumptionToken') ? page2 : page1))
    const { index, counts } = await harvest({ sets: { 'journal:176': 'Politička misao' }, ...opts })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('set=journal%3A176')
    expect(calls[1].url).toContain('resumptionToken=SINTETSKI-TOKEN-1')
    expect(calls[1].url).not.toContain('metadataPrefix')
    expect(calls.every((c) => c.ua.startsWith('KatedraHarvester/1.0'))).toBe(true)
    expect(counts['journal:176']).toBe(7)
    expect(index.records.find((r) => r.id === '777')).toMatchObject({ url: 'https://hrcak.srce.hr/777', set: 'journal:176' })
    expect(index.source.attribution).toBe('Izvor metapodataka: Hrčak')
  })
  it('503 s Retry-After ceka pa ponavlja', async () => {
    const { sleeps, calls, opts } = setup((_u, n) => (n === 1 ? resp('', 503, { 'retry-after': '9' }) : resp(page2)))
    await harvest({ sets: { 'journal:1': 'x' }, ...opts })
    expect(calls).toHaveLength(2)
    expect(sleeps).toContain(9000)
  })
  it.each([[429], [403], [418]])('%i zaustavlja bez ponavljanja i zaobilazenja', async (status) => {
    const { calls, opts } = setup(() => resp('', status))
    await expect(harvest({ sets: { 'journal:1': 'x', 'journal:2': 'y' }, ...opts })).rejects.toMatchObject({ code: `http-${status}` })
    expect(calls).toHaveLength(1)
  })
  it('HTML izazov umjesto OAI XML-a zaustavlja', async () => {
    const { opts } = setup(() => resp('<html>Just a moment...</html>'))
    await expect(harvest({ sets: { 'journal:1': 'x' }, ...opts })).rejects.toBeInstanceOf(HarvestStop)
  })
  it('nastavlja nakon prekida: gotovi setovi i zadnji token ostaju u stanju', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'hrcak-h-'))
    const statePath = path.join(dir, 'state.json')
    try {
      const first = setup((url, n) => (n === 1 ? resp(page1) : resp('', 429)))
      await expect(harvest({ sets: { 'journal:176': 'a', 'journal:199': 'b' }, statePath, ...first.opts })).rejects.toMatchObject({ code: 'http-429' })
      expect(JSON.parse(readFileSync(statePath, 'utf8')).current).toEqual({ set: 'journal:176', token: 'SINTETSKI-TOKEN-1' })
      const second = setup((url) => resp(url.includes('journal%3A199') ? page2 : page2))
      const { index } = await harvest({ sets: { 'journal:176': 'a', 'journal:199': 'b' }, statePath, ...second.opts })
      expect(second.calls[0].url).toContain('resumptionToken=SINTETSKI-TOKEN-1')
      expect(second.calls.some((c) => c.url.includes('set=journal%3A176'))).toBe(false)
      expect(index.records.length).toBe(7)
    } finally { rmSync(dir, { recursive: true, force: true }); expect(existsSync(dir)).toBe(false) }
  })
  it('inkrementalno spaja s postojecim indeksom i salje from=', async () => {
    const { calls, opts } = setup(() => resp(page2))
    const base = { journals: { 'journal:1': 'x' }, records: [{ id: '5', title: 'Stari', set: 'journal:1' }] }
    const { index } = await harvest({ sets: { 'journal:1': 'x' }, from: '2026-06-01', base, ...opts })
    expect(calls[0].url).toContain('from=2026-06-01')
    expect(index.records.map((r) => r.id)).toEqual(['5', '777'])
  })
})

describe('ograničeno proširenje postojećeg indeksa', () => {
  it('čuva stare zapise, označava nedovršeni skup i nastavlja od spremljenog tokena', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'hrcak-pages-'))
    const statePath = path.join(dir, 'state.json')
    const sets = { 'journal:176': 'Politička misao', 'journal:71': 'Društvena istraživanja' }
    const base = { journals: { 'journal:17': 'Migracijske i etničke teme' }, records: [{ id: '98', title: 'Stariji rad', set: 'journal:17' }] }
    try {
      const first = setup(() => resp(page1))
      const limited = await harvest({ sets, base, statePath, maxPages: 1, intervalMs: 13000, ...first.opts })
      expect(first.calls).toHaveLength(1)
      expect(limited.paused).toBe(true)
      expect(limited.index.partialSets).toEqual(['journal:176'])
      expect(limited.index.journals).not.toHaveProperty('journal:71')
      expect(limited.index.records).toContainEqual(base.records[0])
      const second = setup(() => resp(page2))
      const resumed = await harvest({ sets, base: limited.index, statePath, maxPages: 2, intervalMs: 13000, ...second.opts })
      expect(second.calls[0].url).toContain('resumptionToken=SINTETSKI-TOKEN-1')
      expect(second.sleeps).toEqual([13000 - 5]) // mrežni odgovor traje 5 ms
      expect(resumed.paused).toBe(false)
      expect(resumed.index.partialSets).toBeUndefined()
      expect(resumed.index.records).toContainEqual(base.records[0])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('ne dopušta ubrzanje, neispravnu granicu ili prekid bez putanje', async () => {
    const { opts, calls } = setup(() => resp(page2))
    for (const bad of [{ intervalMs: 1 }, { maxPages: 0 }, { maxPages: 1 }]) {
      await expect(harvest({ sets: { 'journal:17': 'Teme' }, ...opts, ...bad })).rejects.toBeInstanceOf(HarvestStop)
    }
    expect(calls).toHaveLength(0)
  })
})

it('ograničena inkrementalna stranica ne pomiče datum za nastavak niti gubi starije skupove', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hrcak-from-'))
  const statePath = path.join(dir, 'state.json')
  const base = { journals: { 'journal:17': 'Teme' }, records: [], harvestedAt: '2021-06-01T10:00:00Z' }
  const sets = { 'journal:176': 'Politička misao' }
  try {
    const { opts } = setup(() => resp(page1))
    const { index } = await harvest({ sets, base, statePath, maxPages: 1, from: '2021-06-01', ...opts })
    expect(index.harvestedAt).toBe(base.harvestedAt)
    expect(index.journals).toEqual({ ...base.journals, ...sets })
    const next = setup(() => resp(page2))
    const resumed = await harvest({ sets, base: index, statePath, from: index.harvestedAt.slice(0, 10), ...next.opts })
    expect(next.calls[0].url).toContain('resumptionToken=SINTETSKI-TOKEN-1')
    expect(resumed.index.partialSets).toEqual(['journal:176'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
