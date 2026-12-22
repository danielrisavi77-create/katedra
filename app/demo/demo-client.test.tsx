// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEMO_PACK_FIXTURE } from './__fixtures__/demo-pack'
import { DEMO_LAST_PROJECT_KEY, DemoClient } from './demo-client'
import { createDemoManuscript } from './demo-model'
import { createAcademicCatalog } from '../../lib/manuscript/academic-catalog'

const PROJECT_ID = '7f1c1e2a-0d5b-4b7e-9a51-3c2d1e0f9a8b'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Route = (init?: RequestInit) => Response
function routedFetcher(overrides: Record<string, Route> = {}) {
  const routes: Record<string, Route> = {
    '/katedra-pack.json': () => new Response(JSON.stringify(DEMO_PACK_FIXTURE), { status: 200 }),
    '/api/demo/access': () => new Response(JSON.stringify({ demo: true }), { status: 200 }),
    '/api/state': (init) => {
      const body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ projectId: body.projectId, guestProjectId: body.guestProjectId }), { status: 200 })
    },
    '/api/balance': () => new Response(JSON.stringify({ hasPass: true }), { status: 200 }),
    ...overrides,
  }
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split('?')[0]
    const route = routes[path]
    return route ? route(init) : new Response('{}', { status: 404 })
  })
}

