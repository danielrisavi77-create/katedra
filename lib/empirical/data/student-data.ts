// Studentovi podaci u rukopisu (meta.studentData): odgovor na "Imaš li podatke?" i zbirni rezultati koje je izračunao kod
// (lib/empirical/data/analyze.ts). Sirovih redaka ovdje nema: ostaju u pregledniku i ne spremaju se. Isti zapis čitaju
// upute pisanja (server) i provjera poglavlja, pa rad i provjera rabe iste brojke.
import type { ChartKind } from '../../manuscript/charts'
import { formatHr } from '../displays'
import { ledgerNumbers, ledgerProblems, signedCanonical, type StatsLedgerEntry } from '../ledger'
import { personalValue } from './columns'

export type DataStatus = 'imam' | 'prikupit_cu' | 'nemam'
/** Rad bez vlastitih podataka: pregled literature ili prikaz slučaja (samo gdje ga upute fakulteta dopuštaju), a u tehnici proračun. */
export type NoDataAlternative = 'pregled' | 'prikaz_slucaja' | 'proracun'

/** Podrijetlo mjernog instrumenta: upisuje ga student, jer ga podaci ne nose, a metodologija ga traži. */
export interface ScaleInstrument { name?: string; author?: string; year?: string; example?: string }

const INSTRUMENT_CHARS: Record<keyof ScaleInstrument, number> = { name: 200, author: 200, year: 20, example: 300 }
export function cleanInstrument(value: ScaleInstrument | undefined): ScaleInstrument | undefined {
  const entries = (Object.keys(INSTRUMENT_CHARS) as Array<keyof ScaleInstrument>).flatMap((key) => { const text = value?.[key]?.replace(/\s+/g, ' ').trim().slice(0, INSTRUMENT_CHARS[key]); return text ? [[key, text] as const] : [] })
  return entries.length ? Object.fromEntries(entries) : undefined
}

export interface StudentVariable {
  label: string
  kind: 'broj' | 'redoslijed' | 'kategorija' | 'ljestvica'
  unit?: string
  valid: number
  missing: number
  /** Čestice ljestvice ili druga napomena o tome kako je varijabla nastala. */
  note?: string
  instrument?: ScaleInstrument
}

export interface StudentAnalysis {
  id: string
  title: string
  /** Zašto je odabran taj postupak i što ga ograničava; ulazi u metodologiju. */
  reason: string
  items: Array<{ label: string; ledgerId: string }>
}

export interface StudentDisplay {
  id: string
  kind: 'tablica' | 'grafikon'
  chart?: ChartKind
  caption: string
  source: string
  rows: string[][]
}

export interface StudentDataV1 {
  schemaVersion: 1
  status: DataStatus
  alternative?: NoDataAlternative
  at: string
  results?: StudentResults
}

export interface StudentResults {
  /** Što je jedan redak tablice: ispitanik, mjerenje, poduzeće. */
  unit: string
  n: number
  /** Studentov kratak opis kako su i kada podaci prikupljeni; prazno kad ga nije upisao. */
  origin?: string
  variables: StudentVariable[]
  analyses: StudentAnalysis[]
  ledger: StatsLedgerEntry[]
  displays: StudentDisplay[]
}

export const STUDENT_DATA_LIMITS = { variables: 60, analyses: 40, items: 60, ledger: 900, displays: 16, rows: 60, columns: 12, labelChars: 160, textChars: 600 } as const
const L = STUDENT_DATA_LIMITS

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000

class Invalid extends Error {}
function str(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Invalid('tekst')
  const text = value.replace(/\s+/g, ' ').trim()
  const personal = personalValue(text)
  // Ime se u nazivu ne može pouzdano razlikovati od mjesta ili ustanove; ostalo ne smije izaći iz preglednika.
  if (personal && personal !== 'ime') throw new Invalid('osobni podatak')
  return text
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Invalid('popis')
  return value
}
function rec(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Invalid('zapis')
  return value
}

