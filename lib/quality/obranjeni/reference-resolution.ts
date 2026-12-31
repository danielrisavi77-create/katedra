import type { ObranjeniSource } from './checks'
import { discoveryIndex } from './literature-discovery'
import { auditSources, type RegistrySnapshot } from './source-audit'

interface Fields { authors: string; title: string; year: string; venue: string }
interface BookList {
  url: string; checkedAt: string; size: number; title: string; authors: string; year: string
  entries: { key: string; title?: string; subtitle?: string; publish_date?: string; by_statement?: string
    isbn_10?: string[]; isbn_13?: string[]; publishers?: string[]; works?: { key: string }[] }[]
}
export interface ReferenceResolution {
  work: string; id: string; original: Fields; provider: 'openlibrary' | 'crossref'; url: string
  isbn?: string; evidence?: BookList[]; workUrl?: string; checkedAt?: string; catalogAuthors?: string
  catalogTitle?: string; catalogYear?: string; publisher?: string; doi?: string; proposed?: Fields
}
interface Work {
  DOI: string; type?: string; title?: string[]; publisher?: string; ISSN?: string[]; ISBN?: string[]
  'container-title'?: string[]; 'article-number'?: string; volume?: string; page?: string; issue?: string
  'short-container-title'?: string[]; 'edition-number'?: string; subtitle?: string[]
  editor?: { given?: string; family?: string }[]
  author?: { name?: string; given?: string; family?: string }[]
}
const fields = ['authors', 'title', 'year', 'venue'] as const
const tidy = (s?: string) => (s || '').replaceAll('&amp;', '&').trim().replace(/\s+/gu, ' ')
const words = (s?: string) => tidy(s).replaceAll('&', ' and ').toLowerCase().replaceAll('đ', 'd')
  .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const compact = (s?: string) => words(s).replaceAll(' ', '')
const hyphens = (s?: string) => tidy(s).replace(/\s*[-–—]\s*/g, '-')
function imprint(s: string) {
  let label = words(s).replace(/^naklada /, '').replace(/\bpub corp$/, 'publishing corporation')
    .replace(/ (?:publications|verlag|publishing plc)$/, '')
  if (label.startsWith('ministarstvo ') && label.split(' ').length >= 6) label = label.replace(/ republike hrvatske$/, '')
  return compact(label)
}

function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length))
}

function person(source: string, actual: string) {
  const tokens = words(source).split(' '), target = words(actual).split(' ')
  if (Math.min(tokens.length, target.length) < 2) return false
  const comma = source.indexOf(',')
  const variants = comma >= 0 ? [words(source.slice(comma+1)+' '+source.slice(0, comma)).split(' ')]
    : tokens.length === 2 ? [tokens, [...tokens].reverse()] : [tokens]
  return variants.some(t => {
    if (t.at(-1)!.length < 2 || t.at(-1) !== target.at(-1)) return false
    if (t.join('') === target.join('')) return true
    if (t.length === 2 && target.length === 3 && target[1].length === 1 && t[0] === target[0]) return true
    return t.length === target.length && t.every((a, i) => a === target[i] ||
      (a.length === 1 && target[i].startsWith(a)))
  })
}

function people(cited: string, catalog: string) {
  let names = cited.split(/\s+(?:i|and|&)\s+|;/)
  const parties = catalog.replace(/^(?:edited by|by) /i, '').split(/\s+and\s+|[,;]/)
  if (names.length === 1 && parties.length > 1) names = cited.split(',')
  return names.length === parties.length && names.every((n, i) => person(n, parties[i]))
}

