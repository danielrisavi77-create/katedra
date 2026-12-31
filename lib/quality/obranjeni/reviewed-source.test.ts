import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { reviewedSource } from './reviewed-source'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const source = {
  work: 'dabar-fpzg-1234', id: 'src-1', title: 'Građani i grad', authors: 'Ivić, Ana',
  year: '2018a', urlOrDoi: 'https://example.org/study', venue: 'Časopis 1',
}
const text = 'Građani   i grad\nIvić, Ana — Časopis 1\n2018.'
const doc = { text, url: source.urlOrDoi, sha256: digest('raw'), textSha256: digest(text) }
const fields = { title: true, author: true, year: true }
const receipt = {
  work: source.work, id: source.id, documentUrl: doc.url, sha256: doc.sha256,
  textSha256: doc.textSha256, status: 'confirmed', fields,
  sourceHash: '03484d1dcce3d11029f79f4495340add811b148e399a2447a6cda75394b0b781',
  anchors: ['Građani i grad', 'Ivić, Ana — Časopis 1'], locator: 'str. 1',
  note: 'Prva stranica navodi autoricu, naslov i godinu izdanja.',
}

it('keeps partial and conflicting decisions separate from full bibliographic reviews', () => {
  expect(reviewedSource(source, doc, receipt)).toEqual({ status: 'reviewed', reasons: [] })
  for (const status of ['partial', 'conflict']) {
    expect(reviewedSource(source, doc, { ...receipt, status, fields: { ...fields, year: false } }).status).toBe(status)
  }
})

it('rejects missing data, changed scope and inconsistent confirmations', () => {
  for (const key of Object.keys(source)) {
    expect(reviewedSource({ ...source, [key]: 'changed' }, doc, receipt).status).toBe('invalid')
  }
  for (const [key, value] of Object.entries(doc)) {
    expect(reviewedSource(source, { ...doc, [key]: value + ' ' }, receipt).status).toBe('invalid')
  }
  for (const key of Object.keys(receipt)) {
    expect(reviewedSource(source, doc, { ...receipt, [key]: null }).status).toBe('invalid')
  }
  for (const change of [
    { documentUrl: 'https://example.org/other' }, { status: 'reviewed' }, { fields: { ...fields, year: 1 } },
    { fields: { ...fields, title: false } }, { note: 'kratko' }, { locator: ' ' },
  ]) expect(reviewedSource(source, doc, { ...receipt, ...change }).status).toBe('invalid')
})

it('requires distinct literal anchors', () => {
  for (const other of ['Građani   i grad', 'Građani i', 'i grad Ivić', 'Ivić', 'Ivić Ana', 'x'.repeat(381)]) {
    const anchors = ['Građani i grad', other]
    expect(reviewedSource(source, doc, { ...receipt, anchors }).reasons).toEqual(['invalid_anchors'])
  }
})

it('binds the snapshot URL after DOI resolution and flags DOI contradictions', () => {
  const linked = { ...source, urlOrDoi: 'https://doi.org/10.1000/a' }
  const { id, title, authors, year, urlOrDoi, venue } = linked
  const r = { ...receipt, sourceHash: digest(JSON.stringify([id, title, authors, year, urlOrDoi, venue, ''])) }
  expect(reviewedSource(linked, doc, r).status).toBe('reviewed')
  const conflict = { ...doc, metadata: { citation_doi: '10.1000/b' } }
  expect(reviewedSource(linked, conflict, r).status).toBe('conflict')
  expect(reviewedSource(linked, { ...doc, url: 'https://example.org/other' }, r).status).toBe('invalid')
})
