import { authorFromNames, baseCandidate, calmCapsText, cleanDoi, ebookPublisher, institutionName, isEbookCollection, registryFirstPage, registryPages, registryVolume, isHttpUrl, normalizeLanguage, plainQuery, reconcileAuthors, splitName } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

interface OpenAlexWork {
  id?: string
  doi?: string | null
  title?: string | null
  display_name?: string | null
  publication_year?: number | null
  type?: string | null
  language?: string | null
  cited_by_count?: number | null
  authorships?: Array<{ author?: { display_name?: string | null } | null; raw_author_name?: string | null; raw_affiliation_strings?: string[] | null }>
  primary_location?: OpenAlexPlace | null
  locations?: OpenAlexPlace[] | null
  best_oa_location?: { pdf_url?: string | null } | null
  open_access?: { is_oa?: boolean; oa_url?: string | null } | null
  abstract_inverted_index?: Record<string, number[]> | null
  /** Bibliografski podaci; first_page ide u kandidata (FPZG stranica tvrdnje iz sažetka). */
  biblio?: { first_page?: string | null; last_page?: string | null; volume?: string | null; issue?: string | null } | null
}

interface OpenAlexPlace { source?: { display_name?: string | null; type?: string | null; host_organization_name?: string | null } | null; landing_page_url?: string | null; /** Vrsta kako je navodi repozitorij (info:eu-repo/semantics/bachelorThesis). */ raw_type?: string | null }

/** Vrsta ocjenskog rada iz oznake repozitorija; nepoznata ostaje neimenovana. */
const THESIS_KIND: Array<[RegExp, string]> = [[/bachelorThesis/i, 'Završni rad'], [/masterThesis/i, 'Diplomski rad'], [/doctoralThesis/i, 'Doktorski rad']]

/**
 * Mjesto objave. Repozitorij (CROSBI, digitalni repozitorij fakulteta) čuva kopiju, ali nije časopis ni nakladnik: vrijedi druga
 * lokacija koja jest publikacija, inače polje ostaje prazno. Ocjenski rad dobiva vrstu i ustanovu koje zapis navodi. Zbirka e-knjiga je
 * izdavač knjige, a uz poglavlje ne govori ništa o knjizi. Preprint zadržava naziv repozitorija jer je ondje objavljen.
 */
function placeOf(work: OpenAlexWork, type: SourceType): string | null {
  const own = work.primary_location
  const name = own?.source?.display_name ?? null
  if (type === 'thesis') {
    const kind = THESIS_KIND.find(([re]) => re.test(own?.raw_type ?? ''))?.[1]
    const stated = work.authorships?.[0]?.raw_affiliation_strings?.find((text) => institutionName(text))
    // "University North / Sveučilište Sjever": ista ustanova na dva jezika, u hrvatskom radu vrijedi hrvatski naziv.
    const place = stated ? calmCapsText(stated.replace(/[^,/]+\/\s*(?=Sveučilište|Veleučilište)/i, ' ')) : own?.source?.host_organization_name ?? /\(([^()]*(?:Universit|Polytechnic|Faculty|Sveučilište|Veleučilište)[^()]*)\)$/.exec(name ?? '')?.[1]
    return [kind, place].filter(Boolean).join(', ') || null
  }
  if (own?.source?.type === 'repository' && type !== 'preprint') {
    return work.locations?.map((place) => place.source).find((source) => source?.display_name && source.type !== 'repository' && !isEbookCollection(source.display_name))?.display_name ?? null
  }
  if (name && isEbookCollection(name)) return type === 'chapter' ? null : ebookPublisher(name)
  return name
}

/**
 * Autori zapisa. Prikazano ime ("Iris Gović Penić") ne govori gdje počinje prezime; izvorni zapis s jednim zarezom ("Gović Penić, Iris")
 * govori, pa vrijedi kad su riječi iste.
 */
function authorsOf(work: OpenAlexWork): SourceCandidate['authors'] {
  const list = work.authorships ?? []
  const stated = list.map((a) => (a.raw_author_name ?? '').trim()).filter((name) => /^[^,]+,\s*\p{Lu}[^,]+$/u.test(name)).map(splitName)
  return reconcileAuthors(list.flatMap((a) => (a.author?.display_name ? [authorFromNames(a.author.display_name, a.raw_author_name)] : [])), stated)
}

