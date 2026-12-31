import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { archiveAddress, validateOpenFullText } from './open-fulltext'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const key = 'https://doi.org/10.1000/example'
const title = 'Research into local administration'
const url = 'https://hrcak.srce.hr/file/123'
const pages = [title, 'Evidence text '.repeat(130)]
const text = pages.join('\f')
const sha256 = hash('pdf')
const textSha256 = hash(text)
const sources = [{ title, urlOrDoi: key }]
const openEvidence = { via: 'hrcak', title, catalog: title, binding: hash(JSON.stringify([key, url, title, sha256, textSha256, 'hrcak', title])) }
const doc = { kind: 'PDF', title: '', url, evidenceUrl: url, openEvidence, text, pages, sha256,
  textSha256, metadata: {}, checkedAt: '2026-01-01T10:00:00Z' }

it('retains the cited work and never attaches an absent proposed citation', () => {
  expect(validateOpenFullText({ [key]: doc }, sources)).toEqual({ [key]: doc })
  expect(validateOpenFullText({ [key]: doc }, [])).toEqual({})
})
it('rejects altered source titles, excerpts, pages, origins or hashes', () => {
  expect(() => validateOpenFullText({ [key]: doc }, [{ title: 'other', urlOrDoi: key }])).toThrow()
  for (const change of [{ url: url+'4' }, { text: text+'!' }, { pages: [text] }, { sha256: hash('other') },
    { openEvidence: { ...openEvidence, via: 'public' } }]) {
    expect(() => validateOpenFullText({ [key]: { ...doc, ...change } }, sources)).toThrow()
  }
})

it('requires a unique matching archive cover with author and year before filling a missing URL', () => {
  const article = { title, authors: 'Marić, I.', year: '2001' }
  function entry(location: string) {
    const pages = ['Iva Marić\n' + title + '\nC 95\n2001', 'Public article '.repeat(120)]
    const text = pages.join('\f')
    const textSha256 = hash(text)
    const binding = hash(JSON.stringify([location, location, title, sha256, textSha256, 'public', '']))
    return { [location]: { ...doc, pages, text, textSha256, url: location, evidenceUrl: location,
      openEvidence: { title, via: 'public', binding, catalog: '' } } }
  }
  const link = 'https://aei.pitt.edu/197/1/paper.pdf'
  const batch = entry(link)
  expect(archiveAddress(article, batch)).toMatchObject({ verified: false, urlOrDoi: link })
  for (const change of [{ year: '1995' }, { authors: 'Marić, P.' }, { urlOrDoi: key }]) {
    expect(archiveAddress({ ...article, ...change }, batch)).toBeUndefined()
  }
  expect(archiveAddress(article, { ...batch, ...entry(link.replace('197', '198')) })).toBeUndefined()
})
