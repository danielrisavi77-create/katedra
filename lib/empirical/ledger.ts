// Knjiga izračuna (WP-L1, docs/product/EMPIRIJSKI_MODUL.md E6 i E8): jedini put kojim brojka ulazi u Rezultate i Raspravu.
// Statistička jezgra upisuje redak (`StatsLedgerEntry`) sa stabilnim id-om; model piše `{{ledger:T3.chi2}}` umjesto brojke,
// a ovaj modul oznaku deterministički zamjenjuje zapisom `display` (hrvatski zapis, pravilo prikaza). Brojka koju model
// napiše izvan oznake je HARD nalaz; oznaka bez retka ruši zamjenu (ne ostavlja prazninu ni procjenu).
//
// Most prema provjerama sadržaja: nakon zamjene isti tekst prolazi `checkNumbers` (lib/quality/numbers) i `evaluateClaims`
// (ledger-consistency.ts) nad svim brojkama poglavlja. To su provjere SADRŽAJA (slaže li se tekst s izračunom), ne tehnička
// provjera dokumenta ni ocjena usklađenosti; natpise, SEQ i formu provjerava Lekta.
//
// Čisto: bez mreže, modela i stanja; isto u pregledniku i na serveru. Modul je iza KATEDRA_EMPIRICAL_MODULE (lib/empirical/flag.ts)
// i još nije spojen na autopilot ni rute; spajanje je zaseban paket (K1, T1).

import { checkNumbers, type NumbersReport } from '../quality/numbers'
import { commonSentences, docParagraphs, type QualityFinding } from '../quality/numbers/common'
import { canonicalNumber, evaluateClaims, type LedgerClaim, type LedgerReport } from '../quality/numbers/ledger-consistency'
import { formatHr, formatP, formatWithUnit } from './displays'
import { STAT_METHODS, type StatMethodId } from './types'

// ---------- redak knjige ----------

export interface StatsLedgerInputs {
  /** SHA-256 (hex) skupa podataka nad kojim je vrijednost izračunata. */
  datasetHash: string
  variables: string[]
  filter: string | null
  weights: string | null
}

/** Redak knjige izračuna (E6). Oblik je ugovor iz dokumenta; ne dodaju se polja koja tekst ne bi mogao objasniti. */
export interface StatsLedgerEntry {
  /** Stabilan id, npr. "T3.chi2", "R1.b_obrazovanje". */
  id: string
  method: StatMethodId
  inputs: StatsLedgerInputs
  /** Odluke koje zadane postavke inače skrivaju (Welch ili Student, isključenja, težine). */
  decisions: string[]
  value: number
  /** Hrvatski zapis vrijednosti po pravilu prikaza; jedini oblik u kojem brojka ulazi u tekst. */
  display: string
  unit: string | null
  ci?: [number, number]
  p?: number
  n: number
}

/** Pravilo prikaza: broj decimala, ili p-vrijednost ("< 0,001" ispod praga, inače tri decimale). */
export type DisplayRule = { kind: 'number'; decimals: number } | { kind: 'p' }

