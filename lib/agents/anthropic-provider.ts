import { ROLE_DEFAULT_CHAINS } from '../server/ai/model-router'
import { providerFetch } from '../server/ai/simulated-provider'
import type { AgentEvent, AgentInput, AgentProvider, UsageRecord } from './contracts'

const DEFAULT_ENDPOINT = 'https://api.anthropic.com/v1/messages'
// Zadani model dolazi iz routera (uloga pisanja); worker ga inace bira po ulozi agenta.
const DEFAULT_MODEL = ROLE_DEFAULT_CHAINS.writing[0]
const ANTHROPIC_VERSION = '2023-06-01'
const DEFAULT_TIMEOUT_MS = 90_000

type AnthropicMessage = {
  role: 'user' | 'assistant'
  content: string | unknown[]
}

type AnthropicPayload = {
  messages?: AnthropicMessage[]
  system?: string
  signal?: AbortSignal
  maxTokens?: number
  effort?: 'low'
  images?: Array<{ mimeType: string; data: string }>
}

type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function errorEvent(message: string, retryable = false): AgentEvent {
  return { type: 'error', message, ...(retryable ? { retryable: true } : {}) }
}

function readPayload(payload: unknown): { ok: true, value: AnthropicPayload } | { ok: false, message: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, message: 'Nedostaju poruke za AI zahtjev.' }
  }

  const value = payload as AnthropicPayload
  if (!Array.isArray(value.messages) || value.messages.length === 0) {
    return { ok: false, message: 'Nedostaju poruke za AI zahtjev.' }
  }
  if (value.system !== undefined && typeof value.system !== 'string') {
    return { ok: false, message: 'Sistemska uputa nije valjana.' }
  }
  if (value.maxTokens !== undefined && (!Number.isInteger(value.maxTokens) || value.maxTokens < 1)) {
    return { ok: false, message: 'Maksimalan broj tokena nije valjan.' }
  }
  if (value.images !== undefined && (!Array.isArray(value.images) || value.images.length > 4 || !value.images.every(isImageAttachment))) {
    return { ok: false, message: 'Skenovi za AI zahtjev nisu valjani.' }
  }
  for (const message of value.messages) {
    if (!message || typeof message !== 'object' || (message.role !== 'user' && message.role !== 'assistant')) {
      return { ok: false, message: 'Poruke za AI zahtjev nisu valjane.' }
    }
    if (typeof message.content !== 'string' && !Array.isArray(message.content)) {
      return { ok: false, message: 'Poruke za AI zahtjev nisu valjane.' }
    }
  }
  return { ok: true, value }
}

function parseSseEvent(data: string): { text?: string, usage?: Partial<UsageRecord>, refused?: boolean; truncated?: boolean } | null {
  if (!data || data === '[DONE]') return null

  let event: unknown
  try {
    event = JSON.parse(data)
  } catch {
    throw new Error('malformed-sse')
  }

  if (!event || typeof event !== 'object') throw new Error('malformed-sse')
  const candidate = event as {
    type?: unknown
    delta?: { type?: unknown, text?: unknown, stop_reason?: unknown }
    message?: { usage?: AnthropicUsage }
    usage?: AnthropicUsage
  }
  const rawUsage = candidate.message?.usage ?? candidate.usage
  // Uz prompt caching input_tokens ne sadrzi cache tokene; ukupni ulaz ih ukljucuje.
  const cacheTokens = cacheCount(rawUsage?.cache_read_input_tokens) + cacheCount(rawUsage?.cache_creation_input_tokens)
  const usage = {
    inputTokens: rawUsage?.input_tokens === undefined ? Number.NaN : Number(rawUsage.input_tokens) + cacheTokens,
    outputTokens: Number(candidate.message?.usage?.output_tokens ?? candidate.usage?.output_tokens),
  }
  const validUsage = {
    ...(Number.isFinite(usage.inputTokens) && usage.inputTokens >= 0 ? { inputTokens: usage.inputTokens } : {}),
    ...(Number.isFinite(usage.outputTokens) && usage.outputTokens >= 0 ? { outputTokens: usage.outputTokens } : {}),
    // Razrada cachea ide do naplate (cache cijena modela iz registra), ne samo u ukupni ulaz.
    ...(rawUsage?.input_tokens !== undefined ? {
      cachedInputTokens: cacheCount(rawUsage.cache_read_input_tokens),
      cacheWriteInputTokens: cacheCount(rawUsage.cache_creation_input_tokens),
    } : {}),
  }

  if (candidate.type === 'content_block_delta') {
    // Modeli koji uvijek razmisljaju salju i thinking_delta i signature_delta (cesto prazne): to nije tekst ni greska.
    if (candidate.delta?.type !== 'text_delta') {
      if (typeof candidate.delta?.type !== 'string') throw new Error('malformed-sse')
      return { usage: validUsage }
    }
    if (typeof candidate.delta.text !== 'string') throw new Error('malformed-sse')
    return { text: candidate.delta.text, usage: validUsage }
  }
  if (typeof candidate.type !== 'string') throw new Error('malformed-sse')
  return { usage: validUsage, ...(candidate.delta?.stop_reason === 'refusal' ? { refused: true } : {}), ...(candidate.delta?.stop_reason === 'max_tokens' || candidate.delta?.stop_reason === 'model_context_window_exceeded' ? { truncated: true } : {}) }
}

