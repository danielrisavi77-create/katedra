// Adapteri providera (samo server): Anthropic Messages, OpenAI Responses i Gemini
// streamGenerateContent. Svi vracaju isti tok: tekstualne delte + normaliziranu potrosnju
// { inputTokens, outputTokens, cachedInputTokens }. Kljucevi se nikad ne logiraju niti vracaju.
import type { ModelSpec, TokenUsage } from './model-registry'
import { providerFetch } from './simulated-provider'
import { reservationInputTokens } from '../../ai/cost-policy'

export type ChatContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image' | 'document'; source: { type: 'base64'; media_type: string; data: string } }

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string | ChatContentBlock[]
}

export interface NormalizedUsage extends TokenUsage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
}

type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface ModelStreamRequest {
  model: ModelSpec
  apiKey: string
  system: string
  messages: ChatMessage[]
  maxOutputTokens: number
  signal?: AbortSignal
  fetchImpl?: FetchImpl
  /** Anthropic: napor modela (output_config.effort); bez njega vrijedi zadani napor modela. Drugi provideri ga ne dobivaju. */
  effort?: 'low' | 'medium' | 'high'
  /** Anthropic: oznaci stabilni system prefiks za prompt caching (ignorira se ispod minimalne duljine). */
  cacheSystemPrompt?: boolean
  /** Anthropic: predmemorija i za razgovor koji raste (automatska oznaka na zadnjem bloku), za petlje s alatima. */
  cacheConversation?: boolean
  /**
   * Serverski alati providera (samo Anthropic, npr. web_search u lib/server/sources/web-search.ts). Drugi provider s
   * alatima se ne zove: otvaranje vraca `unsupported` prije ijednog mreznog poziva.
   */
  tools?: ReadonlyArray<Record<string, unknown>>
  /** Svaki dogadaj toka providera, prije normalizacije (npr. rezultati alata i broj pretraga za naplatu). */
  onEvent?: (event: Record<string, unknown>) => void
}

export type ModelStream = {
  ok: true
  model: ModelSpec
  /** Tekstualne delte redom. Baca ModelStreamError ako provider javi gresku usred toka. */
  text: AsyncGenerator<string, void, undefined>
  /**
   * Potrosnja. Nakon zavrsnog dogadaja je ona koju je javio provider. Prekinut tok jos nema konacan izlaz (Anthropic
   * dotad javi 1 token, OpenAI nista), pa vrijedi barem vec primljeni tekst; bez ijednog znaka teksta samo ulaz.
   */
  usage(): NormalizedUsage
  /** Nakon citanja toka: odgovor je stao na granici izlaza (ili je nepotpun) i nije dovrsen. */
  truncated(): boolean
  /** Zatvori upstream i kad citanje jos nije pocelo. */
  cancel(): Promise<void>
}

export type ModelStreamOpenFailure = { ok: false; model: ModelSpec; status: number | null; code: 'network' | 'http' | 'no_body' | 'aborted' | 'unsupported' }

export class ModelStreamError extends Error {
  constructor(readonly code: 'provider_error' | 'malformed') {
    super(code === 'malformed' ? 'AI usluga vratila je neispravan odgovor.' : 'AI usluga prekinula je odgovor.')
    this.name = 'ModelStreamError'
  }
}

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'
const OPENAI_URL = 'https://api.openai.com/v1/responses'
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/'

const emptyUsage = (): NormalizedUsage => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 })
const count = (value: unknown): number => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

