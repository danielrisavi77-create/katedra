import { baseCandidate, cleanDoi, registryFirstPage, registryPages, registryVolume, institutionName, isAffiliation, isHttpUrl, normalizeAuthor, normalizeLanguage, plainQuery, stripTags } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface CrossrefItem {
  DOI?: string
  title?: string[]
  author?: Array<{ family?: string; given?: string; name?: string; sequence?: string }>
  editor?: Array<{ family?: string; given?: string; name?: string; sequence?: string }>
  /** Najraniji datum objave: uz članak je to često mrežna objava prije izlaska sveska. */
  issued?: { 'date-parts'?: number[][] }
  'published-print'?: { 'date-parts'?: number[][] }
  'container-title'?: string[]
  type?: string
  abstract?: string
  language?: string // ne postoji u `select`; stize samo kad API vrati cijelu stavku
  'is-referenced-by-count'?: number
  URL?: string
  /** Raspon stranica članka ("338-355"); prva stranica ide u kandidata (FPZG stranica tvrdnje iz sažetka). */
  page?: string
  volume?: string
  issue?: string
  'article-number'?: string
  /** Izdavač: za knjigu je to mjesto objave (naslova časopisa nema). */
  publisher?: string
  'publisher-location'?: string
  link?: Array<{ URL?: string; 'content-type'?: string }>
}

const TYPE_MAP: Record<string, SourceType> = {
  'journal-article': 'article', 'posted-content': 'preprint', book: 'book', monograph: 'book', 'edited-book': 'book',
  'book-chapter': 'chapter', 'proceedings-article': 'conference', report: 'report', dissertation: 'thesis', dataset: 'dataset',
}

/** Zbornik u Crossrefu ima urednike umjesto autora; student to mora vidjeti jer se urednici u popisu oznacavaju. */
export const EDITORS_NOTE = 'Zbornik: navedene osobe su urednici (Crossref), a ne autori poglavlja.'

/**
 * Neki izdavači (Hrčak i drugi) u Crossref uz osobe upišu i njihovu ustanovu kao autora: zapis tada ima dva "prva" autora ili
 * istu ustanovu dvaput, ili adresu (odjel i sveučilište). Samo tada ustanova otpada. Tijelo koje je doista suautor (jedan prvi autor, navedeno jednom) ostaje.
 */
function withoutAffiliations(list: NonNullable<CrossrefItem['author']>): NonNullable<CrossrefItem['author']> {
  const bodies = list.filter((a) => !a.family && a.name && institutionName(a.name))
  if (!bodies.length || !list.some((a) => a.family && a.given)) return list
  const twoFirst = list.filter((a) => a.sequence === 'first').length > 1
  const repeated = (name: string) => bodies.filter((a) => a.name === name).length > 1
  return list.filter((a) => !bodies.includes(a) || !(twoFirst || repeated(a.name as string) || isAffiliation(a.name as string)))
}

/**
 * Godina članka je godina sveska u kojem je tiskan, a ne ranije mrežne objave (nalaz sudaca 2026-12-24: svezak iz 2016.
 * naveden kao 2015.). `onlineYear`: registar tiskanu godinu ne zna, pa datum može biti i naknadno postavljanje starog broja na mrežu.
 */
function yearOf(item: CrossrefItem, type: SourceType): Pick<SourceCandidate, 'year' | 'onlineYear'> {
  const issued = item.issued?.['date-parts']?.[0]?.[0] ?? null
  if (type !== 'article' && !(type === 'conference' && item.volume)) return { year: issued }
  const print = item['published-print']?.['date-parts']?.[0]?.[0]
  return print ? { year: print } : { year: issued, ...(issued ? { onlineYear: true } : {}) }
}

const people = (list: CrossrefItem['author']) => withoutAffiliations(list ?? []).filter((a) => a.family || a.name).map((a) => ({ family: a.family ?? a.name ?? '', given: a.given ?? '' }))

export function normalizeCrossrefItem(item: CrossrefItem, now: Date): SourceCandidate | null {
  const doi = cleanDoi(item.DOI)
  const title = item.title?.[0]?.trim()
  if (!doi || !title) return null
  const type = TYPE_MAP[item.type ?? ''] ?? 'other'
  const pdfLink = item.link?.find((l) => l['content-type'] === 'application/pdf' && isHttpUrl(l.URL))?.URL
  void pdfLink // Crossref linkovi nisu dokaz otvorenog pristupa; OA url dolazi samo iz Unpaywalla/OpenAlexa.
  const authors = people(item.author)
  const editors = type === 'book' && !authors.length ? people(item.editor) : []
  const bookEditors = type === 'chapter' ? people(item.editor).map(normalizeAuthor) : []
  const [first, last] = (item.page ?? '').trim().split(/\s*[-–]\s*/)
  const candidate = baseCandidate('crossref', doi, now, {
    title, doi, type,
    authors: editors.length ? editors : authors,
    ...yearOf(item, type),
    venue: item['container-title']?.[0] ?? (type === 'book' || type === 'report' ? item.publisher?.trim() || null : null),
    ...(type === 'book' || type === 'chapter' ? { place: item['publisher-location']?.trim() || undefined } : {}),
    ...(type === 'chapter' ? { publisher: item.publisher?.trim() || undefined } : {}),
    url: isHttpUrl(item.URL) ? item.URL : `https://doi.org/${doi}`,
    abstract: item.abstract ? stripTags(item.abstract).replace(/^Abstract\s*/i, '') : null,
    language: normalizeLanguage(item.language),
    citedBy: item['is-referenced-by-count'] ?? null,
    peerReviewed: type === 'article' || type === 'conference',
    firstPage: type === 'book' ? null : registryFirstPage(first, last),
    ...(type === 'book' ? {} : { volume: registryVolume(item.volume), issue: registryVolume(item.issue), pages: registryPages(first, last) ?? registryPages(item['article-number'], null) ?? undefined }),
  })
  if (bookEditors.length) return { ...candidate, bookEditors, ...(authors.length ? {} : { editorsOnly: true }) }
  return editors.length ? { ...candidate, registryNote: EDITORS_NOTE } : candidate
}

