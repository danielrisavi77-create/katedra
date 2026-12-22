import { describe, expect, it } from 'vitest'
import { parseDiscoverRequest, parseFetchRequest } from './request'

const base = { projectId: 'p1', topic: 'Pravo na zaborav', discipline: 'pravo', workType: 's' }

describe('POST /api/sources/discover: pojmovi koje predlaze model', () => {
  it('prima do 8 pojmova s hr, en i jak (samo oblik; sadrzaj provjerava concepts.ts)', () => {
    const parsed = parseDiscoverRequest({ ...base, concepts: [{ hr: ' pravo  na zaborav ', en: 'right to be forgotten', strong: true }, { hr: 'Hrvatska', en: 'Croatia' }] })
    expect(parsed).toMatchObject({ ok: true, value: { concepts: [{ hr: 'pravo na zaborav', en: 'right to be forgotten', strong: true }, { hr: 'Hrvatska', en: 'Croatia', strong: false }] } })
    expect(parseDiscoverRequest(base)).toMatchObject({ ok: true })
    const plain = parseDiscoverRequest(base)
    expect(plain.ok && plain.value.concepts).toBeUndefined()
  })
  it.each([
    ['previse pojmova', Array.from({ length: 9 }, (_, i) => ({ hr: `p${i}`, en: `c${i}` }))],
    ['pojam bez engleskog oblika', [{ hr: 'pravo na zaborav' }]],
    ['predug oblik', [{ hr: 'a'.repeat(81), en: 'b' }]],
    ['jak koji nije boolean', [{ hr: 'a', en: 'b', strong: 'da' }]],
    ['popis koji nije niz', { hr: 'a', en: 'b' }],
  ])('negativna kontrola: odbija %s', (_label, concepts) => {
    expect(parseDiscoverRequest({ ...base, concepts })).toMatchObject({ ok: false, error: 'Neispravni pojmovi teme.' })
  })
})

describe('POST /api/sources/discover: profil fakulteta', () => {
  const base = { projectId: 'p1', topic: 'Populizam u Hrvatskoj', discipline: 'drustvene', workType: 'd' }
  it('prima profileId, unitId i program (obrezani) i ne dodaje ih kad ih nema', () => {
    const withProfile = parseDiscoverRequest({ ...base, profileId: ' fpzg-politologija-diplomski ', unitId: 'fpzg', program: 'Politologija' })
    expect(withProfile).toMatchObject({ ok: true, value: { profileId: 'fpzg-politologija-diplomski', unitId: 'fpzg', program: 'Politologija' } })
    const plain = parseDiscoverRequest({ ...base, profileId: '', unitId: null })
    expect(plain.ok && Object.keys(plain.value)).not.toContain('profileId')
    expect(plain.ok && Object.keys(plain.value)).not.toContain('unitId')
  })
  it('odbija predugo ili krivog tipa polje profila', () => {
    for (const extra of [{ profileId: 'x'.repeat(301) }, { unitId: 7 }, { program: {} }]) expect(parseDiscoverRequest({ ...base, ...extra }).ok).toBe(false)
  })
})

describe('POST /api/sources/fetch: OpenAlex ID djela bez DOI-ja', () => {
  const parse = (extra: object) => parseFetchRequest({ projectId: 'p1', ...extra })
  it('prima W i znamenke, uz zajedničku granicu s DOI-jem i PDF-om', () => {
    expect(parse({ works: ['W2605989063'] })).toEqual({ ok: true, value: { projectId: 'p1', dois: [], works: ['W2605989063'], pdfs: [], links: [] } })
    expect(parse({ dois: ['10.1000/a'], works: ['W1'] }).ok).toBe(true)
    expect(parse({ dois: ['10.1000/a', '10.1000/b'], works: ['W1', 'W2'] }).ok).toBe(false)
    expect(parse({ works: ['W1', 'W2', 'W3', 'W4'] }).ok).toBe(false)
  })
  it.each(['w1', 'W', 'W0', 'A123', 'W12x', ' W1', 'W1\n', 'W1/../../authors/A1', 'W1?select=id', 'https://openalex.org/W1', 'https://evil.example/W1', 'W1@evil.example', `W${'1'.repeat(16)}`, 7, { id: 'W1' }, null])('negativna kontrola: odbija %j', (id) => {
    expect(parse({ works: [id] }).ok).toBe(false)
  })
})
