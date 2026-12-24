// Središnji prekidač "rad bez priloženih podataka" (hasData=false). Sve upute koje bi bez podataka tražile brojku,
// nalaz, vlastiti izračun ili odgovor nad prikupljenom građom zamjenjuju se ovdje jednom inačicom za nacrt
// istraživanja; plan, brief, upute poglavlja, sažetak i sloj fakulteta čitaju samo ovaj modul.
// Server-only: vidi bundle-guard.test.ts.
import type { SectionRole } from '../../academic/section-roles'
import { stripInternalRefs } from './internal-refs'

/** Jedina dopuštena oznaka za vrijednost koju student tek prikuplja (uz četiri fiksne oznake izvora). */
export const DATA_MARKER = '[PODATAK: opis]'
export const DATA_MARKER_PREFIX = '[PODATAK:'
const MARKER_EXAMPLE: Record<ResearchDesign, string> = {
  ispitanici: '[PODATAK: broj vraćenih upitnika]', korpus: '[PODATAK: broj kodiranih jedinica]',
  tehnicki: '[PODATAK: izmjerena brzina vibracija]', pokus: '[PODATAK: broj ponavljanja]',
}
export const dataMarkerRule = (design: ResearchDesign = 'ispitanici'): string => `Vrijednost koju student tek prikuplja (broj, postotak, nalaz) piše se samo kao ${DATA_MARKER}, npr. ${MARKER_EXAMPLE[design]}; vrijednost se nikad ne izmišlja.`
export const DATA_MARKER_RULE = dataMarkerRule('ispitanici')

/** Preporuke bez podataka su uvjetne po ishodu; ne tvrde se kao neovisne o nalazu (prije su plan i protokol traženi proturječne izjave). */
export const CONDITIONAL_IMPLICATIONS = 'Preporuke i implikacije bez podataka pišu se kao uvjetne ("ako ishod bude X, preporuka je Y", "bude li ishod X, preporuka je Y"; "ako" ne smije biti stalan početak rečenice), svaka vezana uz ishod koji je uvjetuje; ne tvrdi da vrijede neovisno o nalazu ni da ih nalaz već potvrđuje.'

/**
 * Vrsta građe istraživanja: ispitanici (anketa, intervju, eksperiment) ili korpus (analiza sadržaja, tisak, objave, tekstovi).
 * Protokol metodologije prije je bio samo anketni ("broj vraćenih", "suglasnost, anonimizacija") i za korpusnu analizu.
 */
export type ResearchDesign = 'ispitanici' | 'korpus' | 'tehnicki' | 'pokus'

const SAMPLE_PLACEHOLDERS: Record<ResearchDesign, string> = {
  tehnicki: '[PODATAK: izmjerene vrijednosti]',
  pokus: '[PODATAK: broj uzoraka], [PODATAK: broj ponavljanja], [PODATAK: broj upotrebljivih mjerenja]',
  ispitanici: '[PODATAK: broj prikupljenih], [PODATAK: broj vraćenih], [PODATAK: broj upotrebljivih]',
  korpus: '[PODATAK: broj jedinica u korpusu], [PODATAK: broj kodiranih jedinica], [PODATAK: broj jedinica nakon isključenja]',
}

/**
 * Opseg nacrta analize prati građu, ne planirani broj riječi (test engina 2026-12-20: analiza i rezultati 2650 i 800
 * riječi uz građu za oko 472 i 33): riječi nosi opis postupka, a donja granica opsega za te dijelove ne vrijedi
 * (subchapterInstruction), pa uputa ne traži punjenje.
 */
export const NO_DATA_SCOPE_RULE = 'Opseg nacrta analize nosi opis postupka korak po korak (odabir građe, kriteriji i kategorije, prikaz, provjera valjanosti), ne tvrdnje koje građa ne nosi; kad je postupak opisan, dio smije biti kraći od planiranog.'

/**
 * Tehnički rad bez mjerenja studenta nije prazan plan (test engina 2026-12-22, strojarstvo): nosi ga računski primjer ili analiza
 * javnog skupa podataka. Pretpostavljena vrijednost je ulaz primjera i tako je označena; nikad se ne prikazuje kao mjerenje.
 */