const SELECT = 'DOI,title,author,editor,issued,published-print,container-title,publisher,publisher-location,type,abstract,is-referenced-by-count,URL,page,volume,issue,article-number'

export const crossref: SourceConnector = {
  id: 'crossref',
  label: 'Crossref',
  async search(query: string, ctx: SearchContext) {
    const params = new URLSearchParams({ query: plainQuery(query), rows: String(Math.min(ctx.limit, 50)), select: SELECT })
    if (ctx.yearFrom) params.set('filter', `from-pub-date:${ctx.yearFrom}`)
    const email = ctx.env.KATEDRA_CONTACT_EMAIL?.trim()
    if (email) params.set('mailto', email)
    const json = await ctx.http.getJson<{ message?: { items?: CrossrefItem[] } }>(`https://api.crossref.org/works?${params}`, { limiter: 'crossref' })
    return { candidates: (json.message?.items ?? []).map((i) => normalizeCrossrefItem(i, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
  },
}

/** Knjige i poglavlja (Crossref vrste book, monograph, edited-book, book-chapter): isti upit s filtrom vrste (OR unutar istog filtra). */
export async function crossrefSearchBooks(query: string, ctx: SearchContext): Promise<{ candidates: SourceCandidate[] }> {
  const params = new URLSearchParams({ query: plainQuery(query), rows: String(Math.min(ctx.limit, 50)), select: SELECT })
  const filters = ['type:book', 'type:monograph', 'type:edited-book', 'type:book-chapter', ...(ctx.yearFrom ? [`from-pub-date:${ctx.yearFrom}`] : [])]
  params.set('filter', filters.join(','))
  const email = ctx.env.KATEDRA_CONTACT_EMAIL?.trim()
  if (email) params.set('mailto', email)
  const json = await ctx.http.getJson<{ message?: { items?: CrossrefItem[] } }>(`https://api.crossref.org/works?${params}`, { limiter: 'crossref' })
  return { candidates: (json.message?.items ?? []).map((i) => normalizeCrossrefItem(i, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
}

/** Provjera DOI-ja u registru: vraca kandidata iz Crossrefa ili null kad DOI ne postoji (404). */
export async function crossrefLookupDoi(http: SearchContext['http'], doi: string, env: SearchContext['env'], now = new Date()): Promise<SourceCandidate | null> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  try {
    const json = await http.getJson<{ message?: CrossrefItem }>(`https://api.crossref.org/works/${encodeURIComponent(doi)}${email ? `?mailto=${encodeURIComponent(email)}` : ''}`, { limiter: 'crossref' })
    return json.message ? normalizeCrossrefItem(json.message, now) : null
  } catch (error) {
    if ((error as { code?: string }).code === 'http_error' && /404/.test((error as Error).message)) return null
    throw error
  }
}

/** Najviše DOI-ja u jednom zahtjevu (duljina adrese). */
export const CROSSREF_BATCH = 40

/** Zapisi za više DOI-ja jednim zahtjevom (filtar `doi`, ILI unutar istog filtra): dopuna sveska, stranica i naslova knjige. */
export async function crossrefByDois(http: SearchContext['http'], dois: readonly string[], env: SearchContext['env'], now: Date): Promise<SourceCandidate[]> {
  // Zarez u DOI-ju bi prekinuo filtar.
  const wanted = dois.filter((doi) => !/[,\s]/.test(doi)).slice(0, CROSSREF_BATCH)
  if (!wanted.length) return []
  const params = new URLSearchParams({ filter: wanted.map((doi) => `doi:${doi}`).join(','), rows: String(wanted.length), select: SELECT })
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  if (email) params.set('mailto', email)
  const json = await http.getJson<{ message?: { items?: CrossrefItem[] } }>(`https://api.crossref.org/works?${params}`, { limiter: 'crossref', timeoutMs: 10_000 })
  return (json.message?.items ?? []).map((item) => normalizeCrossrefItem(item, now)).filter((c): c is SourceCandidate => c !== null)
}
