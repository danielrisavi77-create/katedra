// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { manuscriptHash, writeSyncMeta } from '../../lib/manuscript/cloud-sync'
import { createEvidenceStore } from '../../lib/evidence/store'
import { createLiveSessionStore } from '../../lib/manuscript/live-session-store'
import { createLiveSession, liveReducer } from '../../lib/manuscript/live-writing'
import { claimProject } from '../../lib/manuscript/local-owner'
import { createManuscript, plainTextDocument } from '../../lib/manuscript/model'
import { saveWorkToAccount, type DeviceWork } from '../../lib/manuscript/device-work'
import { createManuscriptStore } from '../../lib/manuscript/storage'
import type { ManuscriptV1 } from '../../lib/manuscript/types'
import { SignOut } from './sign-out'

const signOut = vi.hoisted(() => vi.fn())
vi.mock('../../lib/supabase/client', () => ({ createClient: () => ({ auth: { signOut } }) }))

const work = (projectId: string, title: string) => {
  const manuscript = createManuscript({ projectId, title, workType: 'z' })
  return { ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument('Tri vlastite riječi.') }) }
}
const has = async (projectId: string) => { const store = createManuscriptStore(); try { return Boolean(await store.load(projectId)) } finally { store.close() } }
const storedHash = async (projectId: string) => { const store = createManuscriptStore(); try { return await manuscriptHash(await store.load(projectId) as ManuscriptV1) } finally { store.close() } }
const navigate = vi.fn()
const server = { put: vi.fn(), list: 200, saved: [] as Array<{ projectKey: string; hash: string }> }

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  navigate.mockReset(); server.put.mockReset(); server.list = 200; server.saved = []
  signOut.mockReset().mockResolvedValue({ error: null })
  server.put.mockResolvedValue({ status: 'saved', revision: 5, updatedAt: '2026-12-22T00:00:00Z' })
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return Response.json({ manuscripts: server.saved }, { status: server.list })
    const { manuscript } = JSON.parse(String(init.body))
    const result = await server.put(JSON.parse(String(init.body)))
    if (result.status === 'saved') server.saved = [{ projectKey: manuscript.projectId, hash: await manuscriptHash(manuscript) }]
    return Response.json(result)
  }))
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

  it('preuzima i starije verzije, a uklanjanje briše i one iz stare povijesti', async () => {
    const versions = (label: string) => JSON.stringify({ schemaVersion: 1, projectId: 'projekt-ane', versions: [{ id: label, createdAt: '2026-01-01T00:00:00.000Z', reason: 'manual', label, manuscript: work('projekt-ane', label) }] })
    const names: string[] = []
    const bodies: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { bodies.push(blob); return 'blob:x' }, revokeObjectURL: () => undefined }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    localStorage.setItem('katedra_manuscript_versions_v1:projekt-ane', versions('stara verzija'))
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Preuzmi kopiju' }))
    await waitFor(() => expect(names).toEqual(['katedra-backup-projekt-ane.json', 'katedra-verzije-projekt-ane.json']))
    const reader = new FileReader()
    const read = new Promise((resolve) => { reader.onload = () => resolve(reader.result) })
    reader.readAsText(bodies[1])
    expect(await read).toContain('stara verzija')
    // Druga kartica stare inačice dopiše još jednu verziju u staru povijest.
    localStorage.setItem('katedra_manuscript_versions_v1:projekt-ane', versions('dopisano'))
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    // Klik na preuzimanje nije dokaz da datoteka postoji: potvrda i dalje treba.
    expect(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' })).toHaveProperty('disabled', true)
    await userEvent.click(screen.getByRole('checkbox', { name: /provjeri jesu li preuzete datoteke/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    const store = createManuscriptStore()
    expect(await store.listSnapshots('projekt-ane')).toEqual([])
    store.close()
    expect(Object.keys(localStorage).filter((key) => key.includes('versions'))).toEqual([])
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

  it('pokvaren rad i prazan rad s kopijama vide se i traže potvrdu; prazan rad bez kopija ne', async () => {
    const store = createManuscriptStore()
    const empty = (projectId: string, title: string) => createManuscript({ projectId, title, workType: 'z' })
    await store.save(empty('projekt-kvar', 'Pokvaren rad'))
    await store.save(empty('projekt-prazan', 'Ispražnjen rad'))
    await store.snapshot(work('projekt-prazan', 'Ispražnjen rad'), 'Prije zamjene')
    await store.save(empty('projekt-nista', 'Bez ičega'))
    store.close()
    const db = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('katedra-manuscripts', 1); request.onsuccess = () => resolve(request.result) })
    await new Promise((resolve) => { const transaction = db.transaction('manuscripts', 'readwrite'); transaction.objectStore('manuscripts').put({ projectId: 'projekt-kvar', title: 'Pokvaren rad', sections: [null], ostatak: 'spašeno' }); transaction.oncomplete = resolve })
    db.close()
    for (const id of ['projekt-kvar', 'projekt-prazan', 'projekt-nista']) claimProject(localStorage, id, 'ana-0001')
    server.saved = [{ projectKey: 'projekt-ane', hash: await storedHash('projekt-ane') }]
    await openPanel()
    expect(screen.getByText('Pokvaren rad').parentElement?.textContent).toMatch(/ne može se otvoriti/)
    expect(screen.getByText('Ispražnjen rad').parentElement?.textContent).toMatch(/0 riječi · ima 1 sačuvanu kopiju/)
    expect(screen.queryByText('Bez ičega')).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    const sure = screen.getByRole('checkbox', { name: /Pokvaren rad.*Ispražnjen rad/ })
    // Negativna kontrola: rad koji račun ima ne traži potvrdu.
    expect(sure.closest('label')?.textContent).not.toMatch(/Anin rad/)
    expect(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' })).toHaveProperty('disabled', true)
  })

  it('rad bez riječi, ali s izvorima ili planom, vidi se i traži potvrdu', async () => {
    const store = createManuscriptStore()
    const base = (projectId: string, title: string) => createManuscript({ projectId, title, workType: 'z' })
    await store.save({ ...base('projekt-izvori', 'Rad s izvorima'), sources: [{ id: 's1', title: 'Izvor', verified: true }] })
    const planned = base('projekt-plan', 'Rad s planom')
    await store.save({ ...planned, sections: planned.sections.map((section, index) => index ? section : { ...section, title: 'Turizam nakon krize', targetWords: 900 }) })
    await store.save(base('projekt-prazno', 'Sasvim prazan'))
    store.close()
    const session = liveReducer(createLiveSession('chat'), { type: 'init', source: 'chat', tasks: [{ id: 't', kind: 'chapter', title: 'Uvod', status: 'pending', sectionId: 's' }] })
    const live = createManuscriptStore()
    await live.save(base('projekt-uzivo', 'Plan pisanja'))
    live.close()
    await createLiveSessionStore().save({ schemaVersion: 1, projectId: 'projekt-uzivo', savedAt: '', session })
    for (const id of ['projekt-izvori', 'projekt-plan', 'projekt-prazno', 'projekt-uzivo']) claimProject(localStorage, id, 'ana-0001')
    await openPanel()
    expect(screen.getByText('Rad s izvorima').parentElement?.textContent).toMatch(/0 riječi · 1 izvor · samo na ovom uređaju/)
    expect(screen.getByText('Rad s planom').parentElement?.textContent).toMatch(/ima plan/)
    expect(screen.getByText('Plan pisanja').parentElement?.textContent).toMatch(/ima plan/)
    expect(screen.queryByText('Sasvim prazan')).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    expect(screen.getByRole('checkbox', { name: /Rad s izvorima/ }).closest('label')?.textContent).toMatch(/Rad s planom.*Plan pisanja|Plan pisanja.*Rad s planom/)
  })

  it('ispražnjen rad pri odjavi ne zamjenjuje napisani tekst na računu', async () => {
    const written = work('projekt-ane', 'Rad')
    const emptied = { ...createManuscript({ projectId: 'projekt-ane', title: 'Rad', workType: 'z' }), sources: [{ id: 's1', title: 'Izvor', verified: true }] }
    const put = vi.fn(async () => ({ status: 'saved' as const, revision: 2, updatedAt: '' }))
    const client = (manuscript: ManuscriptV1) => ({ get: async () => ({ manuscript, revision: 1, hash: 'x', updatedAt: '' }), put }) as unknown as Parameters<typeof saveWorkToAccount>[3]
    const item = { projectId: 'projekt-ane', manuscript: emptied } as unknown as DeviceWork
    expect(await saveWorkToAccount(item, 'ana-0001', localStorage, client(written))).toBe('conflict')
    expect(put).not.toHaveBeenCalled()
    // Kad ni na računu nema teksta, spremanje radi.
    expect(await saveWorkToAccount(item, 'ana-0001', localStorage, client(emptied))).toBe('saved')
  })

  it('tekst dopisan u drugoj kartici nakon potvrde zaustavlja uklanjanje i odjavu', async () => {
    await openPanel()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /trajno briše/ }))
    const other = createManuscriptStore()
    const current = await other.load('projekt-ane')
    if (!current) throw new Error('nema rada')
    await other.save({ ...current, sections: current.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument('Sada ima pet pravih riječi.') }) })
    other.close()
    await userEvent.click(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Ništa nije uklonjeno i još si prijavljen/)
    expect(signOut).not.toHaveBeenCalled()
    expect(await has('projekt-ane')).toBe(true)
    expect(screen.getByText('Anin rad').parentElement?.textContent).toMatch(/5 riječi/)
    // Negativna kontrola: nova potvrda za ono što se sada vidi prolazi.
    await userEvent.click(screen.getByRole('checkbox', { name: /trajno briše/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ukloni radove i odjavi se' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(await has('projekt-ane')).toBe(false)
  })

  it('"spremljeno na računu" kaže poslužitelj, ne lokalni zapis', async () => {
    const hash = await storedHash('projekt-ane')
    writeSyncMeta(localStorage, 'ana-0001.projekt-ane', { revision: 3, hash, syncedAt: '' })
    await openPanel()
    // Kopija je u međuvremenu obrisana s računa.
    expect(screen.getByText(/samo na ovom uređaju/)).toBeTruthy()
    cleanup()
    server.list = 500
    await openPanel()
    expect(screen.getByText(/stanje na računu nije provjereno/)).toBeTruthy()
    await userEvent.click(screen.getByRole('radio', { name: /Ukloni ih/ }))
    expect(screen.getByRole('checkbox', { name: /trajno briše/ })).toBeTruthy()
    cleanup()
    server.list = 200
    server.saved = [{ projectKey: 'projekt-ane', hash }]
    await openPanel()
    expect(screen.getByText(/spremljeno na računu/)).toBeTruthy()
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
