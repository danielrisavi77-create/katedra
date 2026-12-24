// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { manuscriptHash, writeSyncConsent, writeSyncMeta } from '../../../lib/manuscript/cloud-sync'
import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { createManuscriptStore } from '../../../lib/manuscript/storage'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { ThemeProvider } from '../../theme-provider'
import WorkspaceClient from './workspace-client'

type Auth = { user: { id: string; is_anonymous: boolean } | null; loading: boolean }
const auth = vi.hoisted(() => ({ value: { user: null, loading: true } as unknown, listeners: new Set<(next: never) => void>() }))
vi.mock('../../../lib/hooks/useAuth', async () => {
  const { useEffect, useState } = await import('react')
  return { useAuth: () => {
    const [value, setValue] = useState(auth.value)
    useEffect(() => { auth.listeners.add(setValue as never); return () => { auth.listeners.delete(setValue as never) } }, [])
    return value
  } }
})

const P = 'projekt-0001'
const U = '11111111-1111-4111-8111-111111111111'
const has = (manuscript: ManuscriptV1 | null | undefined) => Boolean(manuscript && JSON.stringify(manuscript.sections).includes('PRAVI TEKST'))
const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  auth.value = { user: null, loading: true }
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

/** Otvara postojeći rad dok baza i prijava kasne zadano vrijeme; vraća što je student vidio i što je ostalo spremljeno. */
async function openLate({ database, login, until, sync, typing }: { database: number; login: number; until: number; sync: boolean; typing?: number }) {
  const base = createManuscript({ projectId: P, workType: 'z', title: 'Moj rad' })
  const full: ManuscriptV1 = { ...base, sections: base.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument('PRAVI TEKST studenta '.repeat(50)) }) }
  const seed = createManuscriptStore()
  await seed.save(full)
  seed.close()
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: P, topic: 'Moj rad', workType: 'z' }))
  for (const key of ['katedra_project_setup_v1:', 'katedra_manuscript_ready:']) localStorage.setItem(key + P, '1')
  localStorage.setItem('katedra_local_owner_v1', JSON.stringify({ [P]: U }))
  if (typing) { localStorage.setItem(`katedra_workspace_view_v2:${P}`, 'writing'); localStorage.setItem(`katedra_mobile_workspace_view_v1:${P}`, 'editor') }
  const hash = await manuscriptHash(full)
  const account = { revision: 3, hash, manuscript: full }
  if (sync) { writeSyncConsent(localStorage, U); writeSyncMeta(localStorage, `${U}.${P}`, { revision: 3, hash, syncedAt: '' }) }
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    if (url.startsWith('/api/state') && (init.method ?? 'GET') === 'GET') return Response.json({ projectId: P, topic: 'Moj rad', workType: 'z' })
    if (url === '/api/manuscripts' && sync) return Response.json({ manuscripts: [{ projectKey: P, title: 'Moj rad', revision: account.revision, hash: account.hash, updatedAt: '', bytes: 1 }] })
    if (url.startsWith('/api/manuscripts/') && sync) {
      if (init.method !== 'PUT') return Response.json({ projectKey: P, title: 'Moj rad', updatedAt: '', ...account })
      const body = JSON.parse(String(init.body))
      if (body.baseRevision !== account.revision) return Response.json({ status: 'conflict', revision: account.revision, updatedAt: '' })
      Object.assign(account, { revision: account.revision + 1, manuscript: body.manuscript, hash: await manuscriptHash(body.manuscript) })
      return Response.json({ status: 'saved', revision: account.revision, updatedAt: '' })
    }
    return Response.json({}, { status: 404 })
  })
  const open = indexedDB.open.bind(indexedDB)
  const started = Date.now()
  // Rok od 30 s nakon kojeg se podaci s poslužitelja ipak prikazuju, skraćen na dvije sekunde.
  const later = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...rest: []) => later(run, ms === 30_000 ? 2_000 : ms, ...rest)) as typeof setTimeout)
  vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
    const left = database - (Date.now() - started)
    if (name !== 'katedra-manuscripts' || left <= 0) return open(name, version)
    const proxy = { result: null, error: null } as unknown as Record<'result', unknown> & Pick<IDBOpenDBRequest, 'onsuccess' | 'onupgradeneeded'>
    setTimeout(() => {
      const request = open(name, version)
      request.onupgradeneeded = (event) => { proxy.result = request.result; proxy.onupgradeneeded?.call(request, event) }
      request.onsuccess = (event) => { proxy.result = request.result; proxy.onsuccess?.call(request, event) }
    }, left)
    return proxy as unknown as IDBOpenDBRequest
  })
  render(<ThemeProvider><WorkspaceClient /></ThemeProvider>)
  const seen = { conflict: false, elsewhere: false, text: false }
  let logged = false
  let typed = false
  while (Date.now() - started < until) {
    if (!logged && Date.now() - started >= login) {
      logged = true
      const next: Auth = { user: { id: U, is_anonymous: false }, loading: false }
      await act(async () => { auth.value = next; auth.listeners.forEach((listener) => listener(next as never)) })
    }
    if (typing && !typed && Date.now() - started >= typing) {
      const editor = (document.querySelector('.ProseMirror') as unknown as { editor?: { commands: { insertContent: (value: string) => boolean } } } | null)?.editor
      if (editor) { typed = true; await act(async () => { editor.commands.insertContent('UPRAVO NAPISANO ') }) }
    }
    await pause(60)
    const text = document.body.textContent ?? ''
    seen.conflict ||= /mijenjao i u drugoj/.test(text)
    seen.elsewhere ||= /Teksta ovog rada nema na ovom|je na tvom računu/.test(text)
    seen.text = /PRAVI TEKST/.test(text) || /150 riječi/.test(text)
  }
  const store = createManuscriptStore()
  const device = await store.load(P)
  const copies = (await store.listSnapshots(P)).map((entry) => entry.manuscript)
  store.close()
  const fresh = [device, ...copies].some((value) => JSON.stringify(value ?? '').includes('UPRAVO NAPISANO')) || (document.querySelector('.ProseMirror')?.textContent ?? '').includes('UPRAVO NAPISANO')
  return { typed, fresh, seen, device: has(device), account: has(account.manuscript), revision: account.revision, found: localStorage.getItem(`katedra_text_elsewhere_v1:${P}`) === null }
}

