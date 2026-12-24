// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscriptStore } from '../../lib/manuscript/storage'
import { migrateLegacyProject } from '../../lib/manuscript/migration'
import { listShared, putShared } from '../../lib/share/store'
import { SharedSourceInbox } from '../pisi/components/shared-source-inbox'
import ShareClient from './share-client'

const auth = vi.hoisted(() => ({ user: null as null | { id: string } }))
vi.mock('../../lib/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }))

const file = { id: 'f', createdAt: Date.now(), kind: 'file' as const, name: 'clanak.pdf', type: 'application/pdf', size: 9, bytes: new TextEncoder().encode('%PDF-1.7 ').buffer as ArrayBuffer }
const link = { id: 'l', createdAt: Date.now(), kind: 'link' as const, url: 'https://hrcak.srce.hr/1', title: 'Članak' }

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  auth.user = null
  localStorage.clear()
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'p1' }))
  const store = createManuscriptStore()
  await store.save({ ...migrateLegacyProject({ manifest: { projectId: 'p1', workType: 'z' } }), title: 'Moj rad' })
  store.close()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('/podijeli', () => {
  it('neprijavljenom datoteku zadržava i objašnjava', async () => {
    await putShared(file)
    render(<ShareClient />)
    expect(await screen.findByText(/Ostaje na uređaju/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Prijava' }).getAttribute('href')).toBe('/prijava?redirect=/podijeli')
    expect(screen.getByRole('button', { name: 'Dodaj u građu' })).toHaveProperty('disabled', true)
    expect(await listShared()).toHaveLength(1)
  })

  it('šalje tek nakon privole, a odbijenu datoteku ne gubi', async () => {
    auth.user = { id: 'u' }
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: 'Upload materijala zahtijeva aktivan Pass za ovaj projekt.' }, { status: 402 })).mockResolvedValueOnce(Response.json({}))
    vi.stubGlobal('fetch', fetch)
    await putShared(file)
    render(<ShareClient />)
    const add = await screen.findByRole('button', { name: 'Dodaj u građu' })
    expect(add).toHaveProperty('disabled', true)
    expect(fetch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(add)
    expect((await screen.findByRole('alert')).textContent).toMatch(/Pass.*ostaje na ovom uređaju/)
    expect(await listShared('u')).toHaveLength(1)
    await userEvent.click(add)
    await screen.findByText(/Dodano u građu rada/)
    const [url, init] = fetch.mock.calls[1]
    expect(url).toBe('/api/materials')
    expect(init.headers['x-katedra-material-consent']).toBeTruthy()
    expect([init.body.get('projectId'), init.body.get('kind'), init.body.get('file').name]).toEqual(['p1', 'source', 'clanak.pdf'])
    expect(await listShared('u')).toEqual([])
  })

  it('poveznicu dodaje u rad tek nakon potvrde', async () => {
    await putShared(link)
    const onAddSource = vi.fn()
    const early = render(<SharedSourceInbox projectId="p1" onAddSource={onAddSource} />)
    const navigate = vi.fn()
    render(<ShareClient navigate={navigate} />)
    const add = await screen.findByRole('button', { name: 'Dodaj u literaturu' })
    expect(onAddSource).not.toHaveBeenCalled()
    await userEvent.click(add)
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/pisi?projectId=p1'))
    early.unmount()
    render(<SharedSourceInbox projectId="p1" onAddSource={onAddSource} />)
    await screen.findByText(/dodana u literaturu/)
    expect(onAddSource).toHaveBeenCalledExactlyOnceWith({ id: 'source-l', title: 'Članak', urlOrDoi: link.url, origin: 'student', verified: false })
  })

  it('drugi račun i gost ne vide rad ni podijeljenu datoteku prethodnog korisnika', async () => {
    localStorage.setItem('katedra_local_owner_v1', JSON.stringify({ p1: 'ana' }))
    auth.user = { id: 'ana' }
    await putShared(file)
    render(<ShareClient />)
    expect(await screen.findByRole('option', { name: 'Moj rad' })).toBeTruthy()
    for (const next of [{ id: 'iva' }, null]) {
      cleanup()
      auth.user = next
      render(<ShareClient />)
      expect(await screen.findByRole('heading', { name: /Zalijepi poveznicu/ })).toBeTruthy()
      await waitFor(() => expect(screen.queryByText('Učitavam…')).toBeNull())
      expect(screen.queryByText('clanak.pdf')).toBeNull()
      expect(screen.queryByText('Moj rad')).toBeNull()
    }
  })
})
