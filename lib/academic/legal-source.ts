// Pravni i službeni izvori bez autora (ugovori EU, propisi): ključ za citat, lokator i jedinica popisa literature.
// Čisto, bez uvoza iz lib/server, pa ga koriste i preglednik (pokrivenost dokazima) i server (izvori u uputi,
// provjera citata, popis literature u usporedbi s obranjenim radom).
//
// katedra-lite glas_fpzg.md §3: propis se prvi put navodi punim nazivom s kraticom ("u nastavku: ZPD"), dalje samo
// kraticom; lokator pravnog izvora je članak (pisanje.md §2), ne stranica. U FPZG autor-godina dijalektu kratica stoji
// na mjestu autora: (UEU, 2016: čl. 24). Popis: puni naziv (godina) službeno glasilo: stranice.
import { authorKey, familyNames } from './source-names'

/** Akt koji Katedra poznaje: ključ citata, naslov i mjesto objave. CELEX i stranice samo kad ih akt ima (propisi RH nemaju). */
export interface KnownAct {
  celex?: string
  key: string
  title: string
  year: number
  /** Službeno glasilo s brojem izdanja (Narodne novine: popis brojeva osnovnog teksta i izmjena). */
  journal: string
  /** Stranice akta u glasilu; propisi RH u Narodnim novinama ih nemaju (lokator je članak). */
  pages?: string
}

export interface LegalAct extends KnownAct {
  /** CELEX broj akta (EUR-Lex). */
  celex: string
  /** Službena kratica (u tekstu ugovora: "bivši članak 11. UEU-a"; Cellar EXPRESSION_TITLE_SHORT "UFEU"). */
  key: string
  title: string
  year: number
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
  // Provjereno na EUR-Lexu 2026-12-20: naslov (HR), SL L 119, 4.5.2016., str. 1–88.
  { celex: '32016R0679', key: 'OUZP', title: 'Uredba (EU) 2016/679 Europskog parlamenta i Vijeća od 27. travnja 2016. o zaštiti pojedinaca u vezi s obradom osobnih podataka i o slobodnom kretanju takvih podataka te o stavljanju izvan snage Direktive 95/46/EZ (Opća uredba o zaštiti podataka)', year: 2016, journal: 'Službeni list Europske unije L 119', pages: '1–88' },
  // Provjereno na EUR-Lexu (ELI treaty/char_2016/oj) 2026-12-20: SL C 202, 7.6.2016., str. 389–405.
  { celex: '12016P/TXT', key: 'Povelja', title: 'Povelja Europske unije o temeljnim pravima', year: 2016, journal: 'Službeni list Europske unije C 202', pages: '389–405' },
]

/**
 * Propisi RH i Konvencija (bez CELEX broja): uobičajene kratice hrvatske pravne literature (student ih uvodi pri prvom
 * navođenju, glas_fpzg.md §3), naslovi i brojevi glasila provjereni na zakon.hr (pročišćeni tekstovi, baza ažurirana
 * do NN 141/26) i narodne-novine.nn.hr 2026-12-20. Godina je godina osnovnog teksta; popis brojeva su osnovni tekst i
 * izmjene u pročišćenom tekstu na dan provjere (propis se citira u verziji važećoj na datum rada: student provjerava
 * aktualni popis na zakon.hr). Poveznice i pojmovi za temu: lib/server/sources/legal-catalog.ts.
 */