type AnthropicUsage = { input_tokens?: unknown, output_tokens?: unknown, cache_read_input_tokens?: unknown, cache_creation_input_tokens?: unknown }

function cacheCount(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

function statusMessage(status: number) {
  if (status === 429) return 'AI usluga je trenutačno zauzeta. Pokušajte ponovno za trenutak.'
  return 'AI usluga trenutačno nije dostupna. Pokušajte ponovno kasnije.'
}

function requestFailureMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return 'AI zahtjev je prekinut.'
  return 'AI usluga trenutačno nije dostupna. Pokušajte ponovno kasnije.'
}

export function createAnthropicAgentProvider({
  id = 'anthropic',
  apiKey,
  // Zadano: simulacija na stagingu, odbijanje kad je simulacija odbijena, inace mreza (simulated-provider.ts).
  fetchImpl = providerFetch(),
  model = DEFAULT_MODEL,
  endpoint = DEFAULT_ENDPOINT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  enableVision = false,
}: {
  id?: string
  apiKey: string
  fetchImpl?: FetchImplementation
  model?: string
  endpoint?: string
  timeoutMs?: number
  enableVision?: boolean
}): AgentProvider {
  return {
    id,
    model,
    capabilities: enableVision ? ['text', 'vision'] : ['text'],
    async *run(input: AgentInput): AsyncIterable<AgentEvent> {
      const parsed = readPayload(input.payload)
      if (parsed.ok === false) {
        yield errorEvent(parsed.message)
        return
      }
      if (!apiKey.trim()) {
        yield errorEvent('AI usluga trenutačno nije konfigurirana.')
        return
      }

      if (parsed.value.images?.length && !enableVision) {
        yield errorEvent('AI provider nema aktiviranu podrĹˇku za obradu slika.')
        return
      }

      const { messages, system, signal, maxTokens, effort, images } = parsed.value
      const providerMessages = images?.length ? addImagesToMessages(messages!, images) : messages
      const requestTimeout = createRequestTimeout(signal, timeoutMs)
      try {
        let response: Response
        try {
          response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': ANTHROPIC_VERSION,
            },
            body: JSON.stringify({
              model,
              stream: true,
              max_tokens: maxTokens ?? 4096,
              ...(effort === 'low' ? { output_config: { effort } } : {}),
              // Stabilni system prefiks (doktrina agenta) oznacen za prompt caching; ispod minimalne
              // duljine Anthropic ga jednostavno ne cacheira.
              ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
              messages: providerMessages,
            }),
            signal: requestTimeout.signal,
          })
        } catch (error) {
          yield errorEvent(requestTimeout.didTimeout() ? 'AI zahtjev traje predugo.' : requestFailureMessage(error), requestTimeout.didTimeout())
          return
        }

        if (!response.ok) {
          yield errorEvent(statusMessage(response.status), response.status === 429 || response.status >= 500)
          return
        }
        if (!response.body) {
          yield errorEvent('AI usluga vratila je neispravan odgovor.', true)
          return
        }

        const decoder = new TextDecoder()
        const reader = response.body.getReader()
        let pending = ''
        let output = ''
        let refused = false
        let truncated = false
        let inputTokens = 0
        let outputTokens = 0
        let cachedInputTokens = 0
        let cacheWriteInputTokens = 0

        const applyEvent = (data: string) => {
          const parsedEvent = parseSseEvent(data)
          if (!parsedEvent) return null
          if (parsedEvent.usage?.inputTokens !== undefined) inputTokens = Math.max(inputTokens, parsedEvent.usage.inputTokens)
          if (parsedEvent.usage?.outputTokens !== undefined) outputTokens = Math.max(outputTokens, parsedEvent.usage.outputTokens)
          cachedInputTokens = Math.max(cachedInputTokens, parsedEvent.usage?.cachedInputTokens ?? 0)
          cacheWriteInputTokens = Math.max(cacheWriteInputTokens, parsedEvent.usage?.cacheWriteInputTokens ?? 0)
          if (parsedEvent.refused) refused = true
          if (parsedEvent.truncated) truncated = true
          if (parsedEvent.text) {
            output += parsedEvent.text
            return { type: 'delta' as const, value: parsedEvent.text }
          }
          return null
        }

        try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          pending += decoder.decode(value, { stream: true })
          const lines = pending.split('\n')
          pending = lines.pop() ?? ''
          for (const rawLine of lines) {
            const line = rawLine.replace(/\r$/, '')
            if (!line.startsWith('data:')) continue
            const event = applyEvent(line.slice(5).trimStart())
            if (event) yield event
          }
        }
        pending += decoder.decode()
        if (pending) {
          const line = pending.replace(/\r$/, '')
          if (line.startsWith('data:')) {
            const event = applyEvent(line.slice(5).trimStart())
            if (event) yield event
          }
        }
        } catch (error) {
          const malformed = error instanceof Error && error.message === 'malformed-sse'
          const aborted = error instanceof DOMException && error.name === 'AbortError'
          yield errorEvent(requestTimeout.didTimeout() ? 'AI zahtjev traje predugo.' : malformed ? 'AI usluga vratila je neispravan odgovor.' : requestFailureMessage(error), requestTimeout.didTimeout() || !aborted)
          return
        } finally {
          reader.releaseLock()
        }

        // Sigurnosni filtar prekinuo je tekst usred recenice: to nije dovrsen rad, a isti zahtjev bi opet pao.
        if (refused) {
          yield errorEvent('AI usluga prekinula je odgovor. Preformulirajte zahtjev i pokušajte ponovno.')
          return
        }

        yield {
          type: 'completed',
          value: {
            output,
            ...(truncated ? { truncated: true } : {}),
            usage: {
              inputTokens,
              outputTokens,
              ...(cachedInputTokens ? { cachedInputTokens } : {}),
              ...(cacheWriteInputTokens ? { cacheWriteInputTokens } : {}),
            },
          },
        }
      } finally {
        requestTimeout.dispose()
      }
    },
  }
}

function isImageAttachment(value: unknown): value is { mimeType: string; data: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const image = value as Record<string, unknown>
  return typeof image.mimeType === 'string'
    && ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(image.mimeType)
    && typeof image.data === 'string'
    && image.data.length > 0
    && image.data.length <= 8_000_000
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
}

function addImagesToMessages(messages: AnthropicMessage[], images: Array<{ mimeType: string; data: string }>): AnthropicMessage[] {
  const firstUserIndex = messages.findIndex((message) => message.role === 'user')
  if (firstUserIndex < 0) return messages
  return messages.map((message, index) => {
    if (index !== firstUserIndex) return message
    const textContent = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    return {
      ...message,
      content: [
        ...textContent,
        ...images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } })),
      ],
    }
  })
}

function createRequestTimeout(externalSignal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => controller.abort()
  if (externalSignal?.aborted) controller.abort()
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
  const duration = Number.isFinite(timeoutMs) ? Math.max(1, Math.floor(timeoutMs)) : DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, duration)
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    },
  }
}
