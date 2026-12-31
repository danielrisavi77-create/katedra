#!/usr/bin/env node
// Skupljanje metapodataka Hrčka (hrcak.srce.hr) preko OAI-PMH u zbijeni indeks samo za server.
// Uljudan skupljač: iskren User-Agent, najviše 1 zahtjev u sekundi, resumptionToken i Retry-After,
// nastavlja nakon prekida (stanje), staje na 403/418/429 ili izazovu i ništa ne zaobilazi.
//
//   node scripts/sources/hrcak-harvest.mjs                  puno skupljanje popisa casopisa (hrcak-journals.json)
//   node scripts/sources/hrcak-harvest.mjs --incremental    samo novo od zadnjeg skupljanja (from=)
//   node scripts/sources/hrcak-harvest.mjs --from=2026-01-01 --only=journal:176
//   node scripts/sources/hrcak-harvest.mjs --extend --only=journal:176 --max-pages=5 --interval-ms=13000
//   node scripts/sources/hrcak-harvest.mjs --check          Identify + stanje indeksa, bez skupljanja
//
// Mreža iz sandboxa: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=$HOME/.ccr/ca-bundle.crt
// Kontakt u User-Agentu dolazi iz KATEDRA_CONTACT_EMAIL (nikad se ne ispisuje ni upisuje u repozitorij).
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

import { looksLikeChallenge, parseListRecords } from './hrcak-oai.mjs'

export const OAI_BASE = 'https://hrcak.srce.hr/oai'
export const MIN_INTERVAL_MS = 1100
export const INDEX_VERSION = 1
const HERE = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_OUT = resolve(HERE, '../../data/sources/hrcak-index.json.gz')
export const DEFAULT_JOURNALS = resolve(HERE, 'hrcak-journals.json')
const STOP_STATUSES = new Set([403, 418, 429])

export class HarvestStop extends Error {
  constructor(message, code = 'stop') { super(message); this.name = 'HarvestStop'; this.code = code }
}

export function userAgent(env = process.env) {
  const base = 'KatedraHarvester/1.0 (+https://github.com/danielrisavi77-create/katedra'
  const mail = env.KATEDRA_CONTACT_EMAIL?.trim()
  return mail ? `${base}; contact: ${mail})` : `${base})`
}

/** Razmak izmedu zahtjeva: najmanje MIN_INTERVAL_MS od prethodnog. */
export function createThrottle({ sleep, now = Date.now, interval = MIN_INTERVAL_MS }) {
  let last = 0
  return async () => {
    const wait = last + interval - now()
    if (wait > 0) await sleep(wait)
    last = now()
  }
}

/** Retry-After u sekundama ili HTTP datum -> ms (ograniceno na 5 min); null kad ga nema. */
export function retryAfterMs(value, now = Date.now()) {
  if (!value) return null
  const secs = Number(value)
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(value) - now
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, 300_000) : null
}

/**
 * Jedan zahtjev prema OAI-ju. 502/503/504 s Retry-After se ceka i ponavlja najvise 3 puta;
 * 403/418/429, izazov (nije OAI XML) i trajna greska zaustavljaju skupljanje.
 */
export async function oaiRequest(params, { fetchImpl = fetch, sleep, throttle, headers }) {
  const url = `${OAI_BASE}?${new URLSearchParams(params)}`
  for (let attempt = 0; ; attempt += 1) {
    await throttle()
    let res
    try { res = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(60_000) }) } catch (error) {
      if (attempt < 3) { await sleep(5000 * (attempt + 1)); continue }
      throw new HarvestStop(`Mreža: ${error instanceof Error ? error.message : 'greška'}`, 'network')
    }
    if (STOP_STATUSES.has(res.status)) {
      const after = res.headers.get('retry-after')
      throw new HarvestStop(`Poslužitelj je vratio ${res.status}${after ? ` (Retry-After: ${after})` : ''}: stajem i ništa ne zaobilazim.`, `http-${res.status}`)
    }
    if (res.status === 503 || res.status === 502 || res.status === 504) {
      const wait = retryAfterMs(res.headers.get('retry-after')) ?? 30_000
      if (attempt < 3) { await sleep(wait); continue }
      throw new HarvestStop(`Poslužitelj je vratio ${res.status} nakon ponavljanja.`, `http-${res.status}`)
    }
    if (!res.ok) throw new HarvestStop(`HTTP ${res.status}`, `http-${res.status}`)
    const body = await res.text()
    if (looksLikeChallenge(body)) throw new HarvestStop('Odgovor nije OAI-PMH XML (izazov ili HTML): stajem.', 'challenge')
    return body
  }
}

