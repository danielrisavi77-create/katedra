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
 * Što nije podatak pa se ne traži u knjizi. Svaka iznimka je uska i maskira samo znamenke koje opisuje; sve ostalo je brojka.
 * Preostali rizik (svjesno prihvaćen, piše u PR-u): gola četveroznamenkasta 1800 do 2099 čita se kao godina. Zapis knjige
 * nikad ne daje golu četveroznamenkastu brojku (tisućice se odvajaju točkom), pa model koji tako napiše broj ne može
 * oponašati vrijednost iz knjige; može je samo izmisliti kao godinu.
 */
const EXEMPT: readonly RegExp[] = [
  // URL-ovi i DOI-ji (lokator izvora, ne podatak)
  /https?:\/\/\S+/gu,
  /\bdoi:\s*\S+/giu,
  /(?<![\p{L}\p{N}])10\.\d{4,9}\/\S+/gu,
  // fusnote [^3]
  /\[\^\p{Nd}+\]/gu,
  // numeracija naslova i stavki popisa na početku retka
  /^\s{0,3}#{1,6}[ \t]+(?:\p{Nd}+\.)*\p{Nd}+\.?(?=[ \t])/gmu,
  /^\s*\p{Nd}+[.)](?=[ \t])/gmu,
  // datumi 12. 12. 2026.
  /(?<![\p{L}\p{N}])\p{Nd}{1,2}\.\s?\p{Nd}{1,2}\.\s?\p{Nd}{4}\.?/gu,
  // upućivanja na prikaze, dijelove rada i hipoteze: "Tablica 3", "u poglavlju 4.2", "hipoteza 2". Svaki broj traži svoju
  // riječ ("Tablica 2 i Tablica 3"); nastavak "i 3" se ne izuzima, jer bi "u Tablici 2 i 45 ispitanika" sakrio brojku.
  /(?<![\p{L}])(?:tablic(?:a|e|i|u|om|ama)|grafikon(?:a|u|om|i|e|ima)?|slik(?:a|e|i|u|om|ama)|prilog(?:a|u|om|e|ima|zi)?|potpoglavlj(?:e|a|u|em|ima)|poglavlj(?:e|a|u|em|ima)|odjeljak|odjeljk(?:a|u|om|e|ima)|hipotez(?:a|e|i|u|om|ama))\s+\p{Nd}+(?:\.\p{Nd}+)*(?![\p{N}]|[.,]\p{Nd}|\s?%)/giu,
  // stranica u citatu: "str. 45" i stranica iza godine u zagradi citata "(Cohen 1960, 41-42)" (samo uz zatvorenu zagradu ili ";")
  /\bstr\.\s*\p{Nd}+(?:\s*[-\u2013]\s*\p{Nd}+)?/giu,
  /(?<=\([^()]*\p{Lu}[^()]*(?:18|19|20)\p{Nd}{2}[a-z]?,\s*)\p{Nd}+(?:\s*[-\u2013]\s*\p{Nd}+)?(?=\s*[);])/gu,
  // redni broj ispred riječi malim slovom: "21. stoljeće"
  /(?<![\p{L}\p{N}_.,])\p{Nd}+\.(?=\s+\p{Ll})/gu,
  // godina: gola 1800 do 2099 bez decimala, postotka i grupe tisućica
  /(?<![\p{L}\p{N}_.,])(?:18|19|20)\p{Nd}{2}(?![\p{N}]|[.,]\p{Nd}|\s?%)/gu,
]

/** Brojčani token: bilo koja decimalna znamenka (i ne-ASCII), s grupama i decimalama; uz slovo ("H1", "T3") nije brojka. */
const NUMBER_TOKEN = /(?<![\p{L}\p{N}_])\p{Nd}+(?:[.,]\p{Nd}+)*(?![\p{L}\p{N}_])/gu

export interface TextNumber {
  raw: string
  start: number
  /** Redak i isječak za nalaz. */
  excerpt: string
}

function mask(text: string, patterns: readonly RegExp[]): string {
  let out = text
  for (const re of patterns) out = out.replace(re, (s) => s.replace(/\p{Nd}/gu, ' '))
  return out
}

function excerptAt(text: string, start: number, len: number): string {
  const a = Math.max(0, start - 60)
  const b = Math.min(text.length, start + len + 60)
  return text.slice(a, b).replace(/\s+/gu, ' ').trim().slice(0, 220)
}

/** Brojke u tekstu koje nose podatak (iznimke iz `EXEMPT` su maskirane; oznake knjige su maskirane). */
export function dataNumbers(text: string): TextNumber[] {
  const src = normalizeCr(text)
  const { placeholders } = findPlaceholders(src)
  let blanked = src
  for (const p of placeholders) blanked = blanked.slice(0, p.start) + ' '.repeat(p.end - p.start) + blanked.slice(p.end)
  const masked = mask(blanked, EXEMPT)
  return Array.from(masked.matchAll(NUMBER_TOKEN), (m) => ({ raw: m[0], start: m.index ?? 0, excerpt: excerptAt(src, m.index ?? 0, m[0].length) }))
}

/**
 * E8: brojka koju model napiše izvan oznake. Svaka je HARD nalaz, i kad je jednaka nekom zapisu iz knjige: jedini dopušteni
 * put brojke u nacrt je oznaka.
 */
export function strayNumberFindings(draft: string, chapter?: string): QualityFinding[] {
  return dataNumbers(draft).map((n) => ({
    id: 'knjiga-brojka-izvan-oznake',
    check: 'empirical_ledger',
    level: 'HARD',
    severity: 'greska',
    message: `brojka "${n.raw}" napisana je izvan oznake {{ledger:id}}; svaka brojka u Rezultatima i Raspravi mora doći iz knjige izračuna`,
    advice: 'Zamijeni brojku oznakom retka knjige izračuna ili je ukloni; ako retka nema, vrijednost se mora izračunati u jezgri.',
    excerpt: n.excerpt,
    ...(chapter ? { chapter } : {}),
  }))
}

/** Sve brojke koje knjiga smije dati tekstu: `display`, n, p i granice intervala u zapisu retka. */
export function ledgerNumbers(entries: readonly StatsLedgerEntry[] | LedgerIndex): Set<string> {
  const index = indexLedger(entries)
  const out = new Set<string>()
  for (const e of index.values()) {
    const decimals = /,(\d+)/.exec(e.display)?.[1].length ?? 0
    const shown = [e.display, formatHr(e.n, 0), ...(e.p !== undefined ? [formatP(e.p)] : []), ...(e.ci ? e.ci.map((b) => formatHr(b, decimals)) : [])]
    for (const s of shown) for (const m of s.matchAll(NUMBER_TOKEN)) out.add(canonicalNumber(m[0]))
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
    .filter((n) => !/^[0-9.,]+$/.test(n.raw) || !allowed.has(canonicalNumber(n.raw)))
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
    const sentences = commonSentences(docParagraphs(c.text).join('\n'))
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

