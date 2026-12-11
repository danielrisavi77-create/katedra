import { createTextDeltaParser } from './client-sse'

export class ChatStreamError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ChatStreamError'
    this.status = status
  }
}

/** Croatian, user-facing explanation of a failed `/api/chat` response (billing, auth, limits). */
export async function chatResponseMessage(response: Response): Promise<string> {
  const requestId = response.headers.get('x-request-id')
  const withReference = (message: string) => requestId ? `${message} Referenca: ${requestId}` : message
  try {
    const body = await response.json()
    if (response.status === 401) return withReference('Prijavi se za korištenje Katedrina urednika.')
    if (response.status === 402) return withReference(body.reason === 'cap-reached' ? 'Dosegnut je sigurnosni limit projekta. Javi se podršci.' : 'Aktiviraj Pass za ovaj projekt.')
    if (response.status === 403) return withReference(body.error || 'AI politika ustanove dopušta samo vođenje pitanjima.')
    if (response.status === 429) return withReference(body.error || 'Pričekaj završetak prethodnog odgovora.')
    return withReference(body.error || 'Katedra trenutačno nije dostupna.')
  } catch { return withReference('Katedra trenutačno nije dostupna.') }
}

/**
 * One streamed `/api/chat` request with a prepared JSON body (the same route, auth and billing gates as the
 * writing composer). Calls `onText` with the full text so far after every chunk and resolves with the final text.
 * Callers send a writing task (lib/manuscript/ai-task-client.ts), never a prompt.
 */
export async function streamChatBody(input: {
  body: unknown
  signal?: AbortSignal
  onResponse?: (response: Response) => void
  onText: (fullText: string) => void
}): Promise<string> {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: input.signal,
    body: JSON.stringify(input.body),
  })
  input.onResponse?.(response)
  if (!response.ok || !response.body) throw new ChatStreamError(await chatResponseMessage(response), response.status)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createTextDeltaParser()
  let full = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const delta = parser.push(decoder.decode(value, { stream: true }))
    if (delta) { full += delta; input.onText(full) }
  }
  full += parser.push(decoder.decode()) + parser.flush()
  input.onText(full)
  return full
}
