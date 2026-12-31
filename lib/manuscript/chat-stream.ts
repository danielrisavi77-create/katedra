import { createTextDeltaParser, TRUNCATED_ANSWER_MESSAGE } from './client-sse'

export class ChatStreamError extends Error {
  readonly status: number
  /** Razlog odbijanja iz tijela odgovora (npr. 'budget' kad je proracun Passa iskoristen). */
  readonly reason: string | null
  constructor(message: string, status: number, reason: string | null = null) {
    super(message)
    this.name = 'ChatStreamError'
    this.status = status
    this.reason = reason
  }
}

export const OFFLINE_MESSAGE = 'Nema veze s Katedrom. Provjeri internet pa pokušaj ponovno. Tekst rada je spremljen na ovom uređaju.'

/** Prekid mreže preglednik javlja kao TypeError s engleskim tekstom ("Failed to fetch", "Load failed", "network error"). */
export function networkFailure(error: unknown): unknown {
  return error instanceof TypeError ? new ChatStreamError(OFFLINE_MESSAGE, 0, 'offline') : error
}

/** Croatian, user-facing explanation and machine reason of a failed `/api/chat` response (billing, auth, limits). */
export async function chatResponseFailure(response: Response): Promise<{ message: string; reason: string | null }> {
  const requestId = response.headers.get('x-request-id')
  const withReference = (message: string) => requestId ? `${message} Referenca: ${requestId}` : message
  try {
    const body = await response.json()
    const reason = typeof body?.reason === 'string' ? body.reason : null
    const fail = (message: string) => ({ message: withReference(message), reason })
    if (response.status === 401) return fail('Prijavi se za korištenje Katedrina urednika.')
    // Proracun Passa je iskoristen: nije "aktiviraj Pass" ni "pricekaj minutu".
    if (reason === 'budget') return fail(body.error || 'Iskorišten je proračun ovog paketa za AI pisanje.')
    if (response.status === 402) return fail(reason === 'cap-reached' ? 'Dosegnut je sigurnosni limit projekta. Javi se podršci.' : 'Aktiviraj Pass za ovaj projekt.')
    if (response.status === 403) return fail(body.error || 'AI politika ustanove dopušta samo vođenje pitanjima.')
    if (response.status === 429) return fail(body.error || 'Pričekaj završetak prethodnog odgovora.')
    return fail(body.error || 'Katedra trenutačno nije dostupna.')
  } catch { return { message: withReference('Katedra trenutačno nije dostupna.'), reason: null } }
}

/** Croatian, user-facing explanation of a failed `/api/chat` response (billing, auth, limits). */
export async function chatResponseMessage(response: Response): Promise<string> {
  return (await chatResponseFailure(response)).message
}

/** Preostali proracun iz zaglavlja uspjesnog `/api/chat` odgovora (Lekta 0219, ugovor v3); inace null. */
export function readBudgetHeaders(response: Pick<Response, 'headers'>): { scope: 'pass' | 'daily'; total: number; remaining: number } | null {
  const scope = response.headers.get('x-katedra-budget-scope')
  const total = Number(response.headers.get('x-katedra-budget-total'))
  const remaining = Number(response.headers.get('x-katedra-budget-remaining'))
  if (scope !== 'pass' && scope !== 'daily') return null
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(remaining) || remaining < 0) return null
  return { scope, total, remaining: Math.min(remaining, total) }
}

/** Vrsta istraživanja kojom je server izgradio plan, s obrazloženjem; null kad zaglavlja nema ili su nevaljana. */
/** Najmanji broj izvora rada uz odgovor plana; null kad ga server nije poslao. */
export function readMinSourcesHeader(response: Pick<Response, 'headers'>): number | null {
  const value = Number(response.headers.get('x-katedra-min-sources'))
  return Number.isInteger(value) && value > 0 ? value : null
}

export function readResearchHeaders(response: Pick<Response, 'headers'>): { kind: 'empirijski' | 'teorijski'; basis: string } | null {
  const kind = response.headers.get('x-katedra-research-kind')
  if (kind !== 'empirijski' && kind !== 'teorijski') return null
  const raw = response.headers.get('x-katedra-research-basis') ?? ''
  let basis = ''
  try { basis = decodeURIComponent(raw) } catch { basis = '' }
  return { kind, basis }
}

/** Prozor ograničenja brzine rute je 60 s, pa 5 x 15 s pokriva cijeli prozor (isto čekanje kao dohvat punog teksta). */
export const RATE_WAIT_MS = 15_000
export const RATE_RETRIES = 5
/** Odbijeno prije rezervacije i naplate: isti zahtjev smije ponovno. Dnevni strop i proračun ne prolaze čekanjem. */
const WAITABLE_REASONS: ReadonlySet<string> = new Set(['rate', 'concurrency'])

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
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
  onEvent?: (event: unknown) => void
}): Promise<string> {
  let stream: ReadableStream<Uint8Array> | null = null
  for (let attempt = 0; !stream; attempt += 1) {
    const response = await (async () => fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: input.signal,
      body: JSON.stringify(input.body),
    }))().catch((error: unknown) => { throw networkFailure(error) })
    // Pisanje cijelog rada šalje mnogo kratkih poziva zaredom: minutno ograničenje je zastoj, ne kvar rada.
    // Tijelo se čita iz kopije jer ga i onResponse smije pročitati.
    if (response.status === 429 && attempt < RATE_RETRIES && WAITABLE_REASONS.has((await chatResponseFailure(response.clone())).reason ?? '')) {
      await wait(RATE_WAIT_MS, input.signal)
      continue
    }
    input.onResponse?.(response)
    if (!response.ok || !response.body) {
      const failure = await chatResponseFailure(response)
      throw new ChatStreamError(failure.message, response.status, failure.reason)
    }
    stream = response.body
  }
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const parser = createTextDeltaParser(input.onEvent)
  let full = ''
  while (true) {
    const { done, value } = await reader.read().catch((error: unknown) => { throw networkFailure(error) })
    if (done) break
    const delta = parser.push(decoder.decode(value, { stream: true }))
    if (delta) { full += delta; input.onText(full) }
  }
  full += parser.push(decoder.decode()) + parser.flush()
  input.onText(full)
  // Tekst je vec prikazan kroz onText; greska sprjecava da ga pozivatelj prihvati kao cijeli.
  if (parser.truncated()) throw new ChatStreamError(TRUNCATED_ANSWER_MESSAGE, 200, 'truncated')
  return full
}
