import { empiricalModuleEnabled, type EmpiricalEnv } from './flag'

/**
 * Registar politika izvora empirijskog modula (WP-A2, docs/product/EMPIRIJSKI_MODUL.md, odjeljci 6 i 15).
 *
 * Zadano je odbijanje: dohvaća se samo URL koji pripada retku dopuštenja s provjerenim uvjetima, a
 * izričito zabranjeni izvori (novinski portali s pridržajem rudarenja, Meta, FINA RGFI) i izvori čiji
 * uvjeti nisu provjereni imaju redak zabrane koji ima prednost pred svakim dopuštenjem. Izvor kojeg nema
 * ni u jednom retku se ne dohvaća.
 *
 * Promjena uvjeta je novi redak s novim `verifiedAt`, nikad prepisivanje postojećeg (isti obrazac kao
 * cijene u lib/server/ai/model-registry.ts). Otisci postojećih redaka zaključani su u
 * source-policy.test.ts, pa izmjena starog retka ruši test.
 *
 * Najveća učestalost (`minIntervalMs`) nije propisana uvjetima izvora; to je Katedrina konzervativna
 * granica. Stanje robots.txt u retku je stanje pri provjeri uvjeta; konektor ga svejedno provjerava
 * pri svakom dohvatu (`requiresRobotsCheck`).
 *
 * Datoteka nema mreže ni tajni; samo podaci i čista odluka.
 */

export type SourcePolicyId =
  | 'sabor'
  | 'vlada'
  | 'dip'
  | 'dzs'
  | 'eurostat'
  | 'worldbank'
  | 'oecd'
  | 'who'
  | 'ess'
  | 'gesis'
  | 'eurlex'
  | 'curia'
  | 'pubmed'
  | 'hrwac'
  | 'narodne-novine'
  | 'odluke-sudovi'

export type SourceAccessMode = 'api' | 'file_download' | 'html'

/** Stanje robots.txt pri provjeri uvjeta; `unchecked` znači da se nije gledalo (konektor ga provjerava pri dohvatu). */
export type RegisterRobotsState = 'allowed' | 'not_found' | 'unchecked'

export interface SourcePolicyRow {
  id: SourcePolicyId
  name: string
  /** Dan provjere uvjeta (YYYY-MM-DD, UTC). Redak bez njega ne vrijedi. */
  verifiedAt: string
  /** Adresa uvjeta korištenja na kojoj su uvjeti provjereni. */
  termsUrl: string
  /** Licenca ili uvjet ponovne uporabe kratko, prenosi se u zapis podrijetla. */
  licence: string
  /** Uvjeti iz izvora koje Katedra mora poštovati. */
  conditions: readonly string[]
  /** Tekst navoda izvora; `{dataset}` i `{date}` popunjava prikaz ili paket. */
  attribution: string
  robots: { state: RegisterRobotsState; checkedAt: string | null; note?: string }
  /** Pridržaj rudarenja teksta i podataka (čl. 188 ZAPSP-a). Redak dopuštenja nikad nema pridržaj. */
  tdm: { reserved: false; basis: string }
  access: {
    /**
     * false: Katedra ne dohvaća automatski; skup donosi student (vlastito preuzimanje), a redak služi
     * za licencu, navod i zadržavanje.
     */
    automated: boolean
    modes: readonly SourceAccessMode[]
    /**
     * Točni hostovi. Ni poddomene ni prefiks "www." se ne podrazumijevaju: varijanta s "www." se navodi
     * izričito, samo gdje stvarno postoji (npr. clarin.si preusmjerava na www.clarin.si).
     */
    domains: readonly string[]
    /** Dopušteni prefiksi putanje (doslovan prefiks, počinje znakom "/"). */
    pathPrefixes: readonly string[]
    /** Najmanji razmak između dvaju zahtjeva istom izvoru (Katedrina granica, ne uvjet izvora). */
    minIntervalMs: number
    /** Dopuštene vrste sadržaja odgovora (bez parametara). */
    contentTypes: readonly string[]
  }
  retention: 'request' | 'work' | 'delete_on_submit'
  /** Otvorene odluke vlasnika iz odjeljka 14 koje se tiču izvora. */
  ownerDecisions: readonly string[]
  note?: string
}

export type SourceDenyCategory = 'tdm_reserved' | 'platform_terms' | 'terms_forbid_automation' | 'not_verified'

export interface SourceDenyRow {
  id: string
  name: string
  category: SourceDenyCategory
  /** Domene na koje se zabrana odnosi, uključujući sve poddomene. */
  domains: readonly string[]
  reason: string
  checkedAt: string | null
}

const DAY = '2026-12-12'
/** Druga provjera uvjeta: Narodne novine (stranica i robots.txt pročitani izravno) i odluke.sudovi.hr. */
const DAY_LAW = '2026-12-22'
const ROBOTS_UNCHECKED = { state: 'unchecked', checkedAt: null } as const
const NO_TDM = (basis: string) => ({ reserved: false, basis }) as const
const SECOND = 1000

