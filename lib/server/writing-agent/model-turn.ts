// Jedan potez modela s alatima (Anthropic). Tok čita postojeći adapter (providers.ts), a ovdje se blokovi odgovora slažu u cijelosti:
// povijest razgovora mora se vratiti nepromijenjena (razmišljanje, pozivi i rezultati pretrage), inače je provider odbija.
import { openModelStream, type ModelStreamRequest, type NormalizedUsage } from '../ai/providers'

export type Block = Record<string, unknown> & { type: string }
export interface TurnMessage { role: 'user' | 'assistant'; content: string | Block[] }
export type TurnStop = 'end_turn' | 'tool_use' | 'pause_turn' | 'max_tokens' | 'other'
export type TurnResult =
  | { ok: true; content: Block[]; stop: TurnStop; usage: NormalizedUsage; searches: number }
  /** `retry`: ista povijest smije se poslati ponovno. Potrošnja je najmanja poznata, i za prekinut tok. */
  | { ok: false; code: string; retry: boolean; usage: NormalizedUsage | null }
export type TurnRequest = Pick<ModelStreamRequest, 'model' | 'apiKey' | 'system' | 'maxOutputTokens' | 'tools' | 'effort' | 'signal' | 'fetchImpl'> & { messages: TurnMessage[] }

const STOPS: ReadonlySet<string> = new Set(['end_turn', 'tool_use', 'pause_turn', 'max_tokens'])
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** Slaže blokove iz događaja toka. Ulaz alata stiže u komadima JSON-a; neispravan ulaz ostaje označen da se alat ne pokrene. */
export function blockCollector() {
  const blocks: Block[] = []
  const inputs = new Map<number, string>()
  let stop = ''
  let searches = 0
  return {
    onEvent(event: Record<string, unknown>) {
      const index = Number(event.index)
      if (event.type === 'content_block_start') blocks[index] = { ...record(event.content_block) } as Block
      else if (event.type === 'content_block_delta' && blocks[index]) {
        const delta = record(event.delta)
        const block = blocks[index]
        const add = (key: string, value: unknown) => { block[key] = `${block[key] ?? ''}${value ?? ''}` }
        if (delta.type === 'text_delta') add('text', delta.text)
        else if (delta.type === 'thinking_delta') add('thinking', delta.thinking)
        else if (delta.type === 'signature_delta') add('signature', delta.signature)
        else if (delta.type === 'input_json_delta') inputs.set(index, `${inputs.get(index) ?? ''}${delta.partial_json ?? ''}`)
        else if (delta.type === 'citations_delta') block.citations = [...(Array.isArray(block.citations) ? block.citations : []), delta.citation]
      } else if (event.type === 'content_block_stop' && inputs.get(index)) {
        const raw = inputs.get(index) as string
        try { blocks[index].input = JSON.parse(raw) } catch { blocks[index].input = { INVALID_JSON: raw } }
      } else if (event.type === 'message_delta') {
        stop = String(record(event.delta).stop_reason ?? stop)
        searches = Math.max(searches, Number(record(record(event.usage).server_tool_use).web_search_requests) || 0)
      }
    },
    reason: () => stop,
    result: () => ({ content: blocks.filter(Boolean), stop: (STOPS.has(stop) ? stop : stop === 'model_context_window_exceeded' ? 'max_tokens' : 'other') as TurnStop, searches }),
  }
}

export async function runTurn(request: TurnRequest): Promise<TurnResult> {
  const collector = blockCollector()
  const stream = await openModelStream({ ...request, messages: request.messages as ModelStreamRequest['messages'], cacheSystemPrompt: true, cacheConversation: true, onEvent: collector.onEvent })
  if (stream.ok === false) return { ok: false, code: stream.code, retry: stream.code === 'network' || stream.code === 'aborted' || stream.status === 429 || (stream.status ?? 0) >= 500, usage: null }
  try {
    for await (const delta of stream.text) void delta
  } catch {
    // Odbijanje iz sigurnosnih razloga ponavljanjem se ne mijenja; prekinut tok se smije ponoviti.
    const refused = collector.reason() === 'refusal'
    return { ok: false, code: refused ? 'refused' : 'stream', retry: !refused, usage: stream.usage() }
  }
  return { ok: true, ...collector.result(), usage: stream.usage() }
}