export const NATIONAL_ACTS: readonly KnownAct[] = [
  // zakon.hr/z/94 (pročišćeni tekst NN 85/10, 5/14).
  { key: 'Ustav', title: 'Ustav Republike Hrvatske', year: 1990, journal: 'Narodne novine 56/90, 135/97, 8/98, 113/00, 124/00, 28/01, 41/01, 55/01, 76/10, 85/10, 5/14' },
  // zakon.hr/z/307, na snazi od 14. 6. 2023.
  { key: 'ZR', title: 'Zakon o radu', year: 2014, journal: 'Narodne novine 93/14, 127/17, 98/19, 151/22, 46/23, 64/23' },
  // zakon.hr/z/1023, bez izmjena na dan provjere.
  { key: 'ZPOUZP', title: 'Zakon o provedbi Opće uredbe o zaštiti podataka', year: 2018, journal: 'Narodne novine 42/18' },
  // zakon.hr/z/174, na snazi od 14. 2. 2026.
  { key: 'ZKP', title: 'Zakon o kaznenom postupku', year: 2008, journal: 'Narodne novine 152/08, 76/09, 80/11, 121/11, 91/12, 143/12, 56/13, 145/13, 152/14, 70/17, 126/19, 130/20, 80/22, 36/24, 72/25, 13/26' },
  // zakon.hr/z/98, na snazi od 13. 11. 2025.
  { key: 'KZ', title: 'Kazneni zakon', year: 2011, journal: 'Narodne novine 125/11, 144/12, 56/15, 61/15, 101/17, 118/18, 126/19, 84/21, 114/22, 114/23, 36/24, 136/25' },
  // zakon.hr/z/134, na snazi od 11. 12. 2025. (izmjene u SL SFRJ do 35/91 izostavljene).
  { key: 'ZPP', title: 'Zakon o parničnom postupku', year: 1991, journal: 'Narodne novine 53/91, 91/92, 58/93, 112/99, 88/01, 117/03, 88/05, 2/07, 84/08, 96/08, 123/08, 57/11, 148/11, 25/13, 89/14, 70/19, 89/21, 80/22, 114/22, 155/23, 146/25' },
  // zakon.hr/z/75.
  { key: 'ZOO', title: 'Zakon o obveznim odnosima', year: 2005, journal: 'Narodne novine 35/05, 41/08, 125/11, 78/15, 29/18, 126/21, 114/22, 156/22, 155/23, 69/26' },
  // zakon.hr/z/65, na snazi od 1. 1. 2022.
  { key: 'ZUP', title: 'Zakon o općem upravnom postupku', year: 2009, journal: 'Narodne novine 47/09, 110/21' },
  // Zakon o upravnim sporovima iz 2024. (narodne-novine.nn.hr/eli/sluzbeni/2024/36/564) vrijedi od 1. 7. 2024. i zamjenjuje zakon iz NN 20/10; bez izmjena na narodne-novine.nn.hr 2026-12-22.
  { key: 'ZUS', title: 'Zakon o upravnim sporovima', year: 2024, journal: 'Narodne novine 36/24' },
  // zakon.hr/z/546; zadnja novela NN 142/26 (narodne-novine.nn.hr, 2026-12-22) još nije bila na zakon.hr pri provjeri 2026-12-20.
  { key: 'ZTD', title: 'Zakon o trgovačkim društvima', year: 1993, journal: 'Narodne novine 111/93, 34/99, 121/99, 52/00, 118/03, 107/07, 146/08, 137/09, 125/11, 152/11, 111/12, 68/13, 110/15, 40/19, 34/22, 114/22, 18/23, 130/23, 136/24, 142/26' },
  // zakon.hr/z/364: pročišćeni tekst Konvencije i protokola (Rim, 4. studenoga 1950.).
  { key: 'EKLJP', title: 'Konvencija za zaštitu ljudskih prava i temeljnih sloboda', year: 1950, journal: 'Narodne novine, Međunarodni ugovori 18/97, 6/99, 14/02, 13/03, 9/05, 1/06, 2/10, 13/17' },
]

const ALL_ACTS: readonly KnownAct[] = [...LEGAL_ACTS, ...NATIONAL_ACTS]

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

const ACT_STEMS = ALL_ACTS.map((act) => fold(titleStem(act.title)))

function celexOf(urlOrDoi: string | undefined): string | null {
  const match = /CELEX(?::|%3A)+([0-9A-Z]+(?:(?:\/|%2F)[0-9A-Z/]+)?)/i.exec(urlOrDoi ?? '')
  return match ? decodeURIComponent(match[1]).toUpperCase() : null
}

