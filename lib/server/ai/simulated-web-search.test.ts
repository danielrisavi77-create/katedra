// Simulirana web pretraga (staging): deterministicki lazni rezultati na rezerviranoj domeni .invalid, u istom obliku toka
// kao stvarni alat web_search, pa provjera poveznica, naplata pretrage i filtar rade kao u produkciji. Simulacija se u
// produkciji nikad ne ukljucuje (ista politika kao ostatak simuliranog providera, simulation-policy.mjs).
import { describe, expect, it } from 'vitest'

import { openModelStream } from './providers'
import { getModelSpec } from './model-registry'
import { createSimulatedFetch, providerFetch, SIMULATED_WEB_HOST } from './simulated-provider'
import { resolveAiSimulation } from './simulation'
import { buildWebSearchPrompt, createWebSearchCollector, webSearchAnswer, webSearchTool } from '../sources/web-search'

const TOPIC = 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike EU'

async function run(fetchImpl: typeof fetch) {
  const prompt = buildWebSearchPrompt({ topic: TOPIC, researchQuestion: 'Kako države članice oblikuju ZVSP?' })
  const collector = createWebSearchCollector()
  const stream = await openModelStream({
    model: getModelSpec('claude-haiku-5-5')!, apiKey: 'simulacija-bez-kljuca', system: 'granica', maxOutputTokens: 4096,
    messages: [{ role: 'user', content: `${prompt.system}\n\n${prompt.messages[0].content}` }], tools: [webSearchTool()], onEvent: collector.onEvent, fetchImpl,
  })
  if (!stream.ok) throw new Error('code' in stream ? stream.code : 'open')
  let text = ''
  for await (const delta of stream.text) text += delta
  return { answer: webSearchAnswer(text, collector), usage: stream.usage(), text }
}

describe('simulirana web pretraga', () => {
  it('daje iste pogotke za istu uputu, samo na domeni .invalid, s jednom naplacenom pretragom', async () => {
    const a = await run(createSimulatedFetch({ latencyMs: 0 }))
    const b = await run(createSimulatedFetch({ latencyMs: 0 }))
    expect(a.answer).toEqual(b.answer)
    expect(a.answer.hits).toHaveLength(3)
    expect(a.answer.hits.every((h) => new URL(h.url).hostname === SIMULATED_WEB_HOST && h.title.startsWith('[SIMULACIJA]'))).toBe(true)
    expect(a.answer.hits.map((h) => h.type)).toEqual(['clanak', 'clanak', 'ocjenski_rad'])
    expect(a.answer.searches).toBe(1)
    expect(a.usage.inputTokens).toBeGreaterThan(0)
  })

  it('u produkcijskom kontekstu simulacija je odbijena i ne odgovara (nikad lazni izvori u produkciji)', async () => {
    const mode = resolveAiSimulation({ KATEDRA_AI_SIMULATION: 'true', KATEDRA_ENV: 'staging', CONTEXT: 'production', NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' })
    expect(mode.mode).toBe('refused')
    const stream = await openModelStream({ model: getModelSpec('claude-haiku-5-5')!, apiKey: 'x', system: 's', messages: [{ role: 'user', content: 'u' }], maxOutputTokens: 10, tools: [webSearchTool()], fetchImpl: providerFetch(mode) })
    expect(stream).toMatchObject({ ok: false, status: 503 })
  })

  it('alat se nikad ne salje drugom provideru', async () => {
    const stream = await openModelStream({ model: getModelSpec('gemini-3.8-flash')!, apiKey: 'x', system: 's', messages: [{ role: 'user', content: 'u' }], maxOutputTokens: 10, tools: [webSearchTool()], fetchImpl: () => { throw new Error('mreza se ne smije zvati') } })
    expect(stream).toMatchObject({ ok: false, code: 'unsupported' })
  })
})