export const SOURCE_POLICY_ROWS: readonly SourcePolicyRow[] = [
  {
    id: 'sabor',
    name: 'Hrvatski sabor (stenogrami, dokumenti)',
    verifiedAt: DAY,
    termsUrl: 'https://sabor.hr/en/legal-notice',
    licence: 'Ponovna uporaba bez prethodne suglasnosti uz navođenje izvora',
    conditions: [
      'Navesti izvor.',
      'Vjerodostojni su samo propisi objavljeni u tiskanim Narodnim novinama.',
      'e-Doc baza nema opisan javni API, pa se ne dohvaća.',
    ],
    attribution: 'Izvor: Hrvatski sabor, {dataset}, preuzeto {date}.',
    robots: { state: 'allowed', checkedAt: DAY, note: 'Zabranjene samo sistemske mape.' },
    tdm: NO_TDM('Službeni tekst (čl. 18 ZAPSP-a), bez pridržaja u uvjetima; doseg za stenograme potvrđuje pravnik (odluka 14.1).'),
    access: {
      automated: true,
      modes: ['html', 'file_download'],
      domains: ['sabor.hr', 'www.sabor.hr'],
      pathPrefixes: ['/'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['text/html', 'application/pdf'],
    },
    retention: 'work',
    ownerDecisions: ['14.1'],
  },
  {
    id: 'vlada',
    name: 'Vlada Republike Hrvatske (priopćenja, vijesti)',
    verifiedAt: DAY,
    termsUrl: 'https://vlada.gov.hr/terms-of-use/15347',
    licence: 'Ponovna uporaba bez suglasnosti uz navođenje izvora, osim gdje je izrijekom drukčije',
    conditions: [
      'Navesti izvor.',
      'Napomena na pojedinom dokumentu ima prednost pred općim uvjetima.',
      'Fotografije se ne preuzimaju.',
      'Stranica uvjeta datirana je 22. 12. 2014.',
    ],
    attribution: 'Izvor: Vlada Republike Hrvatske, {dataset}, preuzeto {date}.',
    robots: { state: 'not_found', checkedAt: DAY, note: 'robots.txt vraća 404; dohvat dopušten po robots.ts.' },
    tdm: NO_TDM('Službeni tekst (čl. 18 ZAPSP-a), bez pridržaja u uvjetima; doseg za priopćenja potvrđuje pravnik (odluka 14.1).'),
    access: {
      automated: true,
      modes: ['html', 'file_download'],
      domains: ['vlada.gov.hr'],
      pathPrefixes: ['/'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['text/html', 'application/pdf'],
    },
    retention: 'work',
    ownerDecisions: ['14.1'],
  },
  {
    id: 'dip',
    name: 'DIP, službeni rezultati izbora',
    verifiedAt: DAY,
    termsUrl: 'https://data.gov.hr/ckan/en/dataset/03b9c118-198a-499e-a621-6cd5e58047af/resource/4a91d71e-6be6-43e0-8196-34e8648d5d13',
    licence: 'Službeni tekst (čl. 18 ZAPSP-a), uz navođenje; skup na data.gov.hr nosi "No License Provided"',
    conditions: [
      'Samo preuzimanje službene datoteke rezultata, bez struganja.',
      'Strojno čitljivi rezultati 2024. nisu potvrđeni; skupovi na data.gov.hr se ne dohvaćaju.',
    ],
    attribution: 'Izvor: Državno izborno povjerenstvo, {dataset}, preuzeto {date}.',
    robots: { state: 'allowed', checkedAt: DAY, note: 'Datoteka je na sabor.hr; robots.txt sabor.hr dopušta sadržaj.' },
    tdm: NO_TDM('Službeni tekst (čl. 18 ZAPSP-a).'),
    access: {
      automated: true,
      modes: ['file_download'],
      domains: ['sabor.hr', 'www.sabor.hr'],
      pathPrefixes: ['/sites/default/files/uploads/inline-files/DIP_'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['application/pdf'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'dzs',
    name: 'Državni zavod za statistiku (tablice, PC-Axis)',
    verifiedAt: DAY,
    termsUrl: 'https://web.dzs.hr/Hrv/about_us/Legals/Otvorena dozvola.pdf',
    licence: 'Otvorena dozvola (DZS)',
    conditions: [
      'Komercijalna i nekomercijalna uporaba i prerada dopuštene.',
      'Obvezno navođenje izvora i oznaka izmjena.',
      'Bez sugeriranja odobrenja DZS-a.',
      'Mikropodaci DZS-a imaju zasebne uvjete (nije provjereno); samo studentovo preuzimanje.',
    ],
    attribution: 'Izvor: Državni zavod za statistiku, {dataset}, preuzeto {date}; obrada autora.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Otvorena dozvola dopušta preradu.'),
    access: {
      // Strojni pristup (API) nije potvrđen; WP-C1 dodaje novi redak tek kad se potvrdi.
      automated: false,
      modes: ['file_download'],
      domains: ['podaci.dzs.hr'],
      pathPrefixes: ['/'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['text/csv', 'application/octet-stream'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'eurostat',
    name: 'Eurostat (Statistics API, SDMX)',
    verifiedAt: DAY,
    termsUrl: 'https://ec.europa.eu/eurostat/help/copyright-notice',
    licence: 'CC BY 4.0 (urednički sadržaj); podaci za komercijalnu i nekomercijalnu uporabu uz navođenje',
    conditions: [
      'Navesti izvor s kodom skupa i datumom preuzimanja.',
      'Iznimke: materijal trećih strana traži dozvolu nositelja; podaci zemalja izvan EU/EFTA/kandidata i izvora izvan Eurostata samo za nekomercijalnu ponovnu uporabu; trgovinski podaci koje prijavljuju Švicarska i Lihtenštajn te Austrija (CN8) se ne prodaju.',
    ],
    attribution: 'Izvor: Eurostat, {dataset}, preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Uvjeti dopuštaju ponovnu uporabu podataka.'),
    access: {
      automated: true,
      modes: ['api'],
      domains: ['ec.europa.eu'],
      pathPrefixes: ['/eurostat/api/dissemination/'],
      minIntervalMs: SECOND,
      contentTypes: ['application/json', 'application/xml', 'text/csv', 'text/tab-separated-values'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'worldbank',
    name: 'Svjetska banka (API)',
    verifiedAt: DAY,
    termsUrl: 'https://data.worldbank.org/summary-terms-of-use',
    licence: 'CC BY 4.0 uz dodatne uvjete',
    conditions: [
      'Bez sugeriranja odobrenja Svjetske banke.',
      'Dodatni uvjeti uključuju arbitražu.',
      'Dio podataka trećih strana se ne smije redistribuirati; to piše u metapodacima pokazatelja, koji se čitaju i poštuju.',
    ],
    attribution: 'Izvor: Svjetska banka, {dataset}, preuzeto {date} (CC BY 4.0).',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('CC BY 4.0.'),
    access: {
      automated: true,
      modes: ['api'],
      domains: ['api.worldbank.org'],
      pathPrefixes: ['/v2/'],
      minIntervalMs: SECOND,
      contentTypes: ['application/json', 'application/xml'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'oecd',
    name: 'OECD (SDMX)',
    verifiedAt: DAY,
    termsUrl: 'https://t4.oecd.org/termsandconditions',
    licence: 'Podaci "for any purpose, even for commercial use" uz navođenje; PISA sadržaj osim podataka CC BY-NC-SA 3.0 IGO',
    conditions: [
      'Navesti izvor.',
      'PISA dokumenti samo kao navod, ne kao preuzeti tekst.',
    ],
    attribution: 'Izvor: OECD, {dataset}, preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Uvjeti dopuštaju uporabu podataka za bilo koju svrhu.'),
    access: {
      automated: true,
      modes: ['api'],
      domains: ['sdmx.oecd.org'],
      pathPrefixes: ['/public/rest/'],
      minIntervalMs: SECOND,
      contentTypes: ['application/json', 'application/xml', 'text/csv'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'who',
    name: 'Svjetska zdravstvena organizacija (data.who.int)',
    verifiedAt: DAY,
    termsUrl: 'https://data.who.int/redirect-pages/footer/learn-more/terms-and-conditions',
    licence: 'CC BY 4.0 uz dodatne uvjete',
    conditions: [
      'Zabrana deanonimizacije.',
      'Nikad spajanje s osobnim podacima.',
    ],
    attribution: 'Izvor: Svjetska zdravstvena organizacija, {dataset}, preuzeto {date} (CC BY 4.0).',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('CC BY 4.0.'),
    access: {
      automated: true,
      modes: ['api'],
      domains: ['data.who.int'],
      pathPrefixes: ['/'],
      minIntervalMs: SECOND,
      contentTypes: ['application/json', 'text/csv'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'ess',
    name: 'European Social Survey (Data Portal)',
    verifiedAt: DAY,
    termsUrl: 'https://europeansocialsurvey.org/node/58',
    licence: 'CC BY-NC-SA 4.0',
    conditions: [
      'Samo u neprofitne svrhe ("for not-for-profit purposes").',
      'Preporuka da se skupovi ne objavljuju na vanjskim stranicama.',
      'Preuzima student; Katedra ne drži kopiju za druge korisnike.',
      'Primjenjuju se težinske varijable i to se navodi.',
    ],
    attribution: 'Izvor: European Social Survey, {dataset} (CC BY-NC-SA 4.0), preuzeo autor {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Studentovo preuzimanje pod licencom; Katedra ne dohvaća.'),
    access: { automated: false, modes: [], domains: ['europeansocialsurvey.org', 'www.europeansocialsurvey.org'], pathPrefixes: [], minIntervalMs: 0, contentTypes: [] },
    retention: 'delete_on_submit',
    ownerDecisions: ['14.1', '14.7'],
  },
  {
    id: 'gesis',
    name: 'GESIS (Eurobarometar, EVS, ISSP)',
    verifiedAt: DAY,
    termsUrl: 'https://www.gesis.org/fileadmin/upload/Datenservices/Nutzungsbedingungen/2023-06-30_Usage_regulations.pdf',
    licence: 'GESIS kategorija A: akademsko istraživanje i nastava',
    conditions: [
      'Prijava u katalog; preuzima student.',
      'Zabranjeno prosljeđivanje trećima bez dozvole.',
      'Brisanje nakon kraja projekta.',
      'Citat s DOI-jem skupa.',
      'Kategorije B i C (ugovor) su izvan opsega.',
    ],
    attribution: 'Izvor: GESIS, {dataset}, DOI skupa, preuzeo autor {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Studentovo preuzimanje pod pravilima uporabe; Katedra ne dohvaća.'),
    access: { automated: false, modes: [], domains: ['gesis.org', 'www.gesis.org', 'europeanvaluesstudy.eu', 'www.europeanvaluesstudy.eu'], pathPrefixes: [], minIntervalMs: 0, contentTypes: [] },
    retention: 'delete_on_submit',
    ownerDecisions: ['14.1', '14.7'],
  },
  {
    id: 'eurlex',
    name: 'EUR-Lex (akti EU)',
    verifiedAt: DAY,
    termsUrl: 'https://eur-lex.europa.eu/content/help/data-reuse/reuse-contents-eurlex-details.html',
    licence: 'Ponovna uporaba besplatna, "subject to copyright conditions"',
    conditions: [
      'Navesti izvor.',
      'Web servis i dump traže prijavu i ne koriste se.',
      'Cellar SPARQL i REST tek kad se potvrdi pristup bez prijave.',
    ],
    attribution: 'Izvor: EUR-Lex, {dataset}, preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Ponovna uporaba dopuštena; akti su službeni tekst.'),
    access: {
      automated: true,
      modes: ['html'],
      domains: ['eur-lex.europa.eu'],
      pathPrefixes: ['/legal-content/'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['text/html'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'curia',
    name: 'CURIA (sudska praksa Suda EU)',
    verifiedAt: DAY,
    termsUrl: 'https://curia.europa.eu/site/jcms/d2_5167/en/copyright',
    licence: 'Reprodukcija uz navođenje izvora',
    conditions: [
      'Bez iskrivljavanja smisla.',
      'Izmjene se označavaju.',
      'Djela trećih unutar odluka traže dozvolu.',
    ],
    attribution: 'Izvor: Sud Europske unije (CURIA), {dataset}, preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Uvjeti dopuštaju reprodukciju uz navođenje.'),
    access: {
      automated: true,
      modes: ['html'],
      domains: ['curia.europa.eu'],
      pathPrefixes: ['/juris/'],
      minIntervalMs: 2 * SECOND,
      contentTypes: ['text/html'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'pubmed',
    name: 'PubMed (NLM E-utilities)',
    verifiedAt: DAY,
    termsUrl: 'https://www.nlm.nih.gov/databases/download.html',
    licence: 'Bibliografski zapisi NLM-a; sažeci mogu biti zaštićeni autorskim pravom',
    conditions: [
      'Navesti NLM kao izvor.',
      'Bez sugeriranja odobrenja NLM-a.',
      'Puni tekst samo iz otvorenog pristupa s licencom.',
    ],
    attribution: 'Izvor: National Library of Medicine (PubMed), preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Bibliografski metapodaci; sažeci samo za probir, ne za prilog.'),
    access: {
      automated: true,
      modes: ['api'],
      domains: ['eutils.ncbi.nlm.nih.gov'],
      pathPrefixes: ['/entrez/eutils/'],
      minIntervalMs: SECOND,
      contentTypes: ['application/json', 'text/xml', 'application/xml'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'hrwac',
    name: 'hrWaC 2.1 (CLARIN.SI)',
    verifiedAt: DAY,
    termsUrl: 'https://clarin.si/repository/xmlui/handle/11356/1064',
    licence: 'CC BY-SA 4.0',
    conditions: [
      'Izvedeni skup nosi istu licencu (CC BY-SA 4.0).',
      'Navode se verzija korpusa i postupak (lematizacija, filtri).',
    ],
    attribution: 'Izvor: hrWaC 2.1, CLARIN.SI, http://hdl.handle.net/11356/1064 (CC BY-SA 4.0), preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('CC BY-SA 4.0 dopušta preradu uz istu licencu.'),
    access: {
      automated: true,
      modes: ['file_download'],
      domains: ['clarin.si', 'www.clarin.si'],
      pathPrefixes: ['/repository/xmlui/'],
      minIntervalMs: 5 * SECOND,
      contentTypes: ['application/octet-stream', 'application/gzip', 'application/x-gzip', 'application/zip', 'application/x-xz'],
    },
    retention: 'work',
    ownerDecisions: [],
  },
  {
    id: 'narodne-novine',
    name: 'Narodne novine (službeni dio, propisi RH)',
    verifiedAt: DAY_LAW,
    termsUrl: 'https://narodne-novine.nn.hr/data_access_hr.aspx',
    licence: 'Službeni tekst propisa (čl. 18 ZAPSP-a); pristup skriptama dopušten uz najviše tri upita u sekundi',
    conditions: [
      'Najviše tri upita u sekundi po uvjetima izvora; Katedra šalje najviše jedan.',
      'Navesti broj Narodnih novina uz svaki članak.',
      'Objavljuju se izvorni tekst i svaka novela zasebno: tekst se ne predstavlja kao važeći pročišćeni tekst.',
      'Oglasni dio se ne dohvaća (robots.txt).',
    ],
    attribution: 'Izvor: Narodne novine, {dataset}, preuzeto {date}.',
    robots: { state: 'allowed', checkedAt: DAY_LAW, note: 'Zabranjeni su oglasi, pretraga oglasa i oko dvjesto pojedinačnih stranica službenog dijela; provjerava se pri svakom dohvatu.' },
    tdm: NO_TDM('Službeni tekst (čl. 18 ZAPSP-a), bez pridržaja u uvjetima; stranica izričito dopušta indeksiranje i automatiziranu obradu.'),
    access: {
      automated: true,
      modes: ['api', 'html', 'file_download'],
      domains: ['narodne-novine.nn.hr'],
      pathPrefixes: ['/api/', '/eli/', '/clanci/sluzbeni/', '/clanci/medunarodni/', '/search.aspx'],
      minIntervalMs: SECOND,
      contentTypes: ['text/html', 'application/json', 'application/ld+json', 'application/rdf+xml', 'application/pdf'],
    },
    retention: 'work',
    ownerDecisions: [],
    note: 'Dohvat odobrio vlasnik 2026-12-22. Tekst članaka ide iz snimke (scripts/legal-texts/narodne-novine.mjs).',
  },
  {
    id: 'odluke-sudovi',
    name: 'Odluke sudova RH (odluke.sudovi.hr)',
    verifiedAt: DAY_LAW,
    termsUrl: 'https://odluke.sudovi.hr/Home/Privacy',
    licence: 'Prijenos bez posebne dozvole uz navođenje izvora; podaci otvorenog tipa, i za komercijalnu uporabu',
    conditions: [
      'Navesti izvor (naziv i poveznica).',
      'Najviše tri poziva u sekundi, isključivo s jedne IP adrese.',
      'Odluke su anonimizirane; svejedno se s njima postupa kao s osobnim podacima.',
    ],
    attribution: 'Izvor: Sudska praksa RH (odluke.sudovi.hr), {dataset}, preuzeto {date}.',
    robots: ROBOTS_UNCHECKED,
    tdm: NO_TDM('Uvjeti izričito dopuštaju automatizirano preuzimanje skriptama.'),
    access: {
      // Isključeno dok se ne potvrde robots.txt (alat ga nije mogao otvoriti) i jedna stalna izlazna IP adresa.
      // Uključuje se novim retkom s novim verifiedAt, putanjama i `automated: true`, nikad izmjenom ovoga.
      automated: false,
      modes: [],
      domains: ['odluke.sudovi.hr'],
      pathPrefixes: [],
      minIntervalMs: SECOND,
      contentTypes: ['text/html'],
    },
    retention: 'work',
    ownerDecisions: [],
    note: 'Automatski dohvat isključen: robots.txt nije potvrđen, a poslužitelj bez stalne izlazne adrese ne ispunjava uvjet jedne IP adrese.',
  },
]

const NEWS_PORTAL = 'Novinski portal: nikad skupno ni automatsko prikupljanje (odjeljak 6.3, odluka 14.10), ni kad robots.txt dopušta.'

export const SOURCE_DENY_ROWS: readonly SourceDenyRow[] = [
  { id: 'index', name: 'index.hr', category: 'tdm_reserved', domains: ['index.hr'], checkedAt: DAY, reason: `${NEWS_PORTAL} Uvjeti (t. 1.5): rudarenje teksta i podataka nije dopušteno bez pisanog odobrenja.` },
  { id: 'tportal', name: 'tportal.hr', category: 'tdm_reserved', domains: ['tportal.hr'], checkedAt: DAY, reason: `${NEWS_PORTAL} Uvjeti: sadržaj samo za individualne potrebe korisnika.` },
  { id: 'hina', name: 'HINA', category: 'tdm_reserved', domains: ['hina.hr'], checkedAt: DAY, reason: `${NEWS_PORTAL} Signali sadržaja ai-train=no kao pridržaj po čl. 4 Direktive 2019/790; zabranjuje ClaudeBot.` },
  { id: 'dnevnik', name: 'dnevnik.hr', category: 'tdm_reserved', domains: ['dnevnik.hr'], checkedAt: DAY, reason: `${NEWS_PORTAL} Signali sadržaja ai-train=no kao pridržaj po čl. 4 Direktive 2019/790; zabranjuje ClaudeBot.` },
  { id: 'hrt', name: 'HRT', category: 'tdm_reserved', domains: ['hrt.hr'], checkedAt: DAY, reason: `${NEWS_PORTAL} robots.txt zabranjuje CCBot, GPTBot i ChatGPT-User.` },
  { id: 'jutarnji', name: 'jutarnji.hr', category: 'tdm_reserved', domains: ['jutarnji.hr'], checkedAt: DAY, reason: NEWS_PORTAL },
  { id: 'vecernji', name: 'vecernji.hr', category: 'tdm_reserved', domains: ['vecernji.hr'], checkedAt: DAY, reason: NEWS_PORTAL },
  { id: '24sata', name: '24sata.hr', category: 'tdm_reserved', domains: ['24sata.hr'], checkedAt: DAY, reason: NEWS_PORTAL },
  { id: 'n1info', name: 'n1info.hr', category: 'tdm_reserved', domains: ['n1info.hr'], checkedAt: DAY, reason: NEWS_PORTAL },
  { id: 'novilist', name: 'novilist.hr', category: 'tdm_reserved', domains: ['novilist.hr'], checkedAt: DAY, reason: NEWS_PORTAL },
  { id: 'meta', name: 'Facebook i Instagram', category: 'platform_terms', domains: ['facebook.com', 'fb.com', 'instagram.com'], checkedAt: DAY, reason: 'Uvjeti Mete: bez struganja i automatskog dohvata; Meta Content Library samo za odobrene istraživače u Metinu okruženju (odjeljak 6.4).' },
  { id: 'fina-rgfi', name: 'FINA RGFI javna objava', category: 'terms_forbid_automation', domains: ['rgfi.fina.hr'], checkedAt: DAY, reason: 'Uporaba samo po Zakonu o računovodstvu i uvjetima Fine; reCAPTCHA protiv botova. Student unosi brojke uz lokator.' },
  { id: 'predsjednik', name: 'Ured predsjednika RH', category: 'not_verified', domains: ['predsjednik.hr'], checkedAt: null, reason: 'Uvjeti i robots.txt nisu provjereni.' },
  { id: 'hnb', name: 'Hrvatska narodna banka', category: 'not_verified', domains: ['hnb.hr'], checkedAt: null, reason: 'Uvjeti nisu provjereni.' },
  { id: 'zse', name: 'Zagrebačka burza', category: 'not_verified', domains: ['zse.hr'], checkedAt: null, reason: 'Uvjeti nisu provjereni.' },
  { id: 'hzjz', name: 'Hrvatski zavod za javno zdravstvo', category: 'not_verified', domains: ['hzjz.hr'], checkedAt: null, reason: 'Uvjeti nisu provjereni.' },
  { id: 'htz', name: 'Hrvatska turistička zajednica', category: 'not_verified', domains: ['htz.hr'], checkedAt: null, reason: 'Uvjeti nisu provjereni.' },
  { id: 'usud', name: 'Ustavni sud RH', category: 'not_verified', domains: ['usud.hr'], checkedAt: null, reason: 'Uvjeti nisu provjereni.' },
]

export interface SourceRegister {
  rows: readonly SourcePolicyRow[]
  deny: readonly SourceDenyRow[]
}

export const SOURCE_REGISTER: SourceRegister = { rows: SOURCE_POLICY_ROWS, deny: SOURCE_DENY_ROWS }

export type SourceRefusalReason =
  | 'module_disabled'
  | 'invalid_url'
  | 'forbidden'
  | 'not_in_policy'
  | 'unverified_row'
  | 'student_only'
  | 'path_not_allowed'
  | 'mode_not_allowed'

export type SourceAccessDecision =
  | {
      allowed: true
      sourcePolicyId: SourcePolicyId
      policy: SourcePolicyRow
      minIntervalMs: number
      /** Konektor uvijek provjerava robots.txt pri dohvatu (lib/server/sources/robots.ts). */
      requiresRobotsCheck: true
    }
  | {
      allowed: false
      reason: SourceRefusalReason
      sourcePolicyId?: SourcePolicyId
      denyId?: string
      denyCategory?: SourceDenyCategory
      detail: string
    }

export interface EvaluateOptions {
  mode: SourceAccessMode
  env?: EmpiricalEnv
  register?: SourceRegister
  /** Dan (YYYY-MM-DD) za koji se traži važeći redak; zadano danas (UTC). */
  asOf?: string
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Host bez završne točke i malim slovima ("SABOR.HR." i "sabor.hr" su isti host). */
function normalHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '')
}

/** Host je jedan od točno navedenih hostova retka (završna točka i velika slova se zanemaruju). */
export function hostInPolicy(row: SourcePolicyRow, hostname: string): boolean {
  const host = normalHost(hostname)
  return row.access.domains.some((domain) => host === normalHost(domain))
}

function hostMatchesWithSubdomains(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

/** Redak je potpun samo ako nosi datum provjere, adresu uvjeta, licencu i navod. */
export function rowIsVerified(row: SourcePolicyRow): boolean {
  return (
    typeof row.verifiedAt === 'string' && ISO_DAY.test(row.verifiedAt) &&
    typeof row.termsUrl === 'string' && row.termsUrl.startsWith('https://') &&
    typeof row.licence === 'string' && row.licence.trim().length > 0 &&
    typeof row.attribution === 'string' && row.attribution.trim().length > 0 &&
    row.tdm?.reserved === false
  )
}

/**
 * Važeći redak izvora za dan `asOf`: najnoviji `verifiedAt` koji nije iza tog dana. Stariji redci ostaju
 * u registru kao povijest uvjeta. Zatvoreno pri kvaru: ako je najnoviji redak nepotpun (npr. novi uvjeti
 * s pridržajem) ili bilo koji redak izvora nema valjan datum, izvor nema važećeg retka, umjesto da se
 * vrati na starije, blaže uvjete. `asOf` služi za testove i ponavljanje; dohvat koristi današnji dan.
 */
export function effectivePolicy(id: SourcePolicyId, options: { register?: SourceRegister; asOf?: string } = {}): SourcePolicyRow | null {
  const register = options.register ?? SOURCE_REGISTER
  const day = options.asOf ?? today()
  let best: SourcePolicyRow | null = null
  for (const row of register.rows) {
    if (row.id !== id) continue
    if (typeof row.verifiedAt !== 'string' || !ISO_DAY.test(row.verifiedAt)) return null
    if (row.verifiedAt > day) continue
    if (!best || row.verifiedAt > best.verifiedAt) best = row
  }
  return best && rowIsVerified(best) ? best : null
}

function refuse(reason: SourceRefusalReason, detail: string, extra: Partial<Extract<SourceAccessDecision, { allowed: false }>> = {}): SourceAccessDecision {
  return { allowed: false, reason, detail, ...extra }
}

/**
 * Putanja koju server može protumačiti drukčije nego ovaj prefiks: kodirana točka, kosa ili obrnuta kosa
 * crta, kodirani znak "%" (dvostruko kodiranje), NUL, obrnuta kosa crta i segment s parametrom (".;" i
 * "..;", Tomcat i slični). Parser URL-a već razrješava "." i ".." te "%2e"; ostalo bi prošlo provjeru
 * prefiksa, a server bi ga mogao dekodirati u izlaz iz dopuštene putanje.
 */
function pathIsAmbiguous(pathname: string): boolean {
  if (/%(?:2e|2f|5c|25|00)/i.test(pathname) || pathname.includes('\\')) return true
  return pathname.split('/').some((segment) => /^\.{1,2}(?:;|%3b)/i.test(segment))
}

/**
 * Smije li Katedra automatski dohvatiti `rawUrl` danim načinom. Redoslijed je bitan: zastavica, oblik
 * URL-a, zabrana (ima prednost pred svakim dopuštenjem), dopuštenje, izbor izvora, potpunost retka,
 * automatski pristup, putanja, način. Sve što nije izričito dopušteno je odbijeno.
 *
 * Preusmjeravanja (WP-C1, WP-C2): odluka vrijedi za jedan URL. Konektor dohvaća s `redirect: 'manual'`
 * i provjerava svaki skok, i nakon preusmjeravanja; `sourceAccessGuard` je gotova provjera za `guard`
 * klijenta iz lib/server/sources/http.ts. Licenca stavke dolazi iz retka zadnjeg skoka.
 */
export function evaluateSourceAccess(rawUrl: string, options: EvaluateOptions): SourceAccessDecision {
  if (!empiricalModuleEnabled(options.env)) return refuse('module_disabled', 'Empirijski modul je isključen (KATEDRA_EMPIRICAL_MODULE).')
  const register = options.register ?? SOURCE_REGISTER
  const day = options.asOf ?? today()

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return refuse('invalid_url', 'URL se ne može parsirati.')
  }
  if (url.protocol !== 'https:') return refuse('invalid_url', 'Dopušten je samo https.')
  if (url.username || url.password) return refuse('invalid_url', 'URL s korisničkim podacima nije dopušten.')
  if (url.port) return refuse('invalid_url', 'Nestandardni port nije dopušten.')
  const host = normalHost(url.hostname)
  if (!host || /^[\d.]+$/.test(host) || host.startsWith('[')) return refuse('invalid_url', 'IP adresa umjesto domene nije dopuštena.')

  for (const deny of register.deny) {
    if (deny.domains.some((domain) => hostMatchesWithSubdomains(host, normalHost(domain)))) {
      return refuse('forbidden', deny.reason, { denyId: deny.id, denyCategory: deny.category })
    }
  }

  const candidates = register.rows.filter((row) => hostInPolicy(row, host))
  if (!candidates.length) return refuse('not_in_policy', 'Izvor nije u registru politika izvora.')
  if (pathIsAmbiguous(url.pathname)) return refuse('path_not_allowed', 'Putanja ima kodirane ili dvosmislene segmente.', { sourcePolicyId: candidates[0].id })

  // Izbor izvora PRIJE provjere uvjeta. Više izvora može dijeliti domenu (DIP datoteke na sabor.hr): URL
  // pripada izvoru s najduljim prefiksom koji je ikad naveo za taj host (i u starijim, budućim ili
  // nepotpunim redcima; redak bez putanje polaže pravo na cijeli host). Tek tada vrijede uvjeti tog
  // izvora: kad se specifičniji izvor postroži (student, nepotpun redak), URL se ne vraća pod šire
  // dopuštenje drugog izvora s tuđom licencom. Neriješen izbor (dva izvora, isti prefiks) je odbijanje.
  let longest = -1
  let claimants = new Set<SourcePolicyId>()
  for (const candidate of candidates) {
    const prefixes = candidate.access.pathPrefixes.length ? candidate.access.pathPrefixes : ['/']
    for (const prefix of prefixes) {
      if (!url.pathname.startsWith(prefix)) continue
      if (prefix.length > longest) { longest = prefix.length; claimants = new Set([candidate.id]) }
      else if (prefix.length === longest) claimants.add(candidate.id)
    }
  }
  if (!claimants.size) return refuse('path_not_allowed', 'Putanja nije među dopuštenima za izvor.', { sourcePolicyId: candidates[0].id })
  if (claimants.size > 1) return refuse('path_not_allowed', 'Više izvora jednako polaže pravo na putanju; izbor nije jednoznačan.', { sourcePolicyId: [...claimants][0] })
  const id = [...claimants][0]

  const row = effectivePolicy(id, { register, asOf: day })
  if (!row) return refuse('unverified_row', 'Redak izvora nema provjerene uvjete (verifiedAt, adresa uvjeta, licenca).', { sourcePolicyId: id })
  if (!hostInPolicy(row, host)) return refuse('path_not_allowed', 'Važeći redak izvora više ne pokriva ovaj host.', { sourcePolicyId: id })
  if (!row.access.automated) return refuse('student_only', 'Izvor donosi student; Katedra ga ne dohvaća automatski.', { sourcePolicyId: id })
  if (!row.access.pathPrefixes.some((prefix) => url.pathname.startsWith(prefix))) return refuse('path_not_allowed', 'Putanja nije među dopuštenima za izvor.', { sourcePolicyId: id })
  if (!row.access.modes.includes(options.mode)) return refuse('mode_not_allowed', `Način "${options.mode}" nije dopušten za izvor.`, { sourcePolicyId: id })
  return { allowed: true, sourcePolicyId: id, policy: row, minIntervalMs: row.access.minIntervalMs, requiresRobotsCheck: true }
}

/** Odbijanje registra kao greška, za `guard` HTTP klijenta. */
export class SourceAccessRefusedError extends Error {
  readonly decision: Extract<SourceAccessDecision, { allowed: false }>
  constructor(decision: Extract<SourceAccessDecision, { allowed: false }>) {
    super(`Registar politika izvora: ${decision.reason}`)
    this.name = 'SourceAccessRefusedError'
    this.decision = decision
  }
}

/**
 * Provjera za `guard` iz lib/server/sources/http.ts: klijent je zove prije svakog skoka, i nakon
 * preusmjeravanja, pa preusmjeravanje na http, drugi host ili putanju izvan prefiksa ruši dohvat.
 */
export function sourceAccessGuard(options: EvaluateOptions): (url: URL) => void {
  return (url: URL) => {
    const decision = evaluateSourceAccess(url.toString(), options)
    if (decision.allowed !== true) throw new SourceAccessRefusedError(decision as Extract<SourceAccessDecision, { allowed: false }>)
  }
}

/** Je li vrsta sadržaja odgovora dopuštena za redak (parametri poput charset se zanemaruju). */
export function contentTypeAllowed(row: SourcePolicyRow, contentType: string): boolean {
  const base = contentType.split(';')[0].trim().toLowerCase()
  return row.access.contentTypes.includes(base)
}

/**
 * Strukturne invarijante registra. Prazan popis znači valjan registar; test zahtijeva prazan popis
 * za SOURCE_REGISTER, a mutacije registra moraju dati barem jednu grešku.
 */
export function validateRegister(register: SourceRegister): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  for (const row of register.rows) {
    const key = `${row.id}@${row.verifiedAt}`
    if (seen.has(key)) errors.push(`${key}: dvostruki redak za isti dan; promjena uvjeta je novi redak s novim datumom`)
    seen.add(key)
    if (!rowIsVerified(row)) errors.push(`${key}: redak nema provjerene uvjete`)
    if ((row.tdm as { reserved: boolean }).reserved !== false) errors.push(`${key}: redak dopuštenja ne smije imati pridržaj rudarenja`)
    if (row.access.automated) {
      if (!row.access.domains.length) errors.push(`${key}: automatski pristup bez domene`)
      if (!row.access.pathPrefixes.length) errors.push(`${key}: automatski pristup bez putanje`)
      if (!row.access.modes.length) errors.push(`${key}: automatski pristup bez načina`)
      if (!row.access.contentTypes.length) errors.push(`${key}: automatski pristup bez vrste sadržaja`)
      if (!(row.access.minIntervalMs >= SECOND)) errors.push(`${key}: najmanji razmak zahtjeva ispod 1 s`)
    }
    for (const prefix of row.access.pathPrefixes) {
      if (!prefix.startsWith('/')) errors.push(`${key}: prefiks putanje "${prefix}" mora počinjati s "/"`)
    }
    for (const domain of row.access.domains) {
      if (domain !== normalHost(domain) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) errors.push(`${key}: domena "${domain}" nije u kanonskom obliku`)
      for (const deny of register.deny) {
        if (deny.domains.some((d) => hostMatchesWithSubdomains(domain, d) || hostMatchesWithSubdomains(d, domain))) {
          errors.push(`${key}: domena "${domain}" preklapa se sa zabranom "${deny.id}"`)
        }
      }
    }
  }
  const denyIds = new Set<string>()
  for (const deny of register.deny) {
    if (denyIds.has(deny.id)) errors.push(`zabrana ${deny.id}: dvostruki id`)
    denyIds.add(deny.id)
    if (!deny.domains.length) errors.push(`zabrana ${deny.id}: bez domene`)
    if (!deny.reason.trim()) errors.push(`zabrana ${deny.id}: bez razloga`)
  }
  return errors
}
