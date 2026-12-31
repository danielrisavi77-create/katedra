import type { ObranjeniSource } from './checks'

/** SRU rows from the operator's separate catalogue cache, never from a manuscript. */
export interface LibraryRow {
  work: string
  id: string
  oldId?: string
  original: { title: string; authors: string; year: string; venue?: string }
  provider: 'nsk'
  recordId: string
  url: string
  checkedAt: string
  sha256: string
  queryUrl: string
  title: string
  mainTitle: string
  subtitle: string
  authors: string
  byline: string
  year: string
  years: string[]
  venue: string
  publisher: string
  edition: string
  isbn: string
  imprints?: Array<{place: string; publisher: string}>
  issue: string
  complete: boolean
}

const base = 'https://katalog.nsk.hr/view/sru/385BUKINET_ZANSK'
const prefix = base + '?operation=searchRetrieve&version=1.2&recordSchema=marcxml&query='

export function nskRecordUrl(id: string): string {
  if (!/^99\d{12,18}$/.test(id)) throw Error('Invalid NSK identifier')
  return prefix + 'alma.mms_id%3D' + id + '&maximumRecords=1'
}

export function isNskRecordUrl(url: string): boolean {
  const match = /alma\.mms_id%3D(99\d{12,18})&maximumRecords=1$/.exec(url)
  return !!match && url === nskRecordUrl(match[1])
}

