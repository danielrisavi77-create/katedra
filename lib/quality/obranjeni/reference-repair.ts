import type { ObranjeniSource } from './checks'
import { auditSources, type RegistrySnapshot } from './source-audit'
import { discoveryIndex } from './literature-discovery'

interface Fields { authors: string; title: string; year: string; venue: string }
interface Proposal extends Fields { doi: string }
export interface ReferenceRepair {
  work: string
  id: string
  original: Fields
  proposed: Proposal | null
  status: string
  reason: string
  suggestions?: { doi?: string }[]
}
interface Author { name?: string; given?: string; family?: string }
interface Article {
  DOI: string
  ISBN?: string[]
  ISSN?: string[]
  publisher?: string
  'article-number'?: string
  resource?: { primary?: { URL?: string } }
  type?: string
  volume?: string
  issue?: string
  page?: string
  title?: string[]
  subtitle?: string[]
  author?: Author[]
  'container-title'?: string[]
}

const fields = ['authors', 'title', 'year', 'venue'] as const
const plain = (text: unknown) => String(text ?? '').replaceAll('&amp;', '&').trim().replace(/\s+/gu, ' ')
const words = (text: unknown) => plain(text).replaceAll('&', ' and ').toLowerCase().replaceAll('đ', 'd')
  .replaceAll('ı\u0301', 'í').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const hyphens = (text: unknown) => plain(text).replace(/\s*[-–—]\s*/g, '-')

function near(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit || b.length > 500) return false
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1]
    for (let j = 0; j < b.length; j++) {
      next.push(Math.min(prev[j + 1] + 1, next[j] + 1, prev[j] + Number(a[i] !== b[j])))
    }
    if (Math.min(...next) > limit) return false
    prev = next
  }
  return prev[b.length] <= limit
}

function corroboratedAuthor(text: string, authors: Author[], exact: boolean) {
  if (!authors.length || authors.some(a => !plain(a.given) || !plain(a.family))) return false
  const parts = text.split(/\s+(?:i|and|&|et)\s+|;/)
  const names = parts[0].split(',')
  if (names.length < 2 || (authors.length === 1 && (parts.length > 1 || names.length > 2))) return false
  const [surname, given] = names.map(words)
  const family = words(authors[0].family)
  const first = words(authors[0].given)
  if (!surname || !given || !first || !family) return false
  if (given + ' ' + surname === first + ' ' + family) return true
  if (exact && surname === family && given.split(' ').sort().join(' ') === first.split(' ').sort().join(' ')) return true
  if (surname !== family && !(exact && family.endsWith(' ' + surname) && surname.length >= 5 &&
    given.length >= 3 && first.startsWith(given + ' '))) return false
  const a = given.split(' ')[0], b = first.split(' ')[0]
  return a === b || (exact && a[0] === b[0] && (Math.min(a.length, b.length) === 1 ||
    (Math.min(a.length, b.length) >= 4 && near(a, b, 2))))
}

/** Rebuild, rather than trust, the proposal from an independent registry export. */
function rebuild(source: Fields, records: RegistrySnapshot): Proposal | undefined {
  const text = hyphens(source.title + ' ' + source.venue)
  if (text.length > 1500 || !words(source.title) || !/^\d{4}[a-z]?$/.test(source.year)) return
  const tail = /^(.+?)\s+([1-9]\d{0,3})(?:\s*\((\d+(?:-\d+)?)\))?\s*[:,]\s*(\d{1,8}-\d{1,8})\.?$/.exec(text)
  if (!tail) return
  const [, prefix, volume, issue, pages] = tail
  const [start, end] = pages.split('-').map(Number)
  if (start >= end) return
  const head = words(prefix)
  // Two records for the same coordinates are ambiguous, even if the input
  // file mentions only one. Compare issue and DOI after checking uniqueness.
  const matches = []
  for (const [key, record] of Object.entries(records)) {
    const article = record.body?.message as Article | undefined
    if (article?.type !== 'journal-article' || String(article.volume) !== volume || hyphens(article.page) !== pages) continue
    const journal = plain(article['container-title']?.[0])
    if (words(journal) && head.endsWith(' ' + words(journal))) matches.push({ key, article, journal })
  }
  if (matches.length !== 1) return
  const { key, article, journal } = matches[0]
  const doi = article.DOI
  if (!/^10\.\d{4,9}\/[-a-z0-9._();/:]+$/i.test(doi) ||
    key !== 'https://api.crossref.org/works/' + encodeURIComponent(doi).toLowerCase() ||
    (issue && issue !== hyphens(article.issue))) return
  const main = plain(article.title?.[0]), subtitle = plain(article.subtitle?.[0])
  const title = main + (subtitle ? ': ' + subtitle : '')
  if (!main || /[<>]/.test(title)) return
  const prefixTitle = head.slice(0, -words(journal).length - 1)
  const cited = prefixTitle.replaceAll(' ', '')
  const reported = words(title).replaceAll(' ', '')
  const exact = cited === reported || (!source.venue && prefixTitle === words(title) + ' the')
  const tokens = prefixTitle.split(' ')
  const articleIndex = tokens.indexOf('the')
  if (articleIndex >= 0) tokens.splice(articleIndex, 1)
  const omittedArticle = reported.length >= 30 && articleIndex >= 0 && tokens.join(' ') === words(title)
  if (!exact && !omittedArticle && !(reported.length >= 48 &&
    JSON.stringify(cited.match(/\d+/g)) === JSON.stringify(reported.match(/\d+/g)) &&
    near(cited, reported, reported.length >= 80 ? 3 : 2))) return
  const authors = article.author
  if (!Array.isArray(authors) || !corroboratedAuthor(source.authors, authors, exact)) return
  return { doi, title, year: source.year,
    venue: journal + ' ' + volume + (issue ? '(' + issue + ')' : '') + ': ' + pages,
    authors: authors.map(a => plain(a.given) + ' ' + plain(a.family)).join('; ') }
}

