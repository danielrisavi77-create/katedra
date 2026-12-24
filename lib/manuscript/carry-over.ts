// Prijenos ranijih rezultata u kasnije dijelove rada. Pisac jednog dijela vidi samo kraj prethodnog, pa je zaključak ostajao bez
// brojki, a analiza ih je izvodila naslućivanjem (test engina 2026-12-22, strojarstvo). Ovdje kod iz već napisanih poglavlja vadi
// tablice, izračune, vlastite nalaze, odluke, zaključke dijelova i pojmove, doslovno i s mjestom na kojem stoje. Ništa se ne
// preračunava i ne prepričava. Vrijedi za svaku struku: u pravnom radu to su usvojeni kriteriji i teze, u pregledu nalazi po
// pitanju, u empirijskom rezultati i odluke o hipotezama. Čisto: bez modela, mreže i I/O (server, preglednik i probni tijek).
import { sectionRole, type SectionRole } from '../academic/section-roles'
import { commonSentences } from '../quality/numbers/common'
import { isDisplayLine } from '../quality/style/text'
import { isEquationLine, keyGroups, parenthesizedNumbers, squareNumbers } from './citation-keys'
import { documentText } from './model'
import type { ManuscriptV1 } from './types'

export type CarriedKind = 'tablica' | 'izracun' | 'odluka' | 'nalaz' | 'zakljucak' | 'pojam' | 'izraz'
export interface CarriedItem {
  kind: CarriedKind
  /** Mjesto u radu: "3. Razrada, 3.4. Tijek proračuna". */
  where: string
  text: string
  /** Manji broj ide prvi kad prostor ne dopušta sve. */
  rank: number
}

const RANK: Record<CarriedKind, number> = { tablica: 1, izracun: 1, odluka: 2, nalaz: 3, zakljucak: 4, pojam: 5, izraz: 6 }
const TABLE_ROWS = 14
const TABLE_CELL = 70
const SENTENCE_MAX = 420

/** Dijelovi čiji su brojevi i odluke autorovi; u teoriji i pregledu brojke pripadaju izvorima. */
const OWN_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['cilj', 'metodologija', 'razrada', 'analiza', 'rezultati', 'rasprava'])
const SKIPPED: ReadonlySet<SectionRole> = new Set<SectionRole>(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])

