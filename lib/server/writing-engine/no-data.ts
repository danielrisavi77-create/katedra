// Središnji prekidač "rad bez priloženih podataka" (hasData=false). Sve upute koje bi bez podataka tražile brojku,
// nalaz, vlastiti izračun ili odgovor nad prikupljenom građom zamjenjuju se ovdje jednom inačicom za nacrt
// istraživanja; plan, brief, upute poglavlja, sažetak i sloj fakulteta čitaju samo ovaj modul.
// Server-only: vidi bundle-guard.test.ts.
import type { SectionRole } from '../../academic/section-roles'

/** Jedina dopuštena oznaka za vrijednost koju student tek prikuplja (uz četiri fiksne oznake izvora). */
export const DATA_MARKER = '[PODATAK: opis]'
export const DATA_MARKER_PREFIX = '[PODATAK:'
export const DATA_MARKER_RULE = `Vrijednost koju student tek prikuplja (broj, postotak, nalaz) piše se samo kao ${DATA_MARKER}, npr. [PODATAK: broj vraćenih upitnika]; vrijednost se nikad ne izmišlja.`

const SAMPLE_PLACEHOLDERS = '[PODATAK: broj prikupljenih], [PODATAK: broj vraćenih], [PODATAK: broj upotrebljivih]'

/** Protokoli dijelova bez podataka: nacrt istraživanja, bez brojke, nalaza i vlastitog izračuna. */
export const NO_DATA_PROTOCOL: Partial<Record<SectionRole, string>> = {
  rezultati: `Rezultata još nema: dio je nacrt, ne izvještaj. Navedi redom istraživačkih pitanja što će se iznijeti, kojim prikazom i kojim postupkom; tablica ili grafikon je prazan predložak. Svaka vrijednost koju student tek dobiva je ${DATA_MARKER}; bez ijednog nalaza, brojke i tumačenja.`,
  analiza: `Analiza bez vlastitih podataka: što se analizira, iz koje građe (literatura, propisi, dokumenti ili planirana građa) i kojim postupkom, kroz pojmove teorijskog okvira, i što bi koji ishod značio za tezu. Vrijednost koju student tek dobiva je ${DATA_MARKER}; bez vlastite brojke, nalaza ili izračuna.`,
  rasprava: `Rasprava bez vlastitih nalaza: za svako očekivanje rada smještanje u literaturu (slaže se, ne slaže se, nadopunjuje), mehanizam i implikacija s ogradom; jedno najjače kontratumačenje i što bi ga odlučilo. Što bi trebalo doći iz podataka je ${DATA_MARKER}, bez brojke. Rasprava ne zaključuje.`,
  zakljucak: `Pitanje iz uvoda istim riječima i odgovor samo u onoj mjeri u kojoj ga nose literatura i građa koje rad stvarno ima; što ovisi o podacima kojih još nema je ${DATA_MARKER} uz navod što bi o tome odlučilo. Zatim doprinos, ograničenja i što dalje; bez novih tvrdnji i izvora, bez brojke ili nalaza kojih nema.`,
}

/** Uloge čiji protokol bez podataka zamjenjuje NO_DATA_PROTOCOL bez obzira na struku i sloj fakulteta. */
export const NO_DATA_ROLES: ReadonlySet<SectionRole> = new Set(Object.keys(NO_DATA_PROTOCOL) as SectionRole[])

export function protocolForData(role: SectionRole, protocol: string, hasData: boolean): string {
  return !hasData && NO_DATA_PROTOCOL[role] ? NO_DATA_PROTOCOL[role] as string : protocol
}

const METHOD_LIST = 'pitanje i očekivanja, dizajn i zašto ne drugi, uzorak ili građa, instrument, operacionalizacija, postupak, etika, ograničenja'