function specialRule(src: Fields, m: Article) {
  const main = plain(m.title?.[0]), subtitle = plain(m.subtitle?.[0])
  const title = main + (subtitle ? ': ' + subtitle : '')
  const target = words(title), cited = words(src.title), venue = words(src.venue)
  if (target.length < 28 || !cited || /[<>]/.test(title)) return
  const authors = m.author
  if (!authors?.length) return
  const people = authors.every(a => a.given && a.family)
  const family = words(authors[0].family), given = words(authors[0].given)
  const names = words(src.authors)
  const complete = people && authors.length === 1 && [family+' '+given, given+' '+family].includes(names)
  if (people) {
    if (given.split(' ')[0].length < 2 || !(complete || (names+' ').startsWith(family+' '+given+' '))) return
  } else if (!authors.every(a => a.name)) return
  const by = authors.map(a => people ? plain(a.given)+' '+plain(a.family) : plain(a.name)).join('; ')
  const publisher = plain(m.publisher), kind = m.type, page = hyphens(m.page).toLowerCase()
  const url = m.resource?.primary?.URL || ''
  let reason: string
  let journal = plain(m['container-title']?.[0])
  if (kind === 'journal-article' && people && words(journal)) {
    const volume = plain(m.volume), issue = hyphens(m.issue).toLowerCase(), number = plain(m['article-number'])
    let ref = hyphens(src.title+' '+src.venue).toLowerCase().replace(/\.+$/, '')
    if (!volume || !m.ISSN?.length) return
    let tail: string
    if (/^[a-z]?\d+$/.test(number)) {
      if (page && page !== number) return
      tail = volume+':'+number
    } else if (/^\d+$/.test(page) && issue && url.endsWith('/'+volume+'/'+issue+'/'+page)) {
      tail = volume+'('+issue+'):'+page
      ref = ref.replace(/\s*([(:])\s*/g, '$1')
    } else if (/^s\d+-s\d+$/.test(page) && /^s \d+$/.test(issue)) {
      tail = volume+'('+issue.slice(2)+'): '+page
    } else if (complete && words(journal.split(':')[0]).split(' ').length >= 4 && /^\d+-\d+$/.test(page) && issue) {
      tail = '('+volume+') '+issue+': '+page
      journal = journal.split(':')[0]
    } else return
    if (!ref.endsWith(' '+tail) || words(ref.slice(0, -tail.length-1)) !== target+' '+words(journal)) return
    reason = 'unique_locator'
  } else if (kind === 'book-chapter' && complete && m.ISBN?.length && /^\d+-\d+$/.test(page)) {
    const parent = words(journal)
    const imprint = publisher.replace(/\s+(?:UK|US)$/, '')
    const afterPages = hyphens(src.venue).toLowerCase().replace(/\(str\.\s*/g, '(str. ').split('(str. '+page+')')[1]
    if (parent.length < 16 || !(' '+venue+' ').includes(' '+parent+' ') ||
      !afterPages || imprint.length < 10 || ![words(imprint), words(publisher)].includes(words(afterPages.split(':').at(-1))) ||
      ![target, target.replace(/^\d+ /, ''), parent+' '+target].includes(cited)) return
    reason = 'unique_chapter'
  } else if (['report', 'book'].includes(kind || '') && /\b(?:working paper|reports?) \d{4,8}$/.test(cited)) {
    const match = /^(.+) \((.+?) (?:Working Paper|Reports?)\s*(\d{4,8})\)$/i.exec(src.title.replaceAll('– ', ''))
    if (!match || words(match[1]) !== target) return
    const series = words(match[2]), num = match[3]
    if (!/^https?:\/\/[^/]+\//.test(url) || /\/[a-z]?(\d+)$/i.exec(m.DOI)?.[1] !== num || /\/[a-z]?(\d+)(?:\.pdf)?$/i.exec(url)?.[1] !== num) return
    if (people) {
      const acronym = words(publisher).split(' ').filter(x => x !== 'of').map(x => x[0]).join('')
      if (!complete || words(src.venue.split(':').at(-1)) !== words(publisher) || series !== acronym) return
    } else {
      const org = words(by)
      if (authors.length !== 1 || org.length < 6 || !names.endsWith(' '+org) ||
          words(src.venue.split(':').at(-1)) !== org || series !== org+' publications') return
    }
    reason = 'unique_report'
  } else if (['monograph', 'book', 'edited-book'].includes(kind || '') && m.ISBN?.length && target.length >= 36) {
    const imprint = words(src.venue.split(':').at(-1))
    if (people) {
      if (!complete || target !== cited || publisher.length < 8 || imprint !== words(publisher)) return
    } else {
      const org = words(authors[0].name)
      if (org.length < 4 || org !== names || org !== words(publisher) ||
          imprint !== org+' publishing' || target !== cited+' '+src.year) return
    }
    reason = 'unique_book'
  } else return
  return { reason, proposed: { doi: m.DOI, title, authors: by, year: src.year, venue: src.venue } }
}

function rebuildSpecial(row: ReferenceRepair, records: RegistrySnapshot) {
  const src = row.original
  if (src.title.length + src.venue.length > 1500 || !/^\d{4}[a-z]?$/.test(src.year)) return
  const matches = []
  for (const [key, record] of Object.entries(records)) {
    const article = record.body?.message as Article | undefined
    if (!article?.DOI) continue
    const result = specialRule(src, article)
    if (result) matches.push({ key, ...result })
  }
  if (matches.length !== 1) return
  const { key, proposed, reason } = matches[0]
  if (reason !== row.reason || !/^10\.\d{4,9}\/[-a-z0-9._();/:]+$/i.test(proposed.doi) ||
      key !== 'https://api.crossref.org/works/' + encodeURIComponent(proposed.doi).toLowerCase()) return
  if (reason === 'unique_book' && row.suggestions?.some(h => h.doi && h.doi.toLowerCase() !== proposed.doi.toLowerCase())) return
  return proposed
}

export async function applyReferenceRepairs(work: string, sources: ObranjeniSource[],
  repairs: ReferenceRepair[] | Map<string, ReferenceRepair>, records: RegistrySnapshot) {
  const index = Array.isArray(repairs) ? discoveryIndex(repairs) : repairs
  const decisions = []
  const result = []
  const seen = new Set<string>()
  for (const source of sources) {
    if (source.id && seen.has(source.id)) throw Error('Duplicate source ID in manuscript')
    if (source.id) seen.add(source.id)
    result.push(source)
    if (!source.id || source.url || source.doi || source.urlOrDoi) continue
    const row = index.get(JSON.stringify([work, source.id]))
    if (row?.work !== work || row.id !== source.id || row.status !== 'repair' ||
      !row.proposed ||
      fields.some(k => row.original?.[k] !== (source[k] ?? ''))) continue
    const proposal = row.reason === 'unique_journal' ? rebuild(row.original, records) : rebuildSpecial(row, records)
    if (!proposal || proposal.doi !== row.proposed.doi || fields.some(k => row.proposed?.[k] !== proposal[k])) continue
    const amended = { ...source, ...proposal, urlOrDoi: 'https://doi.org/' + proposal.doi, verified: false }
    const [check] = await auditSources([amended], records)
    if (!check.verified) continue
    result[result.length - 1] = amended
    decisions.push({ id: source.id, status: 'repaired', doi: proposal.doi, original: row.original, proposed: proposal })
  }
  return { sources: result, decisions }
}
