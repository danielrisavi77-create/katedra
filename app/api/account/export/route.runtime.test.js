import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))

import { GET } from './route'

function query(data, error = null) {
  const value = {
    select() { return value },
    eq() { return value },
    or() { return value },
    order() { return value },
    limit() { return value },
    then(resolve) { return Promise.resolve(resolve({ data, error })) },
  }
  return value
}

afterEach(() => vi.clearAllMocks())

describe('GET /api/account/export', () => {
  it('rejects anonymous requests without a cacheable response', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } })

    const response = await GET()

    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('exports owned project metadata, Passes and usage and says what is left out', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', email: 'user@example.com' } } }) },
      from(table) {
        if (table === 'katedra_projects') return query([{ project_id: 'project-1', topic: 'Tema' }])
        if (table === 'entitlements') return query([{ id: 'pass-1', product_id: 'katedra_pass_zavrsni', status: 'active', purchase_expires_at: '2099-01-01T00:00:00.000Z' }])
        if (table === 'katedra_usage') return query([{ input_tokens: 10, output_tokens: 4, charged: 30 }])
        return query([])
      },
    })

    const body = await (await GET()).json()

    expect(body.projects).toEqual([{ project_id: 'project-1', topic: 'Tema' }])
    expect(body.passes).toEqual([{ id: 'pass-1', product_id: 'katedra_pass_zavrsni', status: 'active', purchase_expires_at: '2099-01-01T00:00:00.000Z' }])
    expect(body.usage).toEqual({ requests: 1, inputTokens: 10, outputTokens: 4, charged: 30 })
    expect(body.manuscripts).toEqual([])
    expect(body.notIncluded.join(' ')).toMatch(/samo u pregledniku/)
  })
})

// Lažni klijent koji stvarno primjenjuje filtre, pa bi upit bez user_id vratio i tuđi redak.
function database(rows, { fail = {} } = {}) {
  return (user) => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from(table) {
      if (table !== 'katedra_manuscript_sync') return query([])
      let selected = rows
      let columns = ''
      const value = {
        select(list) { columns = list; return value },
        eq(column, wanted) { selected = selected.filter((row) => row[column] === wanted); return value },
        in(column, wanted) { selected = selected.filter((row) => wanted.includes(row[column])); return value },
        order() { return value },
        limit(max) { selected = selected.slice(0, max); return value },
        maybeSingle: async () => fail.all ? { data: null, error: fail.all } : { data: selected[0] ?? null, error: null },
        then(resolve) {
          const error = fail.all || (columns.includes('manuscript') && fail.content) || null
          return Promise.resolve(resolve({ data: error ? null : selected, error }))
        },
      }
      return value
    },
  })
}

const row = (user_id, project_key, text, content_bytes = text.length) => ({ user_id, project_key, title: `Rad ${project_key}`, revision: 1, content_sha256: 'x', content_bytes, updated_at: '2026-12-01T00:00:00Z', manuscript: { id: project_key, text } })
const ROWS = [row('user-1', 'moj', 'MOJ TEKST'), row('user-2', 'tudji', 'TUĐI TEKST')]
const signIn = (rows, user = { id: 'user-1' }, options) => mocks.createClient.mockResolvedValue(database(rows, options)(user))
const get = (suffix = '') => GET(new Request(`https://katedra.test/api/account/export${suffix}`))

describe('rukopisi u izvozu računa', () => {
  it('sadrži vlastiti spremljeni rukopis, nikad tuđi', async () => {
    signIn(ROWS)
    const response = await get()
    const body = await response.json()

    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body.manuscripts).toHaveLength(1)
    expect(body.manuscripts[0].manuscript).toEqual({ id: 'moj', text: 'MOJ TEKST' })
    expect(JSON.stringify(body)).not.toContain('TUĐI')
    expect(body.included.join(' ')).toContain('Rukopisi spremljeni na račun: 1')
  })

  it('zasebno preuzimanje daje samo vlastiti rukopis', async () => {
    signIn(ROWS)
    const own = await get('?rukopis=moj')
    expect(own.headers.get('cache-control')).toBe('private, no-store')
    expect(own.headers.get('content-disposition')).toContain('rukopis-moj.json')
    expect(await own.json()).toEqual({ id: 'moj', text: 'MOJ TEKST' })

    const other = await get('?rukopis=tudji')
    expect(other.status).toBe(404)
    expect(JSON.stringify(await other.json())).not.toContain('TUĐI')
    expect((await get('?rukopis=../x')).status).toBe(400)
  })

  it('odjavljen korisnik ne dobiva ni popis ni rukopis', async () => {
    signIn(ROWS, null)
    for (const suffix of ['', '?rukopis=moj']) {
      const response = await get(suffix)
      expect(response.status).toBe(401)
      expect(JSON.stringify(await response.json())).not.toContain('TEKST')
    }
  })

  it('velik rukopis ne izostaje: dobiva poveznicu i preuzima se zasebno', async () => {
    const big = 'a'.repeat(5 * 1024 * 1024)
    signIn([row('user-1', 'velik', big), row('user-1', 'moj', 'MOJ TEKST')])
    const body = await (await get()).json()

    const [large, small] = body.manuscripts
    expect(large).toMatchObject({ projectKey: 'velik', manuscript: null, download: '/api/account/export?rukopis=velik' })
    expect(small.manuscript.text).toBe('MOJ TEKST')
    expect(body.included.join(' ')).toContain('od toga 1 bez teksta')
    expect((await (await get('?rukopis=velik')).json()).text).toHaveLength(big.length)
  })

  it('više od 100 radova ne nestaje iz izvoza, a dosegnuta granica se kaže', async () => {
    const many = (total) => Array.from({ length: total }, (_, index) => row('user-1', `rad-${index}`, 'x'))
    signIn(many(130))
    const body = await (await get()).json()
    expect(body.manuscripts).toHaveLength(130)
    expect(body.manuscripts[0].manuscript.text).toBe('x')
    expect(body.manuscripts[129]).toMatchObject({ manuscript: null, download: '/api/account/export?rukopis=rad-129' })
    expect(body.warnings.join(' ')).not.toContain('starijih')

    signIn(many(1_001))
    expect((await (await get()).json()).warnings.join(' ')).toContain('starijih može biti još')
  })

  it('bez spremljenih rukopisa popis je prazan, a kvar čitanja ne glumi prazan popis', async () => {
    signIn([])
    expect((await (await get()).json()).manuscripts).toEqual([])

    signIn(ROWS, { id: 'user-1' }, { fail: { all: { code: '57014' } } })
    const failed = await (await get()).json()
    expect(failed.manuscripts).toBeNull()
    expect(failed.warnings.join(' ')).toContain('NISU u ovoj datoteci')
    expect((await get('?rukopis=moj')).status).toBe(503)

    // Shema bez migracije 0213 i isključena sinkronizacija: nema što izvesti.
    signIn(ROWS, { id: 'user-1' }, { fail: { all: { code: '42P01' } } })
    expect((await (await get()).json()).manuscripts).toEqual([])

    signIn(ROWS, { id: 'user-1' }, { fail: { content: { code: '57014' } } })
    const partial = await (await get()).json()
    expect(partial.manuscripts[0]).toMatchObject({ manuscript: null, download: '/api/account/export?rukopis=moj' })
    expect(partial.warnings.join(' ')).toContain('nije učitan')
  })
})
