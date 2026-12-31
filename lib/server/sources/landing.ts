// Stranica repozitorija ili izdavaca (HTML) cesto samo upucuje na PDF: standardna meta oznaka
// `citation_pdf_url` (Highwire/Google Scholar) postoji upravo da je preuzimaju strojevi. Ovdje se samo cita
// ta oznaka; ne ulazi se u skripte, forme ni prijavu.

import { trimDoi } from '../../academic/doi'
import { registryFirstPage, registryPages, registryVolume } from './normalize'

const META = /<meta\b[^>]*>/gi

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? '') : null
}

function decodeEntities(text: string): string {
  return text.replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&')
}

/** Apsolutna adresa PDF-a iz `citation_pdf_url`, ili null. `base` je konacna adresa stranice (nakon preusmjeravanja). */
export function pdfUrlFromHtml(html: string, base: string): string | null {
  for (const tag of html.match(META) ?? []) {
    if (attr(tag, 'name')?.toLowerCase() !== 'citation_pdf_url') continue
    const content = attr(tag, 'content')?.trim()
    if (!content) continue
    try {
      const url = new URL(decodeEntities(content), base)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString()
    } catch { /* neispravna adresa: sljedeca oznaka */ }
  }
  return null
}

export function decodeText(text: string): string {
  return text
    .replace(/&#(\d{1,6});/g, (_, n: string) => { const c = Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' ' })
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h: string) => { const c = parseInt(h, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' ' })
    .replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim()
}

/**
 * Ured za publikacije EU: DOI (10.2766, 10.2806 ...) vodi na stranicu bez PDF poveznice, a dokument se dobiva sluzbenim putem, preko
 * Cellara pregovaranjem o sadrzaju. Vraca adresu djela i jezik sa stranice, ili null za svaku drugu stranicu.
 */
export function cellarDocument(pageUrl: string): { url: string; language: string } | null {
  const url = new URL(pageUrl)
  const m = url.hostname === 'op.europa.eu' ? /\/publication-detail\/-\/publication\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/language-([a-z]{2}))?(?:\/|$)/i.exec(url.pathname) : null
  return m ? { url: `https://publications.europa.eu/resource/cellar/${m[1].toLowerCase()}`, language: (m[2] ?? 'en').toLowerCase() } : null
}

/** Zapis u repozitoriju DSpace 7+: stranica je aplikacija bez poveznica u HTML-u, a datoteke navodi javni REST servis istog hosta. */
export interface DspaceItem { origin: string; uuid: string | null; handle: string | null }

export function dspaceItem(pageUrl: string): DspaceItem | null {
  const url = new URL(pageUrl)
  const uuid = /^\/(?:items|entities\/[a-z]+)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.exec(url.pathname)?.[1] ?? null
  const handle = /^(?:\/xmlui|\/jspui)?\/handle\/(\d[\d.]*\/[\w.-]+)\/?$/.exec(url.pathname)?.[1] ?? null
  return uuid || handle ? { origin: url.origin, uuid, handle } : null
}

/** Prvi PDF iz svezanja ORIGINAL (izvorne datoteke; ne izvuceni tekst, slicice ni licencija) koji stane u granicu velicine. */
export function dspacePdfUuid(bundles: unknown, maxBytes: number): string | null {
  type Bitstream = { uuid?: unknown; name?: unknown; sizeBytes?: unknown }
  const list = (bundles as { _embedded?: { bundles?: Array<{ name?: unknown; _embedded?: { bitstreams?: { _embedded?: { bitstreams?: Bitstream[] } } } }> } } | null)?._embedded?.bundles
  const files = (Array.isArray(list) ? list : []).filter((b) => b.name === 'ORIGINAL').flatMap((b) => b._embedded?.bitstreams?._embedded?.bitstreams ?? [])
  const pdf = files.find((f) => typeof f.name === 'string' && /\.pdf$/i.test(f.name) && typeof f.uuid === 'string' && /^[0-9a-f-]{36}$/i.test(f.uuid) && !(typeof f.sizeBytes === 'number' && f.sizeBytes > maxBytes))
  return (pdf?.uuid as string | undefined) ?? null
}

