// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, createSection } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { useEffect, useState } from 'react'
import { LiveWritingLauncher, LiveWritingLauncherView } from './live-writing-launcher'
import { useChatLiveWriting } from './use-chat-live-writing'
import { APPROVABLE_PLAN, callsOf, json, routeFetch, sectionTitleOf, streamOf, TEST_SOURCE, useApprovedPlan } from './test-fetch'
import { skipStudioHold } from '../../../../test/short-pacing'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)

function streamResponse(parts: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(sse(part)); controller.close() } })
  return new Response(stream, { status: 200 })
}

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p1', title: 'Moj rad', workType: 's' })
  // Izvor sa sažetkom: tijelo rada bez ikakve građe staje prije pisanja (pokrivenost dokazima).
  return { ...base, sources: [TEST_SOURCE], sections: [createSection({ title: '1. Uvod', order: 0 }), createSection({ title: '2. Teorija', order: 1 })] }
}

const fetchMock = vi.fn()
beforeEach(() => { skipStudioHold(); vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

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
    routeFetch(fetchMock, { draft: () => streamOf('Prvi ', 'odlomak.') })
    const onAccept = vi.fn(async () => true)
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati sve (2)' })).toBeTruthy(), { timeout: 5000 })
    // plan first, then per chapter one draft and one citation check, then statement and final review
    expect(fetchMock.mock.calls.every((call) => call[0] === '/api/chat')).toBe(true)
    expect(callsOf(fetchMock, 'plan')).toHaveLength(1)
    expect(callsOf(fetchMock, 'check')).toHaveLength(2)
    const drafts = callsOf(fetchMock, 'draft')
    expect(drafts).toHaveLength(2)
    expect(drafts.map((draft) => draft.task.kind)).toEqual(['chapter_draft', 'chapter_draft'])
    expect(sectionTitleOf(drafts[0])).toBe('1. Uvod')
    expect(sectionTitleOf(drafts[1])).toBe('2. Teorija')
    expect(callsOf(fetchMock, 'check')[0].task.kind).toBe('citation_check')
    expect(callsOf(fetchMock, 'audit')).toHaveLength(1)
    expect(onAccept).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Prihvati u rukopis' })[0])
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1))
    expect(onAccept).toHaveBeenCalledWith([{ sectionId: expect.any(String), text: 'Prvi odlomak.' }])
  }, 10000)

  it('stops on a billing error, shows it in the studio and asks for the Pass', async () => {
    routeFetch(fetchMock, { plan: () => json(402, { reason: 'no-pass' }) })
    const onOpenPass = vi.fn()
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={onOpenPass} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Aktiviraj Pass za ovaj projekt.'), { timeout: 5000 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onOpenPass).toHaveBeenCalled()
  }, 10000)

  it('accepts a chapter once even when single and bulk accept are triggered before the save resolves', async () => {
    routeFetch(fetchMock)
    let release: (value: boolean) => void = () => {}
    const onAccept = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve }))
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 }))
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

  it('pauses after the last chapter while the statement and final review are still pending, and resumes to finish them', async () => {
    const base = manuscript()
    const single = { ...base, sections: base.sections.slice(0, 1) }
    let finish: () => void = () => {}
    routeFetch(fetchMock, { draft: () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(sse('Dio ')); finish = () => { controller.enqueue(sse('teksta.')); controller.close() } },
    }), { status: 200 }) })
    render(<LiveWritingLauncher manuscript={single} passActive signedIn onOpenPass={() => {}} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 }))
    await waitFor(() => expect(callsOf(fetchMock, 'draft')).toHaveLength(1), { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'Pauziraj' }))
    finish()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati u rukopis' })).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(await screen.findByRole('button', { name: 'Nastavi pisanje' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Sve je'), { timeout: 5000 })
    expect(callsOf(fetchMock, 'audit')).toHaveLength(1)
  }, 15000)

  it('keeps unaccepted proposals when the launcher view unmounts and returns', async () => {
    routeFetch(fetchMock)
    function Harness() {
      const [shown, setShown] = useState(true)
      const live = useApprovedPlan(useChatLiveWriting({ manuscript: manuscript(), signedIn: true, onAccept: async () => true }))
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
    expect(callsOf(fetchMock, 'draft')).toHaveLength(2)
  }, 10000)

  it('opens the studio when it mounts with an open request already raised, and reports it handled once', async () => {
    routeFetch(fetchMock)
    const handled = vi.fn()
    function Harness() {
      const live = useApprovedPlan(useChatLiveWriting({ manuscript: manuscript(), signedIn: true, onAccept: async () => true }))
      useEffect(() => { live.start() }, [])
      return <LiveWritingLauncherView manuscript={manuscript()} live={live} passActive signedIn onOpenPass={() => {}} openRequest={1} onOpenRequestHandled={handled} />
    }
    render(<Harness />)
    expect(await screen.findByRole('button', { name: 'Zatvori' })).toBeTruthy()
    expect(handled).toHaveBeenCalledTimes(1)
  })

  it('lets partial text from a failed stream be accepted', async () => {
    routeFetch(fetchMock, { draft: () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(sse('Pola ')); setTimeout(() => controller.error(new Error('mreza')), 20) },
    }), { status: 200 }) })
    const onAccept = vi.fn(async () => true)
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 }))
    const accept = await screen.findByRole('button', { name: 'Prihvati u rukopis' }, { timeout: 5000 })
    expect(screen.getAllByRole('button', { name: 'Pokušaj ponovno' }).length).toBeGreaterThan(0)
    fireEvent.click(accept)
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith([{ sectionId: expect.any(String), text: expect.stringContaining('Pola') }]))
  }, 10000)

  it('shows the plan for approval: gate reasons block the button until the plan passes, with the question bank beside it', async () => {
    const weak = '<!-- PLAN:JSON -->{"thesis":"TBD","question":"Pitanje?","chapters":[{"title":"Uvod","role":"uvod","pages":2,"content":"a"},{"title":"Teorija","role":"teorija","pages":4,"content":"b"},{"title":"Zaključak","role":"zakljucak","pages":2,"content":"c"}]}<!-- /PLAN:JSON -->'
    routeFetch(fetchMock, { plan: (index) => streamOf(index === 0 ? weak : APPROVABLE_PLAN) })
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    const approve = await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 })
    expect((approve as HTMLButtonElement).disabled).toBe(true)
    const reasons = screen.getByRole('list', { name: 'Razlozi provjere plana' }).textContent ?? ''
    expect(reasons).toContain('rezervirano mjesto')
    expect(reasons).toContain('plan nema potpoglavlja')
    expect(screen.getByText('Pitanja za provjeru plana prije odobrenja')).toBeTruthy()
    expect(screen.getByText(/Može li se s tvojom tezom NE složiti/)).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(callsOf(fetchMock, 'draft')).toHaveLength(0)
    // Student mijenja plan; novi plan prolazi provjeru i tek tada se može odobriti.
    fireEvent.click(screen.getByRole('button', { name: 'Promijeni plan' }))
    fireEvent.change(screen.getByLabelText('Što želiš promijeniti u planu?'), { target: { value: 'Dodaj tezu i potpoglavlja.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Primijeni i ponovno planiraj' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Odobri plan i počni pisati' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 5000 })
    expect(screen.queryByRole('list', { name: 'Razlozi provjere plana' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Odobri plan i počni pisati' }))
    await waitFor(() => expect(callsOf(fetchMock, 'draft').length).toBeGreaterThan(0), { timeout: 5000 })
    // Odobrenje je studentova odluka i ostaje zabilježeno u tijeku rada.
    expect(screen.getByText('Odobravam plan.')).toBeTruthy()
  }, 15000)

  it('shows the evidence estimate in the plan step when the named sources do not carry the scope', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(APPROVABLE_PLAN) })
    render(<LiveWritingLauncher manuscript={manuscript()} passActive signedIn onOpenPass={() => {}} onAccept={async () => true} />)
    fireEvent.click(screen.getByRole('button', { name: /Napiši rad uživo/ }))
    await screen.findByRole('button', { name: 'Odobri plan i počni pisati' }, { timeout: 5000 })
    const note = screen.getByTestId('procjena-gradje').textContent ?? ''
    expect(note).toMatch(/Izvori u planu nose oko \d+ od \d+ riječi opsega/)
    expect(note).toContain('[TREBA IZVOR]')
  }, 10000)
})
