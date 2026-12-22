// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RATE_RETRIES, RATE_WAIT_MS, streamChatBody } from './chat-stream'

const denied = (reason: string, status = 429) => () => new Response(JSON.stringify({ error: 'Previše zahtjeva, pričekaj minutu.', reason }), { status })
const written = () => new Response(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text: 'Tekst.' } })}\n\n`, { status: 200 })
const fetchMock = vi.fn()
const send = (signal?: AbortSignal) => streamChatBody({ body: { projectId: 'p' }, signal, onText: () => {} })

beforeEach(() => { vi.useFakeTimers(); fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('minutno ograničenje ne ruši pisanje', () => {
  it('čeka i ponavlja isti zahtjev kad je odbijen zbog brzine ili istodobnosti', async () => {
    fetchMock.mockImplementationOnce(denied('rate')).mockImplementationOnce(denied('concurrency')).mockImplementationOnce(written)
    const result = send()
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS * 2)
    await expect(result).resolves.toBe('Tekst.')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('negativna kontrola: dnevni strop, proračun i pad poslužitelja javljaju se odmah', async () => {
    for (const [reason, status] of [['daily_ceiling', 429], ['budget', 402], ['rate', 503]] as const) {
      fetchMock.mockReset().mockImplementation(denied(reason, status))
      await expect(send()).rejects.toMatchObject({ status, reason })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('odustaje nakon cijelog prozora i tada kaže razlog', async () => {
    fetchMock.mockImplementation(denied('rate'))
    const result = expect(send()).rejects.toMatchObject({ status: 429, reason: 'rate' })
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS * (RATE_RETRIES + 1))
    await result
    expect(fetchMock).toHaveBeenCalledTimes(RATE_RETRIES + 1)
  })

  it('Pauza ili Zaustavi prekida čekanje i ne šalje novi zahtjev', async () => {
    fetchMock.mockImplementation(denied('rate'))
    const controller = new AbortController()
    const result = expect(send(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(1_000)
    controller.abort()
    await result
    await vi.advanceTimersByTimeAsync(RATE_WAIT_MS * 2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