/** Id: počinje slovom, slova, znamenke, "_", "." i "-", ne završava točkom; do 80 znakova. */
export const LEDGER_ID_RE = /^(?=.{1,80}$)\p{L}(?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?$/u
const SHA256_HEX = /^[0-9a-f]{64}$/

export class LedgerError extends Error {
  readonly problems: string[]
  constructor(problems: string[]) {
    super(`knjiga izračuna nije valjana: ${problems.join('; ')}`)
    this.name = 'LedgerError'
    this.problems = problems
  }
}

/** Deterministički zapis vrijednosti po pravilu prikaza (isti ulaz, isti niz). */
export function renderDisplay(value: number, rule: DisplayRule, unit: string | null = null): string {
  if (!Number.isFinite(value)) throw new RangeError('renderDisplay: vrijednost mora biti konačan broj')
  if (rule.kind === 'p') {
    if (unit) throw new RangeError('renderDisplay: p-vrijednost nema jedinicu')
    return formatP(value)
  }
  return formatWithUnit(value, rule.decimals, unit)
}

/** Redak iz rezultata jezgre: `display` nastaje iz vrijednosti i pravila prikaza, nikad se ne upisuje ručno. */
export function ledgerEntry(input: Omit<StatsLedgerEntry, 'display'>, rule: DisplayRule): StatsLedgerEntry {
  const entry: StatsLedgerEntry = { ...input, display: renderDisplay(input.value, rule, input.unit) }
  const problems = entryProblems(entry)
  if (problems.length) throw new LedgerError(problems)
  return entry
}

const HR_NUMBER = /^-?\d{1,3}(?:\.\d{3})*(?:,(\d+))?$/

/**
 * Je li `display` točno zapis vrijednosti `value` (uz decimale koje sam zapis nosi). Ručno promijenjena brojka ("12,4" za
 * 12,34 na jednu decimalu) ili jedinica koja ne odgovara polju `unit` ne prolaze.
 */
export function displayMatchesValue(entry: Pick<StatsLedgerEntry, 'value' | 'display' | 'unit'>): boolean {
  if (!Number.isFinite(entry.value)) return false
  if (!entry.unit && entry.value >= 0 && entry.value <= 1 && entry.display === formatP(entry.value)) return true
  const suffix = entry.unit ? ` ${entry.unit}` : ''
  if (suffix && !entry.display.endsWith(suffix)) return false
  const num = suffix ? entry.display.slice(0, -suffix.length) : entry.display
  const m = HR_NUMBER.exec(num)
  if (!m) return false
  const decimals = m[1]?.length ?? 0
  if (decimals > 10) return false
  return formatHr(entry.value, decimals) === num
}

function entryProblems(e: StatsLedgerEntry): string[] {
  const where = `redak "${e.id}"`
  const out: string[] = []
  if (typeof e.id !== 'string' || !LEDGER_ID_RE.test(e.id)) out.push(`${where}: id nije valjan (slovo, zatim slova, znamenke, "_", "." ili "-")`)
  if (!Object.prototype.hasOwnProperty.call(STAT_METHODS, e.method)) out.push(`${where}: metoda "${String(e.method)}" nije u statističkoj jezgri`)
  if (!e.inputs || !SHA256_HEX.test(e.inputs.datasetHash)) out.push(`${where}: inputs.datasetHash mora biti SHA-256 (hex) skupa podataka`)
  if (!e.inputs || !Array.isArray(e.inputs.variables) || !e.inputs.variables.length || e.inputs.variables.some((v) => typeof v !== 'string' || !v.trim())) out.push(`${where}: inputs.variables mora navesti barem jednu varijablu`)
  if (!Array.isArray(e.decisions) || e.decisions.some((d) => typeof d !== 'string' || !d.trim())) out.push(`${where}: decisions mora biti popis nepraznih odluka`)
  if (!Number.isFinite(e.value)) out.push(`${where}: vrijednost nije konačan broj`)
  if (!Number.isInteger(e.n) || e.n < 0) out.push(`${where}: n mora biti nenegativan cijeli broj`)
  if (e.unit !== null && (typeof e.unit !== 'string' || !e.unit.trim() || e.unit !== e.unit.trim())) out.push(`${where}: jedinica je null ili neprazan niz bez rubnih razmaka`)
  if (e.p !== undefined && !(Number.isFinite(e.p) && e.p >= 0 && e.p <= 1)) out.push(`${where}: p mora biti u [0, 1]`)
  if (e.ci !== undefined && !(Array.isArray(e.ci) && e.ci.length === 2 && e.ci.every(Number.isFinite) && e.ci[0] <= e.ci[1])) out.push(`${where}: ci mora biti [donja, gornja] s konačnim granicama`)
  if (Number.isFinite(e.value) && !displayMatchesValue(e)) out.push(`${where}: display "${e.display}" nije zapis vrijednosti ${e.value}${e.unit ? ` (${e.unit})` : ''} po pravilu prikaza`)
  return out
}

/** Svi problemi knjige (prazno = valjana). Dvostruki id je problem: oznaka mora pokazivati na točno jedan redak. */
export function ledgerProblems(entries: readonly StatsLedgerEntry[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    if (seen.has(e.id)) out.push(`dvostruki id u knjizi izračuna: ${e.id}`)
    seen.add(e.id)
    out.push(...entryProblems(e))
  }
  return out
}

export type LedgerIndex = ReadonlyMap<string, StatsLedgerEntry>

/** Provjerena knjiga kao mapa po id-u; nevaljana knjiga baca `LedgerError` sa svim problemima odjednom. */
export function indexLedger(entries: readonly StatsLedgerEntry[] | LedgerIndex): LedgerIndex {
  const isMap = entries instanceof Map
  const list: readonly StatsLedgerEntry[] = isMap ? Array.from((entries as LedgerIndex).values()) : (entries as readonly StatsLedgerEntry[])
  const problems = ledgerProblems(list)
  if (isMap) for (const [key, e] of entries as LedgerIndex) if (key !== e.id) problems.push(`ključ mape "${key}" nije id retka "${e.id}"`)
  if (problems.length) throw new LedgerError(problems)
  return new Map(list.map((e): [string, StatsLedgerEntry] => [e.id, e]))
}

// ---------- oznake u tekstu ----------

export interface LedgerPlaceholder {
  id: string
  start: number
  end: number
}

export interface MalformedPlaceholder {
  raw: string
  start: number
}

/** Svaka `{{...}}` skupina; kanonski oblik oznake je točno `{{ledger:<id>}}` (mala slova, bez razmaka). */
const BRACES = /\{\{([^{}]*)\}\}/gu
const CANONICAL = /^ledger:(.+)$/u

const normalizeCr = (text: string): string => text.replace(/\r\n?/g, '\n')

/**
 * Oznake i neispravne oznake u tekstu. Neispravno je: `{{...}}` koja spominje "ledger" a nije kanonska (razmaci, velika
 * slova, nevaljan id), i svaka preostala `{{` ili `}}` (nezatvorena oznaka). Tekst se normalizira na LF prije traženja.
 */
export function findPlaceholders(text: string): { placeholders: LedgerPlaceholder[]; malformed: MalformedPlaceholder[] } {
  const src = normalizeCr(text)
  const placeholders: LedgerPlaceholder[] = []
  const malformed: MalformedPlaceholder[] = []
  for (const m of src.matchAll(BRACES)) {
    const start = m.index ?? 0
    const canon = CANONICAL.exec(m[1])
    if (canon && LEDGER_ID_RE.test(canon[1])) placeholders.push({ id: canon[1], start, end: start + m[0].length })
    else malformed.push({ raw: m[0], start })
  }
  const rest = src.replace(BRACES, (s) => ' '.repeat(s.length))
  for (const m of rest.matchAll(/\{\{|\}\}/gu)) malformed.push({ raw: src.slice(m.index ?? 0, Math.min(src.length, (m.index ?? 0) + 40)), start: m.index ?? 0 })
  malformed.sort((a, b) => a.start - b.start)
  return { placeholders, malformed }
}

export type LedgerRenderErrorCode = 'missing_row' | 'malformed_placeholder'

export class LedgerRenderError extends Error {
  readonly code: LedgerRenderErrorCode
  /** Id-ovi bez retka (missing_row) ili sirove neispravne oznake (malformed_placeholder). */
  readonly items: string[]
  constructor(code: LedgerRenderErrorCode, items: string[]) {
    super(code === 'missing_row' ? `oznaka upućuje na redak kojeg nema u knjizi izračuna: ${items.join(', ')}` : `neispravna oznaka knjige izračuna: ${items.join(', ')}`)
    this.name = 'LedgerRenderError'
    this.code = code
    this.items = items
  }
}

export interface RenderedLedgerText {
  /** Tekst s vrijednostima `display` umjesto oznaka (LF). */
  text: string
  /** Id-ovi redaka koje tekst koristi (jedinstveni, redom pojavljivanja). */
  ledgerIds: string[]
}

/**
 * Zamjena `{{ledger:id}}` zapisom `display`. Neispravna oznaka ili id bez retka ruše cijelu zamjenu (svi odjednom u
 * pogrešci); ništa se ne zamjenjuje djelomično. Drugi prolaz nad rezultatom je no-op.
 */
export function renderLedgerText(text: string, ledger: readonly StatsLedgerEntry[] | LedgerIndex): RenderedLedgerText {
  const index = indexLedger(ledger)
  const src = normalizeCr(text)
  const { placeholders, malformed } = findPlaceholders(src)
  if (malformed.length) throw new LedgerRenderError('malformed_placeholder', malformed.map((m) => m.raw))
  const missing = [...new Set(placeholders.filter((p) => !index.has(p.id)).map((p) => p.id))]
  if (missing.length) throw new LedgerRenderError('missing_row', missing)
  let out = ''
  let at = 0
  for (const p of placeholders) {
    out += src.slice(at, p.start) + (index.get(p.id) as StatsLedgerEntry).display
    at = p.end
  }
  out += src.slice(at)
  return { text: out, ledgerIds: [...new Set(placeholders.map((p) => p.id))] }
}

// ---------- brojke u tekstu ----------

/**
 * Imenica koja se broji: broj ispred nje je podatak, kakav god oblik imao ("2024 ispitanika", "u Tablici 312 ispitanika",
 * "312. ispitanika", "tri ispitanika"). Popis je namjerno uži od svih imenica (riječ koja nije na popisu ne čini broj
 * podatkom sama), ali svaka iznimka koja bi broj ispred nje sakrila provjerava ovaj popis.
 */
const COUNTED_NOUN = String.raw`(?:ispitani[kc]\p{L}*|sudioni[kc]\p{L}*|respondent\p{L}*|odgovor(?:a|i|e|u|om|ima)?|slučaj\p{L}*|dokument(?:a|i|e|u|om|ima)?|jedinic\p{L}*|tekst(?:a|ova|ovi|u|om|ovima)?|izjav\p{L}*|govor(?:a|i|e|u|om|ima)?|objav(?:a|e|i|u|om|ama)|priopćenj\p{L}*|osob(?:a|e|i|u|om|ama)|student\p{L}*|građan(?:a|i|ima|in|ina|ke|ki|ka)?|birač\p{L}*|glas(?:a|ova|ovi|ovima)?|zastupni[kc]\p{L}*|strana?k(?:a|e|i|u|om|ama)|opažanj\p{L}*|intervju\p{L}*|anket(?:a|e|i|u|om|ama)|komentar\p{L}*|član(?:a|ova|ovi|ica|ice)|ljud(?:i|ima)|žen(?:a|e|i|u|om|ama)|muškar(?:aca|ci|cima|ac)|uzor(?:a)?k\p{L}*|zemal?j(?:a|e|i|u|om|ama)|držav(?:a|e|i|u|om|ama)|općin\p{L}*|grad(?:a|ova|ovi|ovima)|županij\p{L}*|eur(?:a|o|ima)?|EUR|USD|kun(?:a|e|i|ama)|dolar\p{L}*|bod(?:a|ova|ovi|ovima)|mandat(?:a|i|ima)|mjest(?:a|o|ima)|puta|posto|postot\p{L}*|promil\p{L}*)(?![\p{L}\p{N}])`
/** Rep koji iznimku poništava: postotak, decimala, grupa tisućica ili imenica koja se broji iza broja. */
const DATA_TAIL = String.raw`(?![\p{N}]|[.,]\p{Nd}|\s?[%‰€$]|\.?\s+${COUNTED_NOUN})`
const MONTH = String.raw`(?:siječ\p{L}*|veljač\p{L}*|ožuj\p{L}*|trav(?:anj|nja|nju)|svib(?:anj|nja|nju)|lip(?:anj|nja|nju)|srp(?:anj|nja|nju)|kolovoz\p{L}*|ruj(?:an|na|nu)|listopad\p{L}*|studen(?:i|oga|og|om)|prosin(?:ac|ca|cu))`
const YEAR = String.raw`(?:18|19|20)\p{Nd}{2}`
/** Riječ iza rednog broja koja ga čini datumom, dijelom propisa ili rednim brojem razdoblja, ne podatkom. */
const ORDINAL_NOUN = String.raw`(?:stoljeć\p{L}*|st\.|desetljeć\p{L}*|tisućljeć\p{L}*|godin\p{L}*|${MONTH}|saziv\p{L}*|sjednic\p{L}*|izdanj\p{L}*|val(?:a|u|om)?|krug(?:a|u|om)?|razred\p{L}*|kongres\p{L}*|mandat\p{L}*|legislatur\p{L}*|sezon\p{L}*|kol(?:o|a|u)|svez(?:a|)k\p{L}*|stav(?:a|)k\p{L}*|član(?:a|)k\p{L}*|točk\p{L}*|alinej\p{L}*|podstav\p{L}*|hipotez\p{L}*|poglavlj\p{L}*|potpoglavlj\p{L}*|odjeljk\p{L}*|odjeljak|tablic\p{L}*|grafikon\p{L}*|slik\p{L}*|prilog\p{L}*|stranic\p{L}*|dan(?:a|u)?|tjed(?:an|na|nu)|mjesec\p{L}*)(?![\p{L}])`
/** Prijedlog ili imenica ispred godine koji je čine vremenskim podatkom ("u 2024.", "od 2019. do 2024.", "izbori 2024."). */
const YEAR_LEAD = String.raw`(?:u|od|do|iz|za|tijekom|nakon|prije|poslije|početkom|krajem|sredinom|oko|razdoblj\p{L}*|godin\p{L}*|izbor\p{L}*|popis\p{L}*|val(?:a|u|om)?|krug(?:a|u|om)?|${MONTH})`
const CI_LEVEL = String.raw`(?:90|95|99)`

const rx = (source: string, flags: string): RegExp => new RegExp(source, flags)

/**
 * Što nije podatak pa se ne traži u knjizi. Svaka iznimka je uska, maskira samo znamenke koje opisuje i poništava se kad iza
 * broja stoji postotak ili imenica koja se broji (`DATA_TAIL`); sve ostalo je brojka.
 *
 * Godina (1800 do 2099) prolazi samo u kontekstu datuma ili citata: iza prijedloga ili imenice razdoblja ("u 2024.", "od
 * 2019. do 2024.", "izbori 2024."), iza mjeseca, ispred "godine", iza kratice izvora ("ESS 2018") i kao godina citata
 * ("(Mudde 2004, 543)", "Cohen (1960)"). Gola godina bez konteksta ("Ukupno 2024 ispitanika") je brojka.
 *
 * Konstanta metode (odluka L1): razina intervala pouzdanosti 90, 95 ili 99 % uz "interval pouzdanosti" ili "CI" nije podatak
 * nego parametar metode iz Metodologije (i iz `decisions` retka); granice intervala i dalje dolaze iz knjige. Svaka druga
 * razina i svaki drugi postotak je brojka. Prag značajnosti ("p < 0,05") nije iznimka: tvrdi značajnost pa mora biti p iz knjige.
 *
 * Preostali rizik (svjesno prihvaćen): zagrada u obliku citata "(Riječ 2024, 312)" čita se kao citat sa stranicom; citat
 * provjerava modul izvora, ne knjiga.
 */
/** URL-ovi i DOI-ji (lokator izvora, ne podatak); DOI samo u svom obliku 10.<registrant>/<sufiks>. */
const LOCATORS: readonly RegExp[] = [
  /https?:\/\/\S+/gu,
  /\bdoi:\s*10\.\d{4,9}\/\S+/giu,
  /(?<![\p{L}\p{N}])10\.\d{4,9}\/\S+/gu,
]

const EXEMPT: readonly RegExp[] = [
  ...LOCATORS,
  // fusnote [^3]
  /\[\^\p{Nd}+\]/gu,
  // numeracija naslova (iza nje naslov velikim slovom) i stavki popisa na početku retka
  /^\s{0,3}#{1,6}[ \t]+(?:\p{Nd}+\.)*\p{Nd}+\.?(?=[ \t]+\p{Lu})/gmu,
  rx(String.raw`^\s*\p{Nd}{1,2}[.)](?=[ \t])(?![ \t]+${COUNTED_NOUN})`, 'gmu'),
  // datumi 12. 12. 2026. (dan do 31, mjesec do 12)
  rx(String.raw`(?<![\p{L}\p{N}])(?:0?[1-9]|[12]\p{Nd}|3[01])\.\s?(?:0?[1-9]|1[0-2])\.\s?${YEAR}\.?(?![\p{N}])`, 'gu'),
  // upućivanja na prikaze, dijelove rada i hipoteze: "Tablica 3", "u poglavlju 4.2", "hipoteza 2". Svaki broj traži svoju
  // riječ ("Tablica 2 i Tablica 3"); nastavak "i 3" se ne izuzima, jer bi "u Tablici 2 i 45 ispitanika" sakrio brojku.
  rx(String.raw`(?<![\p{L}])(?:tablic(?:a|e|i|u|om|ama)|grafikon(?:a|u|om|i|e|ima)?|slik(?:a|e|i|u|om|ama)|prilog(?:a|u|om|e|ima|zi)?|potpoglavlj(?:e|a|u|em|ima)|poglavlj(?:e|a|u|em|ima)|odjeljak|odjeljk(?:a|u|om|e|ima)|hipotez(?:a|e|i|u|om|ama))\s+\p{Nd}+(?:\.\p{Nd}+)*\.?${DATA_TAIL}`, 'giu'),
  // propisi: "čl. 24", "članka 24. stavka 2.", "čl. 24. i 25.", "t. 3", "NN 85/24", "Uredba (EU) 2016/679", "Direktiva
  // 2006/123/EZ", "U-I-659/1994". Nastavak brojeva dopušten je samo iza oznake propisa i svaki nosi isti rep.
  rx(String.raw`(?<![\p{L}])(?:čl\.|član(?:ak|ka|ku|kom|ci|aka|cima|ke)|st\.|stav(?:ak|ka|ku|kom|ci|aka|cima)|t\.|točk(?:a|e|i|u|om|ama)|al\.|alinej\p{L}*|podstav\p{L}*)\s*\p{Nd}+\.?${DATA_TAIL}(?:\s*(?:,|i|ili|do|[-–])\s*\p{Nd}+\.?${DATA_TAIL})*`, 'giu'),
  /(?<![\p{L}])NN\s*,?\s*(?:br\.\s*)?\p{Nd}+\/\p{Nd}{2,4}(?:\s*,\s*\p{Nd}+\/\p{Nd}{2,4})*/gu,
  /(?<![\p{L}])Narodn\p{L}*\s+novin\p{L}*,?\s*(?:br\.|broj)\s*\p{Nd}+\/\p{Nd}{2,4}(?:\s*,\s*\p{Nd}+\/\p{Nd}{2,4})*/giu,
  /\((?:EU|EZ|EEZ|EC|EEC|Euratom)\)\s*(?:br\.|No\.?)?\s*\p{Nd}+\/\p{Nd}+/gu,
  /(?<![\p{L}\p{N}])\p{Nd}{2,4}\/\p{Nd}+\/(?:EU|EZ|EEZ|EC|EEC)(?![\p{L}])/gu,
  /(?<![\p{L}\p{N}])\p{Lu}\p{L}{0,3}(?:-\p{Lu}{1,4})*-\p{Nd}+\/\p{Nd}{2,4}(?![\p{N}])/gu,
  // stranica: "str. 45", "na stranici 46" i stranica iza godine u zagradi citata "(Cohen 1960, 41-42)", "(Cohen 1960: 41)"
  /\bstr\.\s*\p{Nd}+(?:\s*[-–]\s*\p{Nd}+)?(?![\p{N}])/giu,
  rx(String.raw`(?<![\p{L}])stranic(?:a|e|i|u|om|ama)\s+\p{Nd}+(?:\s*[-–]\s*\p{Nd}+)?${DATA_TAIL}`, 'giu'),
  rx(String.raw`(?<=\([^()]*\p{Lu}[^()]*${YEAR}[a-z]?[,:]\s*)\p{Nd}+(?:\s*[-–]\s*\p{Nd}+)?(?=\s*[);])`, 'gu'),
  rx(String.raw`(?<=(?:\p{Lu}[\p{L}'’-]*|et al\.)\s*\(\s*${YEAR}[a-z]?[,:]\s*)\p{Nd}+(?:\s*[-–]\s*\p{Nd}+)?(?=\s*[);])`, 'gu'),
  // godina citata: "(Mudde 2004)", "(Cohen, 1960; Krippendorff 2018: 45)", "Cohen (1960)", "Cohen et al. (1960a)"
  rx(String.raw`(?<=\((?:[^()]*[;,]\s*)?\p{Lu}[^()\p{N}]*?,?\s)${YEAR}[a-z]?(?=\s*[,;:)])`, 'gu'),
  rx(String.raw`(?<=(?:\p{Lu}[\p{L}'’-]*|et al\.)\s*\(\s*)${YEAR}[a-z]?(?=\s*[,;:)])`, 'gu'),
  // godina u kontekstu datuma: iza prijedloga, razdoblja ili mjeseca, s nastavkom raspona; ispred "godine"; iza kratice izvora
  rx(String.raw`(?<=(?<![\p{L}])${YEAR_LEAD}\s+)${YEAR}\.?(?:\s*[-–]\s*${YEAR}\.?)?${DATA_TAIL}`, 'giu'),
  rx(String.raw`(?<![\p{L}\p{N}_.,])${YEAR}(?:\s*[-–]\s*${YEAR})?\.?(?=\s+godin\p{L}*)`, 'gu'),
  rx(String.raw`(?<=(?<![\p{L}])\p{Lu}{2,}(?:-\p{Ll}{1,3})?\s+)${YEAR}${DATA_TAIL}`, 'gu'),
  // desetljeća: "1990-ih", "90-ih godina"
  /(?<![\p{L}\p{N}])(?:(?:18|19|20)\p{Nd}0|\p{Nd}0)-(?:ih|ima|tih|e)(?![\p{L}])/gu,
  // redni broj ispred riječi datuma, propisa ili razdoblja: "21. stoljeće", "1. i 2. valu", "3. kolovoza", "10. saziv"
  rx(String.raw`(?<![\p{L}\p{N}_.,])\p{Nd}+\.(?:\s*(?:,|i|ili|do|[-–])\s*\p{Nd}+\.)*(?=\s+${ORDINAL_NOUN})`, 'giu'),
  // konstanta metode: razina intervala pouzdanosti
  rx(String.raw`(?<![\p{L}\p{N}_.,])${CI_LEVEL}\s?%(?:-?t\p{L}+)?(?=\s+(?:interval\p{L}*\s+pouzdanosti|CI|IP)(?![\p{L}]))`, 'giu'),
  rx(String.raw`(?<=interval\p{L}*\s+pouzdanosti\s+(?:od\s+)?)${CI_LEVEL}\s?%(?![\p{N}])`, 'giu'),
]

/**
 * Brojčani token: bilo koja decimalna znamenka (i ne-ASCII), s grupama i decimalama. Oznaka ("H1", "T3", "χ2", "COVID-19")
 * nije brojka: znamenke iza slova ili iza riječi s crticom. Slovo sličnog oblika kao znamenka ("l2", "O5", "4O") i slovo
 * odmah iza broja ("45ispitanika") ne čine oznaku.
 */
const DIGIT_RUN = /(?<![\p{N}]|\p{Nd}[.,])\p{Nd}+(?:[.,]\p{Nd}+)*/gu
/** Ostali brojevni znakovi: razlomci (½), eksponenti i indeksi (³¹²), rimski brojevi kao znak (Ⅻ). */
const OTHER_NUMERIC = /[\p{No}\p{Nl}]+/gu
const LABEL_BEFORE = /(?:\p{L}{2,}-|\p{L})$/u
/** Predznak neposredno ispred broja, a ne crtica raspona ("45-50") ni spojnica oznake ("COVID-19"). */
const SIGN_BEFORE = /(?<![\p{L}\p{N}.,])([-+\u2212\u2013])$/u

/** Kanonski oblik s predznakom: "−0,46", "–0,46" i "-0,46" su isto; "+0,46" je "0,46"; "-0" je "0". */
export function signedCanonical(raw: string): string {
  const m = /^([-+\u2212\u2013]?)([^]*)$/u.exec(raw.trim()) as RegExpExecArray
  const abs = canonicalNumber(m[2])
  return m[1] && m[1] !== '+' && !/^0(?:\.0+)?%?$/u.test(abs) ? `-${abs}` : abs
}
const LOOKALIKE_PREFIX = /(?<![\p{L}])[lIO]$/u
const SHORT_SUFFIX_LABEL = /^[A-HJ-NP-Z](?![\p{L}\p{N}])/u

/**
 * Brojevi napisani riječima: kardinalni od pet naviše, razlomci, "N posto", "X od Y", višekratnici i mali kardinal (dva do
 * četiri) ispred imenice uzorka. "Jedan" nije brojka (neodređeni član), kao ni mali kardinal bez imenice uzorka.
 */
const SMALL = String.raw`(?:dv(?:a|ije|aju|iju|ama|jema)|tri(?:ju|ma)?|četiri(?:ju)?)`
const BIG = String.raw`(?:pet|šest|sedam|osam|devet|deset|jedanaest|dvanaest|trinaest|četrnaest|petnaest|šesnaest|sedamnaest|osamnaest|devetnaest|dvadeset|trideset|četrdeset|pedeset|šezdeset|sedamdeset|osamdeset|devedeset|stotin\p{L}*|dvjesto|tristo|četiristo|petsto|sedamsto|osamsto|devetsto|tisuć(?:a|e|u|om|ama)?|milijun(?:a|i|e|u|om|ima)?|milijard(?:a|e|i|u|om|ama)?)(?:ak|aka|ero|erica|orica|oro)?`
/** Razlomak riječju; "u drugoj polovici 20. stoljeća" i "prva trećina 2024." su razdoblja, ne podatak. */
const FRACTION = String.raw`(?:polovin|polovic|trećin|četvrtin|petin|šestin|sedmin|osmin|devetin|desetin)(?:a|e|i|u|om|ama)(?!\s+(?:\p{Nd}+\.\s*)?(?:stoljeć|desetljeć|godin|mandat|\p{Nd}|${MONTH}))`
/** Mali kardinal je podatak samo ispred imenice uzorka ("tri ispitanika"); "dvije skupine" i "jedan od modela" nisu. */
const SAMPLE_NOUN = String.raw`(?:ispitani[kc]\p{L}*|sudioni[kc]\p{L}*|respondent\p{L}*|odgovor(?:a|i|e|u|om|ima)?|slučaj\p{L}*|dokument(?:a|i|e|u|om|ima)?|jedinic\p{L}*|izjav\p{L}*|osob(?:a|e|i|u|om|ama)|student\p{L}*|birač\p{L}*|glas(?:a|ova|ovi|ovima)?|opažanj\p{L}*|komentar\p{L}*|bod(?:a|ova|ovi|ovima)|puta)(?![\p{L}\p{N}])`
const NUMBER_WORD_RE = rx(
  String.raw`(?<![\p{L}])(?:` +
    String.raw`(?:${SMALL}|${BIG}|sto|pola)\s+(?:posto|postot\p{L}*|promil\p{L}*)` +
    String.raw`|${BIG}` +
    String.raw`|${FRACTION}` +
    String.raw`|(?:${SMALL}|sto|pola)\s+(?:od\s+(?:${SMALL}|${BIG})|${SAMPLE_NOUN})` +
    String.raw`|(?:dvo|tro|četvero|petero|šestero|desetero)struk\p{L}*\s+(?:više|manj\p{L}*|već\p{L}*|viš\p{L}*)` +
    String.raw`|upola\s+(?:manj\p{L}*|već\p{L}*)` +
    String.raw`)(?![\p{L}])`,
  'giu',
)

export interface TextNumber {
  raw: string
  start: number
  /** Redak i isječak za nalaz. */
  excerpt: string
}

/** Pogled na tekst za traženje brojki s mapom pozicija natrag u izvor (za isječak). */
interface ScanView {
  text: string
  at: number[]
}

/** Uklanja podudaranja iz pogleda i čuva mapu pozicija ("4​5", "4**5**" i "1 234" postaju jedan broj). */
function dropMatches(view: ScanView, re: RegExp): ScanView {
  let text = ''
  const at: number[] = []
  let last = 0
  for (const m of view.text.matchAll(re)) {
    const i = m.index ?? 0
    text += view.text.slice(last, i)
    at.push(...view.at.slice(last, i))
    last = i + m[0].length
  }
  text += view.text.slice(last)
  at.push(...view.at.slice(last))
  return { text, at }
}

const SPLITTERS: readonly RegExp[] = [
  // nevidljivi znakovi oblikovanja (zero-width, meka crtica, BOM, smjer teksta)
  /\p{Cf}+/gu,
  // naglasak ili HTML oznaka unutar broja: "4**5**", "41*,*3", "4<b>5</b>"
  /(?<=\p{Nd})(?:[*_~`]+|<\/?[a-z]+>)+(?=[.,]?\p{Nd})|(?<=\p{Nd}[.,])(?:[*_~`]+|<\/?[a-z]+>)+(?=\p{Nd})/giu,
  // tvrdi i uski razmak kao razdjelnik tisućica: "1 234"
  /(?<=\p{Nd})[    ](?=\p{Nd}{3}(?!\p{Nd}))/gu,
]

function mask(text: string, patterns: readonly RegExp[], what: RegExp = /\p{Nd}/gu): string {
  let out = text
  for (const re of patterns) out = out.replace(re, (s) => s.replace(what, ' '))
  return out
}

function excerptAt(text: string, start: number, len: number): string {
  const a = Math.max(0, start - 60)
  const b = Math.min(text.length, start + len + 60)
  return text.slice(a, b).replace(/\s+/gu, ' ').trim().slice(0, 220)
}

const SUPERSCRIPT_MARK = /^[⁰¹²³⁴-⁹]{1,2}$/u

/**
 * Brojke u tekstu koje nose podatak: znamenke (i ne-ASCII), ostali brojevni znakovi (½, ³¹²) i brojevi riječima. Iznimke iz
 * `EXEMPT` su maskirane, oznake knjige su maskirane. Prije traženja uklanjaju se nevidljivi znakovi i oblikovanje unutar broja.
 */
export function dataNumbers(text: string): TextNumber[] {
  const src = normalizeCr(text)
  const { placeholders } = findPlaceholders(src)
  let blanked = src
  for (const p of placeholders) blanked = blanked.slice(0, p.start) + ' '.repeat(p.end - p.start) + blanked.slice(p.end)
  // Mapa pozicija ide po UTF-16 jedinicama (isto kao indeksi podudaranja), ne po kodnim točkama.
  let view: ScanView = { text: blanked, at: Array.from({ length: blanked.length }, (_, i) => i) }
  for (const re of SPLITTERS) view = dropMatches(view, re)
  const scan = view.text
  const masked = mask(scan, EXEMPT)
  const found: Array<{ raw: string; start: number; len: number }> = []
  for (const m of masked.matchAll(DIGIT_RUN)) {
    const i = m.index ?? 0
    const before = scan.slice(Math.max(0, i - 40), i)
    const after = scan.slice(i + m[0].length)
    if (LABEL_BEFORE.test(before) && !LOOKALIKE_PREFIX.test(before)) continue
    if (/^\p{L}/u.test(after) && /^\p{Nd}{1,2}$/u.test(m[0]) && SHORT_SUFFIX_LABEL.test(after)) continue
    // Predznak je dio brojke ("-0,46"): uređen tekst koji okrene smjer rezultata ne smije se pozvati na isti iznos.
    const sign = SIGN_BEFORE.exec(scan.slice(Math.max(0, i - 2), i))?.[1] ?? ''
    found.push({ raw: sign + m[0], start: i - sign.length, len: sign.length + m[0].length })
  }
  for (const m of masked.matchAll(OTHER_NUMERIC)) {
    const i = m.index ?? 0
    if (SUPERSCRIPT_MARK.test(m[0]) && /[\p{L}.,;:)\]"”'’]$/u.test(scan.slice(0, i))) continue
    found.push({ raw: m[0], start: i, len: m[0].length })
  }
  // Riječi se traže u nemaskiranom pogledu (kontekst "polovici 20. stoljeća" treba znamenke), bez URL-ova i DOI-ja.
  for (const m of mask(scan, LOCATORS, /[\p{L}\p{N}]/gu).matchAll(NUMBER_WORD_RE)) found.push({ raw: m[0], start: m.index ?? 0, len: m[0].length })
  found.sort((a, b) => a.start - b.start)
  return found.map((f) => {
    const start = view.at[f.start] ?? f.start
    const end = view.at[f.start + f.len - 1] ?? start
    return { raw: f.raw, start, excerpt: excerptAt(src, start, end - start + 1) }
  })
}

/**
 * E8: brojka koju model napiše izvan oznake. Svaka je HARD nalaz, i kad je jednaka nekom zapisu iz knjige: jedini dopušteni
 * put brojke u nacrt je oznaka.
 */
export function strayNumberFindings(draft: string, chapter?: string): QualityFinding[] {
  return [...dataNumbers(draft).map((n): QualityFinding => ({
    id: 'knjiga-brojka-izvan-oznake',
    check: 'empirical_ledger',
    level: 'HARD',
    severity: 'greska',
    message: `brojka "${n.raw}" napisana je izvan oznake {{ledger:id}}; svaka brojka u Rezultatima i Raspravi mora doći iz knjige izračuna`,
    advice: 'Zamijeni brojku oznakom retka knjige izračuna ili je ukloni; ako retka nema, vrijednost se mora izračunati u jezgri.',
    excerpt: n.excerpt,
    ...(chapter ? { chapter } : {}),
  })), ...gluedPlaceholderFindings(draft, chapter)]
}

/** Razdjelnik između dviju oznaka koji bi iz dvaju zapisa složio treći broj: ništa, "." ili "," ili sam razmak. */
const GLUE = /^(?:[.,]?|[\s\p{Cf}*_~`]+)$/u

/**
 * Dvije oznake spojene tako da zamjena daje broj kojeg nema u knjizi ("{{ledger:A}}{{ledger:B}}" daje "1234",
 * "{{ledger:A}},{{ledger:B}}" daje "12,34"). Svaki takav spoj je HARD nalaz.
 */
function gluedPlaceholderFindings(draft: string, chapter?: string): QualityFinding[] {
  const src = normalizeCr(draft)
  const { placeholders } = findPlaceholders(src)
  const out: QualityFinding[] = []
  for (let k = 1; k < placeholders.length; k++) {
    const a = placeholders[k - 1]
    const b = placeholders[k]
    if (!GLUE.test(src.slice(a.end, b.start))) continue
    out.push({
      id: 'knjiga-spojene-oznake',
      check: 'empirical_ledger',
      level: 'HARD',
      severity: 'greska',
      message: `oznake {{ledger:${a.id}}} i {{ledger:${b.id}}} spojene su u jedan broj; zamjena bi dala brojku kojeg nema u knjizi izračuna`,
      advice: 'Razdvoji oznake riječju ili interpunkcijom s razmakom, ili upotrijebi jedan redak knjige za tu vrijednost.',
      excerpt: excerptAt(src, a.start, b.end - a.start),
      ...(chapter ? { chapter } : {}),
    })
  }
  return out
}

/** Broj u zapisu retka (`display`, n, p, granice): zapis knjige nikad nema oznaku ni riječ. */
const DISPLAY_NUMBER = /[-\u2212]?\p{Nd}+(?:[.,]\p{Nd}+)*/gu

/** Sve brojke koje knjiga smije dati tekstu: `display`, n, p i granice intervala u zapisu retka. */
export function ledgerNumbers(entries: readonly StatsLedgerEntry[] | LedgerIndex): Set<string> {
  const index = indexLedger(entries)
  const out = new Set<string>()
  for (const e of index.values()) {
    const decimals = /,(\d+)/.exec(e.display)?.[1].length ?? 0
    const shown = [e.display, formatHr(e.n, 0), ...(e.p !== undefined ? [formatP(e.p)] : []), ...(e.ci ? e.ci.map((b) => formatHr(b, decimals)) : [])]
    for (const s of shown) for (const m of s.matchAll(DISPLAY_NUMBER)) out.add(signedCanonical(m[0]))
  }
  return out
}

/**
 * Za već zamijenjen ili ručno uređen tekst (bez oznaka): brojka koje nema u knjizi je HARD nalaz. Tekst s oznakama ide kroz
 * `strayNumberFindings`, ne ovamo.
 */
export function untracedNumberFindings(text: string, entries: readonly StatsLedgerEntry[] | LedgerIndex, chapter?: string): QualityFinding[] {
  const allowed = ledgerNumbers(entries)
  return dataNumbers(text)
    .filter((n) => !/^[-+\u2212\u2013]?[0-9.,]+$/.test(n.raw) || !allowed.has(signedCanonical(n.raw)))
    .map((n) => ({
      id: 'knjiga-brojka-bez-retka',
      check: 'empirical_ledger',
      level: 'HARD',
      severity: 'greska',
      message: `brojka "${n.raw}" nema redak u knjizi izračuna`,
      advice: 'Svaka brojka u Rezultatima i Raspravi mora biti zapis retka knjige (vrijednost, n, p ili granica intervala).',
      excerpt: n.excerpt,
      ...(chapter ? { chapter } : {}),
    }))
}

// ---------- most prema checkNumbers i evaluateClaims ----------

export interface ResultsChapterInput {
  /** Naziv poglavlja ("Rezultati", "Rasprava"); ide u claim ledger kao `location.chapter`. */
  chapter: string
  text: string
}

export interface EmpiricalResultsReport {
  /** 'draft': nacrt modela s oznakama; 'edited': tekst bez oznaka (zamijenjen pa uređen). */
  mode: 'draft' | 'edited'
  chapters: Array<{ chapter: string; text: string; ledgerIds: string[] }>
  /** Nalazi knjige (brojke izvan oznake ili bez retka). */
  ledgerFindings: QualityFinding[]
  numbers: NumbersReport
  claims: LedgerReport
  /** Svi nalazi: knjiga, checkNumbers i evaluateClaims. */
  findings: QualityFinding[]
  /** Barem jedan HARD nalaz: poglavlje se vraća na doradu (autopilot `needs_revision`). */
  blocking: boolean
}

function claimsFrom(chapters: ReadonlyArray<{ chapter: string; text: string }>): LedgerClaim[] {
  const claims: LedgerClaim[] = []
  for (const c of chapters) {
    // Naslov nije tvrdnja: bez njega bi se spojio s prvom rečenicom i ista tvrdnja u dva poglavlja dobila bi različit tekst.
    const body = normalizeCr(c.text).split('\n').filter((line) => !/^\s{0,3}#{1,6}(?:\s|$)/u.test(line)).join('\n')
    const sentences = commonSentences(docParagraphs(body).join('\n'))
    sentences.forEach((sentence, i) => {
      if (dataNumbers(sentence).length) claims.push({ claim_id: `${c.chapter}#${i + 1}`, text: sentence, location: { chapter: c.chapter } })
    })
  }
  return claims
}

