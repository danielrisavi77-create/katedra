// Središnji prekidač "rad bez priloženih podataka" (hasData=false). Sve upute koje bi bez podataka tražile brojku,
// nalaz, vlastiti izračun ili odgovor nad prikupljenom građom zamjenjuju se ovdje jednom inačicom za nacrt
// istraživanja; plan, brief, upute poglavlja, sažetak i sloj fakulteta čitaju samo ovaj modul.
// Server-only: vidi bundle-guard.test.ts.
import type { SectionRole } from '../../academic/section-roles'
import { stripInternalRefs } from './internal-refs'

/** Jedina dopuštena oznaka za vrijednost koju student tek prikuplja (uz četiri fiksne oznake izvora). */
export const DATA_MARKER = '[PODATAK: opis]'
export const DATA_MARKER_PREFIX = '[PODATAK:'
export const dataMarkerRule = (design: ResearchDesign = 'ispitanici'): string => `Vrijednost koju student tek prikuplja (broj, postotak, nalaz) piše se samo kao ${DATA_MARKER}, npr. ${design === 'korpus' ? '[PODATAK: broj kodiranih jedinica]' : '[PODATAK: broj vraćenih upitnika]'}; vrijednost se nikad ne izmišlja.`
export const DATA_MARKER_RULE = dataMarkerRule('ispitanici')

/** Preporuke bez podataka su uvjetne po ishodu; ne tvrde se kao neovisne o nalazu (prije su plan i protokol traženi proturječne izjave). */
export const CONDITIONAL_IMPLICATIONS = 'Preporuke i implikacije bez podataka pišu se kao uvjetne ("ako ishod bude X, preporuka je Y", "bude li ishod X, preporuka je Y"; "ako" ne smije biti stalan početak rečenice), svaka vezana uz ishod koji je uvjetuje; ne tvrdi da vrijede neovisno o nalazu ni da ih nalaz već potvrđuje.'

/**
 * Vrsta građe istraživanja: ispitanici (anketa, intervju, eksperiment) ili korpus (analiza sadržaja, tisak, objave, tekstovi).
 * Protokol metodologije prije je bio samo anketni ("broj vraćenih", "suglasnost, anonimizacija") i za korpusnu analizu.
 */
export type ResearchDesign = 'ispitanici' | 'korpus'

const SAMPLE_PLACEHOLDERS: Record<ResearchDesign, string> = {
  ispitanici: '[PODATAK: broj prikupljenih], [PODATAK: broj vraćenih], [PODATAK: broj upotrebljivih]',
  korpus: '[PODATAK: broj jedinica u korpusu], [PODATAK: broj kodiranih jedinica], [PODATAK: broj jedinica nakon isključenja]',
}

/**
 * Opseg nacrta analize prati građu, ne planirani broj riječi (test engina 2026-12-20: analiza i rezultati 2650 i 800
 * riječi uz građu za oko 472 i 33): riječi nosi opis postupka, a donja granica opsega za te dijelove ne vrijedi
 * (subchapterInstruction), pa uputa ne traži punjenje.
 */
export const NO_DATA_SCOPE_RULE = 'Opseg nacrta analize nosi opis postupka korak po korak (odabir građe, kriteriji i kategorije, prikaz, provjera valjanosti), ne tvrdnje koje građa ne nosi; kad je postupak opisan, dio smije biti kraći od planiranog.'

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
const theoreticalProtocol = (role: SectionRole): string | undefined => THEORETICAL_PROTOCOL[role === 'rezultati' ? 'analiza' : role]

export function protocolForData(role: SectionRole, protocol: string, hasData: boolean, theoretical = false): string {
  if (!hasData && theoretical) return theoreticalProtocol(role) ?? protocol
  return !hasData && NO_DATA_PROTOCOL[role] ? NO_DATA_PROTOCOL[role] as string : protocol
}

const METHOD_LIST = 'pitanje i očekivanja, dizajn i zašto ne drugi, uzorak ili građa, instrument, operacionalizacija, postupak, etika, ograničenja'

const METHOD_LIST_BY_DESIGN: Record<ResearchDesign, string> = {
  ispitanici: METHOD_LIST,
  korpus: 'pitanje i očekivanja, dizajn i zašto ne drugi, korpus i jedinica analize, instrument (kodna knjiga ili kategorije), operacionalizacija, postupak (prikupljanje i kodiranje), etika (autorsko pravo i osobni podaci u građi), ograničenja',
}

/** Protokol metodologije: odjeljci se pokrivaju svi, a broj potpoglavlja prati opseg (spajanje je izričito dopušteno). */
export function methodologyProtocol(hasData: boolean, design: ResearchDesign = 'ispitanici'): string {
  const unit = design === 'korpus' ? 'korpus i jedinica analize' : 'uzorak ili građa'
  const sample = hasData
    ? `${unit} s tri broja (${design === 'korpus' ? 'prikupljeno, kodirano, upotrebljivo' : 'prikupljeno, vraćeno, upotrebljivo'})`
    : `${unit} (${design === 'korpus' ? 'izvori, razdoblje, kriterij odabira i planirana veličina' : 'kriterij odabira i planirana veličina'}; stvarni brojevi ostaju mjesta ${SAMPLE_PLACEHOLDERS[design]})`
  const list = design === 'korpus'
    ? `pitanje i očekivanja, dizajn i zašto ne drugi, ${sample}, instrument (kodna knjiga ili kategorije), operacionalizacija, postupak (prikupljanje i kodiranje), etika (autorsko pravo i osobni podaci u građi), ograničenja`
    : `pitanje i očekivanja, dizajn i zašto ne drugi, ${sample}, instrument, operacionalizacija, postupak, etika, ograničenja`
  return `Odjeljci metodologije: ${list}. Svi se pokrivaju sadržajno, ali broj potpoglavlja prati opseg i plan: kratak opseg spaja srodne odjeljke u potpoglavlja (npr. instrument s operacionalizacijom, postupak s etikom), a svaki odjeljak ostaje jasno imenovan unutar potpoglavlja. Dizajn se obrazlaže, ne opisuje: jednom rečenicom zašto ne drugi dizajn (to je jedna od dopuštenih ograda, ne niz odricanja).`
}