function parseInstrument(value: unknown): ScaleInstrument {
  const raw = rec(value)
  const out: ScaleInstrument = {}
  for (const key of Object.keys(INSTRUMENT_CHARS) as Array<keyof ScaleInstrument>) if (raw[key] !== undefined) out[key] = str(raw[key], INSTRUMENT_CHARS[key])
  return out
}

function parseLedger(value: unknown): StatsLedgerEntry[] {
  const entries = list(value, L.ledger).map((item) => {
    const row = rec(item)
    const inputs = rec(row.inputs)
    const nullable = (field: unknown) => (field === null ? null : str(field, L.labelChars))
    return {
      id: str(row.id, 80),
      method: str(row.method, 40) as StatsLedgerEntry['method'],
      inputs: { datasetHash: str(inputs.datasetHash, 64), variables: list(inputs.variables, 20).map((name) => str(name, L.labelChars)), filter: nullable(inputs.filter), weights: nullable(inputs.weights) },
      decisions: list(row.decisions, 12).map((text) => str(text, L.textChars)),
      value: row.value as number,
      display: str(row.display, 60),
      unit: nullable(row.unit),
      ...(row.ci !== undefined ? { ci: row.ci as [number, number] } : {}),
      ...(row.p !== undefined ? { p: row.p as number } : {}),
      n: row.n as number,
    }
  })
  if (!entries.length || ledgerProblems(entries).length) throw new Invalid('knjiga izračuna')
  return entries
}

/** Zvjezdice značajnosti uz koeficijent ("-0,36***") ne mijenjaju vrijednost. */
const CELL_NUMBER = /^[-−]?[\d.,]+(?:\s?%)?\*{0,3}$|^<\s?0,001$/

/** Brojčane ćelije prikaza koje nisu zapis knjige; prvi redak i prvi stupac su nazivi. */
export function foreignCells(rows: readonly (readonly string[])[], ledger: readonly StatsLedgerEntry[]): string[] {
  const allowed = ledgerNumbers(ledger)
  return rows.slice(1).flatMap((row) => row.slice(1)).filter((cell) => CELL_NUMBER.test(cell.trim()) && !allowed.has(signedCanonical(cell.replace(/[%<\s*]/g, ''))))
}

function parseResults(value: unknown): StudentResults {
  const raw = rec(value)
  const ledger = parseLedger(raw.ledger)
  const ids = new Set(ledger.map((entry) => entry.id))
  if (!count(raw.n) || raw.n < 1 || !ledger.some((entry) => entry.id === 'N' && entry.value === raw.n)) throw new Invalid('N')
  const origin = raw.origin === undefined ? '' : str(raw.origin, L.textChars, false)
  return {
    unit: str(raw.unit, 60),
    n: raw.n,
    ...(origin ? { origin } : {}),
    variables: list(raw.variables, L.variables).map((item) => {
      const row = rec(item)
      const kind = (['broj', 'redoslijed', 'kategorija', 'ljestvica'] as const).find((known) => known === row.kind)
      if (!kind || !count(row.valid) || !count(row.missing)) throw new Invalid('varijabla')
      return { label: str(row.label, L.labelChars), kind, ...(row.unit !== undefined ? { unit: str(row.unit, 40) } : {}), valid: row.valid, missing: row.missing, ...(row.note !== undefined ? { note: str(row.note, L.textChars) } : {}), ...(row.instrument !== undefined ? { instrument: parseInstrument(row.instrument) } : {}) }
    }),
    analyses: list(raw.analyses, L.analyses).map((item) => {
      const row = rec(item)
      return {
        id: str(row.id, 40), title: str(row.title, 400), reason: str(row.reason, L.textChars, false),
        items: list(row.items, L.items).map((entry) => {
          const ref = rec(entry)
          const ledgerId = str(ref.ledgerId, 80)
          if (!ids.has(ledgerId)) throw new Invalid('redak knjige')
          return { label: str(ref.label, 400), ledgerId }
        }),
      }
    }),
    ledger,
    displays: list(raw.displays, L.displays).map((item) => {
      const row = rec(item)
      const rows = list(row.rows, L.rows).map((line) => list(line, L.columns).map((cell) => str(cell, L.labelChars, false)))
      if (rows.length < 2 || (row.kind !== 'tablica' && row.kind !== 'grafikon') || foreignCells(rows, ledger).length) throw new Invalid('prikaz')
      return { id: str(row.id, 40), kind: row.kind, ...(row.kind === 'grafikon' ? { chart: row.chart === 'linija' ? 'linija' as const : 'stupci' as const } : {}), caption: str(row.caption, 400), source: str(row.source, 200), rows }
    }),
  }
}

