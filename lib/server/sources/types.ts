// Otkrivanje izvora bez halucinacija: kandidati dolaze ISKLJUCIVO iz odgovora stvarnih API-ja,
// metapodaci iz registara. Model (ako ga ima) smije samo proširiti upit ili ocijeniti dane id-ove.
import { abstractExcerpt } from '../../academic/abstract-excerpt'
import { normalizeAuthorList } from '../../academic/author-names'
import type { ManuscriptSourceV1 } from '../../manuscript/types'

export type SourceType = 'article' | 'preprint' | 'book' | 'chapter' | 'conference' | 'report' | 'thesis' | 'legal' | 'dataset' | 'other'

export type ProviderId =
  | 'openalex' | 'crossref' | 'semanticscholar' | 'pubmed' | 'europepmc' | 'core' | 'doaj'
  | 'hrcak' | 'dabar' | 'library' | 'eurlex' | 'narodne-novine' | 'data-link'
  /** Web pretraga modelom (alat web_search providera); nije registar i nema konektor (lib/server/sources/web-resolve.ts). */
  | 'web'
  /** Pogodak web pretrage potvrden meta oznakama same stranice rada (citation_*, DC.*), ne registrom (web-resolve.ts). */
  | 'web-landing'

/** Registri s konektorom (sve osim web pretrage modelom). */
export type RegistryProviderId = Exclude<ProviderId, 'web' | 'web-landing' | 'dabar' | 'library'>

export interface SourceAuthor { family: string; given: string }

export interface SourceCandidate {
  /** Potpis javnih metapodataka i sažetka iz pretrage. */
  sourceProof?: string
  /** Stabilan id: `doi:<doi>` kad DOI postoji, inace `<provider>:<izvorni id>`. */
  id: string
  title: string
  authors: SourceAuthor[]
  year: number | null
  /** Godina je samo datum mrežne objave (Crossref bez `published-print`): može kasniti za tiskanim sveskom i desetljećima. */
  onlineYear?: boolean
  /** Urednici knjige u kojoj poglavlje stoji, za popis literature. */
  bookEditors?: SourceAuthor[]
  /** Zapis poglavlja navodi samo urednike, a ne autora (crossref-record.ts); podloga provjere, ne izlazi iz pretrage. */
  editorsOnly?: boolean
  venue: string | null
  type: SourceType
  doi: string | null
  url: string | null
  oaPdfUrl: string | null
  /** Registar (OpenAlex `open_access.is_oa`) javlja otvorenu kopiju, i kad nema izravnog PDF-a; samo `true`, nikad `false`. */
  openAccess?: boolean
  /**
   * PDF pogotka web pretrage za dohvat punog teksta kad DOI-ja nema: samo dokument sluzbene domene ili izvor koji je probir ocijenio
   * "da" (discover.ts). Poveznica je iz stvarnih rezultata pretrage; dohvat i dalje postuje robots.txt i zastitu adresa (fulltext.ts).
   */
  webPdfUrl?: string
  /** Poveznica web pogotka od kojeg je kandidat nastao; samo na serveru (withReadLink je uklanja prije odgovora). */
  webPageUrl?: string
  /**
   * Poveznica koju poslužitelj smije pročitati za ovaj izvor (stranica ili PDF na bilo kojem javnom https hostu), s potpisom da je iz
   * naše pretrage (source-link.ts). Klijent je vraća nepromijenjenu u /api/sources/fetch.
   */
  readLink?: { url: string; token: string; openalex?: string }
  abstract: string | null
  /** Prva stranica članka iz registra (Crossref `page`, OpenAlex `biblio.first_page`), kad je poznata. */
  firstPage?: string | null
  /** Svezak, broj i stranice (raspon ili broj članka) iz registra, za popis literature. */
  volume?: string
  issue?: string
  pages?: string
  /** Mjesto izdavanja knjige, samo kad ga registar navodi (Crossref publisher-location). */
  place?: string
  /** Nakladnik knjige u kojoj poglavlje stoji (kod knjige je nakladnik `venue`). */
  publisher?: string
  /** ISO 639-1 (hr, en) ili null kad registar ne kaze. */
  language: string | null
  citedBy: number | null
  provider: ProviderId[]
  peerReviewed: boolean
  retrievedAt: string
  /** Atribucija registra kad uvjeti to traze (Hrčak: "Izvor metapodataka: Hrčak"; poveznica je `url`). */
  attribution?: string
  /**
   * Napomena o zapisu iz registra koju student mora vidjeti (npr. knjiga koju OpenAlex vodi kao prikaz knjige, ili rad
   * koji postoji u vise izdanja). Nije metapodatak: ne mijenja naslov, autore ni godinu.
   */
  registryNote?: string
}