export const TECHNICAL_NO_DATA_RULE = 'Bez mjerenja studenta praktični dio je računski primjer ili analiza javnog skupa podataka s navedenim izvorom, ne plan budućeg mjerenja. U računskom primjeru svaki ulazni podatak stoji u tablici s jedinicom i podrijetlom: citirani izvor ili norma iz građe, ili izričito "pretpostavljeno za primjer"; svaka formula je ispisana, a međurezultati navedeni tako da ih student može ponoviti. Rezultat se zove rezultat proračuna. Mjerenje, ispitivanje i uređaj koje student nije imao ne opisuju se kao provedeni i njihove se vrijednosti ne izmišljaju.'

/** Protokoli dijelova tehničkog rada bez mjerenja studenta. */
const TECHNICAL_NO_DATA_PROTOCOL: Partial<Record<SectionRole, string>> = {
  razrada: `Praktični dio: zadatak i zahtjevi, shema postava ili rješenja, odabir opreme ili postupka i zašto ne drugi, norme, pa proračun korak po korak. ${TECHNICAL_NO_DATA_RULE}`,
  analiza: 'Analiza rezultata proračuna ili javnog skupa podataka: tablica rezultata s jedinicama, usporedba s graničnim vrijednostima iz norme ili izvora, osjetljivost na pretpostavljene ulaze i pogreška postupka. Što bi pokazalo mjerenje na stvarnom objektu navodi se kao ograničenje, bez izmišljenih vrijednosti.',
  rezultati: 'Rezultati proračuna ili obrade javnog skupa podataka, tablicom i dijagramom, s jedinicama i oznakom izvora ulaznih podataka; bez tumačenja i bez izmišljenih mjerenja.',
  rasprava: 'Što rezultati proračuna znače za zadatak, slažu li se s vrijednostima iz izvora i koliko ovise o pretpostavkama; jedno najjače ograničenje i mjerenje koje bi ga riješilo.',
  zakljucak: 'Odgovor na pitanje iz uvoda istim riječima, onoliko koliko ga nose literatura i proračun; zatim ograničenja (pretpostavljeni ulazi, bez vlastitog mjerenja) i preporuka za provjeru mjerenjem. Bez novih tvrdnji i izvora.',
}

/** Protokoli dijelova bez podataka: nacrt istraživanja, bez brojke, nalaza i vlastitog izračuna. */
export const NO_DATA_PROTOCOL: Partial<Record<SectionRole, string>> = {
  rezultati: `Rezultata još nema: dio je kratak nacrt analize, ne izvještaj. Navedi redom istraživačkih pitanja što će se iznijeti, kojim prikazom (tablica ili grafikon je prazan predložak) i kojim postupkom. Svaka vrijednost koju student tek dobiva je ${DATA_MARKER}. Bez ijednog nalaza, brojke i tumačenja, a značenje mogućih ishoda za tezu ne pišeš ovdje: ono pripada raspravi.`,
  analiza: `Analiza bez vlastitih podataka: što se analizira, iz koje građe (literatura, propisi, dokumenti ili planirana građa) i kojim postupkom, kroz pojmove teorijskog okvira. Što bi koji ishod značio za tezu pišeš samo ako naslov poglavlja obuhvaća raspravu; inače to nosi Rasprava ili Zaključak. Vrijednost koju student tek dobiva je ${DATA_MARKER}; bez vlastite brojke, nalaza ili izračuna.`,
  rasprava: `Rasprava bez vlastitih nalaza: samo očekivane implikacije, bez ponavljanja nacrta analize iz rezultata (što se mjeri, kojim prikazom i postupkom). Za svako očekivanje rada smještanje u literaturu (slaže se, ne slaže se, nadopunjuje), mehanizam i implikacija s ogradom; jedno najjače kontratumačenje i što bi ga odlučilo. Što bi trebalo doći iz podataka je ${DATA_MARKER}, bez brojke. Rasprava ne zaključuje. ${CONDITIONAL_IMPLICATIONS}`,
  zakljucak: `Pitanje iz uvoda istim riječima i odgovor samo u onoj mjeri u kojoj ga nose literatura i građa koje rad stvarno ima; što ovisi o podacima kojih još nema je ${DATA_MARKER} uz navod što bi o tome odlučilo. Zatim doprinos, ograničenja i što dalje; bez novih tvrdnji i izvora, bez brojke ili nalaza kojih nema. ${CONDITIONAL_IMPLICATIONS}`,
}