function memoryStore(saved: Record<string, unknown> = {}) {
  return {
    load: vi.fn(async (projectId: string) => (saved[projectId] ?? null) as never),
    save: vi.fn(async () => undefined),
    snapshot: vi.fn(async () => undefined),
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}

async function fillAndCreate() {
  fireEvent.change(await screen.findByLabelText('Fakultet'), { target: { value: 'fpzg' } })
  fireEvent.change(screen.getByLabelText('Studij'), { target: { value: 'fpzg-politologija-zavrsni' } })
  fireEvent.change(screen.getByLabelText('Tema rada'), { target: { value: 'Populizam u Hrvatskoj' } })
  fireEvent.click(screen.getByRole('button', { name: 'Stvori demo projekt' }))
}

const paths = (fetcher: ReturnType<typeof routedFetcher>) => fetcher.mock.calls.map(([input]) => String(input).split('?')[0])

describe('DemoClient project creation', () => {
  it('re-checks the gate, then creates the project through the existing PUT /api/state path', async () => {
    const fetcher = routedFetcher()
    const store = memoryStore()
    render(<DemoClient fetcher={fetcher as unknown as typeof fetch} store={store} createId={() => PROJECT_ID} />)
    await fillAndCreate()

    await screen.findByRole('heading', { name: 'DEMO Populizam u Hrvatskoj' })
    expect(paths(fetcher)).toEqual(['/katedra-pack.json', '/api/demo/access', '/api/state', '/api/balance'])

    const [, init] = fetcher.mock.calls[2]
    expect(init?.method).toBe('PUT')
    // Točno tijelo koje šalje syncMetadata iz onboardinga: nema novih polja ni teksta rada.
    expect(JSON.parse(String(init?.body))).toEqual({
      projectId: PROJECT_ID,
      guestProjectId: PROJECT_ID,
      workType: 'z',
      topic: 'DEMO Populizam u Hrvatskoj',
      unitId: 'fpzg',
      profileId: 'fpzg-politologija-zavrsni',
      deadline: '',
      fullSyncConsent: false,
    })
    expect(String(fetcher.mock.calls[3][0])).toBe(`/api/balance?projectId=${PROJECT_ID}`)
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: PROJECT_ID, title: 'DEMO Populizam u Hrvatskoj' }), { keepCopy: expect.any(String) })
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('aktivan Pass'))
    expect(screen.getByRole('button', { name: 'Pokreni pisanje' })).toHaveProperty('disabled', false)
  })

  it('negative control: a refused gate creates nothing', async () => {
    const fetcher = routedFetcher({ '/api/demo/access': () => new Response('{}', { status: 403 }) })
    render(<DemoClient fetcher={fetcher as unknown as typeof fetch} store={memoryStore()} createId={() => PROJECT_ID} />)
    await fillAndCreate()

    expect((await screen.findByRole('alert')).textContent).toContain('nije na popisu prezentatora')
    expect(paths(fetcher)).not.toContain('/api/state')
    expect(screen.getByRole('button', { name: 'Stvori demo projekt' })).toBeTruthy()
  })

  it('negative control: a failed state sync stays on setup and never checks billing', async () => {
    const fetcher = routedFetcher({ '/api/state': () => new Response('{}', { status: 500 }) })
    render(<DemoClient fetcher={fetcher as unknown as typeof fetch} store={memoryStore()} createId={() => PROJECT_ID} />)
    await fillAndCreate()

    expect((await screen.findByRole('alert')).textContent).toContain('status 500')
    expect(paths(fetcher)).not.toContain('/api/balance')
  })

  it('says up front how the project will be billed when it has no Pass', async () => {
    const fetcher = routedFetcher({ '/api/balance': () => new Response(JSON.stringify({ hasPass: false, balance: 0, low: true, reason: 'no-pass' }), { status: 200 }) })
    render(<DemoClient fetcher={fetcher as unknown as typeof fetch} store={memoryStore()} createId={() => PROJECT_ID} />)
    await fillAndCreate()

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('nema Pass ni dovoljno stanja'))
  })

  it('reuses the existing Pass flow when the server asks for payment during the run', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).startsWith('/api/chat')
      ? new Response(JSON.stringify({ error: 'Za ovaj projekt potreban je Pass.' }), { status: 402, headers: { 'content-type': 'application/json' } })
      : new Response('{}', { status: 404 })))
    const fetcher = routedFetcher({ '/api/balance': () => new Response(JSON.stringify({ hasPass: false }), { status: 200 }) })
    render(<DemoClient sellablePasses={['zavrsni']} fetcher={fetcher as unknown as typeof fetch} store={memoryStore()} createId={() => PROJECT_ID} />)
    await fillAndCreate()

    fireEvent.click(await screen.findByRole('button', { name: 'Pokreni pisanje' }))
    expect(await screen.findByRole('dialog', {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByRole('dialog').textContent).toContain('Završni Pass')
  })

  it('klik u istom trenutku kad se gumb pojavi pokreće pisanje, ne propada tiho', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Za ovaj projekt potreban je Pass.' }), { status: 402, headers: { 'content-type': 'application/json' } })))
    const { container } = render(<DemoClient sellablePasses={['zavrsni']} fetcher={routedFetcher() as unknown as typeof fetch} store={memoryStore()} createId={() => PROJECT_ID} />)
    // Promatrač se javlja odmah nakon upisa u DOM, prije pasivnih efekata Reacta (na sporom stroju to je stvaran razmak).
    let clicked = false
    const observer = new MutationObserver(() => {
      const button = [...container.querySelectorAll('button')].find((item) => item.textContent === 'Pokreni pisanje')
      if (button && !clicked) { clicked = true; button.click() }
    })
    observer.observe(container, { childList: true, subtree: true })
    await fillAndCreate()
    await waitFor(() => expect(clicked).toBe(true))
    observer.disconnect()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Pokreni pisanje' })).toBeNull())
  })

  it('resumes the last demo project after checkout instead of creating a new one without the Pass', async () => {
    const catalog = createAcademicCatalog(DEMO_PACK_FIXTURE)
    const saved = createDemoManuscript({ projectId: PROJECT_ID, topic: 'Populizam u Hrvatskoj', workType: 'z', unit: catalog.units[0], profile: catalog.profiles[0] })
    const fetcher = routedFetcher()
    const storage = memoryStorage({ [DEMO_LAST_PROJECT_KEY]: PROJECT_ID })
    render(<DemoClient fetcher={fetcher as unknown as typeof fetch} store={memoryStore({ [PROJECT_ID]: saved })} storage={storage} createId={() => 'novi-projekt'} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Nastavi demo projekt' }))

    await screen.findByRole('heading', { name: 'DEMO Populizam u Hrvatskoj' })
    expect(paths(fetcher)).toEqual(['/katedra-pack.json', '/api/demo/access', '/api/state', '/api/balance'])
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body)).projectId).toBe(PROJECT_ID)
    expect(String(fetcher.mock.calls[3][0])).toBe(`/api/balance?projectId=${PROJECT_ID}`)
  })

  it('remembers only the id of a newly created demo project, and offers nothing for a non-demo project', async () => {
    const storage = memoryStorage()
    render(<DemoClient fetcher={routedFetcher() as unknown as typeof fetch} store={memoryStore()} storage={storage} createId={() => PROJECT_ID} />)
    await fillAndCreate()
    await screen.findByRole('heading', { name: 'DEMO Populizam u Hrvatskoj' })
    expect(storage.getItem(DEMO_LAST_PROJECT_KEY)).toBe(PROJECT_ID)
    cleanup()

    // Negativna kontrola: spremljeni projekt bez oznake DEMO ne nudi se za nastavak.
    const catalog = createAcademicCatalog(DEMO_PACK_FIXTURE)
    const student = { ...createDemoManuscript({ projectId: PROJECT_ID, topic: 'x', workType: 'z', unit: catalog.units[0], profile: null }), title: 'Studentski rad' }
    render(<DemoClient fetcher={routedFetcher() as unknown as typeof fetch} store={memoryStore({ [PROJECT_ID]: student })} storage={storage} createId={() => PROJECT_ID} />)
    await screen.findByLabelText('Fakultet')
    expect(screen.queryByRole('button', { name: 'Nastavi demo projekt' })).toBeNull()
  })
})

