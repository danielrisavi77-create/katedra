import { expect, it } from 'vitest'
import { unionCatalogueSearch, applyLibraryLinks, isNskRecordUrl, nskRecordUrl, type LibraryRow } from './library-catalog'

const source = {id:'src-1', title:'Istraživanje lokalne uprave', authors:'Novak, Ana i Horvat, Ivan',
  year:'2022',venue:'Zagreb: Naklada.',verified:true}
const row: LibraryRow = {
  work:'test.json',id:source.id,original:{...source},provider:'nsk',recordId:'990000000000109367',
  url:nskRecordUrl('990000000000109367'),checkedAt:'2026-01-01T10:00:00Z',sha256:'a'.repeat(64),
  queryUrl:'https://katalog.nsk.hr/view/sru/385BUKINET_ZANSK?operation=searchRetrieve&version=1.2&recordSchema=marcxml&query=alma.title%3D%22istra%C5%BEivanje+lokalne+uprave%22&maximumRecords=50',
  title:source.title,mainTitle:source.title,subtitle:'',authors:'Novak, Ana; Horvat, Ivan',
  byline:'Ana Novak, Ivan Horvat.',year:'2022',years:['2022'],venue:'Naklada',publisher:'Naklada',
  edition:'',isbn:'',issue:'',complete:true,
}

it('preserves the source and grants only an NSK catalogue URL, never verification', () => {
  const match=applyLibraryLinks(row.work,[source],[row])
  expect(match.sources[0]).toEqual({...source,urlOrDoi:row.url,verified:false})
  expect(match.decisions).toEqual([{id:source.id,provider:'nsk',status:'catalog_only',url:row.url}])
  expect(source.verified).toBe(true)
  expect(isNskRecordUrl(row.url)).toBe(true)
  expect(isNskRecordUrl(row.url+'&other=true')).toBe(false)
  expect(() => nskRecordUrl('123&query=other')).toThrow()
})

it('rejects altered, ambiguous, stale and incomplete records', () => {
  for (const change of [{recordId:'990000000000109368'},{url:row.url.replace('nsk.hr','other.hr')},
    {authors:'Horvat, Ivan; Novak, Ana'}, {authors:'Novak, Ana'}, {year:'2023'},
    {years:['2022','2023']}, {checkedAt:'invalid'}, {title:'Drugi naslov'},
    {edition:'2. izd.'}, {work:'other.json'}, {complete:false},{sha256:''}]) {
    expect(applyLibraryLinks(row.work,[source],[{...row,...change}]).decisions,JSON.stringify(change)).toEqual([])
  }
  expect(applyLibraryLinks(row.work,[source],[row,row]).decisions).toEqual([])
  for (const change of [{authors:'Novak, Ana'}, {id:'src-2'}, {url:'https://example.org'},
    {doi:'10.1234/abc'}, {urlOrDoi:'x'}, {venue:'Izmjena'}]) {
    expect(applyLibraryLinks(row.work,[{...source,...change}],[row]).decisions).toEqual([])
  }
})

it('accepts initials or an explicit byline variant only with independent venue corroboration', () => {
  const abbreviated={...source,authors:'Novak, A.; Horvat, I.'}
  const hit={...row,original:abbreviated}
  expect(applyLibraryLinks(row.work,[abbreviated],[hit]).decisions).toHaveLength(1)
  expect(applyLibraryLinks(row.work,[abbreviated],[{...hit,publisher:'',venue:''}]).decisions).toEqual([])
  const expanded={...row,authors:'Novak Jurković, Ana; Horvat, Ivan'}
  expect(applyLibraryLinks(row.work,[source],[expanded]).decisions).toHaveLength(1)
  expect(applyLibraryLinks(row.work,[source],[{...expanded,byline:''}]).decisions).toEqual([])
})

it('accepts a specifically cited joint publisher only when the place agrees', () => {
  const cited={...source,venue:'Zagreb: Filozofski fakultet.'}
  const text='Filozofski fakultet ; Drugi izdavač'
  const joint={...row,original:cited,venue:text,publisher:text,
    imprints:[{place:'Zagreb',publisher:'Filozofski fakultet'},{place:'Split',publisher:'Drugi izdavač'}]}
  expect(applyLibraryLinks(row.work,[cited],[joint]).decisions).toHaveLength(1)
  expect(applyLibraryLinks(row.work,[cited],[{...joint,imprints:[{place:'Split',publisher:'Filozofski fakultet'}]}]).decisions).toEqual([])
})

it('requires agreement with an explicitly cited journal and page range', () => {
  const cited={...source,venue:'Časopis društva, 12 (2022), 27–45.'}
  const article={...row,original:cited,venue:'Časopis društva',publisher:'',issue:'12 (2022), str. 27-45'}
  expect(applyLibraryLinks(row.work,[cited],[article]).decisions).toHaveLength(1)
  const serial={...article,venue:'Časopis društva (1991)'}
  expect(applyLibraryLinks(row.work,[cited],[serial]).decisions).toHaveLength(1)
  expect(applyLibraryLinks(row.work,[cited],[{...serial,issue:''}]).decisions).toEqual([])
  for (const change of [{venue:'Časopis za povijest'},{issue:'12 (2022), str. 28-45'}]) {
    expect(applyLibraryLinks(row.work,[cited],[{...article,...change}]).decisions).toEqual([])
  }
})

it('separates union-catalogue searches from persistent record addresses',()=>{
  const link=unionCatalogueSearch('Odgovornost & demokracija, 2021?')!
  expect(new URL(link).searchParams.get('query')).toBe('title,contains,Odgovornost demokracija 2021')
  expect(isNskRecordUrl(link)).toBe(false)
  expect(unionCatalogueSearch('')).toBeNull()
})
