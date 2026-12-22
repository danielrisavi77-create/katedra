// Pregled stupaca studentove tablice: prijedlog vrste varijable, praznine, sumnjive oznake i osobni podaci. Prijedlog
// ne vrijedi dok ga student ne potvrdi; stupac s osobnim podacima mora se ukloniti prije nastavka.
import { isAmbiguousNumber, isBlank, parseValue, type RawTable } from './table'

export type VariableKind = 'broj' | 'redoslijed' | 'kategorija' | 'izostavi'
export const VARIABLE_KIND_LABEL: Readonly<Record<VariableKind, string>> = {
  broj: 'Broj (dob, bod, mjera)', redoslijed: 'Ocjena na ljestvici (npr. 1 do 5)', kategorija: 'Skupina ili odgovor (npr. spol)', izostavi: 'Ne koristi',
}

/** Najviše kategorija; stupac s više različitih tekstova je slobodan odgovor i ne ulazi u rad. */
export const MAX_LEVELS = 12

export type PersonalDataKind = 'ime' | 'oib' | 'jmbg' | 'e-pošta' | 'telefon' | 'adresa' | 'datum rođenja' | 'broj osiguranja' | 'ip adresa'

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[_\-.]+/g, ' ').trim()

const HEADER_RULES: ReadonlyArray<readonly [PersonalDataKind, RegExp]> = [
  ['ime', /^(?:ime|prezime|ime i prezime|prezime i ime|puno ime|(?:ime|prezime|ime i prezime) (?:ispitani|sudioni|pacijent|bolesni|ucenik|student|djetet|osobe).*|first ?name|last ?name|surname|full ?name|name)$/],
  ['oib', /\boib\b/],
  ['jmbg', /\bjmbg\b/],
  ['e-pošta', /\be ?mail|\be posta|\bemail|^mail$|adresa e poste/],
  ['telefon', /\b(?:telefon|mobitel|mobtel|gsm|phone)|^(?:tel|mob)$/],
  ['adresa', /^(?:adresa|ulica|kucni broj|address)\b(?! e poste)|adresa stanovanja/],
  ['datum rođenja', /datum rod|date of birth/],
  ['broj osiguranja', /\bmbo\b|osigurani|broj zdravstven|maticni broj/],
  ['ip adresa', /\bip ?(?:adresa|address)\b|^ip$/],
]

/** Kontrolna znamenka OIB-a (ISO 7064, MOD 11,10): običan jedanaesteroznamenkasti broj nije OIB. */
export function isOib(raw: string): boolean {
  const text = raw.replace(/^HR/i, '').replace(/\s/g, '')
  if (!/^\d{11}$/.test(text)) return false
  let rest = 10
  for (const digit of text.slice(0, 10)) {
    rest = (rest + Number(digit)) % 10 || 10
    rest = (rest * 2) % 11
  }
  return (11 - rest) % 10 === Number(text[10])
}

export function isJmbg(raw: string): boolean {
  const text = raw.replace(/\s/g, '')
  if (!/^(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{9}$/.test(text)) return false
  const d = [...text].map(Number)
  const rest = 11 - ((7 * (d[0] + d[6]) + 6 * (d[1] + d[7]) + 5 * (d[2] + d[8]) + 4 * (d[3] + d[9]) + 3 * (d[4] + d[10]) + 2 * (d[5] + d[11])) % 11)
  return (rest > 9 ? 0 : rest) === d[12]
}

const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/u
const PHONE = /(?<!\d)(?:(?:\+|00)385[\s/-]?\(?0?\)?[1-9]\d?|0(?:9[1-9]|[1-5]\d?))[\s/-]?\d{3}[\s-]?\d{3,4}(?!\d)/
const NAME = /^\p{Lu}\p{Ll}+(?:[ -]\p{Lu}\p{Ll}+){1,3}$/u
/** Najčešća hrvatska imena i nastavak prezimena: razlikuju ime osobe od naziva ustanove, mjesta ili odgovora. */
const PERSON_HINT = /(?:^| )(?:Ana|Marija|Ivana|Petra|Lucija|Ema|Mia|Sara|Lana|Marina|Maja|Katarina|Josipa|Martina|Iva|Nina|Tea|Ivan|Marko|Josip|Luka|Matej|Petar|Ante|Filip|David|Karlo|Tomislav|Stjepan|Nikola|Mario|Hrvoje|Krešimir|Daniel|Jakov|Borna|Fran)(?= |$)|\p{L}{2,}(?:ić|vić|čić|šić)(?= |$)/u

/** Osobni podatak u jednoj vrijednosti; koristi se i za nazive koji idu iz preglednika. */
export function personalValue(value: string): PersonalDataKind | null {
  if (EMAIL.test(value)) return 'e-pošta'
  if (isOib(value) || /\d{11}/.test(value) && value.split(/\D+/).some(isOib)) return 'oib'
  if (value.split(/\D+/).some(isJmbg)) return 'jmbg'
  if (PHONE.test(value)) return 'telefon'
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value.trim())) return 'ip adresa'
  if (NAME.test(value.trim()) && PERSON_HINT.test(value.trim())) return 'ime'
  return null
}

