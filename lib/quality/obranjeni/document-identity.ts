import { scholarlyEdition } from './scholarly-edition'
import { createHash } from 'node:crypto'
import type { ObranjeniSource } from './checks'

/** Offline evaluator input only. sha256 identifies the original file, textSha256 binds its extraction. */
export type DocumentSnapshot = Record<string, {
  url: string; title: string; text: string; metadata: Record<string, unknown>
  sha256: string; textSha256?: string; checkedAt: string; kind?: string
}>

const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const doiOf = (s?: string) => s?.trim().toLowerCase().match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/)?.[1]
const yearsOf = (s: string) => s.match(/\b(?:1[5-9]|20)\d{2}\b/g) ?? []

function http(value: string) {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
  } catch { return false }
}

function publicationYears(lines: string[], metadata: string[], title: string) {
  const values = metadata.flatMap(yearsOf)
  for (const line of lines) {
    // Don't infer publication from a title about a historical year, an upload, or a reference.
    if (line.length > 140 || normalize(line) === title) continue
    const label = /^(?:first published|published(?: online| in print)?|date of publication|publication date|year|objavljeno|datum objave|godina (?:izdanja|objave)|izdano)\b/i
    const bareDate = /^(?:(?:\d{1,2}[-./ ]+)?\d{1,2}[-./ ]+|\d{1,2} [\p{L}]{3,12} )?\d{4}(?:[-/.]\d{1,2}){0,2}\.?$/u
    const datedHeader = /^\d{4} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(?: [A-Za-z]{2,3})?$/
    const issue = /\((\d{4})\),?\s+\d+\s*:\s*(?:\d+,\s*)?\d+[–-]\d+/.exec(line)
    const online = /(?:^|[;/]\s*)(?:first )?published online\b[^;]{0,60}?\b(\d{4})\b/i.exec(line)
    if (issue) values.push(issue[1])
    if (online) values.push(online[1])
    if (label.test(line) || bareDate.test(line) || datedHeader.test(line)) values.push(...yearsOf(line))
  }
  return [...new Set(values)]
}

function authorMatches(authors: string, lines: string[]) {
  // A surname in the bibliography or fragments scattered through the body are insufficient.
  if (lines.some(s => normalize(authors) === normalize(s) && normalize(s).length >= 3)) return true
  const cited = authors.split(/\s*;\s*|\s+(?:i|and|&)\s+/i).flatMap(name => {
    const parts = name.split(/,\s*/)
    return parts.length >= 4 && parts.length % 2 === 0
      ? parts.flatMap((part, i) => i % 2 === 0 ? [part + ', ' + parts[i + 1]] : []) : [name]
  })
  const bylines = lines.flatMap(line => line.split(/\s*::\s*|\s*;\s*|\s+(?:i|and|&)\s+/i))
    .map(s => normalize(s.replace(/(\p{L})\d{1,2}\*?$/u, '$1').replace(/^(?:by |written by |autor(?:i|ica)?:|authors?(?:\(s\))?:)\s*/i, '')))
  return cited.every(author => {
    const parts = author.split(',').map(normalize)
    const variants = [normalize(author), parts.reverse().join(' ')]
    return variants.some(name => name.length >= 3 && bylines.includes(name))
  })
}

const months = 'siječnja veljače ožujka travnja svibnja lipnja srpnja kolovoza rujna listopada studenoga prosinca'.split(' ')

/** A session's date, ordinal and institution are part of the minutes' identity. */
function minutes(title: string, author: string, text: string) {
  const match = /^(?:(prijedlog|nacrt) )?(zapisnik \d+ (?:redovite|izvanredne) sjednice senata (sveucilista u [a-z]+))(?: u \d+ akademskoj godini \d{4} \d{4})? odrzane(?: u ([a-z]+))? (\d{1,2}) ([a-z]+) (\d{4})\b/.exec(normalize(text.slice(0, 480)))
  if (!match || normalize(author) !== 'senat ' + match[3]) return
  const [, draft, heading, , weekday, day, month, year] = match
  const date = new Date(Date.UTC(+year, months.map(normalize).indexOf(month), +day))
  if (date.getUTCDate() !== +day || date.getUTCFullYear() !== +year ||
      (weekday && weekday !== ['nedjelju','ponedjeljak','utorak','srijedu','cetvrtak','petak','subotu'][date.getUTCDay()])) return
  const label = [heading, day, month, year].join(' ')
  const matches = draft ? title === draft + ' ' + label || title === label + ' ' + draft : title === label
  return { matches, draftMismatch: !!draft && !matches, year }
}