export interface ConnectorResult {
  candidates: SourceCandidate[]
  /** Poveznica za rucnu pretragu kad registar nema API (nije kandidat, samo poveznica). */
  manualLink?: string
  note?: string
}

export interface SearchContext {
  http: import('./http').HttpClient
  env: Record<string, string | undefined>
  limit: number
  yearFrom?: number
  now: Date
}

export interface SourceConnector {
  id: ProviderId
  label: string
  /** Rucni konektor ne zove mrezu i ne vraca kandidate. */
  manual?: boolean
  /** Ime env varijable bez koje se konektor preskace. */
  requiresEnv?: string
  /** Prihvaca booleove upite (AND/OR, zvjezdica). Ostali dobivaju ocisceni tekst. */
  booleanQuery?: boolean
  search(query: string, ctx: SearchContext): Promise<ConnectorResult>
}

export class SourceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'SourceError'
  }
}

/** Sažetak koji ide uz izvor u rukopis (isto kao WRITING_TASK_LIMITS.sourceAbstractChars). */
const ABSTRACT_CHARS = 3_000

/** Zapis osoba kakav nosi rukopis: "Prezime, Ime; Prezime, Ime", bez titula. */
export const authorLine = (people: readonly SourceAuthor[]): string | undefined => normalizeAuthorList(people.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join('; ')) || undefined

/**
 * Predlozak ManuscriptSourceV1: verified je uvijek false dok student/Lekta ne potvrde. Porijeklo je
 * registar, pa uputa modelu kaže "pronađeno u registru", nikad da ga je korisnik provjerio.
 */
export function candidateToManuscriptSource(c: SourceCandidate): ManuscriptSourceV1 {
  return {
    id: c.id,
    ...(c.sourceProof ? { sourceProof: c.sourceProof } : {}),
    title: c.title,
    authors: authorLine(c.authors),
    year: c.year === null ? undefined : String(c.year),
    urlOrDoi: c.doi ? `https://doi.org/${c.doi}` : c.url ?? undefined,
    ...(c.venue ? { venue: c.venue } : {}),
    type: c.type,
    ...(c.retrievedAt ? { retrievedAt: c.retrievedAt } : {}),
    ...(c.abstract ? { abstract: abstractExcerpt(c.abstract, ABSTRACT_CHARS, 1) } : {}),
    ...(c.firstPage ? { firstPage: c.firstPage } : {}),
    ...(c.volume ? { volume: c.volume } : {}),
    ...(c.issue ? { issue: c.issue } : {}),
    ...(c.pages ? { pages: c.pages } : {}),
    ...(c.place ? { place: c.place } : {}),
    ...(c.publisher ? { publisher: c.publisher } : {}),
    ...(c.bookEditors?.length ? { bookEditors: authorLine(c.bookEditors) } : {}),
    // Atribucija registra i napomena koju student mora vidjeti (npr. web pogodak koji registar nije potvrdio).
    ...(c.attribution || c.registryNote ? { notes: [c.attribution ? `${c.attribution}${c.url ? `: ${c.url}` : ''}` : '', c.registryNote ?? ''].filter(Boolean).join(' ') } : {}),
    origin: 'registry',
    verified: false,
  }
}
