import { afterEach, describe, expect, it, vi } from 'vitest'

import { encodeTextDeltaFrame, encodeTruncatedFrame } from '../server/ai/providers'
import { streamChatBody } from './chat-stream'

afterEach(() => vi.unstubAllGlobals())

describe('odrezan odgovor /api/chat', () => {
  it('pokazuje pristigli tekst, ali ga ne vraća kao dovršen', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(encodeTextDeltaFrame('Pola rečen') + encodeTruncatedFrame())))
    const onText = vi.fn()
    await expect(streamChatBody({ body: {}, onText })).rejects.toMatchObject({ name: 'ChatStreamError', reason: 'truncated' })
    expect(onText).toHaveBeenLastCalledWith('Pola rečen')
  })
})
