import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertPublicUrl } from './fulltext'
import { createHttpClient } from './http'
import { createGuardedFetch, isPublicAddress, type Resolver } from './safe-fetch'

let server: http.Server
let port = 0
const hits: string[] = []

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits.push(`${req.headers.host}${req.url}`)
    if (req.url === '/redirect') { res.writeHead(302, { location: `http://meta.example:${port}/secret` }); res.end(); return }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

// Ime iz registra koje se razrjesava u lokalnu adresu (npr. A zapis napadaca -> 169.254.169.254).
const resolver = (map: Record<string, string>): Resolver => async (host) => {
  const address = map[host]
  if (!address) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
  return [{ address, family: address.includes(':') ? 6 : 4 }]
}

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::1', '2001:db8::1', 'ff02::1', 'nije-adresa',
  ])('%s nije javna', (ip) => { expect(isPublicAddress(ip)).toBe(false) })
  it.each(['8.8.8.8', '193.198.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s je javna', (ip) => { expect(isPublicAddress(ip)).toBe(true) })
})

describe('assertPublicUrl: IP literali u svim zapisima', () => {
  it.each([
    'http://2130706433/', 'http://0177.0.0.1/', 'http://0x7f.1/', 'http://127.1/', 'http://[::ffff:127.0.0.1]/',
    'http://100.64.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/',
  ])('%s se odbija', (raw) => { expect(() => assertPublicUrl(new URL(raw))).toThrow() })
  it('javna adresa prolazi', () => { expect(() => assertPublicUrl(new URL('https://repo.example.org/a.pdf'))).not.toThrow() })
})

describe('createGuardedFetch: provjera adrese pri spajanju (DNS)', () => {
  it('ime koje se razrjesava u lokalnu adresu se odbija prije spajanja', async () => {
    const before = hits.length
    const guarded = createGuardedFetch({ resolve: resolver({ 'repo.example.org': '127.0.0.1' }) })
    await expect(guarded(`http://repo.example.org:${port}/file.pdf`)).rejects.toMatchObject({ code: 'forbidden_url' })
    expect(hits.length).toBe(before)
  })

  it('negativna kontrola: bez provjere isti zahtjev stize do posluzitelja', async () => {
    const before = hits.length
    const open = createGuardedFetch({ resolve: resolver({ 'repo.example.org': '127.0.0.1' }), isAllowed: () => true })
    const res = await open(`http://repo.example.org:${port}/file.pdf`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(hits.length).toBe(before + 1)
  })

  it('IP literal (Node tada ne zove lookup) se odbija bez spajanja', async () => {
    const before = hits.length
    await expect(createGuardedFetch()(`http://127.0.0.1:${port}/x`)).rejects.toMatchObject({ code: 'forbidden_url' })
    expect(hits.length).toBe(before)
  })

  it('preusmjeravanje na ime s privatnom adresom se odbija na skoku, ne samo na prvoj adresi', async () => {
    const guarded = createGuardedFetch({
      resolve: resolver({ 'pub.example': '127.0.0.1', 'meta.example': '127.0.0.2' }),
      isAllowed: (ip) => ip === '127.0.0.1', // 127.0.0.1 glumi javnu adresu, 127.0.0.2 metadata servis
    })
    const client = createHttpClient({ fetchImpl: guarded, env: {}, intervals: { download: 0 } })
    const before = hits.length
    await expect(client.getJson(`http://pub.example:${port}/redirect`)).rejects.toMatchObject({ code: 'forbidden_url' })
    expect(hits.slice(before)).toEqual([`pub.example:${port}/redirect`])
  })
})
