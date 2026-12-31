import { expect, it } from 'vitest'
import fixture from './document-fixture.json'
import { documentIdentity } from './document-identity'
import { auditSources } from './source-audit'

const { source, doc } = fixture
it.each(fixture.cases)('$label', test => {
  const cited = { ...source, ...test.source }
  const snapshots = { [cited.urlOrDoi]: { ...doc, ...test.doc } }
  expect(documentIdentity(cited, snapshots)?.status).toBe(test.expected)
})

it('rejects a byline in prose and a publication year inferred from a title', () => {
  const text = 'Civic participation in cities 2020\nWe thank Ana Horvat for comments.\nReferences\nAna Horvat\nPublished: 2020'
  expect(documentIdentity({ ...source, title: 'Civic participation in cities 2020', urlOrDoi: doc.url },
    { [doc.url]: { ...doc, text, textSha256: undefined } })).toMatchObject({ titleMatch: true, authorMatch: false, yearMatch: false, status: 'needs_review' })
})

it('flags competing editions and refuses a conflicting DOI even on the same host', () => {
  const docs = { [source.urlOrDoi]: { ...doc, metadata: { citation_online_date: '2021' } } }
  expect(documentIdentity(source, docs)).toMatchObject({ editionAmbiguous: true, status: 'needs_review' })
  expect(documentIdentity({ ...source, doi: '10.1100/another' }, docs)?.status).toBe('blocked')
})

it('keeps registry conflicts and retractions authoritative, never returns the full text or checks claims', async () => {
  const docs = { [source.urlOrDoi]: doc }
  const [result] = await auditSources([{ ...source, verified: true }], {}, {}, docs)
  expect(result).toMatchObject({ verified: true, verification: { method: 'document_snapshot' }, claimSupport: 'not_checked' })
  expect(JSON.stringify(result)).not.toContain('large cities')
  const message = { DOI: '10.1100/city', title: [source.title], author: [{ family: 'Horvat', given: 'Ana' }], issued: { 'date-parts': [[2020]] } }
  for (const mismatch of [{ title: ['Other'] }, { relation: { 'is-retracted-by': {} } }]) {
    const records = { 'https://api.crossref.org/works/10.1100%2fcity': { checkedAt: doc.checkedAt, body: { message: { ...message, ...mismatch } } } }
    const [item] = await auditSources([source], records, {}, docs)
    expect(item).toMatchObject({ verified: false, verification: { method: 'crossref' }, documentAudit: { status: 'verified' } })
  }
})

it('cannot replace an official act record with a document snapshot', async () => {
  const url = 'https://narodne-novine.nn.hr/clanci/sluzbeni/2020_01_1_1.html'
  const [item] = await auditSources([{ ...source, urlOrDoi: url }], {}, {}, { [url]: { ...doc, url } })
  expect(item.verified).toBe(false)
})

it('separates journal issue year from online publication and ignores acceptance dates', () => {
  const text = doc.text.replace('Published: 2020', 'Journal (2020) 3:1–14\nAccepted: 1 May 2018 / Published online: 10 January 2019')
  const result = documentIdentity(source, { [source.urlOrDoi]: { ...doc, text, textSha256: undefined } })
  expect(result).toMatchObject({ status: 'needs_review', editionAmbiguous: true, publicationYears: ['2020', '2019'] })
})

it('matches a gazette suffix and date only against the gazette header', () => {
  const url = 'https://narodne-novine.nn.hr/clanci/sluzbeni/2020_01_1_1.html'
  const s = { title: 'Zakon o moru, NN 1/20', authors: 'Hrvatski sabor', year: '2020', urlOrDoi: url }
  const text = 'Zakon o moru\nNN 1/2020 (3.1.2020.), Zakon o moru\nHRVATSKI SABOR'
  const docs = { [url]: { ...doc, url, text, textSha256: undefined } }
  expect(documentIdentity(s, docs)).toMatchObject({ issueMatch: true, yearMatch: true })
  expect(documentIdentity({ ...s, title: 'Zakon o moru, NN 2/20' }, docs)).toMatchObject({ issueMatch: false, status: 'needs_review' })
})