/**
 * E8 nakon nacrta: knjiga (brojka izvan oznake, oznaka bez retka), zatim `checkNumbers` i `evaluateClaims` nad zamijenjenim
 * tekstom svih poglavlja. Oznaka bez retka i neispravna oznaka bacaju `LedgerRenderError` (zamjena se ne izvodi).
 * U načinu 'edited' tekst ne smije imati oznake, a svaka brojka mora biti zapis retka knjige.
 */
export function checkResultsAgainstLedger(chapters: readonly ResultsChapterInput[], ledger: readonly StatsLedgerEntry[] | LedgerIndex, mode: 'draft' | 'edited' = 'draft'): EmpiricalResultsReport {
  if (!chapters.length) throw new RangeError('checkResultsAgainstLedger: potrebno je barem jedno poglavlje')
  const names = chapters.map((c) => c.chapter.trim())
  if (names.some((n) => !n) || new Set(names).size !== names.length) throw new RangeError('checkResultsAgainstLedger: nazivi poglavlja moraju biti neprazni i jedinstveni')
  const index = indexLedger(ledger)
  const ledgerFindings: QualityFinding[] = []
  const rendered = chapters.map((c) => {
    if (mode === 'draft') {
      const r = renderLedgerText(c.text, index)
      ledgerFindings.push(...strayNumberFindings(c.text, c.chapter))
      return { chapter: c.chapter, text: r.text, ledgerIds: r.ledgerIds }
    }
    const { placeholders, malformed } = findPlaceholders(c.text)
    if (malformed.length) throw new LedgerRenderError('malformed_placeholder', malformed.map((m) => m.raw))
    if (placeholders.length) throw new LedgerRenderError('malformed_placeholder', placeholders.map((p) => `{{ledger:${p.id}}}`))
    const text = normalizeCr(c.text)
    ledgerFindings.push(...untracedNumberFindings(text, index, c.chapter))
    return { chapter: c.chapter, text, ledgerIds: [] }
  })
  const markdown = rendered.map((c) => (/^\s*#/.test(c.text) ? c.text : `# ${c.chapter}\n\n${c.text}`)).join('\n\n')
  const numbers = checkNumbers(markdown)
  const claims = evaluateClaims(claimsFrom(rendered))
  const findings = [...ledgerFindings, ...numbers.findings, ...claims.qualityFindings]
  return { mode, chapters: rendered, ledgerFindings, numbers, claims, findings, blocking: findings.some((f) => f.level === 'HARD') }
}