/** Metapodaci stranice rada iz meta oznaka (Highwire citation_*, Dublin Core DC.*): sve sto stranica sama tvrdi o radu. */
export interface LandingMetadata {
  title: string | null
  authors: string[]
  /** Godina objave iz citation_date, citation_publication_date, DC.date (prva cetveroznamenkasta). */
  year: number | null
  venue: string | null
  doi: string | null
  language: string | null
  abstract: string | null
  pdfUrl: string | null
  /** Svezak, broj i stranice (raspon ili broj članka) iz citation_volume, citation_issue, citation_firstpage i citation_lastpage. */
  volume: string | null
  issue: string | null
  pages: string | null
  firstPage: string | null
  /** DC.type / citation_dissertation_institution: oznaka vrste rada kad je stranica daje. */
  kind: string | null
}

const SCHEMES = /^(?:schema\.)?/i

/** Svi sadrzaji meta oznake pod nekim od imena (bez razlike velikih i malih slova), redom pojavljivanja. */
function metaValues(html: string, names: readonly string[]): string[] {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  const out: string[] = []
  for (const tag of html.match(META) ?? []) {
    const name = (attr(tag, 'name') ?? attr(tag, 'property') ?? '').toLowerCase().replace(SCHEMES, '')
    if (!wanted.has(name)) continue
    const content = decodeText(attr(tag, 'content') ?? '')
    if (content) out.push(content)
  }
  return out
}

/** Citiraj iz stranice samo ono sto stranica izricito navodi; ništa se ne izvodi iz teksta stranice. Samo prvih 1 MB HTML-a. */
export function landingMetadata(html: string, base: string): LandingMetadata {
  const head = html.slice(0, 1024 * 1024)
  const first = (...names: string[]) => metaValues(head, names)[0] ?? null
  const authors = [...new Set(metaValues(head, ['citation_author']).length ? metaValues(head, ['citation_author']) : metaValues(head, ['DC.creator', 'DC.Creator', 'dcterms.creator']))].slice(0, 20)
  const year = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(first('citation_publication_date', 'citation_date', 'citation_online_date', 'DC.date', 'DC.Date', 'dcterms.issued', 'DC.date.issued') ?? '')?.[1]
  const doiRaw = first('citation_doi', 'DC.identifier.doi') ?? metaValues(head, ['DC.identifier', 'DC.Identifier']).find((v) => /10\.\d{4,9}\//.test(v)) ?? null
  const doi = trimDoi((doiRaw && /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(doiRaw)?.[1]) || '').toLowerCase() || null
  return {
    title: first('citation_title', 'DC.title', 'DC.Title', 'dcterms.title'),
    authors,
    year: year ? Number(year) : null,
    venue: first('citation_journal_title', 'citation_conference_title', 'citation_dissertation_institution', 'citation_technical_report_institution', 'DC.publisher', 'DC.Publisher'),
    doi,
    language: first('citation_language', 'DC.language', 'DC.Language', 'dcterms.language'),
    abstract: first('citation_abstract', 'DC.description', 'DC.Description', 'dcterms.abstract', 'description'),
    pdfUrl: pdfUrlFromHtml(head, base),
    volume: registryVolume(first('citation_volume')) ?? null,
    issue: registryVolume(first('citation_issue')) ?? null,
    pages: registryPages(first('citation_firstpage'), first('citation_lastpage')),
    firstPage: registryFirstPage(first('citation_firstpage'), first('citation_lastpage')),
    kind: first('DC.type', 'DC.Type', 'citation_dissertation_name') ?? null,
  }
}

/** Hostovi s meta oznakama za strojno citiranje koji nemaju svoj konektor: Hrcak, repozitoriji ustanova, Dabar, ZIR. */
const LANDING_HOSTS = /(?:^|\.)hrcak\.srce\.hr$|^repozitorij\.|(?:^|\.)dabar\.srce\.hr$|(?:^|\.)zir\.nsk\.hr$|^(?:repository|dr|urn|darhiv)\.|(?:^|\.)repozitorij\.[a-z.]+$/i

export function isLandingHost(url: string): boolean {
  try { return LANDING_HOSTS.test(new URL(url).hostname) } catch { return false }
}
