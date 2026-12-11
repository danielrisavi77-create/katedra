// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, createSection } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { useState } from 'react'
import { LiveWritingLauncher, LiveWritingLauncherView } from './live-writing-launcher'
import { useChatLiveWriting } from './use-chat-live-writing'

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
    // per chapter: one draft call, then one citation check call
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/chat')
    expect(JSON.parse(init.body)).toMatchObject({ projectId: 'p1', capability: 'generate_large_sections' })
    expect(JSON.parse(init.body).messages[0].content).toContain('AKTIVNA SEKCIJA: 1. Uvod')
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).messages[0].content).toContain('AKTIVNA SEKCIJA: 2. Teorija')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ capability: 'contextual_ai' })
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

  it('accepts a chapter once even when single and bulk accept are triggered before the save resolves', async () => {
    fetchMock.mockImplementation(async () => streamResponse(['Tekst.']))
    let release: (value: boolean) => void = () => {}
    const onAccept = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve }))
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati sve (2)' })).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(screen.getAllByRole('button', { name: 'Prihvati u rukopis' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'Prihvati u rukopis' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Prihvati sve (2)' }))
    expect(onAccept).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: 'Prihvati sve (2)' }) as HTMLButtonElement).disabled).toBe(true)
    release(true)
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Prihvati u rukopis' })).toHaveLength(1))
    expect(onAccept).toHaveBeenCalledTimes(1)
  }, 10000)

  it('finishes instead of pausing when the pause lands on the last chapter', async () => {
    const base = manuscript()
    const single = { ...base, sections: base.sections.slice(0, 1) }
    let finish: () => void = () => {}
    fetchMock.mockImplementationOnce(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(sse('Dio ')); finish = () => { controller.enqueue(sse('teksta.')); controller.close() } },
    }), { status: 200 }))
    fetchMock.mockImplementation(async () => streamResponse(['<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->']))
    render(<LiveWritingLauncher manuscript={single} passActive signedIn onOpenPass={() => {}} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    const pause = await screen.findByRole('button', { name: 'Pauziraj' }, { timeout: 5000 })
    fireEvent.click(pause)
    await waitFor(() => expect(typeof finish).toBe('function'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    finish()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati u rukopis' })).toBeTruthy(), { timeout: 5000 })
    expect(screen.queryByRole('button', { name: 'Nastavi pisanje' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Sve je'))
  }, 10000)

  it('keeps unaccepted proposals when the launcher view unmounts and returns', async () => {
    fetchMock.mockImplementation(async () => streamResponse(['Tekst.']))
    function Harness() {
      const [shown, setShown] = useState(true)
      const live = useChatLiveWriting({ manuscript: manuscript(), signedIn: true, onAccept: async () => true })
      return <>
        <button type="button" onClick={() => setShown((value) => !value)}>toggle</button>
        {shown && <LiveWritingLauncherView manuscript={manuscript()} live={live} passActive signedIn onOpenPass={() => {}} />}
      </>
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati sve (2)' })).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'Zatvori' }))
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }))
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Otvori radnu ploču' }))
    expect(screen.getByRole('button', { name: 'Prihvati sve (2)' })).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(4)
  }, 10000)

  it('lets partial text from a failed stream be accepted', async () => {
    fetchMock.mockImplementation(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(sse('Pola ')); setTimeout(() => controller.error(new Error('mreza')), 20) },
    }), { status: 200 }))
    const onAccept = vi.fn(async () => true)
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    const accept = await screen.findByRole('button', { name: 'Prihvati u rukopis' }, { timeout: 5000 })
    expect(screen.getAllByRole('button', { name: 'Pokušaj ponovno' }).length).toBeGreaterThan(0)
    fireEvent.click(accept)
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith([{ sectionId: expect.any(String), text: expect.stringContaining('Pola') }]))
  }, 10000)
})
