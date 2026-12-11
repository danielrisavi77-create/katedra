// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, createSection } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { useChatLiveWriting } from './use-chat-live-writing'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)
const stream = (text: string) => new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(sse(text)); controller.close() } }), { status: 200 })

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p1', title: 'Moj rad', workType: 's' })
  return { ...base, sections: [createSection({ title: '1. Uvod', order: 0 })], sources: [{ id: 's', title: 'Politika', authors: 'Horvat, Ana', year: '2020', verified: true }] }
}

const DRAFT = 'Udio je 40 % [TREBA IZVOR]. Tvrdnja (Dahl, 1961: 5).'
const checkBlock = (body: string) => `<!-- CITATI:JSON -->${body}<!-- /CITATI:JSON -->`

const fixed = manuscript()
const fetchMock = vi.fn()
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const bodyOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body)

describe('useChatLiveWriting citation check', () => {
  it('runs the check after the draft: local findings first, then the merged AI result', async () => {
    fetchMock.mockImplementationOnce(async () => stream(DRAFT))
    fetchMock.mockImplementationOnce(async () => stream(checkBlock('{"findings":[{"quote":"Tvrdnja (Dahl, 1961: 5).","problem":"izvor_ne_podupire","note":"Izvor ne govori o tome.","severity":"kriticno"}]}')))
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 5000 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodyOf(0).capability).toBe('generate_large_sections')
    expect(bodyOf(1).capability).toBe('contextual_ai')
    expect(bodyOf(1).messages[0].content).toContain('<!-- CITATI:JSON -->')
    const chapter = Object.values(result.current.session.chapters)[0]
    expect(chapter.citations?.status).toBe('done')
    // markers, an unlisted author and a number without a source from the local scan, merged with the AI finding
    expect(chapter.citations?.findings.map((finding) => finding.problem)).toContain('oznaka')
    expect(chapter.citations?.findings.find((finding) => finding.quote.includes('Dahl'))?.origin).toBe('both')
    expect(chapter.decision).toBe('pending')
  }, 10000)

  it('falls back to the local scan and says the AI check failed when the reply is garbage', async () => {
    fetchMock.mockImplementationOnce(async () => stream(DRAFT))
    fetchMock.mockImplementationOnce(async () => stream('nesto sasvim drugo'))
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 5000 })
    const citations = Object.values(result.current.session.chapters)[0].citations
    expect(citations).toMatchObject({ status: 'failed', aiFailed: true })
    expect(citations?.findings.length).toBeGreaterThan(0)
  }, 10000)

  it('asks for the Pass and stops when the check hits a billing error, keeping the draft decidable', async () => {
    fetchMock.mockImplementationOnce(async () => stream(DRAFT))
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ reason: 'no-pass' }), { status: 402 }))
    const onNeedPass = vi.fn()
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onNeedPass }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('failed'), { timeout: 5000 })
    expect(onNeedPass).toHaveBeenCalled()
    expect(result.current.session.error?.kind).toBe('billing')
    const chapter = Object.values(result.current.session.chapters)[0]
    expect(chapter.text).toBe(DRAFT)
    expect(chapter.interrupted).toBe(false)
  }, 10000)

  it('aborts a running check on stop', async () => {
    fetchMock.mockImplementationOnce(async () => stream(DRAFT))
    let signal: AbortSignal | undefined
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => { signal = init.signal as AbortSignal; return new Promise<Response>(() => {}) })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(Object.values(result.current.session.chapters)[0].citations?.status).toBe('running'), { timeout: 5000 })
    expect(Object.values(result.current.session.tasks).find((task) => task.kind === 'chapter')?.activity).toBe('Provjeravam citate…')
    act(() => result.current.stop())
    expect(signal?.aborted).toBe(true)
    expect(Object.values(result.current.session.chapters)[0].citations?.status).toBe('failed')
  }, 10000)
})
