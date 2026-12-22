import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import manifest from '../../app/manifest.js'
import { POST } from '../../app/podijeli/primi/route.js'
import { DOCX_LIMITS } from '../docx/validation.js'
import { SHARE_MAX_BYTES } from './rules.js'
import { claimConfirmedLinks, listShared, putShared } from './store'
import { shareWorkerSource } from './sw-source.js'

const ORIGIN = 'https://katedra.test'

function startWorker(source = shareWorkerSource()) {
  const listeners: Record<string, (event: unknown) => void> = {}
  const self = { location: { origin: ORIGIN }, crypto: globalThis.crypto, skipWaiting() {}, addEventListener: (name: string, fn: (event: unknown) => void) => { listeners[name] = fn } }
  new Function('self', 'indexedDB', source)(self, indexedDB)
  return (request: Request): Promise<Response> | null => {
    let responded: Promise<Response> | null = null
    listeners.fetch?.({ request, respondWith: (value: Promise<Response>) => { responded = value } })
    return responded
  }
}

function share(fields: Record<string, string | File>, init: RequestInit = {}) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  return new Request(`${ORIGIN}/podijeli/primi`, { method: 'POST', body: form, ...init })
}

const pdf = (name = 'rad.pdf', type = 'application/pdf', body = '%PDF-1.7 test') => new File([body], name, { type })

beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
afterEach(() => { delete process.env.KATEDRA_SHARE_TARGET })

describe('share worker', () => {
  it('sprema PDF na uređaju i preusmjerava na potvrdu', async () => {
    const response = await startWorker()(share({ file: pdf() }))!
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${ORIGIN}/podijeli`)
    const [item] = await listShared()
    expect(item).toMatchObject({ kind: 'file', name: 'rad.pdf' })
    expect(item.confirmedProjectId).toBeUndefined()
  })

  it('granica veličine prati onu za materijale', () => {
    expect(SHARE_MAX_BYTES).toBe(DOCX_LIMITS.maxBytes)
  })

  it('čita poveznicu iz polja text', async () => {
    await startWorker()(share({ title: 'Članak', text: 'Pogledaj https://hrcak.srce.hr/123.' }))
    expect(await listShared()).toMatchObject([{ kind: 'link', url: 'https://hrcak.srce.hr/123', title: 'Članak' }])
  })

  it.each([
    ['vrsta', { file: pdf('virus.exe', 'application/octet-stream') }],
    ['vrsta', { file: pdf('lazni.pdf', 'application/pdf', 'MZ nije pdf') }],
    ['prazno', { file: pdf('rad.pdf', 'application/pdf', '') }],
    ['poveznica', { text: 'javascript:alert(1)' }],
  ])('odbija (%s) i ne sprema ništa', async (code, fields) => {
    const response = await startWorker()(share(fields as Record<string, string | File>))!
    expect(response.headers.get('location')).toBe(`${ORIGIN}/podijeli?greska=${code}`)
    expect(await listShared()).toEqual([])
  })

  it('odbija preveliku datoteku i zahtjev s tuđe stranice', async () => {
    const small = shareWorkerSource().replace(`(${20 * 1024 * 1024})`, '(8)')
    expect(small).not.toBe(shareWorkerSource())
    expect((await startWorker(small)(share({ file: pdf() }))!).headers.get('location')).toContain('greska=velicina')
    const foreign = share({ file: pdf() })
    Object.defineProperty(foreign, 'referrer', { value: 'https://zlo.test/forma' })
    expect((await startWorker()(foreign)!).headers.get('location')).toContain('greska=izvor')
    expect(await listShared()).toEqual([])
  })

  it('ne presreće ništa osim dijeljenja i nema predmemorije', () => {
    const fetch = startWorker()
    for (const request of [new Request(`${ORIGIN}/pisi`), new Request(`${ORIGIN}/podijeli`), new Request(`${ORIGIN}/api/materials`, { method: 'POST' }), new Request('https://drugi.test/podijeli/primi', { method: 'POST' })]) {
      expect(fetch(request)).toBeNull()
    }
    expect(shareWorkerSource()).not.toMatch(/caches\./)
  })

  it('ugašen worker se odjavljuje, a manifest više ne nudi dijeljenje', () => {
    expect(manifest()).toHaveProperty('share_target.action', '/podijeli/primi')
    process.env.KATEDRA_SHARE_TARGET = 'off'
    expect(manifest()).not.toHaveProperty('share_target')
    const off = shareWorkerSource({ disabled: true })
    expect(off).toContain('unregister')
    expect(startWorker(off)(share({ file: pdf() }))).toBeNull()
  })

  it('bez workera poslužitelj ne čita tijelo i objašnjava', () => {
    const request = share({ file: pdf() })
    const response = POST(request)
    expect(response.headers.get('location')).toBe(`${ORIGIN}/podijeli?greska=nespremljeno`)
    expect(request.bodyUsed).toBe(false)
  })

  it('potvrđenu poveznicu predaje samo jednom i samo svom radu', async () => {
    const base = { kind: 'link' as const, url: 'https://a.test', title: 'A', createdAt: Date.now() }
    await putShared({ ...base, id: '1', confirmedProjectId: 'p1' })
    await putShared({ ...base, id: '2' })
    expect(await claimConfirmedLinks('p2')).toEqual([])
    expect((await claimConfirmedLinks('p1')).map((item) => item.id)).toEqual(['1'])
    expect(await claimConfirmedLinks('p1')).toEqual([])
    expect((await listShared()).map((item) => item.id)).toEqual(['2'])
  })
})
