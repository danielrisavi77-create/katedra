// Dabar (repozitorij.<ustanova>): jedan zapis preko službenog OAI-PMH sučelja (verb=GetRecord, MODS).
// Bez skupljanja popisa, bez preuzimanja datoteke. robots.txt i Crawl-delay se poštuju, a svako odbijanje
// (403, 418, 429, stranica provjere umjesto XML-a) znači stani: korisnik izvor otvara sam ("Otvori izvor").
import { DOMParser } from '@xmldom/xmldom'

import { buildUserAgent } from './http'
import { robotsAllows } from './robots'
import { createGuardedFetch } from './safe-fetch'

export interface DabarRecord {
  authors: string[]
  title: string
  year: number | null
  abstract: string | null
  mentors: string[]
  /** openAccess, restrictedAccess, embargoedAccess, closedAccess ili null kad zapis ne kaže. */
  access: string | null
  /** Poveznica na cijeli tekst; samo za otvoreni pristup i samo na istom repozitoriju. */
  fileUrl: string | null
  pageUrl: string
}

export type DabarFailure = 'not_dabar' | 'robots_disallowed' | 'refused' | 'too_soon' | 'not_found' | 'unreadable' | 'fetch_failed'
export type DabarResult = { ok: true; record: DabarRecord } | { ok: false; code: DabarFailure; retryAfterMs?: number }

/** Adresa zapisa: https://repozitorij.<ustanova>.hr/object/<zbirka>:<broj> (i /islandora/object/, i datoteka /FILE0). */
export function parseDabarUrl(value: string): { host: string; collection: string; number: string } | null {
  let url: URL
  try { url = new URL(value) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.port || url.username || url.password) return null
  if (!/^repozitorij\.[a-z0-9-]+(\.[a-z0-9-]+)*\.hr$/.test(url.hostname)) return null
  let path: string
  try { path = decodeURIComponent(url.pathname) } catch { return null }
  const match = /^(?:\/islandora)?\/object\/([a-z0-9_-]+):(\d{1,9})(?:\/|$)/i.exec(path)
  return match ? { host: url.hostname, collection: match[1].toLowerCase(), number: match[2] } : null
}

type Element = ReturnType<InstanceType<typeof DOMParser>['parseFromString']>['documentElement']
const all = (node: Element, name: string): Element[] => (node ? Array.from(node.getElementsByTagName(name)) as Element[] : [])
const text = (node: Element | undefined): string => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** MODS odgovor GetRecord u zapis; `missing` za OAI grešku, null kad ovo nije upotrebljiv XML. */
export function parseDabarMods(xml: string, host: string, pageUrl: string): DabarRecord | 'missing' | null {
  if (!/<OAI-PMH[\s>]/.test(xml)) return null
  if (/<error code=/.test(xml)) return 'missing'
  let root: Element
  try { root = new DOMParser({ errorHandler: () => undefined }).parseFromString(xml, 'text/xml').documentElement } catch { return null }
  const records = all(root, 'mods')
  const master = records.find((mods) => mods?.getAttribute('ID') === 'master') ?? records[0]
  if (!master) return null
  const person = (name: Element) => {
    const part = (type: string) => all(name, 'namePart').filter((item) => item?.getAttribute('type') === type).map(text).join(' ')
    return [part('family'), part('given')].filter(Boolean).join(', ') || all(name, 'namePart').map(text).join(' ')
  }
  const withRole = (code: string) => all(master, 'name').filter((name) => all(name, 'roleTerm').some((role) => role?.getAttribute('valueURI')?.endsWith(`/${code}`) || text(role) === code)).map(person).filter(Boolean)
  const primary = (name: string) => { const found = all(master, name); return found.find((item) => item?.getAttribute('usage') === 'primary' || item?.getAttribute('type') === 'primary') ?? found[0] }
  const title = text(all(primary('titleInfo') ?? null, 'title')[0])
  if (!title) return null
  const access = text(all(master, 'accessCondition').find((item) => item?.getAttribute('type') === 'restriction on access')) || null
  const year = /\b(19|20)\d{2}\b/.exec(all(master, 'originInfo').map(text).join(' '))?.[0]
  // Datoteka: zaseban mods blok s "primary display" adresom; vrijedi samo kad su i zapis i datoteka otvoreni.
  let fileUrl: string | null = null
  if (access === 'openAccess') {
    for (const mods of records) {
      const url = all(mods, 'url').find((item) => item?.getAttribute('access') === 'primary display')
      const restriction = all(mods, 'accessCondition').find((item) => item?.getAttribute('type') === 'restriction on access')
      if (!url || (restriction && text(restriction) !== 'openAccess')) continue
      try {
        const parsed = new URL(text(url))
        if (parsed.protocol === 'https:' && parsed.hostname === host) { fileUrl = parsed.href; break }
      } catch { /* neispravna adresa u zapisu */ }
    }
  }
  return { authors: withRole('aut'), title, year: year ? Number(year) : null, abstract: text(primary('abstract')) || null, mentors: withRole('ths'), access, fileUrl, pageUrl }
}