/** Navigation can precede the actual heading. Anchor bylines to that heading, never to the entire page. */
function htmlSignals(doc: DocumentSnapshot[string], title: string, author: string) {
  const og = (key: string) => typeof doc.metadata[key] === 'string' ? String(doc.metadata[key]) : ''
  const site = normalize(og('og:site_name'))
  const social = normalize(og('og:title'))
  const article = site && social.endsWith(' ' + site) ? social.slice(0, -site.length - 1) : social
  const lines = doc.text.slice(0, 10000).split(/\r?\n/).map(x => x.trim())
  const start = article ? lines.findIndex(line => [article, social].includes(normalize(line))) : -1
  const articleHead = start < 0 ? [] : lines.slice(start, start + 16)
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(og('article:published_time'))
  const suffix = date && site ? ' ' + site + ' ' + Number(date[3]) + ' ' + months[Number(date[2]) - 1] : ''
  const datedTitle = !!suffix && articleHead.length > 0 && title === article + ' ' + normalize(suffix)
  const bylines = articleHead.filter(s => /^(?:by |written by |autor(?:i|ica)?:)/i.test(s))
    .map(line => line.replace(/,\s*published on .*$/i, '').replace(/\s+\([^()]+\)$/, ''))
  const adoption = articleHead.indexOf('Date and place of adoption')
  const adopted = adoption >= 1 && social === normalize(author) + ' ' + title && lines.some(s => normalize(s) === normalize(author))
  const release = date && site && site === normalize(author) && article === title && !bylines.length &&
    articleHead.some(s => /^(news release|press release|priopćenje za medije)$/i.test(s)) &&
    normalize(lines.slice(start, start + 40).join(' ').slice(0, 2200)).includes(site)
  const dateLine = adopted ? articleHead[adoption + 1] || '' : ''
  const publisher = /(?:^|\n)(?:Objavljuje|Izdaje)\s+([^,\n]+(?:\n[^,\n]+)?),/i.exec(doc.text.slice(-4000))
  const bulletin = /\bISSN\s+\d{4}-\d{3}[\dX]\b/i.test(doc.text.slice(0, 400)) && publisher &&
    normalize(publisher[1].replace(/\s+Republike Hrvatske$/i, '')) === normalize(author)
  const bulletinDate = bulletin && /\b\d{1,2}\.\s+([\p{L}]+)\s+(\d{4})\./u.exec(doc.text.slice(0, 220))
  const years: string[] = []
  if (/^\d{1,2} [A-Za-z]+ \d{4}$/.test(dateLine)) years.push(...yearsOf(dateLine))
  if (bulletinDate && months.includes(bulletinDate[1].toLowerCase())) years.push(bulletinDate[2])
  return { titleMatch: datedTitle || adopted, authors: (release || adopted || bulletin) ? [author] : bylines, years }
}

const englishMonths = 'January February March April May June July August September October November December'.split(' ')
const names = (name: string) => name.split(/\s*;\s*|\s+i\s+(?=[^,;]+,)/u)
  .map(x => normalize(x.split(',').reverse().join(' '))).join(';')
const acronym = (s: string) => s.split(/\s+/).filter(w => /^\p{Lu}/u.test(w) && !/^(?:ZA|I|U|NA|OD)$/u.test(w)).map(w => w[0]).join('')

/** Archival editions carry two different dates: the first publication in
 * citation metadata and the revision printed under the entry heading. */
function archiveRevision(doc: DocumentSnapshot[string], title: string, author: string, year: string, venue: string) {
  const [series, edition] = doc.text.split('\n', 2)
  const season = /^(Spring|Summer|Fall|Winter) (\d{4}) Edition$/.exec(edition || '')
  const label = series?.replace(/ Archive$/, '')
  if (!season || !series.endsWith(' Archive') || !label || !doc.title) return false
  const meta = doc.metadata
  const entry = String(meta.citation_title || '')
  const date = /\n([^\n]+)\nFirst published \w+ \w+ \d+, (\d{4})(?:; substantive revision \w+ \w+ \d+, (\d{4}))?\s*\n/.exec(doc.text.slice(0, 1800))
  const term = ({ Spring: 'proljeća', Summer: 'ljeta', Fall: 'jeseni', Winter: 'zime' } as Record<string, string>)[season[1]]
  if (!date || date[1] !== entry || !entry || date[2] !== String(meta.citation_publication_date).slice(0, 4)
      || (date[3] || date[2]) !== year || year > season[2] || doc.title !== entry + ' (' + label + '/' + edition + ')'
      || !meta.citation_author || names(String(meta.citation_author)) !== names(author)
      || (meta['dc.title'] && meta['dc.title'] !== entry)
      || (meta['dc.creator'] && names(String(meta['dc.creator'])) !== names(author))) return false
  return ['mrežna', 'arhivska'].some(kind => {
    const suffix = normalize(label + ' ' + kind + ' inačica iz ' + term + ' ' + season[2])
    return title === normalize(entry) + ' ' + suffix || (title === normalize(entry) && normalize(venue) === suffix)
  })
}

