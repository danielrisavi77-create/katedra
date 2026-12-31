import { describe, expect, it, vi } from 'vitest'

import { createTextDeltaParser } from '../../manuscript/client-sse'
import { getModelSpec, type ModelSpec } from './model-registry'
import { encodeStopFrame, encodeTextDeltaFrame, ModelStreamError, openModelStream, type ModelStream } from './providers'

const model = (id: string): ModelSpec => {
  const spec = getModelSpec(id)
  if (!spec) throw new Error(id)
  return spec
}

/** Odgovor ciji su bajtovi razrezani na proizvoljnim mjestima (i usred UTF-8 znaka). */
function chunked(text: string, cuts: number[] = [7, 31, 64]): Response {
  const bytes = new TextEncoder().encode(text)
  const parts: Uint8Array[] = []
  let last = 0
  for (const cut of [...cuts, bytes.length]) {
    if (cut > last && cut <= bytes.length) { parts.push(bytes.slice(last, cut)); last = cut }
  }
  return new Response(new ReadableStream({
    start(controller) { for (const part of parts) controller.enqueue(part); controller.close() },
  }), { status: 200 })
}

async function collect(stream: ModelStream) {
  let text = ''
  for await (const delta of stream.text) text += delta
  return { text, usage: stream.usage() }
}

async function open(id: string, body: string, extra: Partial<Parameters<typeof openModelStream>[0]> = {}) {
  const fetchImpl = vi.fn().mockResolvedValue(chunked(body))
  const stream = await openModelStream({
    model: model(id), apiKey: 'key-value', system: 'Sustav.', messages: [{ role: 'user', content: 'Pitanje' }],
    maxOutputTokens: 300, fetchImpl, ...extra,
  })
  if (!stream.ok) throw new Error('expected ok')
  return { stream, fetchImpl, sent: () => JSON.parse(fetchImpl.mock.calls[0][1].body) }
}

describe('Anthropic adapter', () => {
  it('normalizes text and usage, counting cache reads and writes into the input', async () => {
    const { stream, fetchImpl, sent } = await open('claude-haiku-5-5', [
      'event: message_start\r\ndata: {"type":"message_start","message":{"usage":{"input_tokens":40,"cache_read_input_tokens":900,"cache_creation_input_tokens":60,"output_tokens":1}}}\r\n\r\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Čak "}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"i ćevapi"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":9}}\n\n',
      'data: {"type":"message_stop"}',
    ].join(''))

    expect(await collect(stream)).toEqual({
      text: 'Čak i ćevapi',
      usage: { inputTokens: 1_000, outputTokens: 9, cachedInputTokens: 900, cacheWriteInputTokens: 60 },
    })
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/messages')
    expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({ 'x-api-key': 'key-value', 'anthropic-version': '2023-06-01' })
    expect(sent()).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 300, stream: true, system: 'Sustav.' })
  })

  it('marks the system prefix with cache_control only when asked', async () => {
    const { sent } = await open('claude-opus-5-6', 'data: {"type":"message_stop"}\n\n', { cacheSystemPrompt: true })
    expect(sent().system).toEqual([{ type: 'text', text: 'Sustav.', cache_control: { type: 'ephemeral' } }])
  })

  it('označava razgovor za predmemoriju samo kad je zatraženo', async () => {
    const done = 'data: {"type":"message_stop"}\n\n'
    expect((await open('claude-opus-5-6', done, { cacheConversation: true })).sent().cache_control).toEqual({ type: 'ephemeral' })
    expect((await open('claude-opus-5-6', done, {})).sent().cache_control).toBeUndefined()
  })

  it('throws on a provider error event and on malformed JSON, keeping the usage seen so far', async () => {
    const { stream } = await open('claude-haiku-5-5', 'data: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\ndata: {"type":"error","error":{"type":"overloaded_error"}}\n\n')
    await expect(collect(stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(stream.usage().inputTokens).toBe(5)
    const broken = await open('claude-haiku-5-5', 'data: {"type":\n\n')
    await expect(collect(broken.stream)).rejects.toMatchObject({ code: 'malformed' })
  })

  it('odbijanje usred teksta (stop_reason refusal) nije gotov odgovor, a potrošnja providera ostaje', async () => {
    const events = (reason: string) => [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5,"output_tokens":1}}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Prekinuta reče"}}\n\n',
      `data: {"type":"message_delta","delta":{"stop_reason":"${reason}"},"usage":{"output_tokens":7}}\n\n`,
      'data: {"type":"message_stop"}\n\n',
    ].join('')
    const refused = await open('claude-opus-5-6', events('refusal'))
    await expect(collect(refused.stream)).rejects.toMatchObject({ code: 'provider_error' })
    expect(refused.stream.usage()).toMatchObject({ inputTokens: 5, outputTokens: 7 })
    expect((await collect((await open('claude-opus-5-6', events('end_turn'))).stream)).text).toBe('Prekinuta reče')
  })
})