it('anchors HTML credits and a dated site suffix to the article heading', () => {
  const title = 'Annual meeting'
  const metadata = { 'og:site_name': 'City Events', 'og:title': title + ' - City Events', 'article:published_time': '2020-05-04T10:00:00Z' }
  const text = 'Search\n' + title + '\nBy Ana Horvat, published on 04.05.2020\nReport'
  const html = { ...doc, kind: 'HTML', metadata, text, textSha256: undefined }
  const cite = { ...source, urlOrDoi: doc.url, title: title + '. City Events, 4. svibnja' }
  expect(documentIdentity(cite, { [doc.url]: html })?.status).toBe('verified')
  expect(documentIdentity({ ...cite, title: title + '. City Events, 5. svibnja' }, { [doc.url]: html })?.status).toBe('needs_review')
  expect(documentIdentity({ ...cite, authors: 'City Events' }, { [doc.url]: html })?.status).toBe('needs_review')
})

it('requires explicit institutional release context, not merely a site name', () => {
  const title = 'Public statement'
  const metadata = { 'og:site_name': 'City Council', 'og:title': title, 'article:published_time': '2020-05-04T10:00:00Z' }
  const text = title + '\nNews Release\nCity Council issued a statement today.'
  const html = { ...doc, kind: 'HTML', metadata, text, textSha256: undefined }
  const cite = { ...source, urlOrDoi: doc.url, title, authors: 'City Council' }
  expect(documentIdentity(cite, { [doc.url]: html })?.status).toBe('verified')
  expect(documentIdentity(cite, { [doc.url]: { ...html, text: text.replace('News Release', 'Commentary') } })?.status).toBe('needs_review')
  expect(documentIdentity(cite, { [doc.url]: { ...html, metadata: { ...metadata, 'article:author': 'Ana Horvat' } } })?.status).toBe('needs_review')
})

it('uses explicit PDF author credits before generic creator accounts, without promoting collaborators', () => {
  const text = source.title + '\nSplit, 2020.\nIzradili:\nAna Horvat\nSuradnici: Ivan Novak'
  const pdf = { ...doc, text, metadata: { author: 'Desktop' }, textSha256: undefined }
  const cite = { ...source, urlOrDoi: doc.url }
  expect(documentIdentity(cite, { [doc.url]: pdf })?.status).toBe('verified')
  expect(documentIdentity({ ...cite, authors: 'Novak, Ivan' }, { [doc.url]: pdf })?.status).toBe('needs_review')
})

it('separates a registry match from a missing DOI on the alternate copy', async () => {
  const snapshot = { ...doc, text: doc.text.replace(source.urlOrDoi, ''), textSha256: undefined }
  const message = { DOI: '10.1100/city', title: [source.title], author: [{ family: 'Horvat', given: 'Ana' }], issued: { 'date-parts': [[2020]] } }
  const records = { 'https://api.crossref.org/works/10.1100%2fcity': { checkedAt: doc.checkedAt, body: { message } } }
  const [result] = await auditSources([source], records, {}, { [source.urlOrDoi]: snapshot })
  expect(result).toMatchObject({
    verified: true, verification: { method: 'crossref' }, documentAudit: { status: 'needs_review', doiMatch: false },
  })
})

it('requires a valid date, matching body, session number and draft status on minutes', () => {
  const url = 'https://example.edu/zapisnik.pdf'
  const authors = 'Senat Sveučilišta u Zagrebu'
  const title = 'Zapisnik 2. redovite sjednice Senata Sveučilišta u Zagrebu, 15. studenoga 2022.'
  const body = title.replace(', 15.', ' u 354. akademskoj godini (2022./2023.) održane u utorak, 15.')
  const test = (text: string) => documentIdentity({ title, authors, year: '2022', urlOrDoi: url },
    { [url]: { ...doc, kind: 'PDF', title: '', text, url, metadata: {}, textSha256: undefined } })
  expect(test(body)?.status).toBe('verified')
  const proposal = { ...doc, kind: 'PDF', title: '', text: 'Prijedlog ' + body, url, metadata: {}, textSha256: undefined }
  for (const [suffix, expected] of [[' (prijedlog)', 'verified'], [' (nacrt)', 'needs_review']]) {
    expect(documentIdentity({ title: title + suffix, authors, year: '2022', urlOrDoi: url }, { [url]: proposal })?.status).toBe(expected)
  }
  for (const bad of ['Prijedlog ' + body, body.replace('2.', '3.'), body.replace('utorak', 'petak'), body.replace('15.', '31.')]) {
    expect(test(bad)?.status).toBe('needs_review')
  }
})