/** Otvori tok kod providera modela. Neuspjeh prije prvog bajta vraca se kao vrijednost (za failover). */
export async function openModelStream(request: ModelStreamRequest): Promise<ModelStream | ModelStreamOpenFailure> {
  const adapter = ADAPTERS[request.model.provider]
  if (request.tools?.length && request.model.provider !== 'anthropic') return { ok: false, model: request.model, status: null, code: 'unsupported' }
  // Bez izricitog fetchImpl: simulacija na stagingu, odbijanje kad je simulacija odbijena, inace mreza.
  const fetchImpl = request.fetchImpl ?? providerFetch()
  const { url, init } = adapter.request(request)
  let response: Response
  try {
    response = await fetchImpl(url, { ...init, signal: request.signal })
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'
    return { ok: false, model: request.model, status: null, code: aborted ? 'aborted' : 'network' }
  }
  if (!response.ok) {
    // Tijelo greske se ne cita u log: moze sadrzavati odjek upita.
    await response.body?.cancel().catch(() => {})
    return { ok: false, model: request.model, status: response.status, code: 'http' }
  }
  if (!response.body) return { ok: false, model: request.model, status: response.status, code: 'no_body' }

  const usage = emptyUsage()
  const state: StreamState = { completed: false, usageFinal: false, truncated: false }
  const body = response.body
  let started = false
  let receivedChars = 0
  async function* text(): AsyncGenerator<string, void, undefined> {
    started = true
    for await (const data of sseData(body)) {
      let event: unknown
      try {
        event = JSON.parse(data)
      } catch {
        throw new ModelStreamError('malformed')
      }
      if (!event || typeof event !== 'object') throw new ModelStreamError('malformed')
      request.onEvent?.(event as Record<string, unknown>)
      const delta = adapter.event(event as Record<string, unknown>, usage, state)
      if (delta) {
        receivedChars += delta.length
        yield delta
      }
    }
    // Tok zatvoren bez zavrsnog dogadaja providera (prekinuta veza, proxy timeout) nije gotov
    // odgovor: ruta inace salje message_stop i skraceni tekst izgleda kao cijeli.
    if (!state.completed) throw new ModelStreamError('provider_error')
  }
  const iterator = text()
  return {
    ok: true,
    model: request.model,
    text: iterator,
    usage: () => (state.completed || state.usageFinal ? { ...usage } : interruptedUsage(usage, receivedChars, request)),
    truncated: () => state.truncated,
    async cancel() {
      if (!started) await body.cancel().catch(() => {})
      else await iterator.return(undefined).catch(() => {})
    },
  }
}

/** Najmanja potrosnja prekinutog toka; nikad iznad dopustenog izlaza, pa ni iznad rezervacije. */
function interruptedUsage(usage: NormalizedUsage, receivedChars: number, request: ModelStreamRequest): NormalizedUsage {
  // Jedan izlazni token bez teksta je Anthropicov pocetni zapis, ne potrosnja; veci broj je provider stvarno javio.
  if (!receivedChars) return { ...usage, outputTokens: usage.outputTokens > 1 ? usage.outputTokens : 0 }
  const promptChars = request.system.length + request.messages.reduce((sum, message) => sum + textOf(message.content).length, 0)
  return {
    ...usage,
    inputTokens: usage.inputTokens || reservationInputTokens(promptChars),
    outputTokens: Math.max(usage.outputTokens, Math.min(reservationInputTokens(receivedChars), request.maxOutputTokens)),
  }
}

/** SSE `data:` vrijednosti; mrezni komadi smiju presjeci UTF-8 znak ili JSON dogadaj. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  const take = function* (flush: boolean) {
    const lines = pending.split('\n')
    pending = flush ? '' : lines.pop() ?? ''
    for (const raw of lines) {
      const line = raw.replace(/\r$/, '')
      if (!line.startsWith('data:')) continue
      const value = line.slice(5).trim()
      if (value && value !== '[DONE]') yield value
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      yield* take(false)
    }
    pending += decoder.decode()
    yield* take(true)
  } finally {
    // Prekid potrosaca (return/throw) mora zatvoriti upstream, inace provider nastavlja generirati.
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

interface StreamState {
  /** Provider je javio zavrsni dogadaj (Anthropic message_stop, OpenAI response.completed/incomplete, Gemini finishReason). */
  completed: boolean
  /** Provider je javio konacnu potrosnju neuspjelog odgovora, pa se ne procjenjuje iz primljenog teksta. */
  usageFinal: boolean
  /** Izlaz je odrezan (Anthropic max_tokens, OpenAI response.incomplete, Gemini MAX_TOKENS). */
  truncated: boolean
}