describe('OpenAI Responses adapter', () => {
  it('streams output_text deltas and reads usage with cached tokens from response.completed', async () => {
    const { stream, fetchImpl, sent } = await open('gpt-6.2-sol', [
      'event: response.created\ndata: {"type":"response.created","response":{}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Dobar "}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"dan."}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":1200,"input_tokens_details":{"cached_tokens":1024},"output_tokens":50,"output_tokens_details":{"reasoning_tokens":20}}}}\n\n',
    ].join(''), {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Pogledaj' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'BBBB' } }] },
        { role: 'assistant', content: 'Vidim.' },
      ],
    })

    expect(await collect(stream)).toEqual({ text: 'Dobar dan.', usage: { inputTokens: 1_200, outputTokens: 50, cachedInputTokens: 1_024, cacheWriteInputTokens: 0 } })
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses')
    expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({ authorization: 'Bearer key-value' })
    expect(sent()).toEqual({
      model: 'gpt-6.2-sol', instructions: 'Sustav.', max_output_tokens: 300, stream: true, store: false,
      input: [
        { role: 'user', content: [
          { type: 'input_text', text: 'Pogledaj' },
          { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
          { type: 'input_file', filename: 'prilog.pdf', file_data: 'data:application/pdf;base64,BBBB' },
        ] },
        { role: 'assistant', content: 'Vidim.' },
      ],
    })
  })

  it('treats response.failed as a provider error but keeps its billed usage', async () => {
    const { stream } = await open('gpt-6.2-sol', 'data: {"type":"response.failed","response":{"usage":{"input_tokens":70,"output_tokens":11}}}\n\n')
    await expect(collect(stream)).rejects.toMatchObject({ code: 'provider_error' })
    expect(stream.usage()).toMatchObject({ inputTokens: 70, outputTokens: 11 })
  })
})

describe('Gemini adapter', () => {
  it('streams candidate text, skips thought parts and bills thinking tokens as output', async () => {
    const { stream, fetchImpl, sent } = await open('gemini-4-carbon', [
      'data: {"candidates":[{"content":{"parts":[{"text":"razmišljam","thought":true}]}}],"usageMetadata":{"promptTokenCount":800,"thoughtsTokenCount":30}}\r\n\r\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"Recenzija "}]}}],"usageMetadata":{"promptTokenCount":800,"candidatesTokenCount":2,"thoughtsTokenCount":30}}\r\n\r\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"gotova."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":800,"cachedContentTokenCount":500,"candidatesTokenCount":6,"thoughtsTokenCount":30}}\r\n\r\n',
    ].join(''), { messages: [{ role: 'user', content: 'Rad' }, { role: 'assistant', content: 'Ok' }, { role: 'user', content: [{ type: 'text', text: 'Još' }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'CCCC' } }] }] })

    expect(await collect(stream)).toEqual({ text: 'Recenzija gotova.', usage: { inputTokens: 800, outputTokens: 36, cachedInputTokens: 500, cacheWriteInputTokens: 0 } })
    expect(fetchImpl.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:streamGenerateContent?alt=sse')
    expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({ 'x-goog-api-key': 'key-value' })
    expect(String(fetchImpl.mock.calls[0][0])).not.toContain('key-value')
    expect(sent()).toEqual({
      systemInstruction: { parts: [{ text: 'Sustav.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Rad' }] },
        { role: 'model', parts: [{ text: 'Ok' }] },
        { role: 'user', parts: [{ text: 'Još' }, { inline_data: { mime_type: 'application/pdf', data: 'CCCC' } }] },
      ],
      generationConfig: { maxOutputTokens: 300 },
    })
  })

  it('treats a blocked prompt as a provider error', async () => {
    const { stream } = await open('gemini-3.8-flash', 'data: {"promptFeedback":{"blockReason":"SAFETY"}}\n\n')
    await expect(collect(stream)).rejects.toMatchObject({ code: 'provider_error' })
  })
})