export { METHOD_LIST, METHOD_LIST_BY_DESIGN }

/** Redak plana i sažetka o uzorku ili korpusu: tri mjesta za dopunu umjesto tri broja. */
export const noDataSampleLine = (design: ResearchDesign = 'ispitanici'): string =>
  `Student nije priložio podatke: ${design === 'korpus' ? 'korpus' : 'uzorak'} nosi tri mjesta za dopunu nakon prikupljanja (${SAMPLE_PLACEHOLDERS[design]}), ne vrijednosti; plan opisuje istraživanje i postupak, bez rezultata i brojki.`
export const NO_DATA_SAMPLE_LINE = noDataSampleLine('ispitanici')

/** Redak plana: što bez podataka znače dijelovi koji bi inače nosili nalaze. */
export const noDataPlanLine = (design: ResearchDesign = 'ispitanici'): string => `NACRT BEZ PODATAKA: opisi dijelova Analiza, Rezultati, Rasprava i Zaključak ne traže brojku, nalaz ni izračun, a Zaključak ne daje ishod teze nad građom kojom rad ne raspolaže. ${NO_DATA_SCOPE_RULE} Uvjetne implikacije i preporuke planiraj na jednom mjestu: u Raspravi, a kad je nema, u Zaključku; Analiza i Rezultati tada nemaju potpoglavlje o implikacijama. Zadaci se ne preklapaju: Analiza i Rezultati su nacrt analize (što se analizira ili iznosi, kojom građom, prikazom i postupkom, bez tumačenja ishoda); Rasprava je očekivane implikacije (što bi koji ishod značio za tezu, uvjetno); isti sadržaj ne stoji u dva dijela, a potpoglavlja Rezultata i Rasprave imaju različite naslove i opise. ${CONDITIONAL_IMPLICATIONS} ${dataMarkerRule(design)}`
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

export function roleContentForData(role: SectionRole, content: string, hasData: boolean): string {
  return !hasData && NO_DATA_ROLE_CONTENT[role] ? NO_DATA_ROLE_CONTENT[role] as string : content
}

/**
 * Omjer razine (npr. 35:65 teorija naspram analize) opisuje empirijski rad s vlastitom analizom podataka. Teorijski
 * (dogmatski, pravni, pregledni) rad nema ni metodologiju ni vlastitu analizu: analiza propisa, prakse i literature je
 * sam rad, pa se omjer ne propisuje, a raspodjelu riječi određuje specifikacija (test engina: pravni rad s "35:65").
 */
export const THEORETICAL_RATIO_LINE = 'OMJER TEORIJA NASPRAM ANALIZE: ne propisuje se za teorijski (dogmatski) rad; analiza propisa, prakse i literature je sam rad, a raspodjelu riječi određuje specifikacija rada.'

/** Retci razine: doprinos s vlastitim izračunom iz registra bez podataka postaje prikaz građe i postupka. */
export function levelLinesForData(lines: readonly string[], hasData: boolean, research: 'empirijski' | 'teorijski' | null = null): string[] {
  const cleaned = lines.map(stripInternalRefs)
  const ratioFixed = research === 'teorijski'
    ? cleaned.map((line) => line.replace(/^OMJER TEORIJA NASPRAM ANALIZE: \d+:\d+\./, THEORETICAL_RATIO_LINE))
    : cleaned
  if (hasData) return ratioFixed
  return ratioFixed.map((line) => line
    .replace(/^(OMJER TEORIJA NASPRAM ANALIZE: \d+:\d+)\./, '$1 vrijedi uz priložene podatke; bez njih težište je na teoriji, pregledu istraživanja i nacrtu istraživanja, a raspodjela riječi slijedi specifikaciju rada.')
    .replace(/;\s*barem jedan vlastiti prikaz s izvorom "autorov izračun prema…"/, '; vlastiti prikaz građe ili postupka bez vlastitih brojki')
    .replace(/vlastita analiza slučaja ili podataka/, 'vlastita analiza slučaja ili građe'))
}

/** Dio uputa sažetka: što navesti. Bez podataka nema "zaključka iz nalaza". */
export function summaryContentLine(hasData: boolean): string {
  return hasData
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

/** Uvjet poglavlja bez podataka po ulozi; null kad ga dio ne treba (teorija, uvod) ili je rad teorijski. */
export function noDataChapterLines(role: SectionRole, title: string, theoretical = false, implicationsElsewhere = false): string[] {
  if (theoretical || !NO_DATA_CHAPTER_ROLES.has(role)) return []
  if (role === 'zakljucak' && implicationsElsewhere) return [NO_DATA_CONCLUSION_LINE]
  if (!NO_DATA_DRAFT_ROLES.has(role)) return [NO_DATA_IMPLICATION_LINE]
  return /rasprav/i.test(title) ? [NO_DATA_CHAPTER_LINE, CONDITIONAL_IMPLICATIONS] : [NO_DATA_CHAPTER_LINE]
}