/** Government documentary series. Match volume, item number, dateline,
 * sender, signature and addressee; a name elsewhere on the page is insufficient. */
function diplomaticRecord(doc: DocumentSnapshot[string], title: string, author: string, year: string) {
  if (new URL(doc.url).hostname !== 'history.state.gov') return false
  const m = /\nDocument (\d+)\nForeign Relations of the United States, (\d{4})–(\d{4}), Volume ([IVXLCDM]+),[^\n]+\n\[Page \d+\]\n\1\. ([\s\S]{1,320}?) 1\n[^,\n]+, (\w+) (\d+), (\d{4}) \.\n/.exec(doc.text.slice(0, 9000))
  if (!m || year !== m[8] || year < m[2] || year > m[3] || !doc.url.endsWith('/d' + m[1])) return false
  const suffix = ' frus ' + m[2] + ' ' + m[3] + ' sv ' + m[4].toLowerCase() + ' dokument ' + m[1]
  if (!title.endsWith(suffix)) return false
  const main = title.slice(0, -suffix.length)
  const heading = m[5].replace(/\s+/g, ' ')
  if (heading !== doc.metadata['og:title']) return false
  if (heading.startsWith('Report Prepared by the ')) {
    const report = /^\[[^\]]+\]\n([^\n]+(?:\n[^\n]+)?)\nConclusions\n/.exec(doc.text.slice(m.index + m[0].length, m.index + m[0].length + 500))
    const committee = heading.slice('Report Prepared by the '.length).split(',')[0].replace(/ in the \d{4}s$/, '')
    return !!report && normalize(report[1]) === main && normalize(committee) === normalize(author)
  }
  const letter = /^Letter From (.+?) \(([^()]+)\) to (.+)$/.exec(heading)
  const signature = /\n(?:Sincerely|Respectfully yours),\n([^\n]+)\nSource:/.exec(doc.text)
  const [family, given] = author.split(', ')
  const month = months[englishMonths.indexOf(m[6])]
  if (!letter || !signature || !given || family !== letter[2] || !month ||
      !doc.text.split('\nPersons\n').at(-1)?.split('\n').includes(author)) return false
  const initials = given.split(' ').map(w => w[0]).join(' ') + ' ' + family
  if (![names(author), normalize(initials)].includes(normalize(signature[1]))) return false
  const from = letter[1].replace(/the ((?:[A-Z]\w+ |and ){2,}[A-Z]\w+)$/, (_, org) => acronym(org))
  const end = normalize('to ' + letter[3] + ' ' + m[7] + ' ' + month)
  return main === 'letter ' + end || main === normalize('Letter from ' + from) + ' ' + end
}

// A studio catalogue cites the release year, not the copyright year.
// Require the same director in the item heading and the credits.
function studioCatalogue(doc: DocumentSnapshot[string], title: string, author: string, year: string) {
  const film = /\n([^\n]+)\nРежиссёры: ([А-Яа-яЁё]+) ([А-Яа-яЁё]+)\n[^]*?\nДата выхода: (\d{4})\nДлительность: \d+ мин\nРежиссёры: \2 \3\n/.exec(doc.text.slice(0, 3200))
  const studio = /Киноконцерн «([А-Яа-яЁё]+)» © \d{4} Все права защищены/.exec(doc.text.slice(-1400))
  if (!film || !studio || doc.title !== film[1] || year !== film[4]) return false
  const cyrillic = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'
  const latin = 'a b v g d e jo ž z i j k l m n o p r s t u f h c č š šč _ i _ e ju ja'.split(' ')
  const transliterate = (s: string) => [...s.toLowerCase().replace(/ий$/, 'и')]
    .map(c => latin[cyrillic.indexOf(c)]).join('').replace(/_/g, '')
  const name = transliterate(studio[1])
  return name === author.toLowerCase() && new URL(doc.url).hostname.replace(/^www\./, '') === name + '.ru'
    && title === normalize(film[1] + ' Filmski katalog, redatelj ' + transliterate(film[3]) + ' ' + transliterate(film[2]))
}

