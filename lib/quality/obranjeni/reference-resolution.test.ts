import { expect, it } from 'vitest'
import { applyReferenceResolutions, type ReferenceResolution } from './reference-resolution'

const original = { authors: 'Župan, A. M.', title: 'Javne politike u Europi', venue: 'Zagreb: Akademska naklada.', year: '2019' }
const src = { ...original, id: 'a' }
const edition = { key: '/books/OL123M', publish_date: '2019', title: original.title, works: [{ key: '/works/OL1W' }],
  publishers: ['Akademska naklada'], by_statement: 'Ana Marija Župan.' }
const list = { url: 'https://openlibrary.org/works/OL1W', title: original.title, authors: 'Ana Marija Župan',
  size: 1, year: '2019', entries: [edition], checkedAt: '2026-03-16T00:00:00Z' }
const row: ReferenceResolution = { work: 'x.json', id: src.id, original, provider: 'openlibrary', evidence: [list],
  url: 'https://openlibrary.org/books/OL123M', publisher: edition.publishers[0], workUrl: list.url,
  checkedAt: list.checkedAt, catalogAuthors: edition.by_statement, catalogTitle: edition.title, catalogYear: '2019' }

it('accepts corroborated initials and leaves input untouched', async () => {
  const { decisions, sources } = await applyReferenceResolutions(row.work, [Object.freeze(src)], [row], {})
  expect(decisions[0].status).toBe('catalog_only')
  expect(sources[0]).toMatchObject({ ...src, verified: false, urlOrDoi: row.url })
  expect(src).not.toHaveProperty('urlOrDoi')
})

it('rejects ambiguous editions, altered evidence, incomplete lists and wrong initials', async () => {
  for (const change of [{ evidence: [list, list] }, { evidence: [{ ...list, size: 2 }] }, { checkedAt: '' },
    { evidence: [list, { ...list, entries: [{ ...edition, publishers: ['Akademsk naklada'] }] }] },
    { workUrl: 'https://example.com' }, { url: row.url+'?spoof' }, { catalogYear: '2020' }]) {
    expect((await applyReferenceResolutions(row.work, [src], [{ ...row, ...change }], {})).decisions).toEqual([])
  }
  const changed = { ...original, authors: 'Župan, A. K.' }
  expect((await applyReferenceResolutions(row.work, [{ ...changed, id: 'a' }],
    [{ ...row, original: changed }], {})).decisions).toEqual([])
})

it('requires independent DOI evidence, ordered names and matching dates and pages', async () => {
  const cited = { ...original, venue: 'Naše teme 11(1):21-31.' }
  const doi = '10.1000/x'
  const proposal: ReferenceResolution = { work: row.work, id: src.id, original: cited, provider: 'crossref',
    url: 'https://doi.org/'+doi, doi, proposed: { ...cited, authors: 'Ana Marija Župan' } }
  const run = (changes: object) => applyReferenceResolutions(row.work, [{ ...cited, id: 'a' }], [proposal], {
    'https://api.crossref.org/works/10.1000%2fx': { checkedAt: list.checkedAt, body: { message: { DOI: doi,
      ...{ title: [cited.title], type: 'journal-article', ISSN: ['1234-5678'], volume: '11', issue: '1', page: '21-31',
        'container-title': ['Naše teme / Our Topics'], author: [{ name: 'Faculty of Law, Zagreb' }, { given: 'Ana Marija', family: 'Župan' }],
        issued: { 'date-parts': [[2019]] }, ...changes } } } },
  })
  expect((await run({})).decisions[0].status).toBe('repaired')
  for (const bad of [{ issued: {} }, { page: '22-31' }, { author: [] }, { relation: { 'is-retracted-by': [{}] } }]) {
    expect((await run(bad)).decisions).toEqual([])
  }
})

it('accepts a duplicate catalogue record only with a common checksum-valid ISBN', async () => {
  const first = { ...edition, isbn_10: ['0253205638'] }
  const second = { ...edition, key: '/books/OL124M', publishers: ['Akademsk naklada'], isbn_13: ['9780253205636'] }
  const apply = (other: typeof second) => applyReferenceResolutions(row.work, [src], [{ ...row, isbn: '9780253205636',
    evidence: [{ ...list, entries: [first, other], size: 2 }] }], {})
  expect((await apply(second)).decisions).toHaveLength(1)
  for (const bad of [{ ...second, isbn_13: ['9780253205637'] }, { ...second, isbn_13: ['9780198807605'] },
    { ...second, publishers: first.publishers }]) expect((await apply(bad)).decisions).toHaveLength(0)
})

it('requires editors and keeps their role explicit', async () => {
  const cited = { ...original, title: 'Javne politike u državama članicama', authors: 'Župan, Ana / Knez, Ivan' }
  const doi = '10.1000/x'
  const proposal: ReferenceResolution = { work: row.work, id: src.id, original: cited, provider: 'crossref',
    url: 'https://doi.org/'+doi, doi, proposed: { ...cited, authors: 'Ana Župan; Ivan Knez (ur.)' } }
  const editor = [{ given: 'Ana', family: 'Župan' }, { given: 'Ivan', family: 'Knez' }]
  const run = (changes: object) => applyReferenceResolutions(row.work, [{ ...cited, id: 'a' }], [proposal], {
    'https://api.crossref.org/works/10.1000%2fx': { checkedAt: list.checkedAt, body: { message: { DOI: doi,
      ...{ title: [cited.title], type: 'edited-book', ISBN: ['9780253205636'], publisher: 'Akademska naklada',
        editor, issued: { 'date-parts': [[2019]] }, ...changes } } } },
  })
  expect((await run({})).sources[0].authors).toBe('Ana Župan; Ivan Knez (ur.)')
  for (const bad of [{ editor: [...editor].reverse() }, { author: editor }, { ISBN: [] }, { publisher: 'Druga naklada' }]) {
    expect((await run(bad)).decisions).toEqual([])
  }
})