/** Vrste osobnih podataka u stupcu: po nazivu stupca i po vrijednostima. */
export function personalDataIn(header: string, values: readonly string[]): PersonalDataKind[] {
  const found = new Set<PersonalDataKind>()
  const name = fold(header)
  const filled = values.filter((value) => !isBlank(value))
  for (const [kind, rule] of HEADER_RULES) if (rule.test(name)) found.add(kind)
  if (name === 'dob' && filled.some((value) => /^\d{1,2}[./-]\s?\d{1,2}[./-]\s?(?:19|20)\d{2}\.?$/.test(value))) found.add('datum rođenja')
  let names = 0
  for (const value of filled) {
    const kind = personalValue(value)
    if (kind === 'ime') names += 1
    else if (kind) found.add(kind)
  }
  // Jedan "Hotel Ivan" nije popis imena; udio od petine vrijednosti (ili stupac slobodnog teksta s imenom) jest.
  if (names && names >= Math.max(1, filled.length * 0.2)) found.add('ime')
  return [...found]
}

export interface ColumnReview {
  index: number
  header: string
  suggested: VariableKind
  valid: number
  missing: number
  /** Popunjene vrijednosti koje nisu broj, kad je većina stupca brojčana ("oko 5"). */
  notNumeric: number
  distinct: number
  min: number | null
  max: number | null
  /** Vrijednosti kategorije redom učestalosti (najviše MAX_LEVELS), samo za prikaz na uređaju. */
  levels: string[]
  personal: PersonalDataKind[]
  /** Moguća oznaka "nema odgovora" (99, 999, -9) koja bi iskrivila prosjek. */
  missingCode: number | null
  ambiguousNumbers: boolean
  /** Zašto je stupac izostavljen (šifra, slobodan tekst). */
  note: string | null
}

const MISSING_CODES = [-999, -99, -9, 9, 88, 99, 888, 999, 9999]
const ID_HEADER = /^(?:id|r ?br|redni broj|rb|sifra|kod|broj upitnika|timestamp|vremenska oznaka|vrijeme odgovora|datum)\b/

function suspectCode(values: readonly number[]): number | null {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  if (sorted.length < 3) return null
  const [low, next] = sorted
  const high = sorted[sorted.length - 1]
  const before = sorted[sorted.length - 2]
  if (MISSING_CODES.includes(high) && (high === 9 ? before <= 7 && before > 0 && sorted[0] >= 0 && sorted.every((v) => Number.isInteger(v)) : high > before * 1.5)) return high
  return MISSING_CODES.includes(low) && low < 0 && next >= 0 ? low : null
}

export function reviewColumns(table: RawTable): ColumnReview[] {
  return table.header.map((header, index) => {
    const cells = table.rows.map((row) => row[index] ?? '')
    const filled = cells.filter((value) => !isBlank(value))
    const numbers = filled.map((value) => parseValue(value, table.decimal))
    const valid = numbers.filter((value): value is number => value !== null)
    const counts = new Map<string, number>()
    for (const value of filled) counts.set(value, (counts.get(value) ?? 0) + 1)
    const distinct = counts.size
    const levels = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'hr', { numeric: true })).slice(0, MAX_LEVELS).map(([value]) => value)
    const numeric = filled.length > 0 && valid.length >= filled.length * 0.8
    const integers = valid.every(Number.isInteger)
    const min = valid.length ? valid.reduce((a, b) => Math.min(a, b)) : null
    const max = valid.length ? valid.reduce((a, b) => Math.max(a, b)) : null
    const personal = personalDataIn(header, cells)
    const code = numeric ? suspectCode(valid) : null
    const rest = valid.filter((value) => value !== code)
    const restDistinct = new Set(rest).size
    const top = rest.reduce((a, b) => Math.max(a, b), -Infinity)
    const bottom = rest.reduce((a, b) => Math.min(a, b), Infinity)
    const serial = numeric && integers && distinct === filled.length && filled.length >= 5 && valid.every((value, i) => i === 0 || value === valid[i - 1] + 1)
    let suggested: VariableKind
    let note: string | null = null
    if (personal.length) suggested = 'izostavi'
    else if (!filled.length) { suggested = 'izostavi'; note = 'Stupac je prazan.' } else if (serial || (ID_HEADER.test(fold(header)) && (distinct === filled.length || !numeric))) { suggested = 'izostavi'; note = 'Izgleda kao redni broj, šifra ili vrijeme unosa.' } else if (numeric) {
      suggested = restDistinct <= 2 ? 'kategorija' : integers && bottom >= 0 && bottom <= 1 && top >= 3 && top <= 10 && restDistinct <= 10 && rest.length >= restDistinct * 2 ? 'redoslijed' : 'broj'
    } else if (distinct <= MAX_LEVELS && (distinct <= 5 || distinct <= filled.length / 2)) suggested = 'kategorija'
    else { suggested = 'izostavi'; note = 'Slobodni odgovori ne ulaze u izračun i ne šalju se.' }
    return {
      index, header, suggested, valid: numeric ? valid.length : filled.length, missing: cells.length - filled.length, notNumeric: numeric ? filled.length - valid.length : 0,
      distinct, min: numeric ? min : null, max: numeric ? max : null, levels, personal, missingCode: code,
      ambiguousNumbers: table.decimal === null && filled.some(isAmbiguousNumber), note,
    }
  })
}

/** Tablica bez zadanih stupaca (uklanjanje osobnih podataka); izvorna datoteka se ne mijenja. */
export function withoutColumns(table: RawTable, remove: ReadonlySet<number>): RawTable {
  const keep = table.header.map((_, index) => index).filter((index) => !remove.has(index))
  return { ...table, header: keep.map((index) => table.header[index]), rows: table.rows.map((row) => keep.map((index) => row[index])) }
}