/** Uloge čiji protokol bez podataka zamjenjuje NO_DATA_PROTOCOL bez obzira na struku i sloj fakulteta. */
export const NO_DATA_ROLES: ReadonlySet<SectionRole> = new Set(Object.keys(NO_DATA_PROTOCOL) as SectionRole[])

/**
 * Teorijski (pravni, dogmatski, pregledni) rad bez podataka nije nacrt istraživanja: analiza propisa, odluka i literature
 * je sam rad. Test engina 2026-12-20 (pravo): "Analiza sudske prakse" dobila je uputu za nacrt analize s [PODATAK: ...].
 */
const THEORETICAL_PROTOCOL: Partial<Record<SectionRole, string>> = {
  analiza: `Analiza građe koju rad stvarno ima (propisi, odluke, dokumenti, literatura) postupkom iz odjeljka o pristupu: što građa kaže, kako se tumači i što iz toga slijedi za tezu. Odluka, propis ili djelo kojih u građi nema nosi [TREBA IZVOR], bez prepričavanja sadržaja. Bez vlastitih brojki.`,
  rasprava: `Rasprava suprotstavlja stajališta iz građe: gdje se slažu, gdje razilaze i zašto; jedno najjače kontratumačenje i što ga odlučuje. Rasprava ne zaključuje i ne donosi nove izvore.`,
  zakljucak: `Pitanje iz uvoda istim riječima i odgovor koji nose propisi, praksa i literatura koje rad ima; što građa ne pokriva je ograničenje, ne nalaz. Zatim doprinos i što dalje; bez novih tvrdnji i izvora.`,
}
/** Naslovi i opis tehničkog rada (Rješenje, Implementacija) govore o nečemu što student u preglednom radu nije izradio. */
const TECHNICAL_REVIEW_PROTOCOL = 'Usporedba postojećih rješenja iz izvora: zahtjevi, način rada, prednosti i ograničenja po istim kriterijima, uz izvor svake vrijednosti. Rad nema vlastito rješenje, implementaciju ni ispitivanje, pa ih ne opisuj ni kao provedene ni kao planirane.'

/** Istraživanje koje se tek planira: metoda se ne smije čitati kao izvještaj o provedenom. */
export const NOT_CONDUCTED_LINE = 'ISTRAŽIVANJE JOŠ NIJE PROVEDENO: metoda, uzorak i postupak opisuju se kao plan ("istraživanje će se provesti", "planirani uzorak"), nikad kao provedeni. Ne piši da su ispitanici sudjelovali, da su podaci prikupljeni ili obrađeni ni da su rezultati nešto pokazali.'
/** Teorijski ili pregledni rad: tuđa istraživanja se prepričavaju uz izvor, vlastitog nema. */
export const NO_OWN_RESEARCH_LINE = 'RAD NEMA VLASTITO ISTRAŽIVANJE: ne piši da je u ovom radu provedena anketa, mjerenje, ispitivanje ili implementacija, ne navodi vlastiti uzorak ni vlastite rezultate i ne najavljuj ih. Uzorak i rezultati tuđeg istraživanja stoje samo uz citat tog izvora.'
const theoreticalProtocol = (role: SectionRole): string | undefined => THEORETICAL_PROTOCOL[role === 'rezultati' ? 'analiza' : role]

export function protocolForData(role: SectionRole, protocol: string, hasData: boolean, theoretical = false, design: ResearchDesign = 'ispitanici', technicalField = design === 'tehnicki'): string {
  if (!hasData && theoretical) return (role === 'razrada' && technicalField ? TECHNICAL_REVIEW_PROTOCOL : theoreticalProtocol(role)) ?? protocol
  if (!hasData && design === 'tehnicki') return TECHNICAL_NO_DATA_PROTOCOL[role] ?? protocol
  return !hasData && NO_DATA_PROTOCOL[role] ? NO_DATA_PROTOCOL[role] as string : protocol
}

