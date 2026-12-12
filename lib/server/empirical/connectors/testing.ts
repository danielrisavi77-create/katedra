// Pomoćnici za testove konektora: snimljeni odgovori (__fixtures__/RECORDED.json) i lažni fetch bez mreže.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createThrottleState } from '../../sources/http'
import type { ConnectorContext } from './core'

const DIR = join(__dirname, '__fixtures__')

export interface FakeResponse { status?: number; headers?: Record<string, string>; body?: string | Uint8Array }
export type FakeRoutes = Record<string, FakeResponse | (() => FakeResponse)>

export interface FetchLogEntry { url: string; headers: Record<string, string> }

export function fixtureBytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)))
}

interface RecordedEntry { url: string; status: number; contentType: string; file: string }

/** Snimljeni odgovor po imenu iz RECORDED.json: točan URL, status, vrsta sadržaja i bajtovi. */
export function recorded(name: string): { url: string; response: FakeResponse } {
  const manifest = JSON.parse(readFileSync(join(DIR, 'RECORDED.json'), 'utf8')) as { responses: Record<string, RecordedEntry> }
  const entry = manifest.responses[name]
  if (!entry) throw new Error(`Nema snimke ${name}`)
  return { url: entry.url, response: { status: entry.status, headers: { 'content-type': entry.contentType }, body: fixtureBytes(entry.file) } }
}

/** Lažni fetch: točan URL (nakon normalizacije parserom) na odgovor; sve ostalo je 404 i bilježi se. */
export function fakeFetch(routes: FakeRoutes, log: FetchLogEntry[] = []): typeof fetch {
  const table = new Map(Object.entries(routes).map(([url, response]) => [new URL(url).toString(), response]))
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => { headers[key] = value })
    log.push({ url, headers })
    const found = table.get(url)
    const response = typeof found === 'function' ? found() : found
    if (!response) return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
    const status = response.status ?? 200
    const body = status === 204 || status === 304 || (status >= 300 && status < 400) ? null : (response.body ?? '')
    return new Response(body as BodyInit | null, { status, headers: response.headers ?? { 'content-type': 'application/json' } })
  }) as typeof fetch
}

export const TEST_ENV = { KATEDRA_EMPIRICAL_MODULE: 'true', KATEDRA_CONTACT_EMAIL: 'kontakt@katedra.test' }
export const TEST_DAY = '2026-12-12'
export const TEST_NOW = new Date('2026-12-12T10:00:00.000Z')

/** Kontekst bez mreže i bez čekanja; `sleeps` bilježi tražene razmake. */
export function testContext(routes: FakeRoutes, extra: Partial<ConnectorContext> = {}): { ctx: ConnectorContext; log: FetchLogEntry[]; sleeps: number[] } {
  const log: FetchLogEntry[] = []
  const sleeps: number[] = []
  let clock = 1_000_000
  const ctx: ConnectorContext = {
    env: TEST_ENV,
    asOf: TEST_DAY,
    now: () => TEST_NOW,
    fetchImpl: fakeFetch(routes, log),
    sleep: async (ms: number) => { sleeps.push(ms); clock += ms },
    clock: () => clock,
    throttleState: createThrottleState(),
    ...extra,
  }
  return { ctx, log, sleeps }
}

export const NO_ROBOTS: FakeResponse = { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' }