interface Adapter {
  request(request: ModelStreamRequest): { url: string; init: RequestInit }
  /** Azurira potrosnju i stanje te vraca tekstualnu deltu (ili null). Baca ModelStreamError na gresku providera. */
  event(event: Record<string, unknown>, usage: NormalizedUsage, state: StreamState): string | null
}

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {})

const anthropic: Adapter = {
  request({ model, apiKey, system, messages, maxOutputTokens, cacheSystemPrompt, cacheConversation, tools, effort }) {
    return {
      url: ANTHROPIC_URL,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
        body: JSON.stringify({
          model: model.id,
          max_tokens: maxOutputTokens,
          stream: true,
          system: cacheSystemPrompt && model.capabilities.explicitPromptCaching
            ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
            : system,
          messages,
          ...(cacheConversation && model.capabilities.explicitPromptCaching ? { cache_control: { type: 'ephemeral' } } : {}),
          ...(effort ? { output_config: { effort } } : {}),
          ...(tools?.length ? { tools } : {}),
        }),
      },
    }
  },
  event(event, usage, state) {
    const type = event.type
    if (type === 'error') throw new ModelStreamError('provider_error')
    if (type === 'message_stop') state.completed = true
    const raw = type === 'message_start' ? obj(obj(event.message).usage) : obj(event.usage)
    if (Object.keys(raw).length) {
      const uncached = count(raw.input_tokens)
      const read = count(raw.cache_read_input_tokens)
      const write = count(raw.cache_creation_input_tokens)
      usage.cachedInputTokens = Math.max(usage.cachedInputTokens, read)
      usage.cacheWriteInputTokens = Math.max(usage.cacheWriteInputTokens, write)
      usage.inputTokens = Math.max(usage.inputTokens, uncached + read + write)
      usage.outputTokens = Math.max(usage.outputTokens, count(raw.output_tokens))
    }
    // Sigurnosni filtar smije prekinuti tekst usred recenice (HTTP 200, pa message_stop): to nije gotov odgovor.
    if (type === 'message_delta' && obj(event.delta).stop_reason === 'refusal') {
      state.usageFinal = count(raw.output_tokens) > 0
      throw new ModelStreamError('provider_error')
    }
    // Nije greska toka: potrosnja i message_stop stizu normalno, a pozivatelj odlucuje preko truncated().
    const stopReason = type === 'message_delta' ? obj(event.delta).stop_reason : null
    if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded') state.truncated = true
    if (type === 'content_block_delta') {
      const delta = obj(event.delta)
      if (delta.type === 'text_delta') {
        if (typeof delta.text !== 'string') throw new ModelStreamError('malformed')
        return delta.text
      }
    }
    return null
  },
}

function dataUrl(block: Extract<ChatContentBlock, { source: unknown }>) {
  return `data:${block.source.media_type};base64,${block.source.data}`
}

function textOf(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content
  return content.filter((block): block is Extract<ChatContentBlock, { type: 'text' }> => block.type === 'text').map((block) => block.text).join('\n\n')
}

