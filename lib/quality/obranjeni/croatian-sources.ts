import { createHash } from 'node:crypto'
import type { ObranjeniSource } from './checks'
import type { DocumentSnapshot } from './document-identity'
import { checkOfficialAct, type GazetteRecord } from '../../academic/official-act'

interface Entry {
  work: string
  id: string
  title: string
  authors: string
  year: string
  provider: string
  checkedAt: string
  url: string
  journal?: string
  issue?: string
  documentAuthors?: string
  documentAuthorProof?: { page:number; excerpts:string[]; sha256:string; textSha256:string; url:string }
  doi?: string
}
const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function names(value: string) {
  const people = value.split(/\s*;\s*|\s+(?:i|and|&)\s+/iu)
  return people.map(person => normalize(person.split(',').reverse().join(' '))).join(';')
}

// Allow common FPZG citation layouts only with a corroborating journal and issue.
function journalCitation(source: ObranjeniSource, row: Entry, title: string) {
  const journal = normalize((row.journal ?? '').split(':')[0])
  const issue = normalize(row.issue ?? '')
  const target = normalize(row.title)
  if (row.provider !== 'hrcak' || journal.length < 6 || !issue || target.length < 24) return false
  if (title !== target && !title.startsWith(target + ' ' + journal + ' ')) return false
  const rest = normalize(title.slice(target.length) + ' ' + (source.venue ?? '')).replace(/ \d+ \d+$/,'').replace(/^u /, '')
  if (!rest.startsWith(journal + ' ')) return false
  const numbers = rest.slice(journal.length).split(/ (?:pp|str) /)[0]
  if (!(' ' + numbers.trim() + ' ').includes(' ' + issue + ' ')) return false
  const people = (source.authors ?? '').split(/\s*[;/]\s*|\s+i\s+/iu).flatMap(part => {
    const parts = part.split(',')
    if (parts.length === 4) return [parts.slice(0,2).join(','),parts.slice(2).join(',')]
    return [part]
  })
  const catalogue = row.authors.split(';').map(normalize)
  return people.length === catalogue.length && people.every((person, i) => {
    if (names(person) === catalogue[i]) return true
    const parts = person.split(',').map(normalize)
    return parts.length === 2 && parts[0].length >= 3 && parts[1].length === 1 &&
      catalogue[i].startsWith(parts[1]) && catalogue[i].slice(catalogue[i].indexOf(' ') + 1) === parts[0]
  })
}

function matches(source: ObranjeniSource, row: Entry, acts: Record<string, GazetteRecord>, doc?: DocumentSnapshot[string]) {
  if (!Number.isFinite(Date.parse(row.checkedAt))) return false
  if (row.provider === 'narodne-novine') {
    const record = acts[row.url]
    return !!record && record.title === row.title && record.authority === row.authors &&
      checkOfficialAct(source, row.url, record)?.status === 'verified'
  }
  const title = normalize(source.title || '').replace(/ (?:diplomski|završni|magistarski) rad$/, '')
  const author = names(source.authors || '')
  if (title.length < 12 || !author ||
      ((normalize(row.title) !== title || author !== names(row.authors)) && !journalCitation(source, row, title) && !bylineMatch(source,row,doc)) ||
      !/^\d{4}$/.test(row.year) || row.year !== source.year?.replace(/[a-z]$/, '')) return false
  return (row.provider === 'hrcak' && /^https:\/\/hrcak\.srce\.hr\/[1-9]\d*$/.test(row.url)) ||
    (row.provider === 'dabar' && /^https:\/\/urn\.nsk\.hr\/urn:nbn:hr:\d+:\d+$/.test(row.url))
}

const fold = (text: string) => normalize(text).normalize('NFD').replace(/\p{M}/gu,'')
function alternateTitle(doc: DocumentSnapshot[string], title: string) {
  const ocr = (doc as {ocr?:{engine:string;alternateHeader?:string; pages:{page:number;accepted:boolean;textSha256:string}[]}}).ocr
  if (ocr?.engine !== 'tesseract' || !ocr.alternateHeader || title.length < 20) return false
  const hash = createHash('sha256').update(doc.text.split('\f',1)[0]).digest('hex')
  return ocr.pages.some(p => p.page === 1 && p.accepted && p.textSha256 === hash)
    && (' '+fold(ocr.alternateHeader)+' ').includes(' '+fold(title)+' ')
}