// Only trusted operator snapshots. Recheck all comparable edition lists, not just the selected book.
function edition(row: ReferenceResolution) {
  const src = row.original
  const publishers = src.venue.split(/[:,;]|\.\s+/).map(imprint)
  const target = compact(src.title)
  const matches = []
  for (const work of row.evidence || []) {
    if (!/^https:\/\/openlibrary\.org\/works\/OL[1-9]\d*W$/.test(work.url) ||
        !work.entries?.length || work.entries.length !== work.size ||
        !Number.isFinite(Date.parse(work.checkedAt)) || !/(Z|[+-]\d\d:\d\d)$/.test(work.checkedAt)) return false
    for (const e of work.entries) {
      if (e.works?.length !== 1 || 'https://openlibrary.org'+e.works[0].key !== work.url) return false
      if ((e.publish_date?.match(/\b\d{4}\b/g) || []).join(' ') !== src.year) continue
      const main = compact(e.title), titles = [main, main+compact(e.subtitle)]
      if (!titles.includes(target) || !titles.includes(compact(work.title))) {
        if (main.startsWith(target) && e.publishers?.some(p => publishers.includes(imprint(p)))) return false
        continue
      }
      const pub = e.publishers?.find(p => imprint(p).length >= 5 && publishers.includes(imprint(p)))
      if (pub) matches.push({ work, e, pub })
      else if (e.publishers?.some(p => publishers.some(q => q.length >= 8 && oneEdit(q, imprint(p))))) return false
    }
  }
  if (matches.length !== 1) return false
  const { work, e, pub } = matches[0]
  const by = e.by_statement || work.authors
  return work.year === src.year && people(src.authors, by) && /^\/books\/OL[1-9]\d*M$/.test(e.key) &&
    row.url === 'https://openlibrary.org'+e.key && row.publisher === pub && row.workUrl === work.url &&
    row.checkedAt === work.checkedAt && row.catalogTitle === e.title && row.catalogAuthors === by &&
    row.catalogYear === src.year && !row.doi
}

function corroborate(s: Fields, m: Work): Fields | undefined {
  const title = tidy(m.title?.[0])
  if (!title || /[<>]/.test(title)) return
  const entries = m.author || []
  const personal = entries.filter(a => a.family && a.given)
  let names = personal.map(a => tidy(a.given)+' '+tidy(a.family)).join('; ')
  const publisher = words(m.publisher), journal = tidy(m['container-title']?.[0])
  if (m.type === 'journal-article' && journal && m.ISSN?.length && words(s.title) === words(title)) {
    if (!personal.length || entries.some(a => !personal.includes(a) &&
      (!a.name?.includes(',') || !/(?:faculty|fakultet|university|sveučilište)/i.test(a.name)))) return
    const volume = tidy(m.volume), issue = hyphens(m.issue), pages = hyphens(m.page), num = tidy(m['article-number'])
    const ref = hyphens(s.venue).replace(/\s+/g, '').replace(/\.+$/, '')
    let tail: string
    if (!pages && /^\d+$/.test(num) && m.DOI.endsWith('-'+volume+'-'+num)) {
      if (!person(s.authors, names.split(';')[0])) return
      tail = volume+'('+num+')'
    } else if (issue && /^\d+-\d+$/.test(pages) && people(s.authors, names)) {
      tail = volume+'('+issue+'):'+pages
    } else return
    if (!volume || !ref.endsWith(tail) || !journal.split(' / ').map(compact).includes(compact(ref.slice(0, -tail.length)))) return
  } else if (['book', 'edited-book'].includes(m.type || '') && m.ISBN?.length && !personal.length && entries.length) {
    names = entries.map(a => tidy(a.name)).join('; ')
    if (publisher.length < 4 || entries.some(a => !a.name) || publisher !== words(s.authors) ||
        publisher !== words(entries[0].name) || words(s.venue.split(':').at(-1)) !== publisher+' publishing' ||
        words(title) !== words(s.title)+' '+s.year || words(title).length < 36) return
  } else if (m.type === 'book-chapter' && m.ISBN?.length && personal.length === 1 && entries.length === 1) {
    const host = words(journal), pages = hyphens(m.page)
    const university = /^university of (.+) press$/.exec(publisher)
    if (!university || words(s.venue.split(':').at(-1)) !== university[1]+' university press' ||
        !people(s.authors, names) || host.length < 15 || !(' '+words(s.venue)+' ').includes(' '+host+' ') ||
        !/^\d+-\d+$/.test(pages) || !hyphens(s.venue).includes('(str. '+pages+')') ||
        words(title).length < 64 || !oneEdit(words(title), words(s.title)) ||
        JSON.stringify(title.match(/\d+/g)) !== JSON.stringify(s.title.match(/\d+/g))) return
  } else return
  return { title, authors: names, year: s.year, venue: s.venue }
}

function isbnSet(e: BookList['entries'][number]) {
  const valid = new Set<string>()
  for (const raw of [...(e.isbn_10 || []), ...(e.isbn_13 || [])]) {
    let code = raw.toUpperCase().replace(/[-\s]/g, '')
    const sum = (s: string) => [...s].reduce((n, d, i) => n + (1 + i % 2 * 2) * Number(d), 0)
    if (/^\d{9}[\dX]$/.test(code)) {
      if ([...code].reduce((n, d, i) => n + (10-i)*(d === 'X' ? 10 : Number(d)), 0) % 11) continue
      code = '978'+code.slice(0, 9)
      code += String((10-sum(code)%10)%10)
    }
    if (/^97[89]\d{10}$/.test(code) && sum(code)%10 === 0) valid.add(code)
  }
  return valid
}