const openai: Adapter = {
  request({ model, apiKey, system, messages, maxOutputTokens }) {
    const input = messages.map((message) => {
      if (message.role === 'assistant' || typeof message.content === 'string') {
        return { role: message.role, content: textOf(message.content) }
      }
      return {
        role: 'user',
        content: message.content.map((block) => {
          if (block.type === 'text') return { type: 'input_text', text: block.text }
          if (block.type === 'image') return { type: 'input_image', image_url: dataUrl(block) }
          return { type: 'input_file', filename: 'prilog.pdf', file_data: dataUrl(block) }
        }),
      }
    })
    return {
      url: OPENAI_URL,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        // store: false — rukopis se ne sprema kod providera za kasnije dohvacanje.
        body: JSON.stringify({ model: model.id, instructions: system, input, max_output_tokens: maxOutputTokens, stream: true, store: false }),
      },
    }
  },
  event(event, usage, state) {
    const type = event.type
    if (type === 'response.output_text.delta') {
      if (typeof event.delta !== 'string') throw new ModelStreamError('malformed')
      return event.delta
    }
    if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
      // Potrosnja se cita i iz response.failed: OpenAI naplacuje i neuspjeli odgovor, a uz
      // store:false se kasnije ne moze dohvatiti.
      const raw = obj(obj(event.response).usage)
      usage.inputTokens = Math.max(usage.inputTokens, count(raw.input_tokens))
      usage.cachedInputTokens = Math.max(usage.cachedInputTokens, Math.min(count(raw.input_tokens), count(obj(raw.input_tokens_details).cached_tokens)))
      usage.outputTokens = Math.max(usage.outputTokens, count(raw.output_tokens))
      state.usageFinal = count(raw.input_tokens) > 0 && typeof raw.output_tokens === 'number'
    }
    if (type === 'error' || type === 'response.failed') throw new ModelStreamError('provider_error')
    if (type === 'response.completed' || type === 'response.incomplete') state.completed = true
    if (type === 'response.incomplete') state.truncated = true
    return null
  },
}

const gemini: Adapter = {
  request({ model, apiKey, system, messages, maxOutputTokens }) {
    const contents = messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: typeof message.content === 'string'
        ? [{ text: message.content }]
        : message.content.map((block) => block.type === 'text'
          ? { text: block.text }
          : { inline_data: { mime_type: block.source.media_type, data: block.source.data } }),
    }))
    return {
      url: `${GEMINI_BASE}${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens } }),
      },
    }
  },
  event(event, usage, state) {
    if (event.error) throw new ModelStreamError('provider_error')
    if (obj(event.promptFeedback).blockReason) throw new ModelStreamError('provider_error')
    const meta = obj(event.usageMetadata)
    if (Object.keys(meta).length) {
      // usageMetadata je kumulativan; izlaz ukljucuje thinking tokene (naplacuju se kao izlaz).
      const prompt = count(meta.promptTokenCount) + count(meta.toolUsePromptTokenCount)
      usage.inputTokens = Math.max(usage.inputTokens, prompt)
      usage.cachedInputTokens = Math.max(usage.cachedInputTokens, Math.min(prompt, count(meta.cachedContentTokenCount)))
      usage.outputTokens = Math.max(usage.outputTokens, count(meta.candidatesTokenCount) + count(meta.thoughtsTokenCount))
    }
    const candidates = Array.isArray(event.candidates) ? event.candidates : []
    if (typeof obj(candidates[0]).finishReason === 'string') state.completed = true
    // Sve osim STOP (MAX_TOKENS, SAFETY, RECITATION...) prekida tekst prije kraja, kao `response.incomplete` kod OpenAI-ja.
    const finish = obj(candidates[0]).finishReason
    if (typeof finish === 'string' && finish !== 'STOP') state.truncated = true
    const parts = Array.isArray(obj(obj(candidates[0]).content).parts) ? obj(obj(candidates[0]).content).parts as unknown[] : []
    const text = parts
      .map(obj)
      .filter((part) => part.thought !== true && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('')
    return text || null
  },
}

const ADAPTERS: Readonly<Record<ModelSpec['provider'], Adapter>> = { anthropic, openai, google: gemini }

/** Anthropic-kompatibilni SSE okvir za tekstualnu deltu: postojeci klijent (lib/manuscript/client-sse) ga cita neovisno o provideru. */
export function encodeTextDeltaFrame(text: string): string {
  return `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}\n\n`
}

export function encodeTruncatedFrame(): string {
  return `event: katedra_truncated\ndata: ${JSON.stringify({ type: 'katedra_truncated' })}\n\n`
}

export function encodeStopFrame(): string {
  return `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`
}