// A disagreement in catalogue spelling needs first-page evidence for each name.
function printedCredits(row:Entry, doc?:DocumentSnapshot[string]) {
  const proof = row.documentAuthorProof
  if (!row.documentAuthors || !proof || row.provider !== 'hrcak' || doc?.kind !== 'PDF'
    || proof.page !== 1 || proof.url !== doc.url || doc.sha256 !== proof.sha256
    || !/^https:\/\/hrcak\.srce\.hr\/file\/\d+$/.test(doc.url)
    || createHash('sha256').update(doc.text).digest('hex') !== proof.textSha256) return row
  const header = doc.text.split('\f',1)[0].slice(0,4800)
  const people = row.documentAuthors.split(';').map(normalize)
  if (!normalize(header).includes(normalize(row.title)) || people.length !== row.authors.split(';').length ||
    people.length !== proof.excerpts.length || !people.every((name,i) =>
      name.length >= 5 && name === normalize(proof.excerpts[i]) && header.includes(proof.excerpts[i]))) return row
  const listed = row.authors.split(';').map(normalize)
  if (people.some((person,i)=>!sameOrMissingLetter(listed[i],person))) return row
  return { ...row, authors:row.documentAuthors, printed:true }
}

function sameOrMissingLetter(a:string,b:string) {
  if (a===b) return true
  const [short,long] = a.length < b.length ? [a,b] : [b,a]
  if (short.length < 9 || long.length !== short.length + 1 || short.split(' ')[0] !== long.split(' ')[0]) return false
  return [...long].some((_,i)=>long.slice(0,i)+long.slice(i+1)===short)
}

function bylineMatch(source:ObranjeniSource,row:Entry,doc?:DocumentSnapshot[string]) {
  if (!('printed' in row) || !row.printed || !doc || normalize(source.title || '')!==normalize(row.title)) return false
  const parts=(source.authors||'').replaceAll('/', ';').split(',')
  const author = parts.length===4 && !parts.join('').includes(';') ?
    names(parts.slice(0,2).join(','))+';'+names(parts.slice(2).join(',')) : names(parts.join(','))
  const credits=names(row.authors)
  if (author.split(';').sort().join(';')===credits.split(';').sort().join(';')) return true
  const header = normalize(doc.text.split('\f',1)[0].slice(0,1200))
  const journal = normalize((row.journal||'').split(':')[0])
  const institution = normalize((source.venue||'').split('.')[0])
  return !credits.includes(';') && sameOrMissingLetter(credits,author) && institution.length>=16 &&
    header.includes(institution) && journal.length>=8 && header.startsWith(journal+' ') &&
    header.slice(0,120).includes(' '+row.year+' ')
}

