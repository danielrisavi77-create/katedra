// Katalog najcescih pravnih akata RH i EU za ocjenske radove iz prava: propisi kao primarni izvori u bazenu.
//
// Zasto katalog, a ne pretraga: registri radova (OpenAlex, CROSBI, Crossref) ne nose Narodne novine, EUR-Lex ni ESLJP,
// pa pravna tema bez kataloga dobije bazen bez ijednog propisa (test engina 2026-12-20, slucaj pravo-diplomski: 1 od 25
// izvora). Ovdje se nista ne dohvaca (razlozi: LEGAL_CATALOG_NOTE u discover.ts).
// Tekst clanaka propisa RH, OUZP-a i Povelje dolazi iz snimke lib/server/legal-texts (skripte scripts/legal-texts se pokrecu rucno). Dohvat ostalih akata EU
// pri radu isao bi kroz Cellar REST Ureda za publikacije, publications.europa.eu/resource/celex/<CELEX> uz Accept
// application/xhtml+xml, koji odgovara bez prijave, ali traži unos domene u lib/empirical/source-policy.ts i izmjenu rute /api/sources/fetch. Akt je zapis s provjerenim identitetom, poveznica
// vodi na sluzbeni tekst, a clanci su lokatori u retku izvora (izvor je jedan akt).
//
// Identitet (naslov, brojevi glasila, CELEX) nije ovdje nego u lib/academic/legal-source.ts (LEGAL_ACTS i NATIONAL_ACTS):
// isti zapis daje popis literature i kljuc citata (legalReference, legalCitationKey), a provjereno je na zakon.hr,
// narodne-novine.nn.hr i EUR-Lexu 2026-12-20. Ovdje su samo poveznica i pojmovi po kojima akt odgovara temi. Akt ulazi
// u bazen samo kad je disciplina pravo i kad tema ili pitanje pogadaju njegov pojam; bez uvjeta autora i bez vremenskog
// prozora (propis i presuda su primarna gradja, ne literatura). Sudska praksa se ne dohvaca: rucni
// prijedlozi ovdje, a presude kao pogoci web pretrage (web-search.ts, CASE_LAW_SEARCH_LINE).
import { foldDiacritics } from '../../evidence/text'
import { LEGAL_ACTS, NATIONAL_ACTS, type KnownAct } from '../../academic/legal-source'
import { eurlexUrl, type ManualOfficial, type PrimaryHit } from './primary'
import type { ProviderId } from './types'

export interface LegalCatalogEntry {
  /** Kljuc akta u legal-source.ts (LEGAL_ACTS ili NATIONAL_ACTS). */
  key: string
  /** Sluzbeni tekst: zakon.hr (pregled pocisenih tekstova Narodnih novina), narodne-novine.nn.hr (ELI) ili EUR-Lex (CELEX). */
  url: string
  provider: Extract<ProviderId, 'narodne-novine' | 'eurlex'>
  /** Pojmovi (svedeni tekst bez dijakritika, pocinju razmakom) po kojima akt odgovara temi. Samo pojmovi struke, nikad naslovi radova. */
  terms: RegExp
  /** Kratak opis podrucja akta za izvadak izvora. */
  scope: string
}

/**
 * Nadzor komunikacije i ljudi: tema "Granice nadzora službene elektroničke pošte" ne spominje privatnost ni osobne podatke, a
 * počiva baš na tim aktima. Bez ovoga je probni diplomski citirao Opću uredbu i Konvenciju kojih nije bilo među izvorima.
 */
const SURVEILLANCE = String.raw`nadz(?:or\w*|ir\w+) (?:\w+ ){0,3}(?:komunikacij\w*|post\w|interneta?|radnik\w*|zaposlen\w*)|pracenj\w* (?:\w+ ){0,2}(?:komunikacij\w*|radnik\w*|zaposlen\w*)|videonadzor\w*|prisluskivanj\w*|tajnost\w* (?:dopisivanja|komunikacij\w*)`

const withSurveillance = (terms: RegExp): RegExp => new RegExp(`${terms.source}| (?:${SURVEILLANCE})`)

const zakonHr = (id: number, slug: string) => `https://www.zakon.hr/z/${id}/${slug}`

