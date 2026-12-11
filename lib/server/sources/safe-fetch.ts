// SSRF zastita na razini veze: adrese za preuzimanje dolaze iz registara (Unpaywall, OpenAlex, CORE),
// dakle od trecih strana. Provjera samog URL-a ne vidi ime koje se razrjesava u privatnu mrezu
// (npr. metadata.napadac.example -> 169.254.169.254) ni DNS rebinding izmedu provjere i spajanja.
// Zato se adresa provjerava u `lookup` funkciji same veze: spaja se tocno na provjerenu adresu.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { SourceError } from './types'

function v4Parts(ip: string): number[] { return ip.split('.').map(Number) }

function isPublicV4(ip: string): boolean {
  const [a, b, c] = v4Parts(ip)
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false // ovo mreza, privatno, loopback, multicast/rezervirano
  if (a === 100 && b >= 64 && b <= 127) return false // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false // IETF, TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return false // benchmark
  if (a === 198 && b === 51 && c === 100) return false // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false // TEST-NET-3
  return true
}

/** IPv6 u 8 hekstetova; ugradeni IPv4 rep (::ffff:1.2.3.4) pretvara se u dva hekstata. */
function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, '')
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (v4) {
    const [a, b, c, d] = v4Parts(v4[1])
    s = s.slice(0, -v4[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = s.split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : []
  const fill = s.includes('::') ? 8 - h.length - t.length : 0
  const all = [...h, ...Array(Math.max(0, fill)).fill('0'), ...t].map((x) => parseInt(x, 16))
  return all.length === 8 && all.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null
}

function isPublicV6(ip: string): boolean {
  const h = expandV6(ip)
  if (!h) return false
  const embeddedV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  // ::ffff:a.b.c.d (IPv4-mapped) i ::a.b.c.d (zastarjelo IPv4-compatible): sudi po IPv4 adresi.
  if (h.slice(0, 5).every((n) => n === 0) && (h[5] === 0xffff || h[5] === 0)) return h[5] === 0xffff || h[6] !== 0 ? isPublicV4(embeddedV4(h[6], h[7])) : false
  if ((h[0] & 0xe000) !== 0x2000) return false // samo globalni unicast 2000::/3 (bez ULA, link-local, NAT64, multicast)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false // dokumentacija
  if (h[0] === 0x2001 && h[1] === 0) return false // Teredo
  if (h[0] === 0x2002) return isPublicV4(embeddedV4(h[1], h[2])) // 6to4
  return true
}

/** true samo za javnu unicast adresu (IPv4 ili IPv6). */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return isPublicV4(ip)
  if (kind === 6) return isPublicV6(ip)
  return false
}

export type Resolver = (hostname: string) => Promise<LookupAddress[]>

const systemResolver: Resolver = (hostname) => new Promise((resolve, reject) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)))
})

const forbidden = () => new SourceError('forbidden_url', 'Adresa nije dopuštena.')

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/** `lookup` za http(s).request: odbija ime ako ijedna njegova adresa nije javna. */
export function guardedLookup(resolve: Resolver, isAllowed: (ip: string) => boolean = isPublicAddress) {
  return (hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback): void => {
    resolve(hostname).then((addresses) => {
      if (!addresses.length) { callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), '', 0); return }
      if (addresses.some((a) => !isAllowed(a.address))) { callback(Object.assign(new Error('forbidden address'), { code: 'EKATEDRAFORBIDDEN' }), '', 0); return }
      if (typeof options === 'object' && options?.all) callback(null, addresses)
      else callback(null, addresses[0].address, addresses[0].family)
    }, (error: NodeJS.ErrnoException) => callback(error, '', 0))
  }
}

export interface GuardedFetchOptions {
  resolve?: Resolver
  /** Samo za testove (negativna kontrola). */
  isAllowed?: (ip: string) => boolean
}

/**
 * Minimalni `fetch` (GET, bez automatskog slijedenja preusmjeravanja i bez dekompresije) koji se
 * spaja samo na javne adrese. Preusmjeravanja vodi http.ts i za svaki skok opet zove ovu funkciju.
 */
export function createGuardedFetch(options: GuardedFetchOptions = {}): typeof fetch {
  const isAllowed = options.isAllowed ?? isPublicAddress
  const lookup = guardedLookup(options.resolve ?? systemResolver, isAllowed)
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw forbidden()
    const literal = url.hostname.replace(/^\[|\]$/g, '')
    // Za IP literal Node ne zove lookup, pa se provjerava ovdje.
    if (isIP(literal) && !isAllowed(literal)) throw forbidden()
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, key) => { headers[key] = value })
    const mod = url.protocol === 'https:' ? https : http
    return new Promise<Response>((resolve, reject) => {
      const req = mod.request(url, { method: 'GET', headers, lookup: lookup as never, agent: false, signal: init.signal ?? undefined }, (res) => {
        const out = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue
          if (Array.isArray(value)) for (const v of value) out.append(key, v)
          else out.set(key, String(value))
        }
        const status = res.statusCode ?? 502
        if ((status >= 300 && status < 400) || status === 204 || status < 200 || status > 599) {
          res.resume()
          resolve(new Response(null, { status: status < 200 || status > 599 ? 502 : status, headers: out }))
          return
        }
        resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers: out }))
      })
      req.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EKATEDRAFORBIDDEN' ? forbidden() : error))
      req.end()
    })
  }) as typeof fetch
}
