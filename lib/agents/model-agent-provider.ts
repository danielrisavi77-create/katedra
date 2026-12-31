// AgentProvider nad adapterima iz lib/server/ai/providers (OpenAI Responses, Gemini). Anthropic
// modeli i dalje idu kroz createAnthropicAgentProvider. Bez failovera unutar koraka: model je dio
// identiteta naplate koraka (provider-execution-recovery), pa se bira jednom, prije poziva.
import type { ModelSpec } from '../server/ai/model-registry'
import { ModelStreamError, openModelStream, type ChatContentBlock, type ChatMessage } from '../server/ai/providers'
import type { AgentEvent, AgentInput, AgentProvider } from './contracts'

type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

function readPayload(payload: unknown): { ok: true; messages: ChatMessage[]; system: string; maxTokens: number; effort: 'low' | undefined; signal?: AbortSignal; images: Array<{ mimeType: string; data: string }> } | { ok: false; message: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, message: 'Nedostaju poruke za AI zahtjev.' }
  const value = payload as { messages?: unknown; system?: unknown; maxTokens?: unknown; effort?: unknown; signal?: AbortSignal; images?: unknown }
  if (!Array.isArray(value.messages) || value.messages.length === 0) return { ok: false, message: 'Nedostaju poruke za AI zahtjev.' }
  if (value.system !== undefined && typeof value.system !== 'string') return { ok: false, message: 'Sistemska uputa nije valjana.' }
  if (value.maxTokens !== undefined && (!Number.isInteger(value.maxTokens) || (value.maxTokens as number) < 1)) {
    return { ok: false, message: 'Maksimalan broj tokena nije valjan.' }
  }
  const images = value.images === undefined ? [] : value.images
  if (!Array.isArray(images) || images.length > 4 || !images.every((image) => image && typeof image === 'object'
    && IMAGE_TYPES.includes((image as { mimeType?: unknown }).mimeType as string)
    && typeof (image as { data?: unknown }).data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test((image as { data: string }).data))) {
    return { ok: false, message: 'Skenovi za AI zahtjev nisu valjani.' }
  }
  for (const message of value.messages as Array<{ role?: unknown; content?: unknown }>) {
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) return { ok: false, message: 'Poruke za AI zahtjev nisu valjane.' }
    if (typeof message.content !== 'string' && !Array.isArray(message.content)) return { ok: false, message: 'Poruke za AI zahtjev nisu valjane.' }
  }
  return {
    ok: true,
    messages: value.messages as ChatMessage[],
    system: (value.system as string | undefined) ?? '',
    maxTokens: (value.maxTokens as number | undefined) ?? 4096,
    effort: value.effort === 'low' ? 'low' as const : undefined,
    signal: value.signal,
    images: images as Array<{ mimeType: string; data: string }>,
  }
}

function withImages(messages: ChatMessage[], images: Array<{ mimeType: string; data: string }>): ChatMessage[] {
  const first = messages.findIndex((message) => message.role === 'user')
  if (!images.length || first < 0) return messages
  return messages.map((message, index) => {
    if (index !== first) return message
    const blocks: ChatContentBlock[] = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : [...message.content]
    for (const image of images) blocks.push({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } })
    return { ...message, content: blocks }
  })
}

export function createModelAgentProvider({
  id,
  model,
  apiKey,
  fetchImpl,
  timeoutMs = 90_000,
  enableVision = false,
}: {
  id: string
  model: ModelSpec
  apiKey: string
  fetchImpl?: FetchImplementation
  timeoutMs?: number
  enableVision?: boolean
}): AgentProvider {
  const vision = enableVision && model.capabilities.imageInput
  return {
    id,
    model: model.id,
    capabilities: vision ? ['text', 'vision'] : ['text'],
    async *run(input: AgentInput): AsyncIterable<AgentEvent> {
      const parsed = readPayload(input.payload)
      if (parsed.ok === false) {
        yield { type: 'error', message: parsed.message }
        return
      }
      if (!apiKey.trim()) {
        yield { type: 'error', message: 'AI usluga trenutačno nije konfigurirana.' }
        return
      }
      if (parsed.images.length && !vision) {
        yield { type: 'error', message: 'AI provider nema aktiviranu podršku za obradu slika.' }
        return
      }
      const controller = new AbortController()
      let timedOut = false
      const onAbort = () => controller.abort()
      parsed.signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => { timedOut = true; controller.abort() }, Math.max(1, Math.floor(timeoutMs)))
      try {
        const stream = await openModelStream({
          model,
          apiKey,
          system: parsed.system,
          messages: withImages(parsed.messages, parsed.images),
          maxOutputTokens: parsed.maxTokens,
          effort: parsed.effort,
          signal: controller.signal,
          fetchImpl,
        })
        if (stream.ok === false) {
          const retryable = stream.status === null ? stream.code !== 'aborted' || timedOut : stream.status === 429 || stream.status >= 500
          yield {
            type: 'error',
            message: timedOut ? 'AI zahtjev traje predugo.' : stream.status === 429 ? 'AI usluga je trenutačno zauzeta. Pokušajte ponovno za trenutak.' : 'AI usluga trenutačno nije dostupna. Pokušajte ponovno kasnije.',
            ...(retryable ? { retryable: true } : {}),
          }
          return
        }
        let output = ''
        try {
          for await (const text of stream.text) {
            output += text
            yield { type: 'delta', value: text }
          }
        } catch (error) {
          yield {
            type: 'error',
            message: timedOut ? 'AI zahtjev traje predugo.' : error instanceof ModelStreamError ? error.message : 'AI usluga trenutačno nije dostupna. Pokušajte ponovno kasnije.',
            retryable: true,
          }
          return
        }
        const usage = stream.usage()
        yield {
          type: 'completed',
          value: {
            output,
            // Ne kao `error`: poziv je naplacen, pa se odgovor mora spremiti i namiriti prije odbijanja.
            ...(stream.truncated() ? { truncated: true } : {}),
            usage: {
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              ...(usage.cachedInputTokens ? { cachedInputTokens: usage.cachedInputTokens } : {}),
              ...(usage.cacheWriteInputTokens ? { cacheWriteInputTokens: usage.cacheWriteInputTokens } : {}),
            },
          },
        }
      } finally {
        clearTimeout(timer)
        parsed.signal?.removeEventListener('abort', onAbort)
      }
    },
  }
}