it('baza kasni, pa prijava: prazni podaci s poslužitelja ne prepisuju rad ni na uređaju ni na računu', async () => {
  const result = await openLate({ database: 2_600, login: 3_500, until: 9_500, sync: true })
  expect(result).toMatchObject({ device: true, account: true, revision: 3, found: true })
  expect(result.seen).toEqual({ conflict: false, elsewhere: false, text: true })
}, 30_000)

it('prijava brža od baze: zakašnjeli tekst se otvori, bez lažnog sukoba i bez tvrdnje da ga nema', async () => {
  const result = await openLate({ database: 3_500, login: 300, until: 5_500, sync: false })
  expect(result).toMatchObject({ device: true, found: true })
  expect(result.seen).toEqual({ conflict: false, elsewhere: false, text: true })
}, 30_000)

it('baza kasni toliko da su podaci s poslužitelja već prikazani: tekst ih zamijeni čim stigne', async () => {
  const result = await openLate({ database: 7_500, login: 300, until: 9_500, sync: false })
  expect(result).toMatchObject({ device: true, found: true })
  // Negativna kontrola: podaci s poslužitelja stvarno su bili prikazani prije teksta.
  expect(result.seen).toMatchObject({ elsewhere: true, text: true })
}, 30_000)

it('tekst napisan dok baza kasni ne nestaje kad se javi račun: odlučuje student', async () => {
  const result = await openLate({ database: 5_000, login: 500, typing: 2_700, until: 9_500, sync: true })
  expect(result).toMatchObject({ typed: true, fresh: true, account: true, revision: 3 })
  expect(result.seen.conflict).toBe(true)
}, 30_000)

it('preuzimanje kopije ne poništava poveznicu dok preglednik možda još čita datoteku', async () => {
  const base = createManuscript({ projectId: P, workType: 'z', title: 'Moj rad' })
  const seed = createManuscriptStore()
  await seed.save(base)
  seed.close()
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: P, topic: 'Moj rad', workType: 'z' }))
  for (const key of ['katedra_project_setup_v1:', 'katedra_manuscript_ready:']) localStorage.setItem(key + P, '1')
  auth.value = { user: null, loading: false }
  vi.stubGlobal('fetch', async () => Response.json({}, { status: 404 }))
  const revoked = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:kopija'; static revokeObjectURL = revoked })
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  render(<ThemeProvider><WorkspaceClient /></ThemeProvider>)
  await pause(1_000)
  fireEvent.click(screen.getByRole('button', { name: 'Dodatne radnje' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /^Alati/ }))
  await pause(100)
  vi.useFakeTimers()
  try {
    fireEvent.click(screen.getByRole('button', { name: /lokalni backup/ }))
    expect(clicked).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(revoked).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(revoked).toHaveBeenCalledWith('blob:kopija')
  } finally { vi.useRealTimers() }
}, 30_000)