/** A PDF needs a catalogue receipt and its own identity checks. Never follow input URLs. */
export function resolveCroatianSources(work: string, input: ObranjeniSource[], entries: Entry[],
  records: Record<string, GazetteRecord>, snapshots: DocumentSnapshot) {
  const decisions = []
  const documents: DocumentSnapshot = {}
  const sources: ObranjeniSource[] = []
  for (const source of input) {
    sources.push(source)
    if (!source.id) continue
    const key = source.urlOrDoi || source.url || ''
    if (key.startsWith('https://doi.org/')) {
      const doi = key.slice(16).toLowerCase()
      const copies = entries.filter(r=>r.work===work && r.id===source.id && r.provider==='hrcak' &&
        r.doi?.toLowerCase()===doi && /^https:\/\/hrcak\.srce\.hr\/\d+$/.test(r.url))
      if (copies.length===1) {
        const item = copies[0]
        const doc = snapshots[item.url] as (DocumentSnapshot[string] & {landingPage?:string; evidenceUrl?:string}) | undefined
        if (doc?.kind==='PDF' && doc.landingPage===item.url && doc.evidenceUrl===doc.url &&
            /^https:\/\/hrcak\.srce\.hr\/file\/\d+$/.test(doc.url) &&
            normalize(doc.text.slice(0,4800)).includes(normalize(item.title)) &&
            doc.text.slice(0,4800).toLowerCase().match(/10\.\d{4,9}\/[-a-z0-9._();/:]+/g)?.some(d=>d.replace(/[.,;]+$/, '')===doi)) documents[key]=doc
      }
    }
    if (source.url || source.doi || source.urlOrDoi) continue
    const hits = entries.filter(row => row.work === work && row.id === source.id)
      .map(row => printedCredits(row, snapshots[row.url])).filter(row => matches(source, row, records, snapshots[row.url]))
    if (new Set(hits.map(r => r.url)).size !== 1) continue
    const row = hits[0]
    const doc = snapshots[row.url] as (DocumentSnapshot[string] & { landingPage?: string; evidenceUrl?: string }) | undefined
    let url = row.url
    if (doc && doc.landingPage === row.url && doc.evidenceUrl === doc.url) {
      if (row.provider === 'hrcak' && doc.kind === 'PDF' && /^https:\/\/hrcak\.srce\.hr\/file\/\d+$/.test(doc.url)
          && (normalize(doc.text.slice(0, 4800)).includes(normalize(row.title)) || alternateTitle(doc, row.title))) {
        url = doc.url
        documents[url] = doc
      } else if (row.provider === 'dabar' && doc.kind === 'PDF' &&
          /^https:\/\/(?:[a-z0-9-]+\.)*(?:unizg|srce|fpzg)\.hr\//.test(doc.url) &&
          doc.text.split('\f', 1)[0].split(/\s+/).includes(row.url)) {
        documents[url] = { ...doc, url }
      } else if (row.provider === 'narodne-novine' && doc.url === url &&
          (records[url] as GazetteRecord & { sha256?: string }).sha256 === doc.sha256) {
        documents[url] = doc
      }
    }
    sources[sources.length - 1] = { ...source, urlOrDoi: url, verified: false }
    decisions.push({ id: source.id, status: 'croatian_link', url, provider: row.provider, catalogue: row.url })
  }
  return { decisions, documents, sources }
}

interface CatalogSuggestion {
  work: string
  id: string
  original: { title: string; authors: string; year: string; venue: string }
  url: string
  provider: string
  catalogTitle: string
  catalogYear: string
  catalogAuthors: string
  checkedAt: string
  publisher?: string
  workUrl?: string
  corroboratingUrls?: string[]
}

/** Additional operator-supplied exports are locators only, never evidence of a claim. */
export function addCatalogAddresses(work: string, input: ObranjeniSource[], suggestions: CatalogSuggestion[]) {
  const decisions = []
  const sources: ObranjeniSource[] = []
  for (const source of input) {
    sources.push(source)
    if (!source.id || source.url || source.urlOrDoi || source.doi) continue
    const hits = suggestions.filter(r => r.work === work && r.id === source.id &&
      (['title','authors','year','venue'] as const).every(k => r.original[k] === (source[k] ?? '')) &&
      !!r.original.title && !!r.original.authors && names(r.catalogAuthors) === names(r.original.authors) &&
      normalize(r.catalogTitle) === normalize(r.original.title) && /^\d{4}$/.test(r.catalogYear) &&
      r.catalogYear === r.original.year && Number.isFinite(Date.parse(r.checkedAt)))
    const editions = hits.filter(r => r.provider === 'openlibrary' && r.publisher && r.workUrl &&
      /^https:\/\/openlibrary\.org\/works\/OL[1-9]\d*W$/.test(r.workUrl) &&
      /^https:\/\/openlibrary\.org\/books\/OL[1-9]\d*M$/.test(r.url) &&
      normalize(r.original.venue).includes(normalize(r.publisher).replace(/^naklada /, '')))
    const links = editions.length ? editions : hits.filter(r => r.corroboratingUrls?.includes(r.url) &&
      ((r.provider === 'openalex' && /^https:\/\/openalex\.org\/W[1-9]\d*$/.test(r.url)) ||
       (r.provider === 'openaire' && /^https:\/\/explore\.openaire\.eu\/search\/publication\?articleId=[a-zA-Z0-9_]+::[a-fA-F0-9]{32}$/.test(r.url))))
    if (links.length !== 1) continue
    const hit = links[0]
    sources[sources.length - 1] = { ...source, urlOrDoi: hit.url, verified: false }
    decisions.push({ id: source.id, status: 'catalog_only', url: hit.url, provider: hit.provider, publisher: hit.publisher })
  }
  return { decisions, sources }
}