/** Razmak kad robots.txt ne propisuje Crawl-delay, i pauza nakon odbijanja. */
export const DABAR_MIN_GAP_MS = 2_000
export const DABAR_REFUSAL_PAUSE_MS = 3_600_000
const MAX_BYTES = 1024 * 1024

export interface DabarClientOptions { fetchImpl?: typeof fetch; now?: () => number; env?: Record<string, string | undefined> }

/**
 * Stanje (robots.txt, zadnji poziv, odbijanja) živi u klijentu; dijelite jedan po procesu. Prerani poziv se ne čeka
 * (Crawl-delay zna biti 30 s), nego vraća `too_soon`. Preusmjeravanja se ne slijede.
 */
export function createDabarClient(options: DabarClientOptions = {}) {
  const fetchImpl = options.fetchImpl ?? createGuardedFetch()
  const now = options.now ?? (() => Date.now())
  const headers = { 'user-agent': buildUserAgent(options.env ?? process.env), accept: 'application/xml,text/xml;q=0.9,text/plain;q=0.8' }
  const robots = new Map<string, string>()
  const nextAt = new Map<string, number>()
  const refusedUntil = new Map<string, number>()

  const get = async (url: string): Promise<{ status: number; body: string } | null> => {
    try {
      const response = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers, signal: AbortSignal.timeout(12_000) })
      if (Number(response.headers.get('content-length')) > MAX_BYTES) return null
      const body = await response.text()
      return body.length > MAX_BYTES ? null : { status: response.status, body }
    } catch { return null }
  }
  const refuse = (host: string): DabarResult => { refusedUntil.set(host, now() + DABAR_REFUSAL_PAUSE_MS); return { ok: false, code: 'refused' } }
  const isRefusal = (status: number) => status === 403 || status === 418 || status === 429

  return {
    async getRecord(address: string): Promise<DabarResult> {
      const target = parseDabarUrl(address)
      if (!target) return { ok: false, code: 'not_dabar' }
      const { host, collection, number } = target
      if ((refusedUntil.get(host) ?? 0) > now()) return { ok: false, code: 'refused' }
      const wait = (nextAt.get(host) ?? 0) - now()
      if (wait > 0) return { ok: false, code: 'too_soon', retryAfterMs: wait }
      nextAt.set(host, now() + DABAR_MIN_GAP_MS)

      let rules = robots.get(host)
      if (rules === undefined) {
        const got = await get(`https://${host}/robots.txt`)
        if (got && isRefusal(got.status)) return refuse(host)
        if (!got || (got.status !== 200 && got.status !== 404)) return { ok: false, code: 'fetch_failed' }
        rules = got.status === 200 ? got.body : ''
        robots.set(host, rules)
      }
      const query = `/oai/?verb=GetRecord&metadataPrefix=mods&identifier=oai:${host}:${collection}_${number}`
      if (!robotsAllows(rules, query, 'katedra')) return { ok: false, code: 'robots_disallowed' }
      const delays = [...rules.matchAll(/^\s*crawl-delay\s*:\s*(\d+)/gim)].map((match) => Number(match[1]) * 1000)
      const got = await get(`https://${host}${query}`)
      nextAt.set(host, now() + Math.max(DABAR_MIN_GAP_MS, ...delays))
      if (!got) return { ok: false, code: 'fetch_failed' }
      if (isRefusal(got.status)) return refuse(host)
      if (got.status !== 200) return { ok: false, code: 'fetch_failed' }
      // HTML s 200 na OAI adresi je stranica provjere ili prijave: stani.
      if (/^\s*<(!doctype html|html)/i.test(got.body)) return refuse(host)
      const record = parseDabarMods(got.body, host, `https://${host}/object/${collection}:${number}`)
      if (record === 'missing') return { ok: false, code: 'not_found' }
      return record ? { ok: true, record } : { ok: false, code: 'unreadable' }
    },
  }
}