/** ID-evi na zakon.hr provjereni 2026-12-20 (z/94 Ustav, z/307 ZR, z/1023 ZPOUZP, z/174 ZKP, z/98 KZ, z/134 ZPP, z/75 ZOO, z/65 ZUP, z/546 ZTD, z/364 EKLJP). */
export const LEGAL_CATALOG: readonly LegalCatalogEntry[] = [
  { key: 'Ustav', url: zakonHr(94, 'ustav-republike-hrvatske'), provider: 'narodne-novine', scope: 'ustavna jamstva temeljnih prava i sloboda, ustavno sudovanje',
    terms: withSurveillance(/ (?:ustav\w*|temeljn\w+ prav\w+|ljudsk\w+ prav\w+|privatn\w+ zivot\w*|dostojanstv\w*|ustavn\w+ sud\w*)/) },
  { key: 'ZR', url: zakonHr(307, 'zakon-o-radu'), provider: 'narodne-novine', scope: 'radni odnosi, prava i obveze radnika i poslodavca, otkaz, radno vrijeme',
    terms: / (?:radnik\w*|zaposlenik\w*|zaposlenic\w*|poslodavac\w*|poslodavc\w*|radn\w+ odnos\w*|otkaz\w*|ugovor\w* o radu|zakon\w* o radu|radn\w+ vrijem\w*|godisnj\w+ odmor\w*|kolektivn\w+ ugovor\w*|sindikat\w*|mobing\w*)/ },
  { key: 'ZPOUZP', url: zakonHr(1023, 'zakon-o-provedbi-opce-uredbe-o-zastiti-podataka'), provider: 'narodne-novine', scope: 'provedba Opće uredbe u RH: AZOP, videonadzor, obrada osobnih podataka',
    terms: withSurveillance(/ (?:gdpr|opc\w+ uredb\w+ o zastiti podataka|osobn\w+ podat\w+|zastit\w+ podataka|zastit\w+ osobnih|obrad\w+ podataka|videonadzor\w*|privatnost\w*|voditelj\w* obrade|ispitanik\w*|azop\w*)/) },
  { key: 'ZKP', url: zakonHr(174, 'zakon-o-kaznenom-postupku'), provider: 'narodne-novine', scope: 'kazneni postupak, dokazi, istraga, mjere procesne prisile',
    terms: / (?:kazneni postup\w+|kaznen\w+ postup\w+|istrag\w*|optuznic\w*|okrivljenik\w*|nezakonit\w+ dokaz\w*|dokazn\w+ radnj\w*|pritvor\w*|zakon\w* o kaznenom postupku)/ },
  { key: 'KZ', url: zakonHr(98, 'kazneni-zakon'), provider: 'narodne-novine', scope: 'kaznena djela, kaznenopravne sankcije, kaznena odgovornost',
    terms: / (?:kazneno djel\w+|kaznen\w+ dje\w+|kazneni zakon\w*|kaznen\w+ odgovornost\w*|kaznen\w+ prav\w+|zlocin\w*|kaznjav\w+|nedopusten\w+ snimanj\w*)/ },
  { key: 'ZPP', url: zakonHr(134, 'zakon-o-parnicnom-postupku'), provider: 'narodne-novine', scope: 'parnični postupak, tužba, dokazivanje, pravni lijekovi',
    terms: / (?:parnic\w*|parnicn\w+ postup\w+|tuzb\w+|gradjansk\w+ postup\w+|zakon\w* o parnicnom)/ },
  { key: 'ZOO', url: zakonHr(75, 'zakon-o-obveznim-odnosima'), provider: 'narodne-novine', scope: 'obvezno pravo: ugovori, odgovornost za štetu, naknada štete',
    terms: / (?:obvezn\w+ odnos\w*|obvezn\w+ prav\w+|odgovornost\w* za stet\w+|naknad\w+ stet\w+|neimovinsk\w+ stet\w+|ugovorn\w+ odgovornost\w*|ugovor\w* o (?:prodaji|kupoprodaji|najmu|zakupu|djelu|posudbi|zajmu|kreditu|osiguranju|darovanju)|kupoprodaj\w*|zastar\w+|zakon\w* o obveznim)/ },
  { key: 'ZUP', url: zakonHr(65, 'zakon-o-opcem-upravnom-postupku'), provider: 'narodne-novine', scope: 'opći upravni postupak, upravna stvar, rješenje i žalba',
    terms: / (?:upravn\w+ postup\w+|opc\w+ upravn\w+|upravn\w+ stvar\w*|javnopravn\w+ tijel\w+|zakon\w* o opcem upravnom)/ },
  { key: 'ZUS', url: 'https://narodne-novine.nn.hr/eli/sluzbeni/2024/36/564', provider: 'narodne-novine', scope: 'upravni spor pred upravnim sudovima',
    terms: / (?:upravn\w+ spor\w*|upravn\w+ sud\w*|zakon\w* o upravnim sporovima)/ },
  { key: 'ZTD', url: zakonHr(546, 'zakon-o-trgovackim-drustvima'), provider: 'narodne-novine', scope: 'trgovačka društva, uprava i nadzorni odbor, korporativno upravljanje',
    terms: / (?:trgovack\w+ drustv\w*|drustv\w* s ogranicenom odgovornoscu|dionick\w+ drustv\w*|nadzorn\w+ odbor\w*|korporativn\w+ upravljanj\w*|zakon\w* o trgovackim)/ },
  { key: 'OUZP', url: eurlexUrl('32016R0679'), provider: 'eurlex', scope: 'zaštita pojedinaca pri obradi osobnih podataka u EU (načela, prava ispitanika, obveze voditelja obrade)',
    terms: withSurveillance(/ (?:gdpr|opc\w+ uredb\w+ o zastiti podataka|uredb\w+ \(?eu\)? 2016 679|osobn\w+ podat\w+|zastit\w+ podataka|zastit\w+ osobnih|obrad\w+ podataka|voditelj\w* obrade|ispitanik\w*|privatnost\w*)/) },
  { key: 'Povelja', url: eurlexUrl('12016P/TXT'), provider: 'eurlex', scope: 'temeljna prava u pravu EU (čl. 7 privatni život, čl. 8 zaštita osobnih podataka)',
    terms: withSurveillance(/ (?:povelj\w+ (?:eu |europske unije )?o temeljnim|temeljn\w+ prav\w+|ljudsk\w+ prav\w+|osobn\w+ podat\w+|zastit\w+ osobnih|privatnost\w*|privatn\w+ zivot\w*|nediskriminacij\w*)/) },
  { key: 'EKLJP', url: zakonHr(364, 'europska-konvencija-za-zastitu-ljudskih-prava-i-temeljnih-sloboda'), provider: 'narodne-novine', scope: 'Europska konvencija i praksa ESLJP (čl. 8 privatni i obiteljski život, čl. 6 pošteno suđenje)',
    terms: withSurveillance(/ (?:konvencij\w+ za zastitu ljudskih|eklj\w+|esljp\w*|europsk\w+ sud\w* za ljudska prava|ljudsk\w+ prav\w+|privatn\w+ zivot\w*|privatnost\w*|postene? sudjenj\w*)/) },
]