function archivalWeb(doc: DocumentSnapshot[string], title: string, author: string, year: string, venue: string) {
  const meta = doc.metadata
  const head = doc.text.slice(0, 6000)
  const footer = doc.text.slice(-2400)
  const page = normalize(doc.title || '')
  const site = normalize(String(meta['og:site_name'] || ''))
  const social = normalize(String(meta['og:title'] || ''))
  const person = names(author)
  if (meta['og:url'] && String(meta['og:url']).replace('https://test.history.state.gov/', 'https://history.state.gov/') !== doc.url) return false
  if (meta.author || meta['article:author'] || meta['parsely-author']) return false
  if (meta.citation_title) return archiveRevision(doc, title, author, year, venue)
  if (meta.citation_author || meta['dc.creator'] || meta['dc.title'] || meta.citation_publication_date
    || /\n(?:By |Written by |Autor:)/i.test(head.slice(Math.max(0, head.lastIndexOf('\nArchives\n'))))) return false
  if (studioCatalogue(doc, title, author, year)) return true
  if (diplomaticRecord(doc, title, author, year)) return true
  const quoted = /\nSource\n([^:\n]+): “([^”]+)” \(([a-zA-Z]+) (\d{4})\)\n/.exec(head)
  if (quoted && englishMonths.includes(quoted[3]) && normalize(quoted[0].trim().slice(7)) === social
      && page.startsWith(social + ' ') && normalize(quoted[1]) === person && normalize(quoted[2]) === title && quoted[4] === year) return true
  const speech = /\n([^\n]+)\n\d+(?:st|nd|rd|th) President of the [^\n]+\n([^\n]+)\n(\w+) (\d+), (\d{4})\n/.exec(head)
  if (speech && speech[5] === year && normalize(speech[1]) === person && page.startsWith(normalize(speech[2]) + ' ')) {
    const day = months[englishMonths.indexOf(speech[3])]
    const series = page.slice(normalize(speech[2]).length + 1)
    if (day && title === normalize(speech[2] + ' ' + speech[4] + ' ' + day) + ' ' + series
        && normalize(footer).includes(person + ' ' + normalize(speech[2]) + ' online by ') && normalize(footer).includes(series)) return true
  }
  const library = /\nDate\n(\d\d)\/(\d\d)\/(\d{4})\n([^\n]+)\nPresidential Library/.exec(footer)
  if (library && year === library[3] && person === normalize(library[4]) && page === social + ' ' + person &&
      social.endsWith(' ' + year) && head.split('\n').filter(line => normalize(line) === social).length >= 2 &&
      months[+library[1] - 1] && title === social.slice(0, -5) + ' ' + Number(library[2]) + ' ' + normalize(months[+library[1] - 1])) return true

  // Dated transcript archives distinguish interview date and publication.
  const transcript = /\n(\d{4}) (\w{3}) (\d+) (\w{2})\n([^\n]+)\n([^\n]+)\nDocument type:\n/.exec(head)
  if (transcript && year === transcript[1] && person === normalize(transcript[5]) && page.startsWith(normalize(transcript[6]) + ' ')) {
    const month = englishMonths.findIndex(x => x.startsWith(transcript[2]))
    const day = Number(transcript[3])
    const date = new Date(Date.UTC(+year, month, day))
    if (month < 0 || day !== date.getUTCDate() || transcript[4] !== ['Su','Mo','Tu','We','Th','Fr','Sa'][date.getUTCDay()]) return false
    const dated = ' ' + day + ' ' + normalize(months[month])
    const main = normalize(transcript[6].split(': ').at(-1)!.replace(/\s*\([^()]+\)$/, ''))
    const venueLine = /\nVenue:\n([^\n]+)/.exec(head)
    const city = venueLine?.[1].split(', ').at(-1)
    if (city && title === main + ' ' + normalize(city) + dated) return true
    if (title === main + dated && head.split('\n').some(x => normalize(x) === main) && head.includes('Listed by date of publication.')) return true
    const interview = /\nSource:\n[^\n]+, (\d+) (\w+) (\d{4})\nJournalist:\n([^,\n]+),/.exec(head)
    if (interview && interview[3] === year && englishMonths.includes(interview[2])) {
      const by = normalize(interview[4]).split(' ').map(w => w + 'om').join(' ')
      return title === main + ' razgovor s ' + by + dated + ' objavljen ' + interview[1] + ' ' + normalize(months[englishMonths.indexOf(interview[2])])
    }
  }

  // Institutional catalogues. Require structured item fields, independently
  // credited institution and matching social metadata rather than a menu year.
  const copyright = /©\s*\d{4} ([^\n]+)/.exec(footer)
  if (copyright && normalize(copyright[1]) === normalize(author) && site.endsWith(' ' + normalize(author))
      && page === title + ' ' + year && social === page && doc.url.endsWith('/' + year)) {
    const award = /\n([^\n]+)\n\| (\d{4})\n[^\n]+\n\w+day, (\w+) \d+, (\d{4})\n/.exec(head)
    if (award && normalize(award[1]) === title && award[2] === year && award[4] === year && englishMonths.includes(award[3])) return true
  }
  if (!site || site !== normalize(author) || !meta['og:url']) return false
  const lines = head.split('\n').map(normalize)
  if (page === social && page.endsWith(' ' + site) && lines.includes(site) && head.includes('OFFICIAL SELECTION')) {
    const film = page.slice(0, -site.length - 1)
    const index = lines.findIndex((line, i) => line === year && [lines[i-2], lines.slice(i-3,i-1).join(' ')].includes(film))
    if (index >= 2 && lines[index - 1] && lines[index + 1] && title === film + ' ' + lines[index + 1]) return true
  }
  const chapter = /\n([^\n]+ (\d{4})): ([^\n]+)\nEvents of (\d{4})\n/.exec(head)
  if (chapter && copyright && normalize(copyright[1]) === site && year === chapter[2] &&
      String(meta['article:published_time']).startsWith(year + '-') && doc.url.includes('/' + year + '/country-chapters/')
      && social.endsWith(normalize(chapter[1] + ' ' + chapter[3])) && page.endsWith(site)) {
    return title === normalize(chapter[0])
  }
  return false
}