const METHOD_LIST = 'pitanje i očekivanja, dizajn i zašto ne drugi, uzorak ili građa, instrument, operacionalizacija, postupak, etika, ograničenja'

const METHOD_LIST_BY_DESIGN: Record<ResearchDesign, string> = {
  tehnicki: 'zadatak i zahtjevi, postav i izbor postupka, objekt i uvjeti, oprema i programi, proračun i veličine, tijek rada, norme i sigurnost, točnost i ograničenja',
  pokus: 'pitanje i očekivanja, dizajn pokusa ili uzorkovanja, materijal i lokacija, uređaji i reagensi, mjerene veličine, postupak, obrada podataka i dozvole, ograničenja',
  ispitanici: METHOD_LIST,
  korpus: 'pitanje i očekivanja, dizajn i zašto ne drugi, korpus i jedinica analize, instrument (kodna knjiga ili kategorije), operacionalizacija, postupak (prikupljanje i kodiranje), etika (autorsko pravo i osobni podaci u građi), ograničenja',
}

/** Protokol metodologije: odjeljci se pokrivaju svi, a broj potpoglavlja prati opseg (spajanje je izričito dopušteno). */
export function methodologyProtocol(hasData: boolean, design: ResearchDesign = 'ispitanici'): string {
  if (design === 'tehnicki' || design === 'pokus') {
    const missing = hasData ? '' : design === 'tehnicki' ? ` ${TECHNICAL_NO_DATA_RULE}` : ` Broj uzoraka i ponavljanja koje student tek treba dobiti ostaju mjesta ${SAMPLE_PLACEHOLDERS.pokus}.`
    return `Odjeljci metode: ${METHOD_LIST_BY_DESIGN[design]}. Svi se pokrivaju sadržajno, a srodni se spajaju kad je opseg kratak. Izbor postupka se obrazlaže jednom rečenicom zašto ne drugi. Ispitanici, upitnik i suglasnost ne pripadaju ovdje.${missing}`
  }
  const unit = design === 'korpus' ? 'korpus i jedinica analize' : 'uzorak ili građa'
  const sample = hasData
    ? `${unit} s tri broja (${design === 'korpus' ? 'prikupljeno, kodirano, upotrebljivo' : 'prikupljeno, vraćeno, upotrebljivo'})`
    : `${unit} (${design === 'korpus' ? 'izvori, razdoblje, kriterij odabira i planirana veličina' : 'kriterij odabira i planirana veličina'}; stvarni brojevi ostaju mjesta ${SAMPLE_PLACEHOLDERS[design]})`
  const list = design === 'korpus'
    ? `pitanje i očekivanja, dizajn i zašto ne drugi, ${sample}, instrument (kodna knjiga ili kategorije), operacionalizacija, postupak (prikupljanje i kodiranje), etika (autorsko pravo i osobni podaci u građi), ograničenja`
    : `pitanje i očekivanja, dizajn i zašto ne drugi, ${sample}, instrument (vlastiti ide u prilog; tuđi se navodi izvorom i ne prilaže bez pisanog dopuštenja autora), operacionalizacija, postupak, etika, ograničenja`
  return `Odjeljci metodologije: ${list}. Svi se pokrivaju sadržajno, ali broj potpoglavlja prati opseg i plan: kratak opseg spaja srodne odjeljke u potpoglavlja (npr. instrument s operacionalizacijom, postupak s etikom), a svaki odjeljak ostaje jasno imenovan unutar potpoglavlja. Dizajn se obrazlaže, ne opisuje: jednom rečenicom zašto ne drugi dizajn (to je jedna od dopuštenih ograda, ne niz odricanja).`
}

export { METHOD_LIST, METHOD_LIST_BY_DESIGN }