const allActs = (): readonly KnownAct[] => [...LEGAL_ACTS, ...NATIONAL_ACTS]

/** Akt kataloga po kljucu (identitet iz legal-source.ts); null kad kljuc nema zapis, sto test cuva da se ne dogodi. */
export function catalogAct(entry: LegalCatalogEntry): KnownAct | null {
  return allActs().find((act) => act.key === entry.key) ?? null
}

const foldText = (text: string): string => ` ${foldDiacritics(text).replace(/[^a-z0-9()]+/g, ' ').trim()} `

/** Pojmovi akta koje tema pogada (za razlog u retku izvora): do tri razlicita pogotka. */
function hits(entry: LegalCatalogEntry, folded: string): string[] {
  const re = new RegExp(entry.terms.source, 'g')
  const out: string[] = []
  for (let m = re.exec(folded); m && out.length < 3; m = re.exec(folded)) {
    const term = m[0].trim()
    if (term && !out.includes(term)) out.push(term)
  }
  return out
}

/**
 * Pravni akti za temu: samo za disciplinu pravo, samo akti ciji pojam tema ili pitanje pogadaju. Opca tema bez pravnog
 * pojma i svaka druga disciplina ne dobivaju nista. Redoslijed je redoslijed kataloga (stabilan).
 */
export function legalActCandidates(text: string, discipline: string, now: Date): PrimaryHit[] {
  if (discipline !== 'pravo') return []
  const folded = foldText(text)
  const out: PrimaryHit[] = []
  for (const entry of LEGAL_CATALOG) {
    const act = catalogAct(entry)
    if (!act) continue
    const found = hits(entry, folded)
    if (!found.length) continue
    out.push({
      candidate: {
        id: `legal:${entry.key}`,
        title: act.title,
        authors: [],
        year: act.year,
        venue: act.journal,
        type: 'legal',
        doi: null,
        url: entry.url,
        oaPdfUrl: null,
        abstract: `Pravni akt (${entry.scope}). Pojmovi teme koje akt pokriva: ${found.join(', ')}. ${act.journal}. Citiraj u verziji važećoj na datum rada, s člankom kao lokatorom.`,
        language: 'hr',
        citedBy: null,
        provider: [entry.provider],
        peerReviewed: false,
        retrievedAt: now.toISOString(),
      },
      reason: `Primarni izvor: propis za temu (${entry.scope}); pojmovi teme: ${found.join(', ')}.`,
    })
  }
  return out
}