const TABLE_ROW = /^\s*\|(.+)\|\s*$/
const SEPARATOR = /^[\s|:-]+$/
const TABLE_CAPTION = /^\s*(?:\*\*|_)?((?:Tablica|Grafikon)\s*(?:\d+(?:\.\d+)*)?\s*(?:\((?:stupci|linija)\))?\s*[.:].*?)(?:\*\*|_)?\s*$/iu
const SOURCE_LINE = /^\s*(?:\*|_)?Izvor\s*:\s*(.*)$/iu
/** Rezultat na kraju jednadžbe: "= 24,5833 Hz". Izraz bez broja iza zadnjeg znaka jednakosti je simbolički. */
const COMPUTED = /[=≈]\s*[-−]?\d[\d.,]*(?:\s*(?:[%°‰]|[\p{L}µ][\p{L}\d/·²³⁻¹]*))?\s*[.;,]?\s*$/u
const NUMBER = /(?<![\p{L}\d_.,])\d+(?:[.,]\d+)*(?![\d\p{L}])/gu
/** Broj koji nije podatak: poziv na prikaz, dio ili izraz, norma i godina. */
const POINTERS = /(?:(?:tablic|slik|shem|grafikon|dijagram|poglavlj|potpoglavlj|izraz|jednadžb|formul|prilog)\p{L}*|(?:ISO|EN|DIN|IEC|NN|čl\.|st\.|str\.))\s*\(?\d+(?:[.,/-]\d+)*\)?|(?<!\d)(?:19|20)\d{2}(?!\d)/giu
const DECISION = /(?<!\p{L})(?:odabir[ae]\p{L}*|odabran\p{L}*|usvaja\p{L}*|usvojen\p{L}*|prihvać\p{L}*|odbac\p{L}*|odbač\p{L}*|potvrđ\p{L}*|opovrg\p{L}*|(?:ne\s+)?podupir\p{L}*|teza\s+(?:se|je|glasi)|kriterij\p{L}*\s+(?:je|su|glas\p{L}*|čine)|uzima\s+se|pretpostavlj\p{L}*\s+se|mjerodav\p{L}*|(?:ne)?ispunjen\p{L}*|H\d{1,2}[a-z]?)(?!\p{L})/iu
const CONCLUSION = /(?<!\p{L})(?:zaključ\p{L}*|proizlaz\p{L}*|pokaz(?:uje|uju|alo|ala|ao|ali)|utvrđen\p{L}*|slijedi\s+da|prema\s+tome|nalaz\p{L}*|odgovor\p{L}*\s+na|praznin\p{L}*|nedostaj\p{L}*)(?!\p{L})/iu
const DEFINITION = /(?<!\p{L})(?:definira\p{L}*|označava\p{L}*|podrazumijeva\p{L}*|naziva\p{L}*\s+se|smatra\s+se|pod\s+pojmom|u\s+ovom\s+(?:se\s+)?radu)(?!\p{L})/iu
const AUTHOR_YEAR = /\([^()]*\p{L}[^()]*\d{4}[a-z]?[^()]*\)|\p{Lu}\p{L}+(?:\s+i\s+\p{L}+\.?)*\s+\(\d{4}/u

const UNVERIFIED = /\[(?:TREBA|PROVJERI|PODATAK)/
const cites = (sentence: string): boolean => keyGroups(sentence, []).length > 0 || squareNumbers(sentence).length > 0 || AUTHOR_YEAR.test(sentence) || sentence.includes('^[')
const dataNumbers = (sentence: string): string[] => sentence.replace(POINTERS, ' ').match(NUMBER) ?? []

/** Kratak redak bez završne točke ispred teksta: naslov potpoglavlja, s "#" ili bez njega. */
function headingOf(line: string, next: string): string | null {
  const plain = line.replace(/^#{1,6}\s+/, '').trim()
  if (/^#{1,6}\s/.test(line)) return plain
  if (plain.length > 140 || /[.!?:;,]$/.test(plain) || TABLE_ROW.test(line) || isDisplayLine(line) || /[=≈≤≥]/.test(plain) || !/^(?:\d+(?:\.\d+)+\.?\s+)?\p{Lu}/u.test(plain)) return null
  return /^\d+(?:\.\d+)+/.test(plain) || next.length > 160 ? plain : null
}

function tableText(caption: string, rows: readonly string[]): string {
  const clean = rows.filter((row) => !SEPARATOR.test(row)).map((row) => (TABLE_ROW.exec(row)?.[1] ?? '').split('|').map((cell) => { const value = cell.trim(); return value.length > TABLE_CELL ? `${value.slice(0, TABLE_CELL - 1)}…` : value }).join(' | '))
  const shown = clean.slice(0, TABLE_ROWS + 1)
  const left = clean.length - shown.length
  return [caption, ...shown, ...(left > 0 ? [`(još ${left} redaka u tablici)`] : [])].join('\n')
}

/** Ono što jedno napisano poglavlje predaje dalje, redom kojim stoji u tekstu. */
export function carriedFrom(title: string, role: SectionRole, text: string): CarriedItem[] {
  const out: CarriedItem[] = []
  const own = OWN_ROLES.has(role)
  let where = title
  let lastProse: { sentence: string; where: string } | null = null
  const push = (kind: CarriedKind, value: string, rank = RANK[kind], at = where) => {
    const body = value.trim()
    if (body && !out.some((item) => item.text === body)) out.push({ kind, where: at, text: body, rank })
  }
  // Zadnja rečenica potpoglavlja obično nosi njegov ishod; vrijedi i u teoriji i pregledu, gdje vlastitih brojki nema.
  const closePart = () => { if (lastProse && lastProse.sentence.length <= SENTENCE_MAX) push('zakljucak', lastProse.sentence, RANK.zakljucak, lastProse.where); lastProse = null }
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (TABLE_ROW.test(line)) {
      const start = i
      while (i + 1 < lines.length && TABLE_ROW.test(lines[i + 1])) i += 1
      // Dijagram je već prikaz pojmova iz teksta, a ne novi podatak.
      if (/^\s*Dijagram\b/.test(lines[start - 1] ?? '')) continue
      const caption = TABLE_CAPTION.exec(lines[start - 1] ?? '')?.[1] ?? 'Tablica'
      const source = SOURCE_LINE.exec(lines[i + 1] ?? '')?.[1] ?? ''
      const borrowed = cites(source) || /\bprema\b/i.test(source)
      // Popis oznaka i jedinica nije rezultat; tuđa tablica i tablica iz teorije idu iza vlastitih.
      const symbols = /oznak|simbol/i.test(lines[start]) && !lines.slice(start + 1, i + 1).some((row) => dataNumbers(row).length)
      push('tablica', tableText(caption, lines.slice(start, i + 1)), symbols ? RANK.izraz : own && !borrowed ? RANK.tablica : role === 'pregled_literature' ? RANK.odluka : RANK.pojam)
      continue
    }
    if (isEquationLine(line) || (/[=≈]/.test(line) && !/[.!?]\s+\p{Lu}/u.test(line) && (line.match(/(?<![\p{L}_])\p{L}{4,}(?![\p{L}_(])/gu) ?? []).length <= 3)) {
      push(COMPUTED.test(line) ? 'izracun' : 'izraz', line)
      continue
    }
    if (isDisplayLine(line)) continue
    const heading = headingOf(line, lines[i + 1] ?? '')
    if (heading) { closePart(); where = heading === title ? title : `${title}, ${heading}`; continue }
    const sentences = commonSentences(line).map((sentence) => sentence.trim()).filter(Boolean)
    for (const sentence of sentences) {
      if (sentence.length > SENTENCE_MAX || /:$/.test(sentence) || UNVERIFIED.test(sentence)) continue
      const cited = cites(sentence) || (role !== 'rezultati' && parenthesizedNumbers(sentence).length > 0)
      if (!cited && DECISION.test(sentence) && (own || role === 'uvod' || role === 'teorija' || role === 'pregled_literature')) push('odluka', sentence, own ? RANK.odluka : RANK.zakljucak)
      else if (!cited && own && dataNumbers(sentence).length) push('nalaz', sentence)
      else if (!cited && CONCLUSION.test(sentence)) push('zakljucak', sentence)
      else if (DEFINITION.test(sentence)) push('pojam', sentence, /u\s+ovom\s+(?:se\s+)?radu/i.test(sentence) ? RANK.odluka : RANK.pojam)
    }
    // Rečenica s citatom u vlastitom dijelu pripada izvoru, a u pregledu je upravo ona nalaz.
    // Neprovjerena rečenica (oznaka za provjeru) ne prelazi u druga poglavlja ni kao zaključak dijela.
    const last = sentences[sentences.length - 1]
    if (last && !UNVERIFIED.test(last) && !(own && cites(last))) lastProse = { sentence: last, where }
  }
  closePart()
  return out
}

/**
 * Građa iz poglavlja ispred zadanog i, dok se poglavlje piše po dijelovima, iz već napisanog početka samog poglavlja
 * (`proposed[sectionId]`). `proposed` su nacrti ovog pisanja; spremljeni sadržaj vrijedi gdje nacrta nema.
 */
export function carriedItems(manuscript: Pick<ManuscriptV1, 'sections'>, sectionId: string, proposed: Readonly<Record<string, string>> = {}): CarriedItem[] {
  const ordered = [...manuscript.sections].sort((a, b) => a.order - b.order)
  const index = ordered.findIndex((section) => section.id === sectionId)
  if (index < 0) return []
  // Sažetak stoji ispred poglavlja, a piše se iza njih.
  const summary = SKIPPED.has(sectionRole(ordered[index].title, ordered[index].kind))
  const earlier = summary ? ordered : ordered.slice(0, index)
  const own = !summary && proposed[sectionId]?.trim() ? [ordered[index]] : []
  return [...earlier, ...own].flatMap((section) => {
    const role = sectionRole(section.title, section.kind)
    if (SKIPPED.has(role)) return []
    const text = proposed[section.id] ?? documentText(section.content)
    return text.trim() ? carriedFrom(section.title, role, text) : []
  })
}

/** Što dio smije dobiti: teorija samo pojmove i odluke, ostali dijelovi sve. */
export function carriedFor(role: SectionRole, items: readonly CarriedItem[], options: { studentTables?: boolean } = {}): CarriedItem[] {
  if (role === 'uvod' || role === 'cilj') return []
  if (role === 'teorija' || role === 'pregled_literature') return items.filter((item) => item.kind === 'pojam' || item.kind === 'odluka')
  // Tablice iz podataka studenta uputa već nosi izravno (studentDataBlock), pa prostor ide nalazima i odlukama.
  return options.studentTables ? items.map((item) => (item.kind === 'tablica' ? { ...item, rank: RANK.izraz } : item)) : [...items]
}

/** Stavke po važnosti dok stanu u `budget` (vlastiti nalazi od najbližeg poglavlja unatrag), ispisane redom rada i skupljene po mjestu. `seen` je tekst koji uputa već nosi. */
export function carriedBlock(items: readonly CarriedItem[], budget: number, seen = ''): string {
  if (budget <= 0) return ''
  const candidates = items.map((item, order) => ({ item, order })).filter(({ item }) => !seen.includes(item.text))
  const kept = new Set<number>()
  const places = new Set<string>()
  let used = 0
  for (const { item, order } of [...candidates].sort((a, b) => a.item.rank - b.item.rank || (a.item.rank === RANK.nalaz ? b.order - a.order : a.order - b.order))) {
    const cost = item.text.length + 3 + (places.has(item.where) ? 0 : item.where.length + 4)
    if (used + cost > budget) continue
    used += cost
    kept.add(order)
    places.add(item.where)
  }
  const lines: string[] = []
  let where = ''
  for (const { item, order } of candidates) {
    if (!kept.has(order)) continue
    if (item.where !== where) { where = item.where; lines.push(`[${where}]`) }
    lines.push(`- ${item.text}`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- provjera: ista veličina, druga vrijednost

export interface CarriedConflict { label: string; found: string; earlier: string; sentence: string }

const UNIT = String.raw`(?:%|°C|°|k?Hz|MHz|mm|cm|m|km|kg|g|N|kN|MPa|kPa|bar|V|A|W|kW|s|ms|min|h|Nm|J|kJ|EUR|eura|bodova|dana|sati)(?![\p{L}\d/²³⁻])`
const VALUE = String.raw`([-−]?\d+(?:\.\d{3})*(?:,\d+)?)\s*(${UNIT})`
/** Između naziva i vrijednosti smiju stajati samo riječi koje je izriču; sve drugo može mijenjati veličinu ("tri puta", "razmak"). */
const SAYS = String.raw`(?:\s*\([^()\d]{1,20}\))?\s*(?:(?:od|na|je|ima|imaju|iznosi|iznosio|iznosila|iznosilo|jednak[ao]?|=|≈|:|\(|oko|približno|točno|frekvenciju|vrijednost)\s*){1,4}`
/** Rečenica o drugom uvjetu smije nositi drugu vrijednost iste veličine. */
const OTHER_CASE = /(?<!\p{L})(?:ako|kad|kada|bude\s+li|uz|pri|umjesto|promjen\p{L}*|poveća\p{L}*|smanj\p{L}*|viš[aei]|niž[aei]|pomak\p{L}*|pomič\p{L}*|odstupanj\p{L}*|raspon\p{L}*|između|do|najviše|najmanje|višekratni\p{L}*|bočn\p{L}*|razmak\p{L}*|razlik\p{L}*|zbroj\p{L}*|omjer\p{L}*|dvostruk\p{L}*|polovic\p{L}*|trostruk\p{L}*)(?!\p{L})/iu

const numeric = (raw: string): number => Number(raw.replace(/\.(?=\d{3})/g, '').replace('−', '-').replace(',', '.'))
const decimals = (raw: string): number => /,(\d+)$/.exec(raw)?.[1].length ?? 0
/** Isto ili zaokruženo na decimale kojima je zapisano u tekstu. */
const agrees = (raw: string, earlier: string): boolean => Math.abs(numeric(raw) - numeric(earlier)) <= 0.5 * 10 ** -Math.min(decimals(raw), decimals(earlier)) + 1e-9
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Naziv iz tablice u bilo kojem padežu ("Vanjski prsten" i "vanjskog prstena"). */
const inflected = (label: string): string => label.split(/\s+/).map((word) => (word.length > 4 ? `${escape(word.slice(0, -2))}\\p{L}{0,4}` : escape(word))).join('\\s+')

interface Fact { label: string; pattern: string; unit: string; values: string[] }

/** Vlastite vrijednosti s nazivom i jedinicom: retci tablica autorova izračuna i jednadžbe s ishodom. */
function factsOf(text: string): Fact[] {
  const facts = new Map<string, Fact>()
  const add = (label: string, pattern: string, unit: string, value: string) => {
    const key = `${label}|${unit}`
    const fact = facts.get(key) ?? { label, pattern, unit, values: [] }
    fact.values.push(value)
    facts.set(key, fact)
  }
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  for (let i = 0; i < lines.length; i += 1) {
    if (TABLE_ROW.test(lines[i])) {
      const start = i
      while (i + 1 < lines.length && TABLE_ROW.test(lines[i + 1])) i += 1
      const source = SOURCE_LINE.exec(lines[i + 1] ?? '')?.[1] ?? ''
      if (!/autorov|vlastit|izrad/i.test(source) || cites(source)) continue
      const cells = lines.slice(start, i + 1).filter((row) => !SEPARATOR.test(row)).map((row) => (TABLE_ROW.exec(row)?.[1] ?? '').split('|').map((cell) => cell.trim()))
      const header = cells[0] ?? []
      const unitAt = header.findIndex((cell) => /^jedinica$/i.test(cell))
      const unitOf = (row: readonly string[], column: number) => (unitAt >= 0 ? row[unitAt] : new RegExp(`(?:[,(]\\s*)(${UNIT})\\)?$`, 'u').exec(header[column] ?? '')?.[1]) ?? ''
      // Prvi stupac s jedinicom je veličina iz naziva retka; dalji stupci (razmak, odstupanje) su druge veličine.
      for (const row of cells.slice(1)) {
        const column = row.findIndex((cell, index) => index > 0 && /^[-−]?\d[\d.]*(?:,\d+)?$/.test(cell) && unitOf(row, index) !== '')
        if (column < 0) continue
        const [, name, symbol] = /^(.*?)\s*(?:\(([^()]+)\))?$/.exec(row[0]) ?? []
        const unit = unitOf(row, column)
        if (name && name.length > 3) add(name, inflected(name), unit, row[column])
        if (symbol && /^\p{Lu}[\p{L}\d_]+$/u.test(symbol)) add(symbol, escape(symbol), unit, row[column])
      }
      continue
    }
    const equation = isEquationLine(lines[i]) || /^[\p{L}\p{M}_\d]+\s*=/u.test(lines[i]) ? new RegExp(`^([\\p{L}][\\p{L}\\d_]*)\\s*=.*[=≈]\\s*${VALUE}`, 'u').exec(lines[i]) : null
    if (equation && equation[1].length > 1) add(equation[1], escape(equation[1]), equation[3], equation[2])
  }
  return [...facts.values()]
}

/** Vrijednost u kasnijem poglavlju koja se razlikuje od ranijeg vlastitog izračuna iste veličine. Signal, ne presuda. */
export function carriedConflicts(priorText: string, text: string): CarriedConflict[] {
  const facts = factsOf(priorText)
  if (!facts.length) return []
  // Nova vrijednost iste veličine u tablici ili računu ovog poglavlja je njegov vlastiti rezultat.
  const own = factsOf(text)
  const out: CarriedConflict[] = []
  const prose = text.split('\n').filter((line) => line.trim() && !TABLE_ROW.test(line) && !isDisplayLine(line)).flatMap((line) => commonSentences(line))
  for (const sentence of prose) {
    if (OTHER_CASE.test(sentence) || cites(sentence)) continue
    for (const fact of facts) {
      const known = [...fact.values, ...own.filter((item) => item.label === fact.label && item.unit === fact.unit).flatMap((item) => item.values)]
      for (const match of sentence.matchAll(new RegExp(`(?<![\\p{L}\\d]|[·*×]\\s?)${fact.pattern}${SAYS}${VALUE}`, 'giu'))) {
        const [raw, unit] = match.slice(-2)
        if (unit !== fact.unit || known.some((value) => agrees(raw, value))) continue
        if (!out.some((item) => item.sentence === sentence && item.found === `${raw} ${unit}`)) out.push({ label: fact.label, found: `${raw} ${unit}`, earlier: `${fact.values[0]} ${fact.unit}`, sentence })
      }
    }
  }
  return out
}
