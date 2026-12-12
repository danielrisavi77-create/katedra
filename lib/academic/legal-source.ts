// Pravni i službeni izvori bez autora (ugovori EU, propisi): ključ za citat, lokator i jedinica popisa literature.
// Čisto, bez uvoza iz lib/server, pa ga koriste i preglednik (pokrivenost dokazima) i server (izvori u uputi,
// provjera citata, popis literature u usporedbi s obranjenim radom).
//
// katedra-lite glas_fpzg.md §3: propis se prvi put navodi punim nazivom s kraticom ("u nastavku: ZPD"), dalje samo
// kraticom; lokator pravnog izvora je članak (pisanje.md §2), ne stranica. U FPZG autor-godina dijalektu kratica stoji
// na mjestu autora: (UEU, 2016: čl. 24). Popis: puni naziv (godina) službeno glasilo: stranice.
import { authorKey, familyNames } from './source-names'

export interface LegalAct {
  /** CELEX broj akta (EUR-Lex). */
  celex: string
  /** Službena kratica (u tekstu ugovora: "bivši članak 11. UEU-a"; Cellar EXPRESSION_TITLE_SHORT "UFEU"). */
  key: string
  title: string
  year: number
  /** Službeno glasilo s brojem izdanja. */
  journal: string
  /** Stranice akta u glasilu (glavni tekst ugovora bez protokola). */
  pages: string
}

/**
 * Akti za koje Katedra zna kraticu i mjesto objave. Identitet i stranice potvrđeni na Cellaru Ureda za publikacije
 * 2026-12-12 (SL C 202, 7.6.2016.: posljednji članak UEU-a na str. 45, UFEU-a na str. 199). Isti CELEX brojevi su u
 * katalogu ugovora lib/server/sources/primary.ts (EU_TREATIES); legal-source.test.ts čuva da se ne raziđu.
 */
export const LEGAL_ACTS: readonly LegalAct[] = [
  { celex: '12016M/TXT', key: 'UEU', title: 'Ugovor o Europskoj uniji (pročišćena verzija)', year: 2016, journal: 'Službeni list Europske unije C 202', pages: '13–45' },
  { celex: '12016E/TXT', key: 'UFEU', title: 'Ugovor o funkcioniranju Europske unije (pročišćena verzija)', year: 2016, journal: 'Službeni list Europske unije C 202', pages: '47–199' },
]

export interface LegalSourceLike {
  title: string
  authors?: string
  year?: string
  type?: string
  venue?: string
  urlOrDoi?: string
}

const fold = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim()

/** Naslov bez dodatka u zagradi ("Ugovor o Europskoj uniji (pročišćena verzija)" daje "Ugovor o Europskoj uniji"). */
export function titleStem(title: string): string {
  return title.replace(/\s*\([^()]*\)\s*$/, '').trim()
}

const ACT_STEMS = LEGAL_ACTS.map((act) => fold(titleStem(act.title)))

function celexOf(urlOrDoi: string | undefined): string | null {
  const match = /CELEX[:%3A]+([0-9A-Z]+(?:\/|%2F)[0-9A-Z/]+)/i.exec(urlOrDoi ?? '')
  return match ? decodeURIComponent(match[1]).toUpperCase() : null
}

/** Poznati akt po CELEX broju iz poveznice, inače po naslovu. */
export function legalActOf(source: LegalSourceLike): LegalAct | null {
  const celex = celexOf(source.urlOrDoi)
  if (celex) {
    const byCelex = LEGAL_ACTS.find((act) => act.celex === celex)
    if (byCelex) return byCelex
  }
  const stem = fold(titleStem(source.title))
  return LEGAL_ACTS.find((_act, index) => ACT_STEMS[index] === stem) ?? null
}

/** Pravni ili službeni izvor bez autora: ključ citata ne dolazi iz prezimena. */
export function isAuthorlessLegal(source: LegalSourceLike): boolean {
  if (authorKey(familyNames(source.authors))) return false
  return source.type === 'legal' || legalActOf(source) !== null
}

/** Ključ za citat pravnog izvora bez autora: kratica poznatog akta, inače naslov bez dodatka u zagradi. */
export function legalCitationKey(source: LegalSourceLike): string | null {
  if (!isAuthorlessLegal(source)) return null
  return legalActOf(source)?.key ?? (titleStem(source.title) || null)
}

/** Ključ za citat bilo kojeg izvora: prezimena (do tri, "i sur."), inače ključ pravnog izvora, inače null. */
export function citationKeyOf(source: LegalSourceLike): string | null {
  return authorKey(familyNames(source.authors)) ?? legalCitationKey(source)
}

/** Primjer citata u tekstu za FPZG autor-godina: (UEU, 2016: čl. 24). */
export function legalInTextExample(source: LegalSourceLike): string | null {
  const key = legalCitationKey(source)
  if (!key) return null
  const year = source.year?.trim() || String(legalActOf(source)?.year ?? '')
  return `(${key}${year ? `, ${year}` : ''}: čl. N)`
}

/**
 * Jedinica popisa literature za pravni izvor bez autora u FPZG dijalektu: "Ugovor o Europskoj uniji (pročišćena
 * verzija) (2016) Službeni list Europske unije C 202: 13–45." Nepoznati akt: naslov (godina) glasilo iz metapodataka.
 */
export function legalReference(source: LegalSourceLike): string | null {
  if (!isAuthorlessLegal(source)) return null
  const act = legalActOf(source)
  if (act) return `${act.title} (${act.year}) ${act.journal}: ${act.pages}.`
  const year = source.year?.trim()
  const venue = source.venue?.trim().replace(/\.$/, '')
  return `${source.title.trim()}${year ? ` (${year})` : ''}${venue ? ` ${venue}` : ''}.`
}

/** Citat (ključ iz teksta) odgovara pravnom izvoru: kratica ili naslov bez dodatka, bez obzira na veličinu slova i dijakritike. */
export function matchesLegalKey(citedAuthor: string, source: LegalSourceLike): boolean {
  const cited = fold(citedAuthor)
  if (!cited) return false
  const act = legalActOf(source)
  const keys = [act?.key, act ? titleStem(act.title) : null, titleStem(source.title), source.title].filter((item): item is string => Boolean(item))
  return keys.some((key) => fold(key) === cited)
}
