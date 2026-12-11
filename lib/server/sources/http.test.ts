import { describe, expect, it } from 'vitest'
import { createHttpClient, createThrottleState, CROSSREF_PUBLIC_INTERVAL_MS, DEFAULT_INTERVALS } from './http'
import { normalizeLanguage } from './normalize'

const ok = () => new Response('{}', { headers: { 'content-type': 'application/json' } })

describe('Crossref: razmak i ponovni pokusaj', () => {
  async function gaps(env: Record<string, string>): Promise<number[]> {
    let t = 0
    const waits: number[] = []
    const http = createHttpClient({ fetchImpl: (async () => ok()) as typeof fetch, env, now: () => t, throttleState: createThrottleState(), sleep: async (ms) => { waits.push(ms); t += ms } })
    await http.getJson('https://api.crossref.org/a', { limiter: 'crossref' })
    t += 1
    waits.length = 0
    await http.getJson('https://api.crossref.org/b', { limiter: 'crossref' })
    return waits
  }

  it('uljudni bazen (s mailto-om) cuva razmak ispod 3 zahtjeva u sekundi, javni 1 u sekundi', async () => {
    expect(DEFAULT_INTERVALS.crossref).toBeGreaterThanOrEqual(334)
    expect(await gaps({ KATEDRA_CONTACT_EMAIL: 'a@example.org' })).toEqual([DEFAULT_INTERVALS.crossref - 1])
    expect(await gaps({})).toEqual([CROSSREF_PUBLIC_INTERVAL_MS - 1])
  })

  it('429 se ponavlja jednom nakon Retry-After; drugi 429 ostaje rate_limited', async () => {
    let calls = 0
    const waits: number[] = []
    const once = createHttpClient({ fetchImpl: (async () => (++calls === 1 ? new Response('slow', { status: 429, headers: { 'retry-after': '2' } }) : ok())) as typeof fetch, env: {}, throttleState: createThrottleState(), sleep: async (ms) => { waits.push(ms) } })
    await expect(once.getJson('https://x.example/a')).resolves.toEqual({})
    expect(calls).toBe(2)
    expect(waits).toContain(2000)
    let all = 0
    const always = createHttpClient({ fetchImpl: (async () => { all += 1; return new Response('slow', { status: 429 }) }) as typeof fetch, env: {}, throttleState: createThrottleState(), sleep: async () => undefined })
    await expect(always.getJson('https://x.example/b')).rejects.toMatchObject({ code: 'rate_limited' })
    expect(all).toBe(2)
  })
})

describe('normalizeLanguage', () => {
  it('srpskohrvatska oznaka OpenAlexa je hrvatski za filtar jezika; ostali jezici ostaju', () => {
    expect(normalizeLanguage('sh')).toBe('hr')
    expect(normalizeLanguage('hbs')).toBe('hr')
    expect(normalizeLanguage('hr')).toBe('hr')
    expect(normalizeLanguage('de')).toBe('de')
    expect(normalizeLanguage('es')).toBe('es')
  })
})
