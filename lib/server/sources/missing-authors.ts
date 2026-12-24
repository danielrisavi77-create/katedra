// Web pogodak bez autora nije odmah tekst bez autora (test engina 2026-12-22): sustavni pregled s PubMeda ispao je jer
// pretraga ne daje autore, a norma ISO 20816-1 jer autora-osobe nema. Autore članka daje drugi registar (Europe PMC po broju
// iz poveznice, Crossref po DOI-ju ili naslovu), a normi je autor tijelo iz njezine oznake. Ništa se ne nagađa: bez zapisa
// registra i bez oznake norme kandidat ostaje bez autora i odlučuje pravilo isključivanja.
import { crossref, crossrefLookupDoi } from './connectors/crossref'
import { europepmc } from './connectors/europepmc'
import type { SearchContext, SourceCandidate } from './types'
import { titleAgreement } from './web-search'

const TITLE_MIN = 0.8
/** Najviše pogodaka po pretrazi za koje se autori traže u drugom registru. */
export const MISSING_AUTHOR_LOOKUPS = 8

/** Oznaka norme na početku naslova i tijelo koje je izdaje; složena oznaka (HRN EN ISO) pripada tijelu prve kratice. */
const STANDARD = /^(HRN|DIN|ISO|IEC|EN|ASTM|IEEE Std|ANSI|BS)(?:[ /](?:EN|ISO|IEC|FDIS|DIS|TS|TR|IEEE))*[ -]?[A-Z]?\d{2,}/
const STANDARD_BODY: Readonly<Record<string, string>> = {
  HRN: 'Hrvatski zavod za norme', DIN: 'Deutsches Institut für Normung', ISO: 'International Organization for Standardization', IEC: 'International Electrotechnical Commission',
  EN: 'European Committee for Standardization', ASTM: 'ASTM International', 'IEEE Std': 'Institute of Electrical and Electronics Engineers', ANSI: 'American National Standards Institute', BS: 'British Standards Institution',
}

/** Norma bez autora: izvještaj tijela koje je izdaje. Ostali kandidati vraćaju se nepromijenjeni. */
export function withStandardBody(c: SourceCandidate): SourceCandidate {
  if (c.authors.some((author) => author.family.trim())) return c
  const mark = STANDARD.exec(c.title.trim())?.[1]
  return mark ? { ...c, type: 'report', authors: [{ family: STANDARD_BODY[mark], given: '' }] } : c
}

/** Broj zapisa PubMeda iz poveznice (pubmed.gov/30589987, pubmed.ncbi.nlm.nih.gov/30589987/). */
export function pmidFromUrl(url: string | null | undefined): string | null {
  try {
    const { hostname, pathname } = new URL(url ?? '')
    if (!/(?:^|\.)(?:pubmed\.gov|pubmed\.ncbi\.nlm\.nih\.gov)$/i.test(hostname)) return null
    return /^\/(\d{5,9})\/?$/.exec(pathname)?.[1] ?? null
  } catch { return null }
}

const agree = (a: string, b: string) => Math.min(titleAgreement(a, b), titleAgreement(b, a))

async function registryRecord(c: SourceCandidate, ctx: SearchContext): Promise<SourceCandidate | null> {
  const pmid = pmidFromUrl(c.url)
  // Broj u poveznici je identitet zapisa, pa se naslov (koji je model možda prepričao) ne uspoređuje.
  if (pmid) return (await europepmc.search(`EXT_ID:${pmid} AND SRC:MED`, { ...ctx, limit: 1, yearFrom: undefined })).candidates.find((hit) => hit.url?.includes(`/${pmid}/`)) ?? null
  if (c.doi) return crossrefLookupDoi(ctx.http, c.doi, ctx.env, ctx.now)
  if (c.title.trim().length < 20) return null
  const found = await crossref.search(c.title, { ...ctx, limit: 5, yearFrom: undefined })
  return found.candidates.find((hit) => agree(hit.title, c.title) >= TITLE_MIN && (c.year === null || hit.year === null || Math.abs(hit.year - c.year) <= 1)) ?? null
}

/** Kandidat s autorima iz drugog registra ili tijelom norme; bez potvrde isti kandidat. Kvar registra ne ruši pretragu. */
export async function withFoundAuthors(c: SourceCandidate, ctx: SearchContext): Promise<SourceCandidate> {
  const standard = withStandardBody(c)
  if (standard !== c || c.authors.some((author) => author.family.trim()) || c.type === 'legal' || c.type === 'dataset') return standard
  try {
    const record = await registryRecord(c, ctx)
    if (!record?.authors.some((author) => author.family.trim())) return c
    return { ...record, url: record.url ?? c.url, provider: [...c.provider, ...record.provider.filter((p) => !c.provider.includes(p))] }
  } catch { return c }
}