it('requires a separate article revision, cited season, matching editor metadata and byline', () => {
  const title = 'Public trust'
  const cite = { title, authors: 'Long, Jo', year: '2019', urlOrDoi: doc.url,
    venue: 'Social Encyclopedia. Arhivska inačica iz proljeća 2020.' }
  const metadata = { citation_title: title, citation_publication_date: '2001/01/01', citation_author: cite.authors }
  const text = 'Social Encyclopedia Archive\nSpring 2020 Edition\nPublic trust\nFirst published Mon Jan 1, 2001; substantive revision Mon May 6, 2019\nEssay'
  const snapshot = { ...doc, kind: 'HTML', metadata, title: title + ' (Social Encyclopedia/Spring 2020 Edition)', text, textSha256: undefined }
  const test = (change = {}, page = {}) => documentIdentity({ ...cite, ...change }, { [doc.url]: { ...snapshot, ...page } })?.status
  expect(test()).toBe('verified')
  for (const change of [{ venue: cite.venue.replace('2020', '2021') }, { year: '2018' }, { title: 'Trust' }, { authors: 'Long, Ray' }]) {
    expect(test(change)).not.toBe('verified')
  }
  expect(test({}, { metadata: { ...metadata, 'dc.creator': 'Other' } })).not.toBe('verified')
})

it('rejects a catalogue date without a matching heading, director, release and credited institution', () => {
  const url = 'https://www.kino.ru/catalog/'
  const cite = { title: 'Дом. Filmski katalog, redatelj Ivan Petrov', authors: 'Kino', year: '1970', urlOrDoi: url }
  const text = 'Film\nДом\nРежиссёры: Петров Иван\nDetails\nДата выхода: 1970\nДлительность: 140 мин\nРежиссёры: Петров Иван\nКиноконцерн «Кино» © 2020 Все права защищены'
  const test = (body: string) => documentIdentity(cite, { [url]: { ...doc, kind: 'HTML', title: 'Дом', url, text: body, textSha256: undefined } })?.status
  expect(test(text)).toBe('verified')
  for (const part of ['Петров', 'Кино', 'Дом', '1970']) expect(test(text.replace(part, 'X'))).not.toBe('verified')
})

it('requires the full imprint formula and treats corrected publication as a competing year', () => {
  const test = (line: string) => documentIdentity(source, { [source.urlOrDoi]: { ...doc,
    text: doc.text.replace('Published: 2020', line), textSha256: undefined } })?.status
  expect(test('© Foundation 2020. This book is published open access.')).toBe('verified')
  expect(test('© Foundation 2020.')).toBe('needs_review')
  expect(test('© Foundation 2020, corrected publication 2021. This book is published open access.')).toBe('needs_review')
})

it('uses a Croatian journal masthead, not a received date or a second page', () => {
  const url = 'https://hrcak.srce.hr/file/123'
  const check = (line: string) => documentIdentity({...source,urlOrDoi:url}, {
    [url]: {...doc,url,textSha256:undefined,text:'Civic participation in cities\nAna Horvat\n'+line,metadata:{}},
  })
  for (const line of ['Studije, god. 9, br. 4, 2020, str. 39-51', 'Misao, Vol. XLV, (2020.), br. 2, str. 9–26 9',
    'broj 4 - prosinac 2020. 29','A. Horvat, Naslov, Anali 15 (1) 201-227 (2020)']) {
    expect(check(line)?.status).toBe('verified')
    expect(check('Sažetak\nTekst\f'+line)?.status).not.toBe('verified')
    expect(check(line.replace('2020','2021'))?.status).not.toBe('verified')
  }
  expect(check('Primljeno: prosinac 2020.')?.status).not.toBe('verified')
})

it('checks printed authors and volume date rather than a layout account on Hrčak',()=>{
  const url='https://hrcak.srce.hr/file/123'
  const check=(author:string)=>documentIdentity({...source,urlOrDoi:url},{
    [url]:{...doc,url,textSha256:undefined,metadata:{author:'Layout'},
      text:'Review (1991) v. 37, br. 1, 753-786 (2020) 753\nCivic participation in cities\nDr. sc. '+author+', redoviti profesor\nSažetak'},
  })
  expect(check('Ana Horvat')?.status).toBe('verified')
  expect(check('Dora Novak')?.status).not.toBe('verified')
})