/** Poznati akt po CELEX broju iz poveznice, inače po naslovu. */
export function legalActOf(source: LegalSourceLike): KnownAct | null {
  const celex = celexOf(source.urlOrDoi)
  if (celex) {
    const byCelex = ALL_ACTS.find((act) => act.celex === celex)
    if (byCelex) return byCelex
  }
  const stem = fold(titleStem(source.title))
  return ALL_ACTS.find((_act, index) => ACT_STEMS[index] === stem) ?? null
}

/** Pravni ili službeni izvor bez autora: ključ citata ne dolazi iz prezimena. */
export function isAuthorlessLegal(source: LegalSourceLike): boolean {
  if (authorKey(familyNames(source.authors))) return false
  return source.type === 'legal' || legalActOf(source) !== null
}

/** Propis ili drugi akt po prvoj riječi naslova ("Konvencija protiv mučenja" nije presuda). */
const ACT_TITLE = /^(?:prijedlog |nacrt )?(?:zakon|ustav|konvencij|uredb|direktiv|pravilnik|ugovor|povelj|statut|preporuk|odluka o|kodeks|smjernic|protokol)/
const JUDGMENT_TITLE = /(?<![a-z])(?:protiv|presud[a-z]*|rjesenj[a-z]*|judgment|v\.|vs\.)(?![a-z])|(?<![a-z])(?:br\.|no\.) ?\d{3,6}\/\d{2}(?!\d)|(?<![a-z])[ct]-\d{1,4}\/\d{2}(?!\d)|ecli:|(?<![a-z])(?:rev|revr|gz|usz|u-[iv]+)[ -]?\d+/

/** Sudska odluka (presuda, rješenje): citira se po točki, ne po članku. */
export function isJudgment(source: LegalSourceLike): boolean {
  if (source.type !== 'legal' || legalActOf(source)) return false
  const title = fold(source.title)
  return !ACT_TITLE.test(title) && JUDGMENT_TITLE.test(title)
}

const locatorExample = (source: LegalSourceLike): string => (isJudgment(source) ? 't. N' : 'čl. N')

/** Ključ za citat pravnog izvora bez autora: kratica poznatog akta, inače naslov bez dodatka u zagradi. */
export function legalCitationKey(source: LegalSourceLike): string | null {
  if (!isAuthorlessLegal(source)) return null
  return legalActOf(source)?.key ?? (titleStem(source.title) || null)
}

/** Ključ za citat bilo kojeg izvora: prezimena (do tri, "i sur."), inače ključ pravnog izvora, inače null. */
export function citationKeyOf(source: LegalSourceLike, fpzg = false): string | null {
  return authorKey(familyNames(source.authors), fpzg) ?? legalCitationKey(source)
}

/** Primjer citata u tekstu za FPZG autor-godina: (UEU, 2016: čl. 24). */
export function legalInTextExample(source: LegalSourceLike): string | null {
  const key = legalCitationKey(source)
  if (!key) return null
  const year = source.year?.trim() || String(legalActOf(source)?.year ?? '')
  return `(${key}${year ? `, ${year}` : ''}: ${locatorExample(source)})`
}

/** Kratki oblik akta iz SL-a u fusnoti: "Uredba (EU) 2016/679" umjesto punog naslova od tri retka. */
const ACT_DESIGNATION = /^((?:Provedbena |Delegirana )?(?:Uredba|Direktiva|Odluka)(?: Vijeća| Komisije)? \([A-Z]+(?:, Euratom)?\)(?: br\.)? \d+\/\d+)/u

/** Primjer navoda pravnog izvora u fusnotnom dijalektu: "^[Zakon o radu, NN 93/14, čl. N]"; samo podaci s popisa. */
export function legalFootnoteExample(source: LegalSourceLike): string | null {
  if (!isAuthorlessLegal(source)) return null
  const act = legalActOf(source)
  const title = act?.title ?? source.title.trim()
  const journal = (act?.journal ?? source.venue?.trim() ?? '').replace(/^Narodne novine(?=\s+\d)/, 'NN').replace(/^Službeni list Europske unije(?=\s)/, 'SL')
  // Prvi (osnovni) broj glasila: popis svih izmjena stoji u retku izvora.
  const name = ACT_DESIGNATION.exec(title)?.[1] ?? titleStem(title)
  return `^[${[name, journal.split(',')[0].trim(), locatorExample(source)].filter(Boolean).join(', ')}]`
}

