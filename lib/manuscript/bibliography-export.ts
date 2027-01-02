// BibTeX i RIS iz zapisa izvora projekta (katedra-pkg export_bibliography.py). Čisti format: upisuje se samo ono što zapis ima,
// nepoznato polje se izostavlja, a vrsta bez para u formatu ide kao misc/GEN. Ne tvrdi ništa o ispravnosti popisa literature
// (to je posao Lekte).
import { authorNames } from '../academic/author-names'
import { citationKeyFor } from './citation-keys'
import { canonicalLink } from './reference-format'
import type { ManuscriptSourceV1 } from './types'

interface Kind { bibtex: string; ris: string; /** Što je `venue` za tu vrstu. */ venue: [bibtex: string, ris: string] }

const MISC: Kind = { bibtex: 'misc', ris: 'GEN', venue: ['howpublished', 'T2'] }
const KINDS: Record<string, Kind> = {
  article: { bibtex: 'article', ris: 'JOUR', venue: ['journal', 'JO'] },
  book: { bibtex: 'book', ris: 'BOOK', venue: ['publisher', 'PB'] },
  chapter: { bibtex: 'incollection', ris: 'CHAP', venue: ['booktitle', 'T2'] },
  conference: { bibtex: 'inproceedings', ris: 'CPAPER', venue: ['booktitle', 'T2'] },
  report: { bibtex: 'techreport', ris: 'RPRT', venue: ['institution', 'PB'] },
  // Razinu rada (magistarski, doktorski) zapis ne nosi, pa BibTeX ostaje misc.
  thesis: { bibtex: 'misc', ris: 'THES', venue: ['howpublished', 'PB'] },
  legal: { ...MISC, ris: 'STAT' },
  dataset: { ...MISC, ris: 'DATA' },
}

interface Fields {
  kind: Kind
  authors: Array<{ family: string; given: string }>
  /** Urednici, nakladnik i mjesto knjige u kojoj poglavlje stoji; mjesto i kod knjige. */
  editors: Array<{ family: string; given: string }>
  publisher: string
  place: string
  title: string
  year: string
  venue: string
  volume: string
  issue: string
  start: string
  end: string
  doi: string
  url: string
  accessed: string
  abstract: string
}

const one = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()

function fields(source: ManuscriptSourceV1): Fields {
  const link = canonicalLink(one(source.urlOrDoi)) ?? ''
  const doi = /^https?:\/\/(?:dx\.)?doi\.org\/(10\.\d{4,9}\/\S+)$/i.exec(link)?.[1] ?? ''
  // Raspon "171-191"; jedan broj je stranica ili broj članka. Bez raspona vrijedi prva stranica iz registra.
  const [start = '', end = ''] = one(source.pages).split(/\s*[-\u2010-\u2014]+\s*/)
  const web = !doi && /^https?:\/\//i.test(link)
  return {
    kind: KINDS[source.type ?? ''] ?? MISC,
    authors: authorNames(source.authors),
    editors: authorNames(source.bookEditors),
    publisher: KINDS[source.type ?? '']?.venue[1] === 'PB' ? '' : one(source.publisher),
    place: one(source.place),
    title: one(source.title),
    year: /\d{4}/.exec(source.year ?? '')?.[0] ?? '',
    venue: one(source.venue),
    volume: one(source.volume),
    issue: one(source.issue),
    start: start || one(source.firstPage),
    end,
    doi,
    url: web ? link : '',
    accessed: web ? /^\d{4}-\d{2}-\d{2}/.exec(source.retrievedAt ?? '')?.[0] ?? '' : '',
    abstract: one(source.abstract),
  }
}

const ESCAPES: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }
const tex = (value: string) => value.replace(/[\\~^&%$#_{}]/g, (char) => ESCAPES[char] ?? `\\${char}`)

function bibtexEntry(source: ManuscriptSourceV1, key: string): string {
  const data = fields(source)
  // Naziv ustanove u vitičastim zagradama da ga BibTeX ne rastavi na ime i prezime.
  const people = (list: Fields['authors']) => list.map((author) => (author.given ? `${tex(author.family)}, ${tex(author.given)}` : author.family.includes(' ') ? `{${tex(author.family)}}` : tex(author.family))).join(' and ')
  const rows: Array<[string, string]> = [
    ['author', people(data.authors)],
    ['title', data.title ? `{${tex(data.title)}}` : ''],
    ['year', data.year],
    [data.kind.venue[0], tex(data.venue)],
    ['editor', people(data.editors)],
    ['publisher', tex(data.publisher)],
    ['address', tex(data.place)],
    ['volume', tex(data.volume)],
    ['number', tex(data.issue)],
    // Sama prva stranica u `pages` bi značila rad od jedne stranice, pa se upisuje samo upisani zapis.
    ['pages', one(source.pages) ? (data.end ? `${tex(data.start)}--${tex(data.end)}` : tex(data.start)) : ''],
    // DOI i adresu BibTeX alati čitaju doslovno; zagrade bi prelomile zapis.
    ['doi', data.doi.replace(/[{}]/g, '')],
    ['url', data.url.replace(/[{}]/g, '')],
    ['urldate', data.accessed],
    ['abstract', tex(data.abstract)],
  ]
  return `@${data.kind.bibtex}{${key},\n${rows.filter(([, value]) => value).map(([name, value]) => `  ${name} = {${value}}`).join(',\n')}\n}\n`
}

function risEntry(source: ManuscriptSourceV1): string {
  const data = fields(source)
  const rows: Array<[string, string]> = [
    ['TY', data.kind.ris],
    ...data.authors.map((author): [string, string] => ['AU', author.given ? `${author.family}, ${author.given}` : author.family]),
    ['TI', data.title],
    ['PY', data.year],
    [data.kind.venue[1], data.venue],
    ...data.editors.map((editor): [string, string] => ['A2', editor.given ? `${editor.family}, ${editor.given}` : editor.family]),
    ['PB', data.publisher],
    ['CY', data.place],
    ['VL', data.volume],
    ['IS', data.issue],
    ['SP', data.start],
    ['EP', data.end],
    ['DO', data.doi],
    ['UR', data.url],
    ['Y2', data.accessed.replace(/-/g, '/')],
    ['AB', data.abstract],
  ]
  return `${rows.filter(([, value]) => value).map(([tag, value]) => `${tag}  - ${value}`).join('\r\n')}\r\nER  - \r\n`
}

export function toBibtex(sources: readonly ManuscriptSourceV1[]): string {
  const used = new Set<string>()
  return sources.map((source) => {
    const base = citationKeyFor(source)
    let key = base
    for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`
    used.add(key)
    return bibtexEntry(source, key)
  }).join('\n')
}

export function toRis(sources: readonly ManuscriptSourceV1[]): string {
  return sources.map(risEntry).join('\r\n')
}