describe('opening a stream', () => {
  it('reports a non-2xx response as an open failure without reading its body', async () => {
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('secret echo')); controller.close() } })
    const fetchImpl = vi.fn().mockResolvedValue(new Response(body, { status: 529 }))
    const result = await openModelStream({ model: model('claude-opus-5-6'), apiKey: 'k', system: 's', messages: [{ role: 'user', content: 'x' }], maxOutputTokens: 10, fetchImpl })
    expect(result).toEqual({ ok: false, model: model('claude-opus-5-6'), status: 529, code: 'http' })
  })

  it('reports network failures and aborts separately', async () => {
    const base = { model: model('gpt-6.2-sol'), apiKey: 'k', system: 's', messages: [{ role: 'user' as const, content: 'x' }], maxOutputTokens: 10 }
    expect(await openModelStream({ ...base, fetchImpl: vi.fn().mockRejectedValue(new TypeError('fetch failed')) })).toMatchObject({ ok: false, status: null, code: 'network' })
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    expect(await openModelStream({ ...base, fetchImpl: vi.fn().mockRejectedValue(abort) })).toMatchObject({ ok: false, code: 'aborted' })
  })

  it('cancels the upstream body when the stream is cancelled before reading', async () => {
    const cancel = vi.fn()
    const fetchImpl = vi.fn().mockResolvedValue(new Response(new ReadableStream({ pull() {}, cancel }), { status: 200 }))
    const stream = await openModelStream({ model: model('claude-haiku-5-5'), apiKey: 'k', system: 's', messages: [{ role: 'user', content: 'x' }], maxOutputTokens: 10, fetchImpl })
    if (!stream.ok) throw new Error('expected ok')
    await stream.cancel()
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})

describe('a stream that ends without the provider terminal event', () => {
  // Prekinuta veza bez zavrsnog dogadaja ne smije izgledati kao gotov odgovor.
  it.each([
    ['claude-haiku-5-5', 'data: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Pola"}}\n\n', 'data: {"type":"message_stop"}\n\n'],
    ['gpt-6.2-sol', 'data: {"type":"response.output_text.delta","delta":"Pola"}\n\n', 'data: {"type":"response.incomplete","response":{"usage":{"input_tokens":5,"output_tokens":1}}}\n\n'],
    ['gemini-3.8-flash', 'data: {"candidates":[{"content":{"parts":[{"text":"Pola"}]}}],"usageMetadata":{"promptTokenCount":5}}\n\n', 'data: {"candidates":[{"content":{"parts":[]},"finishReason":"MAX_TOKENS"}]}\n\n'],
  ])('%s: truncated body throws after the partial text, a terminated one completes', async (id, partial, terminal) => {
    const cut = await open(id, partial)
    const seen: string[] = []
    await expect((async () => { for await (const delta of cut.stream.text) seen.push(delta) })()).rejects.toMatchObject({ code: 'provider_error' })
    expect(seen).toEqual(['Pola'])
    // Negativna kontrola: isti tok sa zavrsnim dogadajem prolazi.
    const whole = await open(id, partial + terminal)
    expect((await collect(whole.stream)).text).toBe('Pola')
  })
})

