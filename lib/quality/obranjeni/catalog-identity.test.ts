import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { catalogIdentity } from './catalog-identity'

const url = 'https://library.example/publication'
const source = { title: 'Regions: The local dimension', authors: 'Horvat, Ana', year: '2015', urlOrDoi: url }
const entry = ['citation_title: Regions: Local dimension', 'citation_author: Horvat, Ana',
  'citation_publication_date: 2015', 'citation_pdf_url: ' + url].join('\n')
const stamp = (text: string) => ({ text, sha256: 'a'.repeat(64), textSha256: createHash('sha256').update(text).digest('hex') })
function copy(text = source.title + '\nAna Horvat', catalog = entry, link = url + '/catalog') {
  return { ...stamp(text), url, title: '', kind: 'PDF', checkedAt: '2026-01-01', metadata: { catalog: { ...stamp(catalog), url: link } } }
}

it('links the catalog to the specific PDF and verifies the spelling on its title page', () => {
  expect(catalogIdentity(source, copy())).toBe(true)
  expect(catalogIdentity(source, copy('Different paper\nAna Horvat'))).toBe(false)
  expect(catalogIdentity(source, copy(undefined, entry + '2'))).toBe(false)
  expect(catalogIdentity(source, copy(undefined, entry, 'https://other.example/catalog'))).toBe(false)
  expect(catalogIdentity(source, copy(undefined, entry + '\ncitation_author: Ivan Novak'))).toBe(false)
  expect(catalogIdentity({ ...source, year: '2014' }, copy())).toBe(false)
  expect(catalogIdentity({ ...source, authors: 'Horvat, Iva' }, copy())).toBe(false)
  const altered = copy()
  altered.metadata.catalog.text += '!'
  expect(catalogIdentity(source, altered)).toBe(false)
})

it('checks edition, journal and page range of accepted copies', () => {
  const title = 'Regions. Civic Studies 2 (1), 3–8. Prihvaćeni rukopis'
  const head = 'Version: Accepted (Refereed) Citation: Horvat, A. (2015) Regions – Civic Studies 2(1), pp.3–8 © 2015'
  const cat = ['DC.title: Regions', 'DC.creator: Horvat, Ana', 'DC.date: 2015', 'DC.identifier: ' + url,
    'DC.identifier: Horvat, Ana (2015) Regions. Civic Studies 2 (1), pp. 3-8. ISSN'].join('\n')
  expect(catalogIdentity({ ...source, title }, copy(head, cat))).toBe(true)
  expect(catalogIdentity({ ...source, title }, copy(head.replace('3–8', '3–9'), cat))).toBe(false)
})

it('requires a report citation and a matching contents entry for a chapter', () => {
  const citation = { ...source, authors: 'Public Institute', title: '2. Regions' }
  const doc = copy('Report | July 3, 2015\nLocal issues\n2. Regions\nText',
    'RECOMMENDED CITATION\nPublic Institute, July, 2015, “Local issues”\n2. Regions...... 7')
  const web = { ...doc, kind: 'HTML', metadata: { ...doc.metadata, 'og:title': citation.title,
    'og:site_name': citation.authors, 'article:published_time': '2015-07-03' } }
  expect(catalogIdentity(citation, web)).toBe(true)
  expect(catalogIdentity({ ...citation, authors: 'Some Institute' }, web)).toBe(false)
})

it('ties OCR credits to the same file, ISBN, heading and copyright year', () => {
  const venue = 'Uni Press. ISBN 978-1-4028-9462-6'
  const cover = 'Cover\fRegions: The local dimension\nUni Press\f' + venue + '\n© Uni Press, April 2015'
  const doc = copy(cover, cover + '\nAcknowledgements\nThis manual was written by Ana Horvat.', url)
  expect(catalogIdentity({ ...source, venue }, doc)).toBe(true)
  expect(catalogIdentity({ ...source, venue, title: 'Regions' }, doc)).toBe(false)
  expect(catalogIdentity({ ...source, venue, year: '2016' }, doc)).toBe(false)
  doc.metadata.catalog.sha256 = 'f'.repeat(64)
  expect(catalogIdentity({ ...source, venue }, doc)).toBe(false)
})