const TYPE_MAP: Record<string, SourceType> = {
  article: 'article', review: 'article', preprint: 'preprint', book: 'book', 'book-chapter': 'chapter', dissertation: 'thesis',
  report: 'report', dataset: 'dataset', 'proceedings-article': 'conference', 'conference-paper': 'conference', 'conference-abstract': 'conference', letter: 'other', editorial: 'other',
}

export function invertedIndexToText(index: Record<string, number[]> | null | undefined): string | null {
  if (!index) return null
  const words: string[] = []
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word
  const text = words.filter((w) => w !== undefined).join(' ').trim()
  return text || null
}

/** Najmanja citiranost od koje "prikaz knjige" bez oznake prikaza u naslovu vrijedi kao sama knjiga. */
export const MISLABEL_MIN_CITED = 100
const REVIEW_TITLE = /\b(?:reviews?|reviewed|symposium|review essay|recenzij\w*|prikaz\w*|critique|revue|rezension|reappraisal|comments? on|reply)\b/i
/** Naslov prikaza obicno pocinje imenom autora knjige ("Andrew Moravcsik, The Choice..." ili "Andrew Moravcsik. The Choice..."). */
const NAME_LEAD = /^\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}\.?)?(?:\s+\p{Lu}[\p{L}'-]+){0,2}[.,:]\s/u

/**
 * OpenAlex ponekad vodi samu knjigu kao `book-review` (zapis prikaza u npr. Choice Reviews na koji se lijepe citati
 * knjige; tako je "The Choice for Europe", Moravcsik, s 648 citata). Takav zapis je knjiga kad: vrsta je book-review,
 * citiran je bar MISLABEL_MIN_CITED puta (prikazi se gotovo ne citiraju), a naslov nema oznaku prikaza ni ime autora
 * na pocetku. Pravi prikaz ostaje prikaz.
 */
export function isMislabelledBook(work: Pick<OpenAlexWork, 'type' | 'title' | 'display_name' | 'cited_by_count'>): boolean {
  if (work.type !== 'book-review') return false
  const title = (work.title ?? work.display_name ?? '').trim()
  return Boolean(title) && (work.cited_by_count ?? 0) >= MISLABEL_MIN_CITED && !REVIEW_TITLE.test(title) && !NAME_LEAD.test(title)
}

/**
 * OpenAlex zapisu knjige zna pripisati podatke jednog poglavlja (izmjereno: "Social Media, Politics and the State" ima autora Poella i
 * stranice 67 do 87, a urednici su Trottier i Fuchs). Knjiga nema prvu stranicu, pa stranica veca od 1 odaje takav zapis.
 */
export const CHAPTER_AUTHOR_NOTE = 'Registar uz ovu knjigu vodi stranice jednog poglavlja, pa navedeni autor može biti autor poglavlja, a ne autor ili urednik knjige: provjeri na stranici nakladnika.'
const hasChapterPages = (work: OpenAlexWork): boolean => Number(/^\d{1,5}$/.exec(work.biblio?.first_page?.trim() ?? '')?.[0] ?? 0) > 1

export function normalizeOpenAlexWork(work: OpenAlexWork, now: Date): SourceCandidate | null {
  const title = (work.title ?? work.display_name ?? '').trim()
  const nativeId = work.id?.replace(/^https?:\/\/openalex\.org\//, '')
  if (!title || !nativeId) return null
  if (isMislabelledBook(work)) {
    // DOI i casopis pripadaju zapisu prikaza, ne knjizi: ne prenose se. Godina je iz registra (moze biti godina prikaza).
    return {
      ...baseCandidate('openalex', nativeId, now, {
        title, doi: null,
        authors: authorsOf(work),
        year: work.publication_year ?? null, venue: null, type: 'book', url: `https://openalex.org/${nativeId}`, oaPdfUrl: null,
        abstract: invertedIndexToText(work.abstract_inverted_index), language: normalizeLanguage(work.language), citedBy: work.cited_by_count ?? null, peerReviewed: false,
      }),
      registryNote: 'OpenAlex ovu knjigu vodi kao prikaz knjige; DOI i časopis zapisa pripadaju prikazu pa nisu preuzeti. Godinu i nakladnika provjeri u katalogu knjižnice.',
    }
  }
  const type = TYPE_MAP[work.type ?? ''] ?? 'other'
  const sourceType = work.primary_location?.source?.type
  const pdf = work.best_oa_location?.pdf_url
  const oaUrl = work.open_access?.oa_url
  const landing = work.primary_location?.landing_page_url
  const doi = cleanDoi(work.doi)
  const candidate = baseCandidate('openalex', nativeId, now, {
    title,
    doi,
    authors: authorsOf(work),
    year: work.publication_year ?? null,
    venue: placeOf(work, type),
    type,
    url: isHttpUrl(landing) ? landing : doi ? `https://doi.org/${doi}` : null,
    oaPdfUrl: isHttpUrl(pdf) ? pdf : isHttpUrl(oaUrl) && /\.pdf($|\?)/i.test(oaUrl) ? oaUrl : null,
    openAccess: work.open_access?.is_oa === true,
    abstract: invertedIndexToText(work.abstract_inverted_index),
    language: normalizeLanguage(work.language),
    citedBy: work.cited_by_count ?? null,
    peerReviewed: (type === 'article' || type === 'conference') && sourceType === 'journal' || (type === 'conference' && sourceType === 'conference'),
    firstPage: type === 'book' ? null : registryFirstPage(work.biblio?.first_page, work.biblio?.last_page),
    ...(type === 'book' ? {} : { volume: registryVolume(work.biblio?.volume), issue: registryVolume(work.biblio?.issue), pages: registryPages(work.biblio?.first_page, work.biblio?.last_page) ?? undefined }),
  })
  return type === 'book' && hasChapterPages(work) ? { ...candidate, registryNote: CHAPTER_AUTHOR_NOTE } : candidate
}

/** Pretraga OpenAlexa; `language` suzuje na jezik rada (npr. hrvatski radovi iz Hrčka koje OpenAlex indeksira). */
export async function openalexSearch(query: string, ctx: SearchContext, options: { language?: string | string[]; /** OpenAlex vrste radova (filter `type`), npr. knjige: ['book', 'book-chapter']. */ types?: readonly string[]; /** Pretraga samo po naslovu (`title.search`, sve riječi), poredana po citiranosti: temeljne knjige i pregledni radovi. */ byTitle?: boolean; /** OpenAlex domene (filter `primary_topic.domain.id`). */ domains?: readonly number[]; /** OpenAlex podrucja (filter `primary_topic.field.id`), npr. 33 = drustvene znanosti (uklj. pravo): isjece tehnicke naslove. */ fields?: readonly number[] } = {}) {
    const params = new URLSearchParams({ ...(options.byTitle ? { sort: 'cited_by_count:desc' } : { search: plainQuery(query) }), 'per-page': String(Math.min(ctx.limit, 50)) })
    // Vise jezika kao OpenAlex OR (`language:hr|sh`): hrvatske radove OpenAlex cesto vodi kao srpskohrvatske (sh).
    const langs = (Array.isArray(options.language) ? options.language : options.language ? [options.language] : []).filter((l) => /^[a-z]{2}$/.test(l))
    const types = (options.types ?? []).filter((t) => /^[a-z-]+$/.test(t))
    const fields = (options.fields ?? []).filter((f) => Number.isInteger(f) && f > 0)
    const domains = (options.domains ?? []).filter((d) => Number.isInteger(d) && d > 0)
    const filters = [options.byTitle ? `title.search:${plainQuery(query).replace(/[,|:!]/g, ' ')}` : '', domains.length ? `primary_topic.domain.id:${domains.join('|')}` : '', ctx.yearFrom ? `from_publication_date:${ctx.yearFrom}-01-01` : '', langs.length ? `language:${langs.join('|')}` : '', types.length ? `type:${types.join('|')}` : '', fields.length ? `primary_topic.field.id:${fields.join('|')}` : ''].filter(Boolean)
    if (filters.length) params.set('filter', filters.join(','))
    const email = ctx.env.KATEDRA_CONTACT_EMAIL?.trim()
    if (email) params.set('mailto', email)
    const json = await ctx.http.getJson<{ results?: OpenAlexWork[] }>(`https://api.openalex.org/works?${params}`, { limiter: 'openalex', headers: openalexHeaders(ctx.env) })
    return { candidates: (json.results ?? []).map((w) => normalizeOpenAlexWork(w, ctx.now)).filter((c): c is SourceCandidate => c !== null) }
}

export const openalex: SourceConnector = {
  id: 'openalex',
  label: 'OpenAlex',
  search: (query: string, ctx: SearchContext) => openalexSearch(query, ctx),
}

/** OpenAlex od veljace 2026. trazi API kljuc (bez njega mali dnevni budzet po IP-u; mailto se ignorira).
 *  Kljuc ide u zaglavlje, ne u URL, da ne zavrsi u zapisima. */
export function openalexHeaders(env: SearchContext['env']): Record<string, string> | undefined {
  const key = env.OPENALEX_API_KEY?.trim()
  return key ? { authorization: `Bearer ${key}` } : undefined
}

/** Pomocno za otvoreni pristup: OA podaci jednog rada po DOI-ju. */
export async function openalexOaByDoi(http: SearchContext['http'], doi: string, env: SearchContext['env']): Promise<{ pdfUrl: string | null; license: string | null }> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  const url = `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}${email ? `?mailto=${encodeURIComponent(email)}` : ''}`
  const json = await http.getJson<{ best_oa_location?: { pdf_url?: string | null; license?: string | null } | null }>(url, { limiter: 'openalex', headers: openalexHeaders(env) })
  const pdf = json.best_oa_location?.pdf_url
  return { pdfUrl: isHttpUrl(pdf) ? pdf : null, license: json.best_oa_location?.license ?? null }
}

/** OpenAlex ID djela: samo W i znamenke, bez adrese, razmaka i putanje (id moze stici od klijenta i ide u adresu registra). */
export const OPENALEX_WORK_ID = /^W[1-9]\d{0,14}$/

/** Kljuc djela u adresi registra: OpenAlex ID kakav jest, sve ostalo kao DOI. */
const workKey = (doiOrId: string): string => (OPENALEX_WORK_ID.test(doiOrId) ? doiOrId : `doi:${encodeURIComponent(doiOrId)}`)

/** Jedna otvorena kopija rada (OpenAlex `locations` ili Unpaywall `oa_locations`): PDF i/ili stranica repozitorija. */
export interface OaCopy { pdfUrl: string | null; landingUrl: string | null; license: string | null; version: string | null; oaStatus?: string | null }

interface OpenAlexLocation { is_oa?: boolean | null; pdf_url?: string | null; landing_page_url?: string | null; license?: string | null; version?: string | null }

/**
 * Sve otvorene kopije rada, ne samo "najbolja": cesto je izdavacev PDF iza zastite (403), a autorova prihvacena verzija
 * u repozitoriju slobodna. Samo lokacije koje registar oznacava kao otvorene (is_oa); zatvorene se ne uzimaju.
 */
export async function openalexOaCopies(http: SearchContext['http'], doiOrId: string, env: SearchContext['env']): Promise<OaCopy[]> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  const params = new URLSearchParams({ select: 'best_oa_location,locations' })
  if (email) params.set('mailto', email)
  const json = await http.getJson<{ best_oa_location?: OpenAlexLocation | null; locations?: OpenAlexLocation[] | null }>(`https://api.openalex.org/works/${workKey(doiOrId)}?${params}`, { limiter: 'openalex', headers: openalexHeaders(env) })
  const out: OaCopy[] = []
  const seen = new Set<string>()
  const all = [json.best_oa_location, ...(json.locations ?? [])]
  for (const loc of all) {
    if (!loc || loc.is_oa === false) continue
    const pdfUrl = isHttpUrl(loc.pdf_url) ? loc.pdf_url : null
    const landingUrl = isHttpUrl(loc.landing_page_url) ? loc.landing_page_url : null
    const key = pdfUrl ?? landingUrl
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ pdfUrl, landingUrl, license: loc.license ?? null, version: loc.version ?? null })
  }
  return out
}

/** Naslov i prezimena autora rada po DOI-ju ili OpenAlex ID-u (za provjeru da dohvaceni PDF pripada upravo tom radu). */
export async function openalexWorkIdentity(http: SearchContext['http'], doiOrId: string, env: SearchContext['env']): Promise<{ title: string | null; families: string[] }> {
  const email = env.KATEDRA_CONTACT_EMAIL?.trim()
  const params = new URLSearchParams({ select: 'title,authorships' })
  if (email) params.set('mailto', email)
  const json = await http.getJson<{ title?: string | null; authorships?: Array<{ author?: { display_name?: string | null } | null }> | null }>(`https://api.openalex.org/works/${workKey(doiOrId)}?${params}`, { limiter: 'openalex', headers: openalexHeaders(env) })
  const families = (json.authorships ?? []).map((a) => (a.author?.display_name ?? '').trim().split(/\s+/).pop() ?? '').filter((f) => f.length >= 3)
  return { title: json.title?.trim() || null, families }
}