function isbnEdition(row: ReferenceResolution) {
  const src = row.original
  const labels = src.venue.split(/[:,;]|\.\s+/).map(imprint)
  const target = compact(src.title)
  const matches = []
  for (const work of row.evidence || []) {
    if (!/^https:\/\/openlibrary\.org\/works\/OL[1-9]\d*W$/.test(work.url) ||
        !work.entries?.length || work.entries.length !== work.size) return false
    for (const item of work.entries) {
      if (item.works?.length !== 1 || 'https://openlibrary.org'+item.works[0].key !== work.url) return false
      if ((item.publish_date?.match(/\b\d{4}\b/g) || []).join(' ') !== src.year) continue
      const main = compact(item.title), full = main+compact(item.subtitle)
      if (!main || (!main.startsWith(target) && target !== full)) continue
      const pubs = item.publishers || []
      const pub = pubs.find(p => imprint(p).length >= 5 && labels.includes(imprint(p)))
      const university = pubs.find(p => p.includes(', University of ') &&
        words(p.replace(', University of ', ', ')) === words(src.venue) && words(p).split(' ').length >= 5)
      const acronym = pubs.find(p => /^[A-Z]{4,}$/.test(p) && labels.includes(imprint(p)+'press'))
      const expanded = pubs.some(p => {
        const parts = words(p).split(' ')
        return parts.length >= 4 && labels.includes(parts.filter(w => w !== 'of').map(w => w[0]).join('')+'press')
      })
      const abr = /^(.+) i (?:sur|dr)\.?$/.exec(src.authors)
      const subtitle = words(item.subtitle)
      const [first, ...others] = (item.by_statement || '').split(',')
      const named = abr && others.length > 0 && subtitle.length >= 20 && main === target &&
        words(src.venue).startsWith(subtitle+' ') && person(abr[1], first) &&
        words(abr[1]).split(' ').every(w => w.length >= 2)
        ? pubs.find(p => words(p).endsWith(' pub') && labels.includes(compact(words(p).slice(0,-4))) &&
          compact(p).length >= 12) : undefined
      if (!pub && !named && !university && !acronym && !expanded &&
          !pubs.some(p => labels.some(q => q.length >= 8 && oneEdit(q, imprint(p))))) continue
      const by = tidy(item.by_statement).normalize('NFC').split(/\s*;\s*(?:foreword by|edited by|ein gespräch)\b/i)[0] || work.authors
      const ids = isbnSet(item)
      if ((!named && !people(src.authors, by)) || !ids.size) return false
      const rank = Number([main, full].includes(target))*8 + Number(Boolean(pub))*4 +
        Number(pubs.length === 1)*2 + Number(Boolean(item.by_statement))
      matches.push({ rank, ids, work, item, by, publisher: pub || university || acronym || named, named })
    }
  }
  if (!matches.length || !row.isbn || !matches.every(x => x.ids.has(row.isbn!))) return false
  matches.sort((a,b) => b.rank - a.rank)
  const { rank, work, item, by, publisher, named } = matches[0]
  return rank >= 8 && rank !== matches[1]?.rank && !!publisher && row.publisher === publisher &&
    (matches.length > 1 || !!named || publisher.includes(', University of ')) && work.year === src.year &&
    row.checkedAt === work.checkedAt && Number.isFinite(Date.parse(work.checkedAt)) &&
    /(Z|[+-]\d\d:\d\d)$/.test(work.checkedAt) && /^\/books\/OL[1-9]\d*M$/.test(item.key) &&
    row.url === 'https://openlibrary.org'+item.key && row.workUrl === work.url &&
    row.catalogTitle === item.title && row.catalogAuthors === by && row.catalogYear === src.year && !row.doi
}

