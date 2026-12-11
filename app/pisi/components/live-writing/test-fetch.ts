import type { Mock } from 'vitest'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)

export const streamOf = (...parts: string[]) => new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(sse(part)); controller.close() } }), { status: 200 })
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

export type CallKind = 'plan' | 'statement' | 'audit' | 'check' | 'draft'
type Handler = (index: number, content: string) => Response | Promise<Response>

export function kindOfContent(content: string): CallKind {
  if (content.startsWith('PLAN RADA')) return 'plan'
  if (content.startsWith('ZAVRŠNI PREGLED')) return 'audit'
  if (content.includes('PRIJEDLOG izjave o korištenju AI')) return 'statement'
  if (content.includes('<!-- CITATI:JSON -->')) return 'check'
  return 'draft'
}

export const EMPTY_CHECK = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
export const EMPTY_AUDIT = '<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->'

/** Routes /api/chat mock calls by prompt kind. Defaults: unreadable plan (canonical fallback), short statement, empty check and audit. */
export function routeFetch(mock: Mock, handlers: Partial<Record<CallKind, Handler>> = {}) {
  const counts: Record<CallKind, number> = { plan: 0, statement: 0, audit: 0, check: 0, draft: 0 }
  const defaults: Record<CallKind, Handler> = {
    plan: () => streamOf('nije plan'),
    statement: () => streamOf('Izjava.'),
    audit: () => streamOf(EMPTY_AUDIT),
    check: () => streamOf(EMPTY_CHECK),
    draft: () => streamOf('Tekst.'),
  }
  mock.mockImplementation(async (_url: string, init: RequestInit) => {
    const content = JSON.parse(String(init.body)).messages[0].content as string
    const kind = kindOfContent(content)
    return (handlers[kind] ?? defaults[kind])(counts[kind]++, content)
  })
  return counts
}

export const callsOf = (mock: Mock, kind: CallKind) => mock.mock.calls
  .map((call) => ({ init: call[1] as RequestInit, body: JSON.parse(String((call[1] as RequestInit).body)) as { capability: string; messages: Array<{ content: string }> } }))
  .filter(({ body }) => kindOfContent(body.messages[0].content) === kind)
  .map(({ body }) => body)