/** Sudovi za ruzno trazenje prakse: poveznice provjerene 2026-12-20 (odgovor HTTP 200). */
const COURT_LINKS = {
  echr: { database: 'ESLJP (HUDOC)', manualLink: 'https://hudoc.echr.coe.int/', note: 'Presude Europskog suda za ljudska prava: pretraži ručno po nazivu predmeta ili broju zahtjeva i citiraj s datumom i brojem zahtjeva. Katedra ih ne dohvaća jer uvjeti automatskog dohvata nisu provjereni.' },
  cjeu: { database: 'Sud Europske unije (CURIA)', manualLink: 'https://curia.europa.eu/juris/recherche.jsf?language=hr', note: 'Presude i mišljenja Suda EU: pretraži ručno po broju predmeta (C-.../..) i citiraj s datumom i ECLI oznakom. Katedra ih ne dohvaća jer uvjeti automatskog dohvata nisu provjereni.' },
  usud: { database: 'Ustavni sud RH (baza odluka)', manualLink: 'https://sljeme.usud.hr/usud/praksaw.nsf', note: 'Odluke i rješenja Ustavnog suda: pretraži ručno po pojmu ili broju predmeta (U-III, U-I) i citiraj s datumom i NN oznakom. Katedra ih ne dohvaća jer uvjeti automatskog dohvata nisu provjereni.' },
  vsrh: { database: 'Sudska praksa (Vrhovni sud RH)', manualLink: 'https://sudskapraksa.csp.vsrh.hr/', note: 'Odluke redovnih sudova: pretraži ručno po pojmu ili broju predmeta (Revr, Kzz, Gž) i citiraj s oznakom suda, brojem i datumom. Katedra ih ne dohvaća automatski: uvjeti to dopuštaju samo s jedne IP adrese, a to još nije osigurano.' },
} as const

/** Broj predmeta Suda EU ("C-131/12") ili naziv predmeta ESLJP-a ("Barbulescu protiv Rumunjske", "Lopez Ribalda v. Spain") koje tema imenuje. */
function namedCases(text: string): { cjeu: string[]; echr: string[] } {
  const cjeu = [...new Set(text.match(/\b[CT]-\d{1,4}\/\d{2}\b/g) ?? [])]
  const name = '[\\p{Lu}][\\p{L}\'-]+(?: [\\p{Lu}][\\p{L}\'-]+)?'
  const echr = [...new Set([...text.matchAll(new RegExp(`(${name}) (?:protiv|v\\.|v) (${name})`, 'gu'))].map((m) => m[0]))]
  return { cjeu, echr }
}

/**
 * Ručni prijedlozi sudske prakse za disciplinu pravo: poveznica bez kandidata (presude se ne dohvacaju ni ne izmisljaju).
 * ESLJP i Sud EU samo kad tema pogada EU pravo ili ljudska prava ili imenuje predmet; domaci sudovi uvijek za pravo.
 * Predmeti koje tema imenuje navedeni su u napomeni, da ih student otvori po oznaci.
 */
export function legalCaseSuggestions(text: string, discipline: string): ManualOfficial[] {
  if (discipline !== 'pravo') return []
  const folded = foldText(text)
  const named = namedCases(text)
  const out: ManualOfficial[] = []
  const withNamed = (base: ManualOfficial, names: string[]): ManualOfficial => (names.length ? { ...base, note: `Predmeti koje tema imenuje: ${names.join('; ')}. ${base.note}` } : base)
  const humanRights = withSurveillance(/ (?:ljudsk\w+ prav\w+|konvencij\w+ za zastitu|esljp\w*|eklj\w+|privatn\w+ zivot\w*|privatnost\w*|osobn\w+ podat\w+|povelj\w+ (?:eu |europske unije )?o temeljnim|temeljn\w+ prav\w+)/).test(folded)
  const euLaw = humanRights || / (?:gdpr|uredb\w+ eu|direktiv\w+|pravo eu|prav\w+ europske unije|europsk\w+ unij\w+|osobn\w+ podat\w+|zastit\w+ podataka)/.test(folded)
  if (humanRights || named.echr.length) out.push(withNamed(COURT_LINKS.echr, named.echr))
  if (euLaw || named.cjeu.length) out.push(withNamed(COURT_LINKS.cjeu, named.cjeu))
  out.push(COURT_LINKS.usud, COURT_LINKS.vsrh)
  return out
}