function structured(s: Fields, m: Work): Fields | undefined {
  let title = tidy(m.title?.[0])
  const original = words(s.title), normal = words(title), venue = words(s.venue), publisher = words(m.publisher)
  if (normal.length < 24 || !publisher) return
  const by = m.author || [], editors = m.editor || []
  const name = (a: { given?: string; family?: string }) => tidy(a.given)+' '+tidy(a.family)
  let names: string
  if (['book','edited-book','monograph'].includes(m.type || '') && !by.length && editors.length && m.ISBN?.length) {
    if (normal !== original || editors.some(a => !a.given || !a.family) || publisher.length < 6 ||
        !s.venue.split(':').some(x => [publisher, publisher.replace(/ international publishing$/, '')].includes(words(x)))) return
    names = editors.map(name).join('; ')
    const cited = s.authors.replaceAll(' / ', '; ')
    const abbreviated = /^(.+) i dr\.?$/.exec(cited)
    if (abbreviated) {
      const edition = Number(m['edition-number'])
      const labels = 'zero one two three four five six seven eight nine ten'.split(' ')
      if (editors.length < 2 || !person(abbreviated[1], name(editors[0])) || !Number.isInteger(edition) ||
        edition < 1 || edition > 10 || !venue.startsWith(labels[edition]+' edition ')) return
    } else if (!people(cited, names)) return
    names += ' (ur.)'
  } else if (m.type === 'journal-article' && by.length && m.ISSN?.length) {
    const journal = tidy(m['container-title']?.[0]), pages = hyphens(m.page)
    const volume = tidy(m.volume), issue = tidy(m.issue)
    if (!journal || !issue || !volume || !/^\d+-\d+$/.test(pages)) return
    const personal = by.filter(a => a.given && a.family)
    if (!personal.length || by.some(a => !personal.includes(a) &&
        (!a.name?.includes(',') || !/university|faculty|sveučilište|fakultet/i.test(a.name)))) return
    names = personal.map(name).join('; ')
    const parts = s.authors.split(',')
    const cited = personal.length === 2 && parts.length === 4 ? parts.slice(0,2).join(',')+'; '+parts.slice(2).join(',') : s.authors
    if (!people(cited, names)) return
    const ref = hyphens(s.venue).replace(/\.+$/, '')
    const serial = /\bvol\.\s*(\d+)\.,\s*br\.\s*(\d+)$/i.exec(ref)
    if (original === normal+' '+words(journal) && normal.length > 40 && serial?.[1] === volume && serial[2] === issue) {
      // The exact journal title was parsed as part of the article title.
    } else if (!venue && personal.length >= 2 && normal.length >= 28) {
      const head = words(journal).split(' ')[0]
      if (head.length < 5 || head !== words(m['short-container-title']?.[0]).split(' ')[0] ||
          original !== words([title, head, volume, issue, pages].join(' '))) return
      if (m.subtitle?.[0]) title += ': '+tidy(m.subtitle[0])
    } else if (original === normal && normal.length > 45 && /^\d+$/.test(volume) && /^\d+$/.test(issue)) {
      const swapped = /^(.+?)\s+(\d+)\((\d+)\):\s*(\d+-\d+)$/.exec(ref)
      if (!swapped || swapped[2] !== issue || swapped[3] !== volume || swapped[4] !== pages ||
          Number(volume) <= Number(issue) || words(journal).length < 14 || !withinTwo(words(swapped[1]), words(journal))) return
    } else if (/^<scp>[A-Z]<\/scp>\s*[^<>]+$/.test(title)) {
      title = title.replace(/^<scp>([A-Z])<\/scp>\s*/, '$1')
      if (original !== words(title) || words(ref) !== words([journal, volume, issue, pages].join(' '))) return
    } else return
  } else return
  if (/[<>]/.test(title)) return
  return { title, authors: names, year: s.year, venue: s.venue }
}

function withinTwo(a: string, b: string) {
  if (a.length > 240 || Math.abs(a.length-b.length) > 2) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return oneEdit(a.slice(i+1), b.slice(i)) || oneEdit(a.slice(i), b.slice(i+1)) || oneEdit(a.slice(i+1), b.slice(i+1))
}