/** Redak plana i sažetka o uzorku ili korpusu: tri mjesta za dopunu umjesto tri broja. */
export const noDataSampleLine = (design: ResearchDesign = 'ispitanici'): string =>
  design === 'tehnicki' ? `Student nije priložio mjerenja. ${TECHNICAL_NO_DATA_RULE}`
  : `Student nije priložio podatke: ${design === 'korpus' ? 'korpus' : 'uzorak'} nosi tri mjesta za dopunu nakon prikupljanja (${SAMPLE_PLACEHOLDERS[design]}), ne vrijednosti; plan opisuje istraživanje i postupak, bez rezultata i brojki.`
export const NO_DATA_SAMPLE_LINE = noDataSampleLine('ispitanici')

/** Redak plana: što bez podataka znače dijelovi koji bi inače nosili nalaze. */
export const noDataPlanLine = (design: ResearchDesign = 'ispitanici'): string => design === 'tehnicki' ? `TEHNIČKI RAD BEZ MJERENJA STUDENTA: ${TECHNICAL_NO_DATA_RULE} Teorija nosi samo ono što proračun ili analiza koristi, a praktični dio i analiza rezultata zadržavaju opseg iz specifikacije.` : `NACRT BEZ PODATAKA: opisi dijelova Analiza, Rezultati, Rasprava i Zaključak ne traže brojku, nalaz ni izračun, a Zaključak ne daje ishod teze nad građom kojom rad ne raspolaže. ${NO_DATA_SCOPE_RULE} Uvjetne implikacije i preporuke planiraj na jednom mjestu: u Raspravi, a kad je nema, u Zaključku; Analiza i Rezultati tada nemaju potpoglavlje o implikacijama. Zadaci se ne preklapaju: Analiza i Rezultati su nacrt analize (što se analizira ili iznosi, kojom građom, prikazom i postupkom, bez tumačenja ishoda); Rasprava je očekivane implikacije (što bi koji ishod značio za tezu, uvjetno); isti sadržaj ne stoji u dva dijela, a potpoglavlja Rezultata i Rasprave imaju različite naslove i opise. ${CONDITIONAL_IMPLICATIONS} ${dataMarkerRule(design)}`
export const NO_DATA_PLAN_LINE = noDataPlanLine('ispitanici')

/** Redak plana za teorijski rad bez podataka: bez obrazaca empirijskog nacrta (upitnici, [PODATAK: ...], uvjetni ishodi). */
export const THEORETICAL_PLAN_LINE = 'TEORIJSKI RAD: analiza je čitanje i tumačenje propisa, odluka, dokumenata i literature koje rad stvarno ima, a ne nacrt istraživanja; ne planiraj uzorak, upitnik, mjerenje ni uvjetne ishode. Građa koju tek treba pribaviti stoji u "additionalSources", a dio koji ovisi samo o njoj nosi [TREBA IZVOR] i manji opseg. Isti sadržaj ne stoji u dva dijela.'

/** Sadržaj dijela plana kad plan ne navodi opis (zamjena za ROLE_CONTENT uloga s nalazima). */
const NO_DATA_ROLE_CONTENT: Partial<Record<SectionRole, string>> = {
  rezultati: 'Nacrt analize: što će se iznijeti, kojim prikazom i postupkom, bez nalaza, brojki i tumačenja ishoda.',
  analiza: 'Analiza građe vezana uz teorijske pojmove i postupak, bez vlastitih nalaza i izračuna.',
  rasprava: 'Očekivane implikacije: smještanje očekivanja u literaturu, mehanizam i najjače kontratumačenje, bez nalaza i bez ponavljanja nacrta analize.',
  zakljucak: 'Pitanje iz uvoda istim riječima, što rad omogućuje utvrditi, doprinos, ograničenja i smjerovi; bez ishoda koji traži podatke kojih nema.',
}