/**
 * Jedinica popisa literature za pravni izvor bez autora u FPZG dijalektu: "Ugovor o Europskoj uniji (pročišćena
 * verzija) (2016) Službeni list Europske unije C 202: 13–45." Nepoznati akt: naslov (godina) glasilo iz metapodataka.
 */
export function legalReference(source: LegalSourceLike): string | null {
  if (!isAuthorlessLegal(source)) return null
  const act = legalActOf(source)
  if (act) return `${act.title} (${act.year}) ${act.journal}${act.pages ? `: ${act.pages}` : ''}.`
  const year = source.year?.trim()
  const venue = source.venue?.trim().replace(/\.$/, '')
  // Uvjet baze odluka sudova je navođenje izvora: naziv baze i poveznica stoje u jedinici popisa.
  const link = /^https:\/\/odluke\.sudovi\.hr\//i.test(source.urlOrDoi ?? '') ? `, ${source.urlOrDoi?.trim()}` : ''
  return `${source.title.trim()}${year ? ` (${year})` : ''}${venue ? ` ${venue}` : ''}${link}.`
}

/** Citat (ključ iz teksta) odgovara pravnom izvoru: kratica ili naslov bez dodatka, bez obzira na veličinu slova i dijakritike. */
export function matchesLegalKey(citedAuthor: string, source: LegalSourceLike): boolean {
  const cited = fold(citedAuthor)
  if (!cited) return false
  const act = legalActOf(source)
  const keys = [act?.key, act ? titleStem(act.title) : null, titleStem(source.title), source.title].filter((item): item is string => Boolean(item))
  return keys.some((key) => fold(key) === cited)
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Zagrada kojom se propis uvodi u rečenicu: glasilo ili kratica za nastavak rada. */
const INTRODUCTION = String.raw`\s*\((?=[^()]*(?:(?<!\p{L})(?:NN|SL|Narodne\s+novine|Službeni\s+list)(?!\p{L})|u\s+nastavku|dalje(?:\s+u\s+tekstu)?\s*:))[^()]*\)`
const INTRODUCTION_RE = new RegExp(INTRODUCTION, 'iu')

/**
 * Propisi koje tekst uvodi punim nazivom u rečenici: "Zakonom o izborima (NN 116/99, u nastavku: ZIZ)". Prva riječ naziva
 * je sklonjena, ostatak stoji kako jest. Naziv bez takve zagrade nije navod: "Zakon o radu pomoraca" nije Zakon o radu.
 */
export function introducedActs(text: string, sources: readonly LegalSourceLike[]): Array<{ index: number; at: number; raw: string }> {
  // Poziva se za svaku rečenicu: bez uvodne zagrade vrsta izvora se ne računa.
  if (!INTRODUCTION_RE.test(text)) return []
  return sources.flatMap((source, index) => {
    if (!isAuthorlessLegal(source) || isJudgment(source)) return []
    const [head, ...rest] = titleStem(legalActOf(source)?.title ?? source.title).split(/\s+/)
    if (rest.length < 2) return []
    const name = `${escapeRegExp(head.replace(/[aeiou]$/i, ''))}\\p{L}{0,3}\\s+${rest.map(escapeRegExp).join('\\s+')}`
    // Izmjene i dopune su drugi propis: osnovni zakon u njihovu nazivu nije naveden.
    const match = new RegExp(`(?<!\\p{L})(?<!(?:izmjen|dopun)\\p{L}{1,4}\\s+)${name}${INTRODUCTION}`, 'iu').exec(text)
    return match ? [{ index, at: match.index, raw: match[0] }] : []
  })
}