describe('potrošnja prekinutog toka', () => {
  // 300 znakova je 100 tokena. Anthropic izlaz javi tek na kraju, OpenAI dotad ne javi ništa, Gemini javlja usput.
  const DIO = 'riječ '.repeat(50)
  const wire: Record<string, { start: string; delta: string; end: string }> = {
    'claude-haiku-5-5': {
      start: 'data: {"type":"message_start","message":{"usage":{"input_tokens":70,"output_tokens":1}}}\n\n',
      delta: `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: DIO } })}\n\n`,
      end: 'data: {"type":"message_delta","usage":{"output_tokens":190}}\n\ndata: {"type":"message_stop"}\n\n',
    },
    'gpt-6.2-sol': {
      start: 'data: {"type":"response.created","response":{}}\n\n',
      delta: `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: DIO })}\n\n`,
      end: 'data: {"type":"response.completed","response":{"usage":{"input_tokens":70,"output_tokens":190}}}\n\n',
    },
    'gemini-3.8-flash': {
      start: '',
      delta: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: DIO }] } }], usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 2 } })}\n\n`,
      end: 'data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":70,"candidatesTokenCount":190}}\n\n',
    },
  }
  it.each(Object.keys(wire))('%s: naplaćuje barem primljeni tekst na pola i pred kraj, a cijeli tok po javljenom', async (id) => {
    const { start, delta, end } = wire[id]
    const after = async (deltas: number) => {
      const { stream } = await open(id, start + delta.repeat(2) + end, { system: 'S'.repeat(90) })
      for (let i = 0; i < deltas; i += 1) await stream.text.next()
      return stream.usage()
    }
    expect((await after(1)).outputTokens).toBe(100)
    const late = await after(2)
    expect(late.outputTokens).toBe(200)
    // OpenAI ulaz ne javi do kraja: 90 znakova uputa i 7 pitanja.
    expect(late.inputTokens).toBe(id === 'gpt-6.2-sol' ? 33 : 70)
    const whole = await open(id, start + delta.repeat(2) + end)
    expect((await collect(whole.stream)).usage).toMatchObject({ inputTokens: 70, outputTokens: 190 })
  })
  it('neuspjeli OpenAI odgovor s javljenom potrošnjom ne naplaćuje procjenu', async () => {
    const { start, delta } = wire['gpt-6.2-sol']
    const failed = (usage: string) => `data: {"type":"response.failed","response":{${usage}}}\n\n`
    const known = await open('gpt-6.2-sol', start + delta.repeat(2) + failed('"usage":{"input_tokens":70,"output_tokens":150}'))
    await expect(collect(known.stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(known.stream.usage()).toMatchObject({ inputTokens: 70, outputTokens: 150 })
    const unknown = await open('gpt-6.2-sol', start + delta.repeat(2) + failed(''))
    await expect(collect(unknown.stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(unknown.stream.usage().outputTokens).toBe(200)
  })
  it('bez ijednog znaka odgovora naplaćuje najviše ulaz, i nikad iznad dopuštenog izlaza', async () => {
    const { start, delta } = wire['claude-haiku-5-5']
    const silent = await open('claude-haiku-5-5', start)
    await expect(collect(silent.stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(silent.stream.usage()).toMatchObject({ inputTokens: 70, outputTokens: 0 })
    const unknown = await open('gpt-6.2-sol', wire['gpt-6.2-sol'].start)
    await expect(collect(unknown.stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(unknown.stream.usage()).toMatchObject({ inputTokens: 0, outputTokens: 0 })
    const capped = await open('claude-haiku-5-5', start + delta.repeat(5), { maxOutputTokens: 120 })
    await expect(collect(capped.stream)).rejects.toBeInstanceOf(ModelStreamError)
    expect(capped.stream.usage().outputTokens).toBe(120)
  })
})

describe('client frame', () => {
  it('encodes a text delta in the frame the existing client parser reads', () => {
    const parser = createTextDeltaParser()
    expect(parser.push(encodeTextDeltaFrame('Ćao "x"\n') + encodeTextDeltaFrame('dalje') + encodeStopFrame()) + parser.flush()).toBe('Ćao "x"\ndalje')
    expect(encodeTextDeltaFrame('Ćao "x"')).toBe('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ćao \\"x\\""}}\n\n')
  })
})

describe('odrezan odgovor', () => {
  it('svaki provider javlja da je izlaz stao na granici, uz stvarnu potrošnju; uredan završetak ne', async () => {
    const anthropicEvents = (reason: string) => [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5,"output_tokens":1}}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Pola"}}\n\n',
      `data: {"type":"message_delta","delta":{"stop_reason":"${reason}"},"usage":{"output_tokens":300}}\n\n`,
      'data: {"type":"message_stop"}\n\n',
    ].join('')
    const cases: Array<[string, string, boolean]> = [
      ['claude-opus-5-6', anthropicEvents('max_tokens'), true],
      ['claude-opus-5-6', anthropicEvents('end_turn'), false],
      ['gpt-6.2-sol', 'data: {"type":"response.incomplete","response":{"usage":{"input_tokens":5,"output_tokens":300}}}\n\n', true],
      ['gemini-4-carbon', 'data: {"candidates":[{"content":{"parts":[{"text":"Pola"}]},"finishReason":"MAX_TOKENS"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":300}}\n\n', true],
      ['gemini-4-carbon', 'data: {"candidates":[{"content":{"parts":[{"text":"Pola"}]},"finishReason":"SAFETY"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":300}}\n\n', true],
      ['gemini-4-carbon', 'data: {"candidates":[{"content":{"parts":[{"text":"Cijeli."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":300}}\n\n', false],
    ]
    for (const [id, body, truncated] of cases) {
      const { stream } = await open(id, body)
      const { usage } = await collect(stream)
      expect(stream.truncated(), id).toBe(truncated)
      expect(usage.outputTokens, id).toBe(300)
    }
  })
})