const TECHNICAL_ROLE_CONTENT: Partial<Record<SectionRole, string>> = {
  rezultati: 'Rezultati proračuna ili obrade javnog skupa podataka, s jedinicama i izvorom ulaznih podataka.',
  analiza: 'Analiza rezultata proračuna ili javnog skupa podataka: usporedba s graničnim vrijednostima i osjetljivost na ulaze.',
  rasprava: 'Značenje rezultata proračuna za zadatak, usporedba s vrijednostima iz izvora i ograničenja.',
  zakljucak: 'Odgovor na pitanje iz uvoda u granicama literature i proračuna, ograničenja i preporuka za provjeru mjerenjem.',
}

export function roleContentForData(role: SectionRole, content: string, hasData: boolean, design: ResearchDesign = 'ispitanici', theoretical = false): string {
  if (!hasData && theoretical && role === 'rasprava') return 'Stajališta i nalazi iz građe suprotstavljeni po pitanju: gdje se slažu, gdje razilaze i zašto, uz najjače kontratumačenje.'
  if (!hasData && design === 'tehnicki') return TECHNICAL_ROLE_CONTENT[role] ?? content
  return !hasData && NO_DATA_ROLE_CONTENT[role] ? NO_DATA_ROLE_CONTENT[role] as string : content
}

/**
 * Omjer razine (npr. 35:65 teorija naspram analize) opisuje empirijski rad s vlastitom analizom podataka. Teorijski
 * (dogmatski, pravni, pregledni) rad nema ni metodologiju ni vlastitu analizu: analiza propisa, prakse i literature je
 * sam rad, pa se omjer ne propisuje, a raspodjelu riječi određuje specifikacija (test engina: pravni rad s "35:65").
 */
export const THEORETICAL_RATIO_LINE = 'OMJER TEORIJA NASPRAM ANALIZE: ne propisuje se za teorijski (dogmatski) rad; analiza propisa, prakse i literature je sam rad, a raspodjelu riječi određuje specifikacija rada.'

/** Retci razine: doprinos s vlastitim izračunom iz registra bez podataka postaje prikaz građe i postupka. */
export function levelLinesForData(lines: readonly string[], hasData: boolean, research: 'empirijski' | 'teorijski' | null = null, design: ResearchDesign = 'ispitanici'): string[] {
  const cleaned = lines.map(stripInternalRefs)
  const ratioFixed = research === 'teorijski'
    ? cleaned.map((line) => line.replace(/^OMJER TEORIJA NASPRAM ANALIZE: \d+:\d+\./, THEORETICAL_RATIO_LINE))
    : cleaned
  if (hasData) return ratioFixed
  // Tehnički rad ima vlastiti proračun i bez mjerenja: omjer razine vrijedi, a redak PODACI ne smije zabraniti izračun.
  if (design === 'tehnicki' && research !== 'teorijski') return ratioFixed.map((line) => line.startsWith('PODACI:') ? `PODACI: student nije priložio mjerenja. ${TECHNICAL_NO_DATA_RULE}` : line.replace(' (vlastiti prikaz ili izračun samo nad priloženim podacima, vidi PODACI)', ' (vidi PODACI)'))
  return ratioFixed.map((line) => line
    .replace(/^(OMJER TEORIJA NASPRAM ANALIZE: \d+:\d+)\./, '$1 vrijedi uz priložene podatke; bez njih težište je na teoriji, pregledu istraživanja i nacrtu istraživanja, a raspodjela riječi slijedi specifikaciju rada.')
    .replace(/;\s*barem jedan vlastiti prikaz s izvorom "autorov izračun prema…"/, '; vlastiti prikaz građe ili postupka bez vlastitih brojki')
    .replace(/vlastita analiza slučaja ili podataka/, 'vlastita analiza slučaja ili građe'))
}