/** Protokol metodologije: odjeljci se pokrivaju svi, a broj potpoglavlja prati opseg (spajanje je izričito dopušteno). */
export function methodologyProtocol(hasData: boolean): string {
  const sample = hasData
    ? 'uzorak ili građa s tri broja (prikupljeno, vraćeno, upotrebljivo)'
    : `uzorak ili građa (kriterij odabira i planirana veličina; stvarni brojevi ostaju mjesta ${SAMPLE_PLACEHOLDERS})`
  return `Odjeljci metodologije: pitanje i očekivanja, dizajn i zašto ne drugi, ${sample}, instrument, operacionalizacija, postupak, etika, ograničenja. Svi se pokrivaju sadržajno, ali broj potpoglavlja prati opseg i plan: kratak opseg spaja srodne odjeljke u potpoglavlja (npr. instrument s operacionalizacijom, postupak s etikom), a svaki odjeljak ostaje jasno imenovan unutar potpoglavlja. Dizajn se obrazlaže, ne opisuje.`
}

export { METHOD_LIST }

/** Redak plana i sažetka o uzorku: tri mjesta za dopunu umjesto tri broja. */
export const NO_DATA_SAMPLE_LINE = `Student nije priložio podatke: uzorak nosi tri mjesta za dopunu nakon prikupljanja (${SAMPLE_PLACEHOLDERS}), ne vrijednosti; plan opisuje istraživanje i postupak, bez rezultata i brojki.`

/** Redak plana: što bez podataka znače dijelovi koji bi inače nosili nalaze. */
export const NO_DATA_PLAN_LINE = `NACRT BEZ PODATAKA: opisi dijelova Analiza, Rezultati, Rasprava i Zaključak govore što se analizira, kojom građom i postupkom te što bi koji ishod značio za tezu; ne traže brojku, nalaz ni izračun, a Zaključak ne daje ishod teze nad građom kojom rad ne raspolaže. ${DATA_MARKER_RULE}`

/** Sadržaj dijela plana kad plan ne navodi opis (zamjena za ROLE_CONTENT uloga s nalazima). */
const NO_DATA_ROLE_CONTENT: Partial<Record<SectionRole, string>> = {
  rezultati: 'Što će se iznijeti i kojim prikazom, bez nalaza i brojki.',
  analiza: 'Analiza građe vezana uz teorijske pojmove i postupak, bez vlastitih nalaza i izračuna.',
  rasprava: 'Smještanje očekivanja u literaturu, mehanizam i najjače kontratumačenje, bez nalaza.',
  zakljucak: 'Pitanje iz uvoda istim riječima, što rad omogućuje utvrditi, doprinos, ograničenja i smjerovi; bez ishoda koji traži podatke kojih nema.',
}

export function roleContentForData(role: SectionRole, content: string, hasData: boolean): string {
  return !hasData && NO_DATA_ROLE_CONTENT[role] ? NO_DATA_ROLE_CONTENT[role] as string : content
}

/** Retci razine: doprinos s vlastitim izračunom iz registra bez podataka postaje prikaz građe i postupka. */
export function levelLinesForData(lines: readonly string[], hasData: boolean): string[] {
  if (hasData) return [...lines]
  return lines.map((line) => line
    .replace(/;\s*barem jedan vlastiti prikaz s izvorom "autorov izračun prema…"/, '; vlastiti prikaz građe ili postupka bez vlastitih brojki')
    .replace(/vlastita analiza slučaja ili podataka/, 'vlastita analiza slučaja ili građe'))
}

/** Dio uputa sažetka: što navesti. Bez podataka nema "zaključka iz nalaza". */
export function summaryContentLine(hasData: boolean): string {
  return hasData
    ? 'Navedi istraživačko pitanje, glavnu tezu, što je rad napravio i do kojeg zaključka dolazi, istim riječima kao u tekstu.'
    : `Navedi istraživačko pitanje, glavnu tezu, što je rad napravio ili planira napraviti i što poglavlja ispod zaključuju; ako zaključak traži podatke kojih rad nema, napiši što se očekuje utvrditi i stavi ${DATA_MARKER}, bez nalaza. Pitanje i tezu piši istim riječima kao u tekstu.`
}
