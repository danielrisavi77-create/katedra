// Pomocnici za testove: lazni fetch po predlosku adrese i HTTP klijent bez cekanja.
import { createHttpClient, type HttpClient } from './http'

export interface FakeRoute { match: string | RegExp; status?: number; headers?: Record<string, string>; body: string | Uint8Array | object }

export function fakeFetch(routes: FakeRoute[], log: Array<{ url: string; headers: Record<string, string> }> = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    log.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) })
    const route = routes.find((r) => (typeof r.match === 'string' ? url.includes(r.match) : r.match.test(url)))
    if (!route) return new Response('not found', { status: 404 })
    const isBytes = route.body instanceof Uint8Array
    const payload = isBytes || typeof route.body === 'string' ? (route.body as string | Uint8Array) : JSON.stringify(route.body)
    return new Response(payload as BodyInit, {
      status: route.status ?? 200,
      headers: { 'content-type': isBytes ? 'application/pdf' : typeof route.body === 'string' ? 'text/plain' : 'application/json', ...route.headers },
    })
  }) as typeof fetch
}

export function testClient(routes: FakeRoute[], env: Record<string, string | undefined> = {}, log: Array<{ url: string; headers: Record<string, string> }> = []): HttpClient {
  return createHttpClient({ fetchImpl: fakeFetch(routes, log), env, intervals: Object.fromEntries(['openalex', 'crossref', 'semanticscholar', 'pubmed', 'europepmc', 'unpaywall', 'core', 'doaj', 'robots', 'download', 'fulltext', 'hrcak'].map((k) => [k, 0])) })
}
