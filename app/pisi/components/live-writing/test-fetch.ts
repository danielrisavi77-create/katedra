import type { Mock } from 'vitest'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)

export const streamOf = (...parts: string[]) => new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(sse(part)); controller.close() } }), { status: 200 })
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

export type CallKind = 'plan' | 'statement' | 'audit' | 'check' | 'draft'

/** Tijelo zahtjeva za /api/chat: zadatak i podaci rada, bez prompta. */
export type TaskBody = {
  projectId: string
  task: { kind: string; sectionId?: string; instruction?: string; selection?: string }
  context: {
    manuscript: { sections: Array<{ id: string; title: string; text: string }> }
    plan?: { thesis?: string; chapters?: Array<{ content?: string }> } | null
    proposed?: Record<string, string>
    previousChapter?: { title: string; text: string } | null
    chapterText?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}
type Handler = (index: number, body: TaskBody) => Response | Promise<Response>

export function kindOfTask(kind: string): CallKind {
  if (kind === 'plan' || kind === 'plan_revision') return 'plan'
  if (kind === 'final_review') return 'audit'
  if (kind === 'ai_statement') return 'statement'
  if (kind === 'citation_check') return 'check'
  return 'draft'
}

export const EMPTY_CHECK = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
export const EMPTY_AUDIT = '<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->'

/** Section title a task targets, from its own manuscript snapshot. */
export const sectionTitleOf = (body: TaskBody) => body.context.manuscript.sections.find((section) => section.id === body.task.sectionId)?.title

/** Routes /api/chat mock calls by task kind. Defaults: unreadable plan (canonical fallback), short statement, empty check and audit. */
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
    const body = JSON.parse(String(init.body)) as TaskBody
    const kind = kindOfTask(body.task.kind)
    return (handlers[kind] ?? defaults[kind])(counts[kind]++, body)
  })
  return counts
}

export const callsOf = (mock: Mock, kind: CallKind) => mock.mock.calls
  .map((call) => JSON.parse(String((call[1] as RequestInit).body)) as TaskBody)
  .filter((body) => kindOfTask(body.task.kind) === kind)