export function readIndex(file) {
  if (!existsSync(file)) return null
  return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
}

export function writeIndex(file, index) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, gzipSync(Buffer.from(JSON.stringify(index)), { level: 9 }))
  renameSync(tmp, file)
}

function loadState(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

/**
 * Skuplja zadane skupove (casopise) i vraca indeks. `statePath` omogucuje nastavak nakon prekida.
 * @param {{ sets: Record<string,string>, from?: string, base?: any, statePath?: string, log?: (m: string) => void, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => number, headers?: Record<string,string>, abstractChars?: number, maxPages?: number, intervalMs?: number }} opts
 */
export async function harvest(opts) {
  const log = opts.log ?? (() => {})
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  const now = opts.now ?? Date.now
  const { maxPages, intervalMs = MIN_INTERVAL_MS } = opts
  if (maxPages !== undefined && (!Number.isSafeInteger(maxPages) || maxPages < 1 || !opts.statePath))
    throw new HarvestStop('Ograničenje stranica traži pozitivan cijeli broj i putanju stanja.', 'bad-limit')
  if (!Number.isSafeInteger(intervalMs) || intervalMs < MIN_INTERVAL_MS || intervalMs > 2147483647)
    throw new HarvestStop('Neispravan razmak zahtjeva.', 'bad-interval')
  const throttle = createThrottle({ sleep, now, interval: intervalMs })
  const headers = opts.headers ?? { 'User-Agent': userAgent(), Accept: 'text/xml,application/xml' }
  const req = (params) => oaiRequest(params, { fetchImpl: opts.fetchImpl, sleep, throttle, headers })
  const saved = opts.statePath ? loadState(opts.statePath) : null
  const resume = saved && saved.from === (opts.from ?? null) ? saved : null
  const records = new Map(Object.entries(resume?.records ?? {}))
  const done = new Set(resume?.done ?? [])
  const checkpoint = (current) => {
    if (!opts.statePath) return
    const tmp = opts.statePath + '.tmp'
    writeFileSync(tmp, JSON.stringify({ from: opts.from ?? null, done: [...done], current, records: Object.fromEntries(records) }))
    renameSync(tmp, opts.statePath)
  }
  const counts = {}
  const limit = maxPages ?? Infinity
  let pages = 0
  let paused = false
  const started = new Set()
  for (const [set, name] of Object.entries(opts.sets)) {
    if (done.has(set)) { log(`${set} ${name}: preskočeno (već skupljeno)`); continue }
    if (pages >= limit) { paused = true; break }
    started.add(set)
    let params = { verb: 'ListRecords', metadataPrefix: 'oai_dc', set, ...(opts.from ? { from: opts.from } : {}) }
    if (resume?.current?.set === set && resume.current.token) params = { verb: 'ListRecords', resumptionToken: resume.current.token }
    let n = 0
    for (;;) {
      let body
      try { body = await req(params) } catch (error) { checkpoint({ set, token: params.resumptionToken ?? null }); throw error }
      pages++
      const page = parseListRecords(body, { abstractChars: opts.abstractChars })
      if (page.error) {
        if (page.error.code === 'noRecordsMatch') break
        checkpoint({ set, token: params.resumptionToken ?? null })
        throw new HarvestStop(`OAI greška ${page.error.code}: ${page.error.message}`, `oai-${page.error.code}`)
      }
      for (const r of page.records) { records.set(r.id, { ...r, set }); n += 1 }
      if (!page.resumptionToken) break
      params = { verb: 'ListRecords', resumptionToken: page.resumptionToken }
      checkpoint({ set, token: page.resumptionToken })
      if (pages >= limit) { paused = true; break }
    }
    counts[set] = n
    if (paused) break
    done.add(set)
    checkpoint(null)
    log(`${set} ${name}: ${n} zapisa`)
  }
  const merged = new Map((opts.base?.records ?? []).map((r) => [r.id, r]))
  for (const [id, r] of records) merged.set(id, r)
  const partial = new Set(opts.base?.partialSets ?? [])
  for (const set of Object.keys(opts.sets)) {
    if (!done.has(set)) {
      if (started.has(set)) partial.add(set)
    } else if (!opts.from) partial.delete(set)
    else if (!opts.base?.journals?.[set]) partial.add(set)
  }
  const journals = Object.fromEntries(Object.entries(opts.sets).filter(([set]) => started.has(set) || done.has(set)))
  const index = {
    version: INDEX_VERSION,
    // While an incremental update is paused, retain the original date for
    // --incremental so resumption uses the same OAI date and checkpoint.
    harvestedAt: paused && opts.from && opts.base?.harvestedAt || new Date(now()).toISOString(),
    source: { name: 'Hrčak', url: 'https://hrcak.srce.hr/', oai: OAI_BASE, attribution: 'Izvor metapodataka: Hrčak', policy: 'https://hrcak.srce.hr/en/politike' },
    journals: { ...(opts.base?.journals ?? {}), ...journals },
    ...(partial.size ? { partialSets: [...partial] } : {}),
    records: [...merged.values()].sort((a, b) => Number(a.id) - Number(b.id)),
  }
  return { index, counts, paused }
}

function arg(name) {
  const hit = process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  return hit === undefined ? undefined : hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}

async function main() {
  const out = resolve(String(arg('out') ?? DEFAULT_OUT))
  const journalsFile = resolve(String(arg('journals') ?? DEFAULT_JOURNALS))
  const statePath = resolve(String(arg('state') ?? '.hrcak-harvest-state.json'))
  const log = (m) => console.log(m)
  const headers = { 'User-Agent': userAgent(), Accept: 'text/xml,application/xml' }
  const existing = readIndex(out)
  if (arg('check')) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const body = await oaiRequest({ verb: 'Identify' }, { sleep, throttle: createThrottle({ sleep }), headers })
    log(`Identify: ${/<repositoryName>([^<]*)/.exec(body)?.[1] ?? '?'} (najraniji datestamp ${/<earliestDatestamp>([^<]*)/.exec(body)?.[1] ?? '?'})`)
    if (existing) log(`Indeks: ${existing.records.length} zapisa, ${Object.keys(existing.journals).length} časopisa, skupljeno ${existing.harvestedAt}, ${statSync(out).size} B`)
    else log('Indeks ne postoji: pokreni skupljanje.')
    return
  }
  const wanted = String(arg('only') ?? '').split(',').filter(Boolean)
  const all = JSON.parse(readFileSync(journalsFile, 'utf8')).journals
  const sets = wanted.length ? Object.fromEntries(wanted.map((s) => [s, all[s] ?? s])) : all
  const from = arg('incremental') ? existing?.harvestedAt.slice(0, 10) : typeof arg('from') === 'string' ? String(arg('from')) : undefined
  if (arg('incremental') && !from) throw new HarvestStop('Nema postojećeg indeksa za --incremental.', 'no-index')
  const maxPages = arg('max-pages') === undefined ? undefined : Number(String(arg('max-pages')))
  const intervalMs = arg('interval-ms') === undefined ? undefined : Number(String(arg('interval-ms')))
  const base = from || arg('extend') || maxPages !== undefined ? existing : null
  const { index, counts, paused } = await harvest({ sets, from, base, statePath, log, headers, maxPages, intervalMs })
  writeIndex(out, index)
  log(`Zapisano ${index.records.length} zapisa (${Object.values(counts).reduce((a, b) => a + b, 0)} novih/ažuriranih) u ${out}: ${statSync(out).size} B`)
  if (paused) log('Dosegnuto ograničenje stranica. Ponovi isti poziv za nastavak iz spremljenog stanja.')
  else if (existsSync(statePath)) unlinkSync(statePath)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof HarvestStop ? `STOP [${error.code}]: ${error.message} Stanje je spremljeno; ponovno pokretanje nastavlja.` : error)
    process.exit(error instanceof HarvestStop ? 2 : 1)
  })
}
