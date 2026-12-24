// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createEvidenceStore } from '../../lib/evidence/store'
import { createLiveSessionStore } from '../../lib/manuscript/live-session-store'
import { createLiveSession, liveReducer } from '../../lib/manuscript/live-writing'
import { claimProject } from '../../lib/manuscript/local-owner'
import { createManuscript, plainTextDocument } from '../../lib/manuscript/model'
import { createManuscriptStore } from '../../lib/manuscript/storage'
import { SignOut } from './sign-out'

const signOut = vi.hoisted(() => vi.fn())
vi.mock('../../lib/supabase/client', () => ({ createClient: () => ({ auth: { signOut } }) }))

const work = (projectId: string, title: string) => {
  const manuscript = createManuscript({ projectId, title, workType: 'z' })
  return { ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument('Tri vlastite riječi.') }) }
}
const has = async (projectId: string) => { const store = createManuscriptStore(); try { return Boolean(await store.load(projectId)) } finally { store.close() } }
const navigate = vi.fn()
const server = { put: vi.fn(), list: 200 }

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  navigate.mockReset(); server.put.mockReset(); server.list = 200
  signOut.mockReset().mockResolvedValue({ error: null })
  server.put.mockResolvedValue({ status: 'saved', revision: 5, updatedAt: '2026-12-22T00:00:00Z' })
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PUT' ? Response.json(await server.put(JSON.parse(String(init.body)))) : Response.json({ manuscripts: [] }, { status: server.list })))
  const store = createManuscriptStore()
  await store.save(work('projekt-ane', 'Anin rad'))
  await store.save(work('projekt-ive', 'Ivin rad'))
  store.close()
  claimProject(localStorage, 'projekt-ane', 'ana-0001')
  claimProject(localStorage, 'projekt-ive', 'iva-0001')
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'projekt-ane', topic: 'Anin rad' }))
})
afterEach(() => { cleanup(); document.cookie = 'sb-ref-auth-token=; max-age=0'; vi.unstubAllGlobals() })

const openPanel = async () => {
  render(<SignOut userId="ana-0001" navigate={navigate} otherTabsMs={0} />)
  await userEvent.click(screen.getByRole('button', { name: 'Odjavi se' }))
  await screen.findByText('Anin rad')
}

describe('odjava', () => {
  it('kaže što ostaje na uređaju, ne pokazuje tuđi rad i zadano ništa ne briše', async () => {
    await openPanel()
    expect(screen.getByText(/samo na ovom uređaju/)).toBeTruthy()
    expect(screen.queryByText('Ivin rad')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Odjavi se' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/prijava?odjava=1'))
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(localStorage.getItem('rp_manifest')).toBeNull()
    expect(await has('projekt-ane')).toBe(true)
  })

  it('neuspjela odjava se ne prikazuje kao uspjela i ne dira radove', async () => {
    signOut.mockResolvedValue({ error: new Error('Failed to fetch') })
    document.cookie = `sb-ref-auth-token=base64-${btoa(JSON.stringify({ user: { id: 'ana-0001' } }))}`
    await openPanel()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /trajno briše/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/i dalje prijavljen/)
    expect(navigate).not.toHaveBeenCalled()
    expect(await has('projekt-ane')).toBe(true)
    expect(localStorage.getItem('rp_manifest')).not.toBeNull()
  })

  it('bez mreže je prijava na uređaju ipak uklonjena: rad se sklanja, bez tvrdnje da je student još prijavljen', async () => {
    signOut.mockResolvedValue({ error: new Error('Failed to fetch') })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Odjavi se' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/prijava?odjava=1'))
    expect(localStorage.getItem('rp_manifest')).toBeNull()
    expect(await has('projekt-ane')).toBe(true)
  })

  it('uklanjanje nespremljenog rada traži potvrdu, pa briše sve baze tog rada i samo njega', async () => {
    const live = createLiveSessionStore()
    await live.save({ schemaVersion: 1, projectId: 'projekt-ane', savedAt: '', session: createLiveSession('chat') })
    const evidence = createEvidenceStore()
    await evidence.put('projekt-ane', { sourceId: 's', fileName: 'a.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 1, ingestedAt: '', passages: [] })
    localStorage.setItem('katedra_mentor_tasks:projekt-ane', '[]')
    await openPanel()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    const go = screen.getByRole('button', { name: 'Ukloni radove i odjavi se' })
    expect(go).toHaveProperty('disabled', true)
    await userEvent.click(screen.getByRole('checkbox', { name: /trajno briše.*Anin rad/ }))
    await userEvent.click(go)
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect([await has('projekt-ane'), await has('projekt-ive')]).toEqual([false, true])
    expect(await live.load('projekt-ane')).toBeNull()
    expect(await evidence.list('projekt-ane')).toEqual([])
    expect(localStorage.getItem('katedra_mentor_tasks:projekt-ane')).toBeNull()
  })

  it('spremljeno na račun smije se ukloniti bez dodatne potvrde, ali poglavlje koje čeka odluku ne', async () => {
    await openPanel()
    await userEvent.click(await screen.findByRole('checkbox', { name: /Slažem se/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Spremi na račun' }))
    expect(await screen.findByText(/spremljeno na računu/)).toBeTruthy()
    expect(server.put.mock.calls[0][0]).toMatchObject({ baseRevision: 0, manuscript: { projectId: 'projekt-ane' } })
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    expect(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' })).toHaveProperty('disabled', false)
    cleanup()

    let session = liveReducer(createLiveSession('chat'), { type: 'init', source: 'chat', tasks: [{ id: 't', kind: 'chapter', title: 'Uvod', status: 'pending', sectionId: 's' }] })
    session = liveReducer(session, { type: 'start_task', taskId: 't' })
    session = liveReducer(session, { type: 'set_text', taskId: 't', text: 'Plaćeni tekst.' })
    session = liveReducer(session, { type: 'finish_chapter', taskId: 't' })
    await createLiveSessionStore().save({ schemaVersion: 1, projectId: 'projekt-ane', savedAt: '', session })
    await openPanel()
    expect(screen.getByText(/1 napisano poglavlje čeka tvoju odluku/)).toBeTruthy()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    expect(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' })).toHaveProperty('disabled', true)
  })

  it('verziju s drugog uređaja ne prepisuje, i rad ostaje označen kao nespremljen', async () => {
    server.put.mockResolvedValue({ status: 'conflict', revision: 9, updatedAt: '' })
    await openPanel()
    await userEvent.click(await screen.findByRole('checkbox', { name: /Slažem se/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Spremi na račun' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Anin rad: na računu je druga verzija/)
    expect(screen.getByText(/samo na ovom uređaju/)).toBeTruthy()
  })
})
