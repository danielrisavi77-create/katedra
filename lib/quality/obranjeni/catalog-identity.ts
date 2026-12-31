import { createHash } from 'node:crypto'
import type { ObranjeniSource } from './checks'
import type { DocumentSnapshot } from './document-identity'

type Snapshot = DocumentSnapshot[string]
const norm = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[ʿʻ]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function intact(item: Partial<Snapshot>) {
  return typeof item.text === 'string' && !!item.text.trim() && typeof item.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(item.sha256) && createHash('sha256').update(item.text).digest('hex') === item.textSha256
}

// Read only consecutive catalog fields at the start of the independent extraction.
function repository(text: string, doc: Snapshot, rawTitle: string, author: string, year: string) {
  const title = norm(rawTitle)
  const values = new Map<string, string[]>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^(citation_\w+|dc\.\w+):\s*(.+)$/i.exec(line)
    if (!m) break
    const name = m[1].toLowerCase()
    values.set(name, [...(values.get(name) || []), m[2].trim()])
  }
  const exact = (a: string, b: string) => [...(values.get(a) || []), ...(values.get(b) || [])]
  const ids = exact('citation_pdf_url', 'dc.identifier')
  const titles = exact('citation_title', 'dc.title')
  const authors = exact('citation_author', 'dc.creator')
  const dates = exact('citation_publication_date', 'dc.date')
  if (!ids.includes(doc.url) || titles.length !== 1 || authors.length !== 1 || norm(authors[0]) !== norm(author) ||
      dates.length !== 1 || dates[0] !== year) return false
  const head = doc.text.slice(0, 4200)
  const catalogTitle = norm(titles[0])
  if (!catalogTitle) return false
  if (title.endsWith(' prihvaceni rukopis')) {
    // An edition label is only accepted when the PDF and citation also give the same journal and pages.
    const short = title.slice(0, -' prihvaceni rukopis'.length)
    const withoutPagesLabel = (t: string) => norm(t).replace(/ pp (?=\d)/g, ' ')
    const expected = norm(author) + ' ' + year + ' ' + short
    return short.startsWith(catalogTitle + ' ') && /Version:\s*Accepted\s*\(Refereed\)/i.test(head) &&
      ids.some(id => (withoutPagesLabel(id) + ' ').startsWith(expected + ' ')) &&
      withoutPagesLabel(head.slice(0, 1200)).includes(' ' + year + ' ' + short + ' ')
  }
  // The actual PDF must carry the cited spelling. Allow only a subtitle article
  // or terminal i/y transliteration difference in the catalog.
  const comparable = (s: string) => norm(s.replace(/:\s*the\s+/i, ': ')).replace(/i\b/g, 'y')
  const personal = norm(author.split(',').reverse().join(' '))
  return comparable(titles[0]) === comparable(rawTitle)
    && (norm(head.slice(0, 640)) + ' ').startsWith(title + ' ')
    && head.split(/[\r\n]/).some(line => norm(line).replace(/ \d+$/, '') === personal)
}

function report(text: string, doc: Snapshot, title: string, author: string, year: string) {
  const recommended = /RECOMMENDED CITATION\s+([^,\n]+),\s*[A-Za-z]+,\s*(\d{4}),\s*[“"]([^”"]+)[”"]/i.exec(text.slice(0, 1100))
  const meta = doc.metadata
  if (!recommended || norm(recommended[1]) !== norm(author) || recommended[2] !== year ||
      norm(String(meta['og:site_name'])) !== norm(author) || norm(String(meta['og:title'])) !== title ||
      !String(meta['article:published_time']).startsWith(year + '-')) return false
  const reportTitle = norm(recommended[3])
  const toc = text.split(/\r?\n/).some(line => norm(line.split(/\.{3,}/)[0]) === title && /\.{3,}\s*\d+\s*$/.test(line))
  return toc && norm(doc.text.slice(0, 5000)).includes(' ' + year + ' ' + reportTitle + ' ' + title + ' ')
}

function sameFileOcr(text: string, doc: Snapshot, title: string, author: string, year: string, venue: string) {
  const isbn = /ISBN\s+([0-9X-]{10,18})\b/i.exec(venue)?.[1]
  const credit = /Acknowledgements\s+This (?:manual|book|report) was written by ([^.\n]+)\./i.exec(text)
  if (!isbn || !credit || norm(credit[1]) !== norm(author.split(',').reverse().join(' '))) return false
  return [text, doc.text].every(t => {
    const cover = t.slice(0, 2500)
    const titlePage = cover.split('\f')[1] || ''
    const imprint = titlePage.trim().split(/\r?\n/).at(-1)?.trim() || ''
    return /publishing|press|publisher/i.test(imprint) && norm(titlePage.slice(0, titlePage.lastIndexOf(imprint))) === title &&
      /ISBN\s+([0-9X-]{10,18})\b/i.exec(cover)?.[1] === isbn && /©[^\n]*?\b(\d{4})\b/.exec(cover)?.[1] === year
  })
}

/** Only trusted offline snapshots. A second extraction is not a second publication. */
export function catalogIdentity(source: ObranjeniSource, doc: Snapshot): boolean {
  const cat = doc?.metadata?.catalog as Partial<Snapshot> | undefined
  if (!doc || !source || typeof source.title !== 'string' || typeof source.authors !== 'string' ||
      typeof doc.url !== 'string' || typeof cat?.url !== 'string' || typeof cat.text !== 'string') return false
  const title = norm(source.title)
  const author = source.authors || ''
  const year = /^(\d{4})[a-z]?$/.exec(String(source.year || ''))?.[1]
  if (!title || !norm(author) || !year || source.doi || doc.url !== (source.urlOrDoi || source.url) ||
      !intact(doc) || !intact(cat)) return false
  try {
    const a = new URL(doc.url), b = new URL(cat.url)
    if (a.protocol !== 'https:' || a.origin !== b.origin || a.username || b.username || a.password || b.password) return false
  } catch { return false }
  if (doc.url === cat.url) return doc.kind === 'PDF' && cat.sha256 === doc.sha256 &&
    sameFileOcr(cat.text, doc, title, author, year, String(source.venue || ''))
  if (doc.kind === 'HTML') return report(cat.text, doc, title, author, year)
  return doc.kind === 'PDF' && repository(cat.text, doc, source.title || '', author, year)
}
