import { expect, it } from 'vitest'
import { resolveCroatianSources } from './croatian-sources'

const source = { id: 'a', title: 'Politika u Hrvatskoj', authors: 'Horvat, Ana', year: '2021' }
const record = { ...source, work: 'x.json', authors: 'Ana Horvat', url: 'https://hrcak.srce.hr/321', provider: 'hrcak', checkedAt: '2026-01-01T00:00:00Z' }
it('links only one exact Croatian catalogue record and never promotes it to verification', () => {
  const resolve = (rows: typeof record[]) => resolveCroatianSources(record.work, [source], rows, {}, {})
  expect(resolve([record]).sources[0]).toEqual({ ...source, urlOrDoi: record.url, verified: false })
  for (const bad of [{ year:'2022' }, { authors:'Ivo Horvat' }, { work:'y.json' }, { url:'https://hrcak.srce.hr.evil/3' }]) {
    expect(resolve([{ ...record, ...bad }]).decisions).toEqual([])
  }
  expect(resolve([record, { ...record, url: record.url+'1' }]).decisions).toEqual([])
  expect(resolveCroatianSources(record.work, [{ ...source, doi: 'original' }], [record], {}, {}).decisions).toEqual([])
})

import { addCatalogAddresses } from './croatian-sources'
it('rejects stale catalogue addresses and refuses conflicts', () => {
  const url = 'https://openalex.org/W123'
  const item = { ...record, url, provider: 'openalex', original: { ...source, venue: '' },
    catalogAuthors: record.authors, catalogTitle: record.title, catalogYear: record.year, corroboratingUrls:[url] }
  const check = (entries: typeof item[]) => addCatalogAddresses(record.work, [source], entries)
  expect(check([item]).sources[0]).toMatchObject({ verified: false, urlOrDoi:url })
  expect(check([item, item]).decisions).toEqual([])
  expect(check([{ ...item, catalogYear: '2019' }]).decisions).toEqual([])
})

it('accepts a pasted journal suffix and initials only for the corresponding issue and author', () => {
  const journal = 'Politička misao'
  const title = 'Političke stranke u Hrvatskoj'
  const entry = { ...record, journal, title, issue:'4' }
  const pasted = { ...source, title:title + ', Politička misao 41(4): 47-51', authors:'Horvat, A.' }
  const check = (item: typeof entry) => resolveCroatianSources(record.work,[pasted],[item],{},{}).decisions
  expect(check(entry)).toHaveLength(1)
  for (const change of [{authors:'Ivo Horvat'}, {issue:'5'}, {journal:'Politika'}, {year:'2022'}]) {
    expect(check({...entry,...change})).toHaveLength(0)
  }
})

import { createHash } from 'node:crypto'
it('recognizes a thin title from a second OCR pass without inserting it into the article', () => {
  const title='Gospodarstvo i javna potrošnja'
  const text='Ana Horvat\nRezultati analize'
  const hash=createHash('sha256').update(text).digest('hex')
  const url='https://hrcak.srce.hr/file/123'
  const check=(textSha256:string)=>{
    const doc={url,kind:'PDF',landingPage:record.url,evidenceUrl:url,text,title:'',metadata:{},sha256:'c'.repeat(64),
      checkedAt:record.checkedAt,ocr:{engine:'tesseract',alternateHeader:'Gospodarstvo i javna potrosnja',
        pages:[{page:1,accepted:true,textSha256}]}}
    return resolveCroatianSources(record.work,[{...source,title}],[{...record,title}],{},{[record.url]:doc})
  }
  expect(check(hash).documents[url].text).toBe(text)
  expect(check('invalid').documents).toEqual({})
})

it('accepts a spelling conflict only when the PDF contains the authors and is bound to the proof',()=>{
  const title='Novi razvoj međunarodne politike'
  const authors='Ana Horvat; Luka Maksuti'
  const url='https://hrcak.srce.hr/file/123'
  const text=title+'\nAna Horvat\nLuka Maksuti'
  const doc={url,kind:'PDF',landingPage:record.url,evidenceUrl:url,text,title:'',metadata:{},sha256:'c'.repeat(64),checkedAt:record.checkedAt}
  const proof={url,page:1,excerpts:authors.split('; '),sha256:doc.sha256,textSha256:createHash('sha256').update(text).digest('hex')}
  const check=(sha256:string)=>resolveCroatianSources(record.work,[{...source,title,authors:'Horvat, Ana / Maksuti, Luka'}],
    [{...record,title,authors:'Ana Horvat; Luka Maksmuti',documentAuthors:authors,documentAuthorProof:{...proof,sha256}}],{},{[record.url]:doc})
  expect(check(doc.sha256).decisions).toHaveLength(1)
  expect(check('other').decisions).toHaveLength(0)
})