/** Dio uputa sažetka: što navesti. Bez podataka nema "zaključka iz nalaza". */
export function summaryContentLine(hasData: boolean, computed = false, options: { /** Pregledni ili teorijski rad: ništa nije planirao ni prikupljao. */ review?: boolean; /** Psihologija: cilj, problemi i hipoteze umjesto teze. */ hypotheses?: boolean } = {}): string {
  if (options.hypotheses && hasData) return 'Navedi cilj istraživanja, sudionike i mjere, glavne nalaze redom problema i jesu li hipoteze potvrđene, zatim zaključak, istim riječima kao u tekstu. Riječ "teza" ne stoji u sažetku.'
  if (options.review && !hasData) return 'Navedi istraživačko pitanje, glavnu tezu, da je rad pregled literature i na kojoj se građi temelji te do kojeg zaključka dolazi, istim riječima kao u tekstu. Rad je dovršen pregled: ne zovi ga nacrtom ni planom i ne najavljuj što će se tek utvrditi.'
  return hasData || computed
    ? 'Navedi istraživačko pitanje, glavnu tezu, što je rad napravio i do kojeg zaključka dolazi, istim riječima kao u tekstu.'
    : 'Navedi istraživačko pitanje, glavnu tezu, što je rad napravio ili planira napraviti i što poglavlja ispod zaključuju; sažetak ne nosi oznake ni mjesta za podatke. Ako zaključak traži podatke kojih rad nema, jedna rečenica kaže da je istraživanje nacrt i što se njime tek planira utvrditi, bez nalaza i brojki. Pitanje i tezu piši istim riječima kao u tekstu.'
}

/** Uloge poglavlja koje bez podataka postaju nacrt; isti uvjet kao u planu, ali u uputi poglavlja. */
export const NO_DATA_CHAPTER_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['analiza', 'rezultati', 'rasprava', 'zakljucak'])

export const NO_DATA_CHAPTER_LINE = `NACRT BEZ PODATAKA: rad nema priloženih podataka, pa ovo poglavlje opisuje što se analizira, kojom građom i postupkom; bez brojke, nalaza i izračuna kojih nema. ${NO_DATA_SCOPE_RULE} ${DATA_MARKER_RULE}`
/** Dio koji nosi značenje ishoda (Rasprava, Zaključak, "Analiza i rasprava"): implikacije su uvjetne. */
export const NO_DATA_IMPLICATION_LINE = `NACRT BEZ PODATAKA: rad nema priloženih podataka, pa ovo poglavlje govori što bi koji ishod značio za tezu, bez brojke, nalaza i izračuna kojih nema. ${CONDITIONAL_IMPLICATIONS} ${DATA_MARKER_RULE}`

/** Zaključak kad implikacije nosi drugi dio plana (Rasprava, potpoglavlje o implikacijama): odgovara na pitanje, ne ponavlja raspravu. */
export const NO_DATA_CONCLUSION_LINE = `NACRT BEZ PODATAKA: rad nema priloženih podataka. Zaključak odgovara na istraživačko pitanje onoliko koliko nose literatura i građa rada i kaže što će odgovoriti tek podaci; što bi koji ishod značio za tezu nosi drugi dio rada, pa to ovdje ne razrađuj. ${DATA_MARKER_RULE}`

/** Dijelovi čiji opseg nosi opis postupka: donja granica potpoglavlja za njih ne vrijedi. */
export const NO_DATA_DRAFT_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['analiza', 'rezultati'])

const TECHNICAL_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['razrada', 'metodologija', 'analiza', 'rezultati', 'rasprava', 'zakljucak'])

/** Uvjet poglavlja bez podataka po ulozi; null kad ga dio ne treba (teorija, uvod) ili je rad teorijski. */
export function noDataChapterLines(role: SectionRole, title: string, theoretical = false, implicationsElsewhere = false, design: ResearchDesign = 'ispitanici'): string[] {
  if (!theoretical && design === 'tehnicki') return TECHNICAL_ROLES.has(role) ? [`TEHNIČKI RAD BEZ MJERENJA STUDENTA: ${TECHNICAL_NO_DATA_RULE}`] : []
  if (theoretical || !NO_DATA_CHAPTER_ROLES.has(role)) return []
  if (role === 'zakljucak' && implicationsElsewhere) return [NO_DATA_CONCLUSION_LINE]
  if (!NO_DATA_DRAFT_ROLES.has(role)) return [NO_DATA_IMPLICATION_LINE]
  return /rasprav/i.test(title) ? [NO_DATA_CHAPTER_LINE, CONDITIONAL_IMPLICATIONS] : [NO_DATA_CHAPTER_LINE]
}