function archivalPdf(doc: DocumentSnapshot[string], title: string, author: string, year: string) {
  const [cover, article] = doc.text.slice(0, 4200).split('\f')
  if (!article || doc.metadata.citation_title || doc.metadata.citation_author) return false
  const lines = cover.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean)
  const date = /^(siječanj|veljača|ožujak|travanj|svibanj|lipanj|srpanj|kolovoz|rujan|listopad|studeni|prosinac) (\d{4})\.$/.exec(lines[3] || '')
  if (date && date[2] === year && normalize(lines[1]) === normalize(author) && acronym(lines[0]).length >= 3 &&
      title === normalize(lines[2] + ' ' + acronym(lines[0])) && /^izvjestaj o radu /.test(title)) return true
  const issue = /^\s*Vol\. \d+ \((\d{4})\) pp\. (\d+)-(\d+)\s+([^\f]{5,300}?)\nby ([^\n]+)/.exec(article)
  return !!issue && issue[1] === year && normalize(issue[4]) === title && normalize(issue[5]) === names(author)
    && cover.includes('This is the published version') && cover.includes('Citation:')
    && normalize(cover).includes(year + ' ' + title + ' ') && normalize(cover).includes(' pp ' + issue[2] + ' ' + issue[3] + ' ')
}

/** Resolve only the edition actually cited. An announced year on a preprint
 * requires independent publication data. A collection date or serial date
 * cannot date a revised book. Both paths bind the supplementary snapshot. */
