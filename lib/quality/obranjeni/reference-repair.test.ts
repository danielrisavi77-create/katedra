import { expect, it } from 'vitest'
import { applyReferenceRepairs } from './reference-repair'
import { discoveryIndex } from './literature-discovery'

const work = 'a.json'
const original = { authors: 'Marić, Ivna', year: '2021a', title: 'Studentska participacija i povjerenje u institucije 2020.',
  venue: 'Javna uprava 18(2): 101–120.' }
const source = { ...original, id: 'a' }
const doi = '10.1000/Example'
const proposed = { ...original, authors: 'Ivana Maric', venue: 'Javna uprava 18(2): 101-120', doi }
const row = { work, id: 'a', original, proposed, status: 'repair', reason: 'unique_journal' }
const article = { DOI: doi, volume: '18', page: '101-120', issue: '2', type: 'journal-article',
  title: [original.title], author: [{ given: 'Ivana', family: 'Maric' }], 'container-title': ['Javna uprava'],
  'published-print': { 'date-parts': [[2021]] } }
function registry(changes = {}, id = doi) {
  return { ['https://api.crossref.org/works/' + encodeURIComponent(id).toLowerCase()]:
    { checkedAt: '2026-01-01T12:00:00Z', body: { message: { ...article, DOI: id, ...changes } } } }
}

it('reconstructs from original fields and registry without mutating sources', async () => {
  const sources = [Object.freeze(source), { ...source, id: 'b' }]
  const result = await applyReferenceRepairs(work, sources, discoveryIndex([row]), registry())
  expect(result.decisions).toEqual([{ id: 'a', status: 'repaired', original, proposed, doi }])
  expect(result.sources[0]).toMatchObject({ ...proposed, verified: false, urlOrDoi: 'https://doi.org/' + doi })
  expect(result.sources[1]).toBe(sources[1])
  expect(sources[0]).toEqual(source)
})

it('rejects competing records, retractions, changed publication data and absent registry', async () => {
  for (const records of [{}, { ...registry(), ...registry({}, '10.1000/b') },
    registry({ relation: { 'is-retracted-by': [{}] } }), registry({ page: '101-121' }),
    registry({ type: 'book-chapter' }), registry({ volume: '19' }), registry({ issue: '3' }),
    registry({ 'published-print': { 'date-parts': [[2022]] } }), registry({ DOI: '10.1000/b' }),
    registry({ 'container-title': ['Uprava'] }), registry({ author: [{ given: 'Ivan', family: 'Knez' }] })]) {
    const result = await applyReferenceRepairs(work, [source], [row], records)
    expect(result.decisions).toEqual([])
    expect(result.sources[0]).toBe(source)
  }
})

it('rejects a stale, forged, out-of-scope or pre-linked proposal', async () => {
  for (const item of [{ ...row, work: 'b.json' }, { ...row, status: 'review' },
    { ...row, proposed: { ...proposed, authors: 'Ivana Marić' } }, { ...row, proposed: null },
    { ...row, original: { ...original, year: '2021' } }]) {
    expect((await applyReferenceRepairs(work, [source], [item], registry())).decisions).toEqual([])
  }
  for (const item of [{ ...source, urlOrDoi: 'existing' }, { ...source, doi }, { ...source, url: 'existing' }]) {
    expect((await applyReferenceRepairs(work, [item], [row], registry())).sources[0]).toBe(item)
  }
  await expect(applyReferenceRepairs(work, [source], [row, row], registry())).rejects.toThrow()
})

it('rejects unrelated original metadata even when the proposed fields would pass audit', async () => {
  for (const fields of [{ authors: 'Knez, Ivan' }, { year: '2020' }, { title: 'Tuđi rad' },
    { venue: 'Javna uprava 18(2): 101-121.' }, { title: original.title.replace('2020', '2022') }]) {
    const cited = { ...original, ...fields }
    const result = await applyReferenceRepairs(work, [{ ...cited, id: 'a' }], [{ ...row, original: cited }], registry())
    expect(result.decisions).toEqual([])
  }
})

it('requires the full journal and explicit article number for a single locator', async () => {
  const cited = { ...original, authors: 'Marić, Ivana', venue: 'Javna uprava 18:44.' }
  const link = { ...row, reason: 'unique_locator', original: cited, proposed: { ...proposed, venue: cited.venue } }
  const data = { page: '', 'article-number': '44', ISSN: ['1234-5678'] }
  const apply = (changes: object) => applyReferenceRepairs(work, [{ ...cited, id: 'a' }], [link], registry({ ...data, ...changes }))
  expect((await apply({})).decisions).toHaveLength(1)
  for (const changes of [{ 'article-number': '43' }, { ISSN: [] }, { volume: '19' }, { page: '22-44' }]) {
    expect((await apply(changes)).decisions).toHaveLength(0)
  }
})

it('rejects a chapter with the wrong page range, container, author or publisher', async () => {
  const cited = { ...original, authors: 'Marić, Ivana', venue: 'U: Zbornik društvenih istraživanja (str. 101-120). Zagreb: Akademska naklada.' }
  const link = { ...row, reason: 'unique_chapter', original: cited, proposed: { ...proposed, venue: cited.venue } }
  const data = { type: 'book-chapter', ISBN: ['9780000000002'], 'container-title': ['Zbornik društvenih istraživanja'], publisher: 'Akademska naklada' }
  const apply = (changes: object) => applyReferenceRepairs(work, [{ ...cited, id: 'a' }], [link], registry({ ...data, ...changes }))
  expect((await apply({})).decisions).toHaveLength(1)
  for (const changes of [{ page: '101-119' }, { 'container-title': ['Drugi zbornik'] }, { author: [] }, { publisher: 'Naklada' }]) {
    expect((await apply(changes)).decisions).toHaveLength(0)
  }
})

it('checks report number against the publisher resource independently of the DOI', async () => {
  const id = '10.1234/w12345'
  const cited = { ...original, authors: 'Marić, Ivana', title: original.title+' (ABC Working Paper 12345)', venue: 'London: Academic Book Consortium.' }
  const link = { ...row, reason: 'unique_report', original: cited, proposed: { ...proposed, doi: id, venue: cited.venue } }
  const apply = (number: string) => applyReferenceRepairs(work, [{ ...cited, id: 'a' }], [link],
    registry({ type: 'report', publisher: 'Academic Book Consortium', resource: { primary: { URL: 'https://example.org/papers/w'+number+'.pdf' } } }, id))
  expect((await apply('12345')).decisions).toHaveLength(1)
  expect((await apply('12346')).decisions).toHaveLength(0)
})

it('requires uniqueness and a publisher for books', async () => {
  const cited = { ...original, authors: 'Marić, Ivana', venue: 'London: Academic Book Consortium.' }
  const link = { ...row, reason: 'unique_book', original: cited, proposed: { ...proposed, venue: cited.venue } }
  const data = { type: 'monograph', ISBN: ['9780000000002'], publisher: 'Academic Book Consortium' }
  const apply = (records: ReturnType<typeof registry>) => applyReferenceRepairs(work, [{ ...cited, id: 'a' }], [link], records)
  expect((await apply(registry(data))).decisions).toHaveLength(1)
  expect((await apply({ ...registry(data), ...registry(data, '10.1234/b') })).decisions).toHaveLength(0)
  expect((await apply(registry({ ...data, publisher: 'Other publisher' }))).decisions).toHaveLength(0)
})