/**
 * Zapis iz pohrane ili zahtjeva. Neispravan, izmijenjen ili nepotpun zapis ne vrijedi (null): rad se tada piše kao da
 * podataka nema, nikad s brojkom koja nije izračunata.
 */
export function parseStudentData(value: unknown): StudentDataV1 | null {
  if (!isRecord(value) || value.schemaVersion !== 1) return null
  const status = (['imam', 'prikupit_cu', 'nemam'] as const).find((known) => known === value.status)
  if (!status) return null
  const at = typeof value.at === 'string' ? value.at.slice(0, 40) : ''
  if (status !== 'imam') return { schemaVersion: 1, status, ...(status === 'nemam' && (value.alternative === 'pregled' || value.alternative === 'prikaz_slucaja' || value.alternative === 'proracun') ? { alternative: value.alternative } : {}), at }
  try {
    return { schemaVersion: 1, status, at, results: parseResults(value.results) }
  } catch {
    return null
  }
}

/** Izračunati rezultati rada; null kad ih nema. */
export function studentResults(meta: { studentData?: StudentDataV1 } | null | undefined): StudentResults | null {
  const data = meta?.studentData
  return data?.status === 'imam' && data.results?.ledger.length ? data.results : null
}

/** Student je priložio podatke: tek tada se traži vlastita tablica ili izračun (usporedba §6 t. 4). */
export function hasStudentData(manuscript: { sources: ReadonlyArray<{ type?: string; origin?: string }>; meta?: { studentData?: StudentDataV1 } }): boolean {
  if (studentResults(manuscript.meta)) return true
  // Skup pronađen u bibliografskom registru je tuđi izvor, ne podaci studenta: s njim bi [PODATAK] nestao bez ijedne brojke.
  return manuscript.sources.some((source) => source.type?.trim().toLowerCase() === 'dataset' && source.origin !== 'registry')
}

/** "M = 3,42; 95 % IP [3,10; 3,74]" ili "p < 0,001": zapis vrijednosti iz knjige, nikad ručno. */
export function itemText(label: string, entry: StatsLedgerEntry): string {
  const value = entry.display.startsWith('<') ? `${label} ${entry.display}` : `${label} = ${entry.display}`
  if (!entry.ci) return value
  const decimals = /,(\d+)/.exec(entry.display)?.[1].length ?? 0
  return `${value}, 95 % IP [${entry.ci.map((bound) => formatHr(bound, decimals)).join('; ')}]`
}

/** "Aitkenova ljestvica prokrastinacije (Aitken, 1982); primjer čestice: ..." ili prazno kad student ništa nije upisao. */
export function instrumentText(instrument: ScaleInstrument | undefined): string {
  if (!instrument) return ''
  const origin = [instrument.author, instrument.year].filter(Boolean).join(', ')
  return [`${instrument.name ? `izvorna ljestvica: ${instrument.name}` : origin ? 'izvorna ljestvica' : ''}${origin ? ` (${origin})` : ''}`, instrument.example ? `primjer čestice: "${instrument.example}"` : ''].filter(Boolean).join('; ')
}

export function analysisLines(analysis: StudentAnalysis, results: Pick<StudentResults, 'ledger'>): string[] {
  const index = new Map(results.ledger.map((entry) => [entry.id, entry]))
  return analysis.items.flatMap((item) => {
    const entry = index.get(item.ledgerId)
    return entry ? [itemText(item.label, entry)] : []
  })
}