function corroboratedEdition(doc: DocumentSnapshot[string], rawTitle: string, author: string, year: string) {
  const cat = doc.metadata.catalog as Record<string, unknown> | undefined
  if (!cat || typeof cat.url !== 'string' || typeof cat.text !== 'string' || !doc.textSha256 ||
      !cat.url.startsWith('https://') || cat.url === doc.url ||
      createHash('sha256').update(cat.text).digest('hex') !== cat.textSha256) return false
  const corrected = /^(.+?)\. U (.+?) \(ur\.\), (.+?)\. Ispravljeni predtisak$/i.exec(rawTitle)
  if (corrected && cat.url.startsWith('https://api.crossref.org/works/')) {
    const cover = /^\s*([^\n]+)\s+([^\n]+)\s+([^\n]+) ed\. ([^(\n]+) \(([^,\n]+), forthcoming,\s*(\d{4})\)\.\s+Corrected pre-print\.\s*\n/i.exec(doc.text.slice(0, 900))
    if (!cover || cover[5].length < 3 || cover[6] !== year || normalize(cover[1]) !== normalize(corrected[1])
        || normalize(cover[2]) !== names(author) || normalize(cover[3]) !== normalize(corrected[3])) return false
    const editor = normalize(cover[4]).split(' ')
    const initials = [...editor.slice(0, -1).map(w => w[0]), editor.at(-1)].join(' ')
    if (initials !== normalize(corrected[2])) return false
    try {
      const { message: m, status } = JSON.parse(cat.text)
      return status === 'ok' && m.type === 'book-chapter' && cat.url === 'https://api.crossref.org/works/' + m.DOI &&
        /^10\.\d{4,9}\/\S+$/.test(m.DOI) && !m['update-to'] && !m.relation?.['is-retracted-by'] &&
        Array.isArray(m.title) && m.title.length === 1 && normalize(m.title[0]) === normalize(cover[1]) &&
        normalize(m['container-title'][0]) === normalize(cover[3]) && normalize(m.publisher).startsWith(normalize(cover[5])) &&
        String(m.published['date-parts'][0][0]) === year && String(m['published-print']['date-parts'][0][0]) === year &&
        Array.isArray(m.author) && m.author.length === 1 && names(author) === normalize(m.author[0].given + ' ' + m.author[0].family)
    } catch { return false }
  }
  if (new URL(doc.url).hostname !== 'archive.org' || typeof doc.metadata.author !== 'string' ||
      names(author) !== normalize(doc.metadata.author) || !/^https:\/\/[^/]+\.fi\/bitstreams\/[\da-f-]+\/download$/.test(cat.url)) return false
  const chapter = normalize(rawTitle)
  const book = normalize(doc.text)
  const start = book.indexOf(chapter + ' vorbemerkung ')
  if (start < 0) return false
  const revision = /umgestaltung und erweiterung von artikeln welche im \w+ (\d{4}) /.exec(book.slice(start, start + 350))
  if (!revision || revision[1] >= year || !book.slice(-32000).includes(chapter + ' sommer ' + revision[1])) return false
  const paper = cat.text.replace(/\s+/g, ' ')
  const publication = /([^.]{1,140}) revised the articles in \w+ (\d{4}) into a book, published in (\w+) (\d{4}) as ([^(]+) \(/.exec(paper)
  return !!publication && publication[2] === revision[1] && publication[4] === year &&
    englishMonths.includes(publication[3]) && normalize(publication[5]) === chapter &&
    normalize(publication[1]).split(' ').at(-1) === names(author).split(' ').at(-1) &&
    normalize(paper.slice(Math.max(0, publication.index - 200), publication.index)).includes(names(author) + ' wrote ')
}

/** Independent identification only. No claim verification and no promotion into the production provenance gate. */
export function documentIdentity(source: ObranjeniSource, snapshots: DocumentSnapshot) {
  const locator = (source.urlOrDoi || source.url || source.doi || '').trim()
  const direct = doiOf(source.doi)
  const linked = doiOf(locator)
  const doi = direct || linked
  const alternate = doi && 'https://doi.org/' + doi
  const key = Object.hasOwn(snapshots, locator) ? locator : alternate
  if (!key || !Object.hasOwn(snapshots, key)) return
  const doc = snapshots[key]
  const blocked = { method: 'document_snapshot', status: 'blocked' } as const
  if (!doc || !http(doc.url) || !Number.isFinite(Date.parse(doc.checkedAt)) ||
    typeof doc.text !== 'string' || !doc.text.trim() || !/^[a-f0-9]{64}$/i.test(doc.sha256) ||
    !doc.metadata || typeof doc.metadata !== 'object' || Array.isArray(doc.metadata) ||
    (source.doi?.trim() && (!direct || (linked && direct !== linked))) ||
    (!linked && !http(locator)) || (locator !== doc.url && !doi)) return blocked

  const textSha256 = createHash('sha256').update(doc.text).digest('hex')
  if (doc.textSha256 !== undefined && textSha256 !== doc.textSha256) return blocked
  const fields = (...names: string[]) => names.flatMap(k => {
    const raw = doc.metadata[k]
    return (Array.isArray(raw) ? raw : [raw]).filter((s): s is string => typeof s === 'string' && !!s.trim())
  })
  const head = doc.text.slice(0, 3000).split(/(?:^|\n)\s*(?:abstract|sažetak|references|bibliography|literatura|introduction|uvod|works cited)\b/i, 1)[0]
  const lines = head.split(/[\r\n\f]+/).map(x => x.trim()).filter(Boolean)
  const embedded = (head.match(/\b10\.\d{4,9}\/[^\s<>"']+/gi) || []).map(x => x.toLowerCase().replace(/[.,;:]+$/, ''))
  const dois = [...new Set([...fields('citation_doi', 'prism.doi', 'doi').map(doiOf), ...embedded])]
  const base = { method: 'document_snapshot', evidenceUrl: doc.url, checkedAt: doc.checkedAt, sha256: doc.sha256, textSha256 }

  const issue = /,?\s+NN\s+(\d+)\/(\d{4}|\d{2})\.?$/i.exec(source.title || '')
  const title = normalize((source.title || '').slice(0, issue?.index))
  const citedYear = /^(\d{4})[a-z]?$/.exec(String(source.year || ''))?.[1]
  const author = source.authors || ''
  // A correct repository wrapper cannot establish the identity of the attached thesis.
  if (doc.kind === 'PDF' && new URL(doc.url).hostname === 'urn.nsk.hr' &&
      /Trajna poveznica|Permanent link/i.test(head) && !scholarlyEdition(source, doc)) {
    return { ...base, status: 'needs_review', titleMatch: false, authorMatch: false,
      yearMatch: false, issueMatch: true, editionAmbiguous: true, publicationYears: [], doiMatch: undefined }
  }
  // Format-specific checks may only resolve a complete identity. Keep DOI,
  // edition, retraction, digest and scope safeguards ahead of these routes.
  if (!doi && title && author.trim() && citedYear && !issue && !fields('citation_doi', 'prism.doi', 'doi').length &&
      !('editionAmbiguous' in source && source.editionAmbiguous) && !('editionAmbiguous' in doc && doc.editionAmbiguous) &&
      !('edition' in source || 'version' in source) &&
      !/\b(?:retracted|withdrawn|revised edition|accepted (?:manuscript|version))\b/i.test(head)) {
    const chapter = doc.kind === 'PDF' && !fields('citation_author', 'citation_title', 'citation_publication_date').length &&
      corroboratedEdition(doc, source.title || '', author, citedYear)
    const archival = () => {
      if (fields('citation_date', 'year', 'dc.date.issued', 'publication_date', 'published', 'edition', 'version').length) return false
      if (doc.kind === 'HTML') return archivalWeb(doc, title, author, citedYear, source.venue || '')
      return doc.kind === 'PDF' && !fields('citation_publication_date', 'dc.creator', 'dc.title').length &&
        archivalPdf(doc, title, author, citedYear)
    }
    if (chapter || (!/\bpre[- ]?print\b/i.test(head) && (scholarlyEdition(source, doc) || archival()))) {
      return { ...base, status: 'verified', titleMatch: true, authorMatch: true, yearMatch: true,
        issueMatch: true, editionAmbiguous: false, publicationYears: [citedYear], doiMatch: undefined }
    }
  }
  const titles = fields('citation_title', 'dc.title')
  const fallback = [typeof doc.title === 'string' ? doc.title : '', ...fields('title', 'og:title')]
  const heading = lines.slice(0, 18)
  const html = doc.kind === 'HTML' ? htmlSignals(doc, title, source.authors || '') : null
  const session = doc.kind === 'PDF' && !doi && !titles.length
    ? minutes(title, source.authors || '', doc.text) : undefined
  const titleMatch = session ? session.matches : !!title && (titles.length ? titles.every(s => normalize(s) === title)
    : html?.titleMatch || fallback.some(s => normalize(s) === title) || heading.some((_, i) =>
      [1, 2, 3, 4].some(n => normalize(heading.slice(i, i + n).join(' ').replace(/^(?:title|naslov):\s*/i, '')) === title)))
  const authors = fields('citation_author', 'dc.creator', 'article:author', 'parsely-author')
  const credits = heading.flatMap((line, i) => {
    const label = /^(?:izradili|autori izvještaja|authors?|prepared by):\s*(.*)$/i.exec(line)
    return label ? [label[1] || heading[i + 1] || ''] : []
  })
  // An explicit credit on a report is stronger than the PDF creator's office account.
  const explicit = [...credits, ...html?.authors || []]
  const hrcakPdf = doc.kind === 'PDF' && /^https:\/\/hrcak\.srce\.hr\/file\/[1-9]\d*$/.test(doc.url)
  // PDF creator may be the layout editor. Prefer article bylines on Hrčak.
  const authorEvidence = authors.length ? authors : explicit.length ? explicit : hrcakPdf ? [] : fields('author')
  const bylines = heading.filter(s => normalize(s) !== title && !/https?:\/\/|\bdoi:/i.test(s))
    .flatMap(s => {
      if (!hrcakPdf) return [s]
      const professor = /^Dr\.\s*sc\.\s+([^,]+),\s*(?:redoviti|izvanredni)\s+profesor\b/i.exec(s)
      if (professor) return [professor[1]]
      const people = s.split(/,\s+/)
      return people.length >= 2 && people.every(n => /^\p{Lu}[\p{Lu}-]+(?: \p{Lu}[\p{Lu}-]+)+$/u.test(n)) ? people : [s]
    })
  const authorMatch = !!(session?.matches && !authors.length) || authorMatches(source.authors || '', authorEvidence.length ? authorEvidence
    : bylines)
  const dates = fields('citation_publication_date', 'citation_date', 'citation_online_date', 'publication_date', 'article:published_time', 'dc.date.issued', 'prism.publicationdate')
  dates.push(...html?.years || [])
  if (session) dates.push(session.year)
  if (doc.kind === 'PDF') {
    const cover = doc.text.slice(0, 4200).split(/\f|(?:^|\n)\s*(?:references|bibliography|literatura)\b/i, 1)[0]
    // Use the journal masthead or a dated issue footer, never a submission or topic date.
    if (/^https:\/\/hrcak\.srce\.hr\/file\/[1-9]\d*$/.test(doc.url)) {
      const printed = [
        /^godina\s+\d+,\s*[^\d,]{3,15}\s+((?:19|20)\d{2}),\s*broj\s+\d+:\s*\d+[-–]\d+$/i,
        /^[^\d\n]{3,70}\s+\(\d{4}\)\s+v\.\s*\d+,\s*br\.\s*\d+,\s*\d+[-–]\d+\s+\(((?:19|20)\d{2})\)(?:\s+\d+)?$/i,
        /^[^\d\n]{3,76},\s*god\.\s*\d+,\s*br\.\s*\d+(?:[-–]\d+)?,\s*((?:19|20)\d{2}),\s*str\.\s*\d+[-–]\d+(?:\s+\d+)?$/i,
        /^[^\d\n]{3,76},\s*Vol\.\s*(?:\d+|[IVXLCDM]+),\s*\(((?:19|20)\d{2})\.?\),\s*br\.\s*\d+(?:[-–]\d+)?,\s*str\.\s*\d+[-–]\d+(?:\s+\d+)?$/i,
        /^broj\s+\d+\s*[-–]\s*(?:siječanj|veljača|ožujak|travanj|svibanj|lipanj|srpanj|kolovoz|rujan|listopad|studeni|prosinac)\s+((?:19|20)\d{2})\.\s+\d+$/i,
        /,\s*Anali\s+\d+\s*\(\d+\)\s+\d+[-–]\d+\s+\(((?:19|20)\d{2})\)$/i,
      ]
      for (const line of cover.split(/\r?\n/)) {
        for (const re of printed) {
          const match = re.exec(line.trim())
          if (match) dates.push(match[1])
        }
      }
    }
    const imprint = credits.length && heading.find(line => /^\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)*, \d{4}\.$/u.test(line))
    if (imprint) dates.push(imprint)
    const online = /\bOnline Published:\s*\d{1,2}\.\d{1,2}\.(\d{4})\b/i.exec(head)
    if (online) dates.push(online[1])
    // Journal masthead / pagination line, including an electronic issue number.
    const footer = /(?:^|\n)\s*(?:[\p{Lu} ]{3,75} )?\(?(\d{4})\)?\s+\d{1,3}\s*\(\d{1,3}\)\s+(?:e\d+\s*[–-]\s*1\/\d+|\d+[–-]\d+)\s*(?:\n|$)/u.exec(cover)
    if (footer) dates.push(footer[1])
    const period = /^\s*n[º°]\s+\d+\s+\p{L}{3}\.\/\p{L}{3}\.\s+(\d{4})\s*$/mu.exec(cover)
    if (period) dates.push(period[1])
    const book = /^\s*© [^\n]{4,150}?\b(\d{4})(?:, corrected publication (\d{4}))?\. This book is (?:published|an open)/im.exec(head)
    if (book) dates.push(...book.slice(1).filter(Boolean))
  }
  const gazette = /^NN\s+(\d+)\/(\d{4})\s+\(\d{1,2}\.\d{1,2}\.\2\.?\),/im.exec(head.slice(0, 500))
  if (gazette && issue) dates.push(gazette[2])
  // Gazette item numbers are often four digits long. Only the dated header signifies publication.
  const publication = publicationYears(gazette ? [] : heading, dates, title)
  const year = /^(\d{4})[a-z]?$/.exec(String(source.year || ''))?.[1]
  const flagged = !!(('editionAmbiguous' in source && source.editionAmbiguous) || ('editionAmbiguous' in doc && doc.editionAmbiguous))
  const editionAmbiguous = flagged || !!session?.draftMismatch || publication.length > 1 || /\b(?:pre[- ]?print|accepted (?:manuscript|version)|author.s accepted version|post[- ]?print|revised edition)\b/i.test(head)
  const yearMatch = !!year && publication.includes(year)
  const issueMatch = !issue || Boolean(gazette && gazette[1] === issue[1] && gazette[2] === year && year?.endsWith(issue[2]))
  const doiMatch = doi ? dois.length === 1 && dois[0] === doi : undefined
  const conflict = doi && dois.some(value => value && value !== doi)
  const matched = titleMatch && authorMatch && yearMatch && issueMatch && !editionAmbiguous && doiMatch !== false
  const status = conflict ? 'blocked' : matched ? 'verified' : 'needs_review'
  return { ...base, status, titleMatch, authorMatch, yearMatch, issueMatch, editionAmbiguous, publicationYears: publication, doiMatch }
}
