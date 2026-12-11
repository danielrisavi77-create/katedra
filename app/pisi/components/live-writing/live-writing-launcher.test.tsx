// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, createSection } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { LiveWritingLauncher } from './live-writing-launcher'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)

function streamResponse(parts: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(sse(part)); controller.close() } })
  return new Response(stream, { status: 200 })
}

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p1', title: 'Moj rad', workType: 's' })
  return { ...base, sections: [createSection({ title: '1. Uvod', order: 0 }), createSection({ title: '2. Teorija', order: 1 })] }
}

const fetchMock = vi.fn()
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('LiveWritingLauncher', () => {
  it('offers the Pass instead of writing when there is no active Pass', () => {
    const onOpenPass = vi.fn()
    render(<LiveWritingLauncher manuscript={manuscript()} passActive={false} signedIn onOpenPass={onOpenPass} onAccept={async () => true} />)
    expect(screen.queryByRole('button', { name: /Napiši rad uživo/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pogledaj Pass' }))
    expect(onOpenPass).toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('writes every section through /api/chat in order and enters the manuscript only after acceptance', async () => {
    fetchMock.mockImplementation(async () => streamResponse(['Prvi ', 'odlomak.']))
    const onAccept = vi.fn(async () => true)
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati sve (2)' })).toBeTruthy(), { timeout: 5000 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/chat')
    expect(JSON.parse(init.body)).toMatchObject({ projectId: 'p1', capability: 'generate_large_sections' })
    expect(JSON.parse(init.body).messages[0].content).toContain('AKTIVNA SEKCIJA: 1. Uvod')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages[0].content).toContain('AKTIVNA SEKCIJA: 2. Teorija')
    expect(onAccept).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Prihvati u rukopis' })[0])
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1))
    expect(onAccept).toHaveBeenCalledWith([{ sectionId: expect.any(String), text: 'Prvi odlomak.' }])
  }, 10000)

  it('stops on a billing error, shows it in the studio and asks for the Pass', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ reason: 'no-pass' }), { status: 402 }))
    const onOpenPass = vi.fn()
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={onOpenPass} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Aktiviraj Pass za ovaj projekt.'), { timeout: 5000 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onOpenPass).toHaveBeenCalled()
  }, 10000)
})
