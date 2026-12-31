import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { mergeFullText } from './fulltext-snapshots'

const key = 'https://doi.org/10.1000/a'
const sources = [{ urlOrDoi: key + 'B' }]
const doc = { url: 'https://example.org/p.pdf', kind: 'PDF', title: '', text: 'page', pages: ['page'], metadata: {},
  checkedAt: '2026-01-01T00:00:00Z', sha256: 'a'.repeat(64), textSha256: createHash('sha256').update('page').digest('hex') }
it('joins DOI case variants only for cited works and keeps the original download URL', () => {
  expect(mergeFullText({}, [{ [key+'b']: doc, [key]: doc }], sources)).toEqual({ [key+'B']: doc })
})
it('refuses changed text, page maps, conflicting bytes and unrelated direct addresses', () => {
  for (const change of [{ text: 'changed' }, { pages: [] }, { url: 'file:///local' }]) {
    expect(() => mergeFullText({}, [{ [key+'b']: { ...doc, ...change } }], sources)).toThrow()
  }
  expect(() => mergeFullText({ [key+'B']: doc }, [{ [key+'b']: { ...doc, sha256: 'b'.repeat(64) } }], sources)).toThrow()
  expect(() => mergeFullText({}, [{ 'https://example.org/x': doc }], [{ urlOrDoi: 'https://example.org/x' }])).toThrow()
})
