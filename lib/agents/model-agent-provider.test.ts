import { describe, expect, it, vi } from 'vitest'

import { getModelSpec } from '../server/ai/model-registry'
import type { AgentEvent, AgentProvider } from './contracts'
import { createModelAgentProvider } from './model-agent-provider'

const sse = (text: string) => new Response(new ReadableStream({
  start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close() },
}), { status: 200 })

async function events(provider: AgentProvider, payload: unknown) {
  const out: AgentEvent[] = []
  for await (const event of provider.run({ projectId: 'p', runId: 'r', attempt: 1, payload })) out.push(event)
  return out
}

describe('model AgentProvider (OpenAI and Gemini via the shared adapters)', () => {
  it('yields deltas and a completed event with normalized usage', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(sse('data: {"candidates":[{"content":{"parts":[{"text":"Recenzija."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":40,"candidatesTokenCount":3,"thoughtsTokenCount":2}}\n\n'))
    const provider = createModelAgentProvider({ id: 'google-final_review', model: getModelSpec('gemini-4-carbon')!, apiKey: 'g', fetchImpl })

    expect(provider).toMatchObject({ id: 'google-final_review', model: 'gemini-4-carbon', capabilities: ['text'] })
    expect(await events(provider, { system: 'S', messages: [{ role: 'user', content: 'Rad' }], maxTokens: 100 })).toEqual([
      { type: 'delta', value: 'Recenzija.' },
      { type: 'completed', value: { output: 'Recenzija.', usage: { inputTokens: 40, outputTokens: 5 } } },
    ])
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).generationConfig).toEqual({ maxOutputTokens: 100 })
  })

  it('odrezan odgovor je dovršen poziv s oznakom truncated, ne greška (inače ostaje nenamiren)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(sse('data: {"candidates":[{"content":{"parts":[{"text":"Pola"}]},"finishReason":"MAX_TOKENS"}],"usageMetadata":{"promptTokenCount":40,"candidatesTokenCount":100}}\n\n'))
    const provider = createModelAgentProvider({ id: 'g', model: getModelSpec('gemini-4-carbon')!, apiKey: 'g', fetchImpl })
    expect((await events(provider, { messages: [{ role: 'user', content: 'x' }], maxTokens: 100 })).at(-1))
      .toMatchObject({ type: 'completed', value: { output: 'Pola', truncated: true } })
  })

  it('passes the cache breakdown through to billing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(sse('data: {"type":"response.output_text.delta","delta":"Ok."}\n\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":10000,"input_tokens_details":{"cached_tokens":9000},"output_tokens":100}}}\n\n'))
    const provider = createModelAgentProvider({ id: 'openai-checks', model: getModelSpec('gpt-6.2-sol')!, apiKey: 'o', fetchImpl })
    expect((await events(provider, { messages: [{ role: 'user', content: 'x' }] })).at(-1))
      .toEqual({ type: 'completed', value: { output: 'Ok.', usage: { inputTokens: 10_000, outputTokens: 100, cachedInputTokens: 9_000 } } })
  })

  it('marks 429 and 5xx as retryable and refuses images without vision', async () => {
    const busy = createModelAgentProvider({ id: 'x', model: getModelSpec('gpt-6.2-sol')!, apiKey: 'o', fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 429 })) })
    expect(await events(busy, { messages: [{ role: 'user', content: 'x' }] })).toEqual([
      { type: 'error', message: 'AI usluga je trenutačno zauzeta. Pokušajte ponovno za trenutak.', retryable: true },
    ])
    const denied = createModelAgentProvider({ id: 'x', model: getModelSpec('gpt-6.2-sol')!, apiKey: 'o', fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 400 })) })
    expect(await events(denied, { messages: [{ role: 'user', content: 'x' }] })).toEqual([
      { type: 'error', message: 'AI usluga trenutačno nije dostupna. Pokušajte ponovno kasnije.' },
    ])
    const fetchImpl = vi.fn()
    const noVision = createModelAgentProvider({ id: 'x', model: getModelSpec('gpt-6.2-sol')!, apiKey: 'o', fetchImpl })
    expect(await events(noVision, { messages: [{ role: 'user', content: 'x' }], images: [{ mimeType: 'image/png', data: 'AAAA' }] }))
      .toEqual([{ type: 'error', message: 'AI provider nema aktiviranu podršku za obradu slika.' }])
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