function chapterOrArticle(s: Fields, m: Work, records: RegistrySnapshot) {
  let title = tidy(m.title?.[0])
  if (!m.author?.length || m.author.some(a => !a.given || !a.family)) return
  const authors = m.author.map(a => tidy(a.given)+' '+tidy(a.family)).join('; ')
  const journal = tidy(m['container-title']?.[0]).split(':')[0]
  const volume = tidy(m.volume), issue = tidy(m.issue), pages = hyphens(m.page)
  if (m.type === 'journal-article' && volume && issue && m.ISSN?.length && /^\d+-\d+$/.test(pages)) {
    if (words(s.venue) !== words(journal+' '+volume+'('+issue+'): '+pages)) return
    if (words(s.title) === words(title) && title.length >= 60) {
      if (m.author.length < 2 || words(journal).split(' ').length < 4 ||
          words(s.authors) !== words(m.author[0].family)+' i dr') return
    } else {
      if (!/:\s*table\s+\d+$/i.test(title) ||
          words(title.replace(/:\s*table\s+\d+$/i, '')) !== words(s.title) || !people(s.authors, authors)) return
      // The independent verifier additionally requires a matching MEDLINE record.
      title = s.title
    }
  } else if (m.type === 'edited-book' && m.author.length === 1 && !pages && words(title) === words(s.title)) {
    const match = /^(10\.\d{4,9}\/[a-z]+\/(97[89]\d{10}))\.013\.\d+$/i.exec(m.DOI)
    if (!match || title.length < 30) return
    const parentDoi = match[1]+'.001.0001'
    const parent = records['https://api.crossref.org/works/'+encodeURIComponent(parentDoi).toLowerCase()]
    const host = parent?.body.message as Work | undefined
    if (!host || host.DOI !== parentDoi || !host.ISBN?.includes(match[2]) || !m.publisher ||
        host.publisher !== m.publisher || m.editor?.length !== 1 || !host.title?.[0] ||
        JSON.stringify(m.editor) !== JSON.stringify(host.editor) ||
        !Number.isFinite(Date.parse(parent.checkedAt)) || !hostDate(host, s.year)) return
    const editor = words(m.editor[0].given+' '+m.editor[0].family)
    const venue = words(s.venue)
    if (!venue.startsWith('u '+editor+' ur '+words(host.title[0])+' ') ||
        !venue.endsWith(' '+words(m.publisher))) return
    const tokens = (name: string) => words(name).split(' ').sort().join(' ')
    const actual = m.author[0]
    if (tokens(s.authors) !== tokens(authors) && words(s.authors).replaceAll('ph','f') !==
      words(actual.family+' '+actual.given).replaceAll('ph','f')) return
  } else return
  return { title, authors, year: s.year, venue: s.venue }
}

function hostDate(host: Work, year: string) {
  const values = host as unknown as Record<string, unknown>
  return !['relation', 'update-to', 'updated-by'].some(k => /retract/i.test(JSON.stringify(values[k]))) &&
    ['published', 'issued', 'published-online', 'published-print'].some(k =>
      (values[k] as { 'date-parts'?: number[][] })?.['date-parts']?.[0]?.[0] === Number(year))
}

async function verifiedProposal(row: ReferenceResolution, records: RegistrySnapshot) {
  if (!row.doi || !/^10\.\d{4,9}\/[-a-z0-9._();/:]+$/i.test(row.doi) || row.url !== 'https://doi.org/'+row.doi) return
  const matches = []
  for (const [key, record] of Object.entries(records)) {
    const work = record.body.message as Work | undefined
    if (!work?.DOI || key !== 'https://api.crossref.org/works/'+encodeURIComponent(work.DOI).toLowerCase()) continue
    const fields = corroborate(row.original, work) || structured(row.original, work) || chapterOrArticle(row.original, work, records)
    if (!fields) continue
    const source = { ...fields, doi: work.DOI, urlOrDoi: 'https://doi.org/'+work.DOI }
    if ((await auditSources([source], records))[0].verified) matches.push(source)
  }
  if (matches.length !== 1 || matches[0].doi !== row.doi || fields.some(k => matches[0][k] !== row.proposed?.[k])) return
  return matches[0]
}

export async function applyReferenceResolutions(work: string, sources: ObranjeniSource[],
  rows: ReferenceResolution[], records: RegistrySnapshot) {
  const index = discoveryIndex(rows)
  const resolved: ObranjeniSource[] = [], decisions = [], seen = new Set<string>()
  for (const source of sources) {
    if (source.id && seen.has(source.id)) throw Error('Duplicate source ID in manuscript')
    if (source.id) seen.add(source.id)
    resolved.push(source)
    const row = index.get(JSON.stringify([work, source.id]))
    if (!row || source.doi || source.url || source.urlOrDoi || !/^\d{4}$/.test(row.original.year) ||
      fields.some(k => (!row.original[k] && (k !== 'venue' || row.provider !== 'crossref')) || row.original[k] !== (source[k] ?? ''))) continue
    const book = row.provider === 'openlibrary'
    const proposed = book ? ((row.isbn ? isbnEdition(row) : edition(row)) ? { urlOrDoi: row.url } : undefined)
      : row.provider === 'crossref' ? await verifiedProposal(row, records) : undefined
    if (!proposed) continue
    resolved[resolved.length-1] = { ...source, ...proposed, verified: false }
    decisions.push({ id: row.id, provider: row.provider, url: row.url, doi: row.doi,
      status: book ? 'catalog_only' : 'repaired', original: row.original, proposed, publisher: row.publisher, workUrl: row.workUrl })
  }
  return { sources: resolved, decisions }
}