const norm = (value?: string) => (value ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const compact = (value?: string) => norm(value).replaceAll(' ', '')

function authors(raw: string): string[] {
  const names: string[] = []
  for (const group of raw.split(/\s*(?:;|\/)\s*|\s+(?:i|and|&)\s+/u)) {
    const parts = group.split(',').map(norm)
    if (parts.length === 1) names.push(parts[0])
    else if (parts.length % 2 !== 0 || parts.some(p => !p)) return []
    else for (let i=0; i<parts.length; i+=2) names.push(parts[i+1]+' '+parts[i])
  }
  return names
}

function nameMatch(input: string, row: LibraryRow, corroborated: boolean): boolean {
  const expected = authors(input)
  const names = authors(row.authors)
  if (!expected.length || expected.length !== names.length || expected.some(name => !name.includes(' '))) return false
  if (expected.every((name,i) => name === names[i])) return true
  if (!corroborated) return false
  // An initial is acceptable only with a corroborating publisher or journal,
  // the complete family name, the same author count and the original order.
  const entries = row.authors.split(';')
  if (expected.every((name,i) => {
    const [family, given] = (entries[i] ?? '').split(',').map(norm)
    if (!given || !name.endsWith(' '+family)) return false
    const parts = name.slice(0,-family.length-1).split(' ')
    const expanded = given.split(' ')
    if (parts.length===1 && parts[0].length>=3 && parts[0]===expanded[0] &&
        expanded.length>1 && expanded.slice(1).every(initial => initial.length===1)) return true
    return parts.length === expanded.length && parts.every((word,j) =>
      word === expanded[j] || (word.length <= 2 && expanded[j].startsWith(word)))
  })) return true
  // MARC 245$c gives the byline printed on the work. Authority names in
  // 100/700 can include an additional surname acquired after publication.
  const printed = row.byline.split(',').map(norm)
  return printed.length === expected.length && expected.every((name,i) =>
    name === printed[i] && (names[i] === name || names[i].startsWith(name+' ')))
}

function compatible(source: ObranjeniSource, row: LibraryRow) {
  const original = row.original
  if (!original || (['title','authors','year','venue'] as const).some(k => (source[k] || '') !== (original[k] || ''))) return false
  if (row.provider!=='nsk' || row.complete!==true || !isNskRecordUrl(row.url) ||
      !/^99\d{12,18}$/.test(row.recordId) || nskRecordUrl(row.recordId)!==row.url ||
      !/^[a-f0-9]{64}$/.test(row.sha256) || !Number.isFinite(Date.parse(row.checkedAt)) ||
      !row.queryUrl?.startsWith(prefix) || !row.queryUrl.endsWith('&maximumRecords=50')) return false
  if (!/^[12]\d{3}$/.test(row.year) || row.year !== source.year || row.years?.length !== 1 || row.years[0] !== row.year) return false
  if (!row.authors || !row.mainTitle || !row.title || norm(row.title)!==norm(row.mainTitle+' '+row.subtitle)) return false
  const title = norm(source.title)
  const venue = compact(source.venue)
  const publishers = [row.venue,row.publisher,row.publisher?.split(' : ')[0]].map(compact)
  const jointPublisher = row.imprints?.some(({place,publisher}) =>
    norm(place).length>=3 && compact(publisher).length>=5 &&
    venue.includes(compact(place)) && venue.includes(compact(publisher))) === true
  const corroborated = jointPublisher || publishers.some(p => p.length>=5 && venue.includes(p)) ||
    (norm(row.publisher).length>=4 && (' '+norm(source.venue)+' ').includes(' '+norm(row.publisher)+' '))
  if (title.length<10 || !title.includes(' ')) return false
  if (title !== norm(row.title) && !(title===norm(row.mainTitle) && row.subtitle &&
      (corroborated || norm(source.venue).startsWith(norm(row.subtitle)+' ')))) return false
  const printedRange = /\b(\d+)\s*[-–]\s*(\d+)\b/.exec(row.issue)
  const citedRange = /\b(\d+)\s*[-–]\s*(\d+)\b/.exec(source.venue || '')
  if (printedRange && citedRange && (printedRange[1] !== citedRange[1] || printedRange[2] !== citedRange[2])) return false
  const firstPrinting = /^(?:1st published|first published|1st ed|1 izd)$/u.test(norm(row.edition)) &&
    corroborated && !/\b(?:izd|izdanje|ed|edition)\b/u.test(norm(source.venue))
  if (row.edition && !firstPrinting && !venue.includes(compact(row.edition))) return false
  // Some MARC serial titles append a starting year in parentheses.
  // Require exact journal text and pagination for this variant.
  const journal = row.venue?.replace(/\s+\([12]\d{3}\)$/u,'')
  const sameSerial = !row.publisher && printedRange && citedRange && norm(journal).length>=12 &&
    norm(source.venue).startsWith(norm(journal)+' ') && journal!==row.venue
  if ((row.publisher || row.venue) && source.venue && !corroborated && !sameSerial) return false
  return nameMatch(source.authors || '', row, corroborated)
}

/** A catalogue URL can help find an edition. It supplies no quote or verification. */
export function applyLibraryLinks(work: string, sources: ObranjeniSource[], rows: LibraryRow[]) {
  const decisions: Array<{id: string; status: 'catalog_only'; provider: 'nsk'; url: string}> = []
  const seen = new Set<string>()
  const updated = sources.map(source => {
    const id = source.id
    if (!id) return source
    if (seen.has(id)) throw Error('Duplicate source ID in manuscript')
    seen.add(id)
    if (source.url || source.doi || source.urlOrDoi) return source
    const hits = rows.filter(r => r.work===work && r.id===id && compatible(source,r))
    if (hits.length !== 1) return source
    const {url, provider} = hits[0]
    decisions.push({id,status:'catalog_only',provider,url})
    return {...source,urlOrDoi:url,verified:false}
  })
  return {sources:updated,decisions}
}

/** Manual search in the union catalogue. Never use as a bibliographic locator. */
export function unionCatalogueSearch(title: string): string | null {
  const terms = (title.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ').slice(0,220).trim()
  if (!terms) return null
  return 'https://katalog.bukinet.hr/discovery/search?' + new URLSearchParams({
    vid:'385BUKINET_NETWORK:VU1_UNION', query:'title,contains,'+terms,
  })
}
