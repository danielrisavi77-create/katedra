import { expect, it } from 'vitest'
import { discoveryIndex, resolveLiterature } from './literature-discovery'

const source = { id: 'a', title: 'Politika u Hrvatskoj', authors: 'Horvat, Ana', year: '2021' }
const doi = '10.1000/a'
const candidate = { doi, provider: 'crossref', exact: true, url: 'https://doi.org/' + doi }
const row = { ...source, work: 'x.json', candidates: [candidate], status: 'matched' }
const message = { DOI: doi, title: [source.title], author: [{ family: 'Horvat', given: 'Ana' }], issued: { 'date-parts': [[2021]] } }
const registry = { 'https://api.crossref.org/works/10.1000%2fa': { checkedAt: '2026-01-01T00:00:00Z', body: { message } } }

it('requires a separate registry check and preserves original references', async () => {
  const index = discoveryIndex([row])
  expect((await resolveLiterature(row.work, [source], index, {})).sources[0]).toBe(source)
  expect((await resolveLiterature(row.work, [source], index, registry)).sources[0]).toMatchObject({ doi, verified: false })
  for (const item of [{ ...source, url: 'existing' }, { ...source, year: '2020' }, { ...source, id: 'b' }]) {
    expect((await resolveLiterature(row.work, [item], index, registry)).sources[0]).toBe(item)
  }
  expect(() => discoveryIndex([row, row])).toThrow()
})

it('rejects ambiguous, unsafe and manual suggestions', async () => {
  for (const candidates of [[candidate, candidate], [{ ...candidate, url: 'https://example.com' }], [{ ...candidate, exact: false }]]) {
    const result = await resolveLiterature(row.work, [source], discoveryIndex([{ ...row, candidates }]), registry)
    expect(result.sources[0]).toBe(source)
  }
})

it('requires complete fields even when the registry would allow a missing author', async () => {
  const anonymous = { ...source, authors: '' }
  const index = discoveryIndex([{ ...row, authors: '' }])
  expect((await resolveLiterature(row.work, [anonymous], index, registry)).sources[0]).toBe(anonymous)
})

it('accepts a work-level lead beside a single independently confirmed DOI, not a second DOI', async () => {
  const book = { provider: 'openlibrary', exact: true, url: 'https://openlibrary.org/works/OL1W' }
  const other = { ...candidate, provider: 'openalex', doi: '10.1000/b' }
  for (const [lead, expected] of [[book, 'linked'], [other, 'unresolved']] as const) {
    const index = discoveryIndex([{ ...row, candidates: [lead, candidate] }])
    const result = await resolveLiterature(row.work, [source], index, registry)
    expect(result.decisions[0].status).toBe(expected)
  }
})

it('requires compatible initials, diacritics, named coauthors in order and the actual print year', async () => {
  const raw = { ...message, title: ['Političke stranke i izbori'], subtitle: ['Chile 1974–1984'],
    author: [{ given: 'A.', family: 'Župan' }, { given: 'Ivan', family: 'Marić' }],
    'published-print': { 'date-parts': [[2022]] } }
  const records = { [Object.keys(registry)[0]]: { checkedAt: '2026-01-01', body: { message: raw } } }
  for (const [authors, year, status] of [
    ['Zupan, Ana i Maric, Ivan', '2022b', 'linked'],
    ['Zupan, I. i Maric, Ivan', '2022b', 'registry_rejected'],
    ['Zupan, Ana i Maric, Ivan', '2023', 'registry_rejected'],
    ['Marić, Ivan i Župan, A.', '2022', 'registry_rejected'],
    ['Župan, A.', '2022', 'registry_rejected'],
  ]) {
    const item = { ...source, authors, year, title: raw.title[0] + ': Chile 1974-84' }
    const result = await resolveLiterature(row.work, [item], discoveryIndex([{ ...row, ...item }]), records)
    expect(result.decisions[0].status).toBe(status)
  }
})

it('requires an explicit abbreviation, full lead name and a distinctive title for omitted names', async () => {
  const title = 'Politička misao i izborni sustavi u Europi'
  const raw = { ...message, title: [title], author: [...message.author, { given: 'Ivo', family: 'Marić' }] }
  const records = { [Object.keys(registry)[0]]: { checkedAt: '2026-01-01', body: { message: raw } } }
  for (const authors of ['Horvat, Ana i dr.', 'Horvat, A. i dr.', 'Horvat, Ana', 'Marić, Ivo et al.']) {
    const item = { ...source, title, authors }
    const result = await resolveLiterature(row.work, [item], discoveryIndex([{ ...row, ...item }]), records)
    expect(result.decisions[0].status).toBe(authors === 'Horvat, Ana i dr.' ? 'linked' : 'registry_rejected')
  }
})

it('records exact catalogue links separately without verification or DOI', async () => {
  const url = 'https://openalex.org/W123'
  const c = { ...source, provider: 'openalex', url, exact: true }
  const link = { ...c, work: row.work, checkedAt: '2026-01-01T00:00:00Z', catalogAuthors: c.authors, catalogTitle: c.title, catalogYear: c.year }
  const pending = { ...row, candidates: [c], status: 'review', reason: 'registry_required' }
  const result = await resolveLiterature(row.work, [source], discoveryIndex([pending]), {}, discoveryIndex([link]))
  expect(result.decisions[0].status).toBe('catalog_only')
  expect(result.sources[0]).toEqual({ ...source, urlOrDoi: url, verified: false })
  for (const bad of [{ ...link, url: 'https://openalex.org.evil/W1' }, { ...link, year: '2019' }]) {
    expect((await resolveLiterature(row.work, [source], discoveryIndex([pending]), {}, discoveryIndex([bad]))).sources[0]).toBe(source)
  }
})

it('records a specific book edition only for the matching cited venue', async () => {
  const c = { ...source, provider: 'openlibrary', url: 'https://openlibrary.org/works/OL1W', exact: true }
  const link = { ...c, work: row.work, checkedAt: '2026-01-01T00:00:00Z', catalogAuthors: c.authors,
    catalogTitle: c.title, catalogYear: c.year, venue: 'City: Academic Press', publisher: 'Academic Press',
    workUrl: c.url, url: 'https://openlibrary.org/books/OL2M' }
  const pending = { ...row, candidates: [c], status: 'review', reason: 'registry_required' }
  const match = (venue: string) => resolveLiterature(row.work, [{ ...source, venue }], discoveryIndex([pending]), {}, discoveryIndex([link]))
  expect((await match(link.venue)).sources[0].urlOrDoi).toBe(link.url)
  expect((await match('Other')).sources[0].urlOrDoi).toBeUndefined()
})
