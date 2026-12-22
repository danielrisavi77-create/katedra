// Izračun nad studentovom tablicom: potvrđene varijable i odabrana pitanja u knjigu izračuna, tablice i grafikone.
// Test bira kod po vrsti varijabli i kaže zašto; model ne računa ništa. Vrijednost koju tablica nema ostaje praznina.
import { formatHr, roundHalfAway } from '../displays'
import { ledgerEntry, type DisplayRule, type StatsLedgerEntry } from '../ledger'
import { sha256Hex } from '../provenance'
import { describe as describeValues, frequencyTable, mean, sd } from '../stats/descriptive'
import { cronbachAlpha, kruskalWallis, levene, oneWayAnova, pairedT } from '../stats/groups'
import { ols } from '../stats/regression'
import { chiSquareIndependence, mannWhitney, pearson, spearman, tTest } from '../stats/tests'
import type { StatMethodId } from '../types'
import { MAX_LEVELS, personalDataIn, type VariableKind } from './columns'
import { cleanInstrument, type ScaleInstrument, type StudentAnalysis, type StudentDisplay, type StudentResults, type StudentVariable } from './student-data'
import { isBlank, parseValue, type RawTable } from './table'

/** Značenje stupca koje je student potvrdio. */
export interface VariableChoice {
  index: number
  label: string
  kind: VariableKind
  unit?: string
  /** Nazivi kategorija ("1" u "muško"); bez naziva vrijedi vrijednost iz tablice. */
  labels?: Readonly<Record<string, string>>
  /** Vrijednost koja znači "nema odgovora" (npr. 99). */
  missingCode?: number | null
}

/** Ukupni rezultat ljestvice: prosjek čestica; obrnuto bodovane čestice okreću se po rasponu odgovora. */
export interface ScaleChoice { label: string; items: number[]; reversed?: number[]; min: number; max: number; /** Podrijetlo ljestvice koje je upisao student; bez njega metodologija ostaje s [PODATAK]. */ instrument?: ScaleInstrument }

export type AnalysisRequest =
  | { type: 'odnos'; a: string; b: string }
  | { type: 'promjena'; before: string; after: string }
  | { type: 'predvidanje'; outcome: string; predictors: string[] }

export interface AnalyzeInput {
  table: RawTable
  variables: readonly VariableChoice[]
  scales?: readonly ScaleChoice[]
  requests?: readonly AnalysisRequest[]
  unit?: string
  origin?: string
}

export class AnalysisError extends Error {}

interface Numeric { type: 'num'; label: string; kind: 'broj' | 'redoslijed' | 'ljestvica'; unit?: string; values: Array<number | null>; note?: string; instrument?: ScaleInstrument }
interface Category { type: 'cat'; label: string; kind: 'kategorija'; values: Array<string | null>; levels: string[] }
type Variable = Numeric | Category

const NUM = (decimals: number): DisplayRule => ({ kind: 'number', decimals })
const P: DisplayRule = { kind: 'p' }

/** Decimale po raspršenju: dvije za mjere reda jedinice, više za male veličine (0,0012 ne smije postati 0,00). */
export function decimalsFor(spread: number | null): number {
  if (!spread || !(spread > 0) || spread >= 0.1) return 2
  return Math.min(8, Math.ceil(-Math.log10(spread)) + 1)
}

function buildVariables(input: AnalyzeInput): Variable[] {
  const { table } = input
  const used = input.variables.filter((item) => item.kind !== 'izostavi')
  const out: Variable[] = used.map((choice) => {
    const label = choice.label.replace(/\s+/g, ' ').trim()
    const cells = table.rows.map((row) => row[choice.index] ?? '')
    if (!label) throw new AnalysisError(`Upiši značenje stupca "${table.header[choice.index]}".`)
    // Zadnja brana: stupac s osobnim podacima ne ulazi u izračun ni kad ga sučelje propusti.
    const personal = personalDataIn(table.header[choice.index], cells).filter((kind) => kind !== 'ime')
    if (personal.length) throw new AnalysisError(`Stupac "${table.header[choice.index]}" ima osobne podatke (${personal.join(', ')}). Ukloni ga.`)
    const isMissing = (cell: string) => isBlank(cell) || (choice.missingCode != null && parseValue(cell, table.decimal) === choice.missingCode)
    if (choice.kind === 'kategorija') {
      const values = cells.map((cell) => (isMissing(cell) ? null : choice.labels?.[cell]?.trim() || cell))
      const levels = [...new Set(values.filter((value): value is string => value !== null))].sort((a, b) => a.localeCompare(b, 'hr', { numeric: true }))
      if (levels.length > MAX_LEVELS) throw new AnalysisError(`"${label}" ima više od ${MAX_LEVELS} različitih odgovora. Odaberi drugu vrstu ili ga izostavi.`)
      return { type: 'cat', label, kind: 'kategorija', values, levels }
    }
    return { type: 'num', label, kind: choice.kind === 'redoslijed' ? 'redoslijed' : 'broj', ...(choice.unit?.trim() ? { unit: choice.unit.trim() } : {}), values: cells.map((cell) => (isMissing(cell) ? null : parseValue(cell, table.decimal))) }
  })
  if (new Set(out.map((item) => item.label.toLocaleLowerCase('hr'))).size !== out.length) throw new AnalysisError('Dvije varijable imaju isti naziv. Promijeni jedan.')
  return out
}

/** Leveneov test kad skupine to dopuštaju; bez raspršenja odstupanja test nije moguć, a analiza svejedno vrijedi. */
function safeLevene(groups: readonly number[][]): ReturnType<typeof levene> | null {
  try { return levene(groups) } catch { return null }
}

/** Razredi jednake širine s okruglim granicama (4 do 10); null kad je vrijednosti ili raspona premalo za sliku raspodjele. */
export function histogramBins(values: readonly number[]): Array<{ label: string; count: number }> | null {
  if (values.length < 20) return null
  const low = Math.min(...values), high = Math.max(...values)
  if (!(high > low)) return null
  const rough = (high - low) / Math.min(8, Math.max(5, Math.ceil(Math.log2(values.length))))
  const power = 10 ** Math.floor(Math.log10(rough))
  const width = [1, 2, 2.5, 5, 10].map((step) => step * power).find((step) => step >= rough - 1e-12) ?? rough
  const first = Math.floor(low / width + 1e-9)
  const last = Math.max(first + 1, Math.ceil(high / width - 1e-9))
  if (last - first < 4 || last - first > 10) return null
  const decimals = Math.max(0, -Math.floor(Math.log10(width) + 1e-9) + (Math.abs(width / 10 ** Math.floor(Math.log10(width) + 1e-9) - 2.5) < 1e-9 ? 1 : 0))
  const text = (value: number) => formatHr(value, decimals)
  const counts = Array.from({ length: last - first }, () => 0)
  // Gornja granica pripada sljedećem razredu, osim u zadnjem.
  for (const value of values) counts[Math.min(counts.length - 1, Math.floor(value / width - first + 1e-9))] += 1
  return counts.map((count, i) => ({ label: `${text((first + i) * width)} do ${text((first + i + 1) * width)}`, count }))
}

const joined = (values: readonly string[]) => values.join(', ')

export async function analyzeStudentTable(input: AnalyzeInput): Promise<StudentResults> {
  const { table } = input
  const variables = buildVariables(input)
  if (!variables.length) throw new AnalysisError('Odaberi barem jedan stupac koji ulazi u rad.')
  const datasetHash = await sha256Hex(new TextEncoder().encode(JSON.stringify([variables.map((item) => [item.label, item.values]), input.scales ?? []])))
  const n = table.rows.length
  const ledger: StatsLedgerEntry[] = []
  const analyses: StudentAnalysis[] = []
  const displays: StudentDisplay[] = []
  const unit = input.unit?.trim() || 'ispitanik'
  /** Izvor prikaza s brojem redaka na kojima je izračun doista proveden (regresija na 178 od 186 ne smije pisati N = 186). */
  const sourceOf = (used: number) => (used === n ? `vlastito istraživanje (N = ${n})` : `vlastito istraživanje (n = ${used})`)
  const source = sourceOf(n)

  const put = (id: string, method: StatMethodId, vars: string[], value: number, rule: DisplayRule, count: number, extra: { unit?: string; ci?: [number, number] | null; decisions?: string[] } = {}): string => {
    if (!Number.isFinite(value)) throw new AnalysisError(`Izračun za "${joined(vars)}" nije moguć nad ovim podacima.`)
    ledger.push(ledgerEntry({ id, method, inputs: { datasetHash, variables: vars, filter: null, weights: null }, decisions: extra.decisions ?? [], value, unit: extra.unit ?? null, ...(extra.ci ? { ci: extra.ci } : {}), n: count }, rule))
    return id
  }
  const shown = (id: string) => ledger.find((entry) => entry.id === id)?.display ?? ''

  // ---------- ljestvice ----------
  const scaleNotes = new Map<string, { alpha: string; items: number }>()
  for (const [at, scale] of (input.scales ?? []).entries()) {
    const label = scale.label.trim()
    const items = scale.items.map((index) => input.variables.find((item) => item.index === index)).map((choice) => variables.find((item) => item.label === choice?.label.replace(/\s+/g, ' ').trim()))
    if (!label || items.length < 2 || items.some((item) => !item || item.type !== 'num')) throw new AnalysisError('Ljestvica treba naziv i barem dvije brojčane čestice.')
    if (variables.some((item) => item.label.toLocaleLowerCase('hr') === label.toLocaleLowerCase('hr'))) throw new AnalysisError(`Naziv "${label}" već postoji.`)
    const numeric = items as Numeric[]
    if (!(scale.max > scale.min) || numeric.some((item) => item.values.some((value) => value !== null && (value < scale.min || value > scale.max)))) throw new AnalysisError(`Odgovori ljestvice "${label}" izlaze iz raspona ${scale.min} do ${scale.max}.`)
    const reversed = new Set(scale.reversed ?? [])
    const rows = table.rows.map((_, row) => numeric.map((item, j) => {
      const value = item.values[row]
      return value === null ? null : reversed.has(scale.items[j]) ? scale.min + scale.max - value : value
    }))
    const alpha = cronbachAlpha(rows)
    const id = put(`L${at + 1}.alfa`, 'cronbach_alpha', numeric.map((item) => item.label).slice(0, 20), alpha.alpha, NUM(2), alpha.n, { decisions: ['samo ispitanici s odgovorom na sve čestice'] })
    scaleNotes.set(label, { alpha: id, items: numeric.length })
    const instrument = cleanInstrument(scale.instrument)
    variables.push({
      type: 'num', label, kind: 'ljestvica', ...(instrument ? { instrument } : {}), values: rows.map((row) => (row.every((value) => value !== null) ? mean(row as number[]) : null)),
      note: `prosjek ${numeric.length} čestica (${joined(numeric.map((item) => item.label))}); raspon odgovora ${scale.min} do ${scale.max}${reversed.size ? `; obrnuto bodovano: ${joined(numeric.filter((_, j) => reversed.has(scale.items[j])).map((item) => item.label))}` : ''}`.slice(0, 600),
    })
  }

  // ---------- opis uzorka i varijabli ----------
  const sampleItems = [{ label: `N (broj redaka; jedan redak je ${unit})`, ledgerId: put('N', 'frequencies', ['broj redaka'], n, NUM(0), n) }]
  const numeric = variables.filter((item): item is Numeric => item.type === 'num')
  const categories = variables.filter((item): item is Category => item.type === 'cat')
  analyses.push({ id: 'uzorak', title: 'Uzorak', reason: '', items: sampleItems })

  const sampleRows: string[][] = [['Obilježje', 'n', '%']]
  for (const item of categories) {
    const at = variables.indexOf(item) + 1
    const freq = frequencyTable(item.values, { order: item.levels })
    if (!freq.rows.length) throw new AnalysisError(`"${item.label}" nema nijednu vrijednost.`)
    analyses.push({
      id: `V${at}`, title: `Raspodjela: ${item.label}`, reason: 'Udjeli se računaju od valjanih odgovora.',
      items: freq.rows.flatMap((row, k) => {
        const count = put(`V${at}.k${k + 1}.n`, 'frequencies', [item.label], row.count, NUM(0), freq.valid)
        const share = put(`V${at}.k${k + 1}.udio`, 'frequencies', [item.label], (row.count / freq.valid) * 100, NUM(1), freq.valid, { unit: '%' })
        sampleRows.push([`${item.label}: ${row.value}`.slice(0, 160), shown(count), shown(share)])
        return [{ label: `${row.value}: n`, ledgerId: count }, { label: `${row.value}: udio`, ledgerId: share }]
      }),
    })
  }
  if (sampleRows.length > 1 && sampleRows.length <= 60) displays.unshift({ id: 'T-uzorak', kind: 'tablica', caption: 'Obilježja uzorka', source, rows: sampleRows })

  const describeRows: string[][] = [['Varijabla', 'n', 'M', 'SD', 'Medijan', 'Najmanje', 'Najviše']]
  for (const item of numeric) {
    const at = variables.indexOf(item) + 1
    const d = describeValues(item.values)
    if (!d.n || d.mean === null || d.median === null || d.min === null || d.max === null) throw new AnalysisError(`"${item.label}" nema nijednu brojčanu vrijednost.`)
    const places = NUM(decimalsFor(d.sd))
    const vars = [item.label]
    const items = [
      { label: 'n', ledgerId: put(`V${at}.n`, 'descriptives', vars, d.n, NUM(0), d.n) },
      { label: `M${item.unit ? ` (${item.unit})` : ''}`, ledgerId: put(`V${at}.m`, 'descriptives', vars, d.mean, places, d.n, { ci: d.meanCi }) },
      ...(d.sd !== null ? [{ label: 'SD', ledgerId: put(`V${at}.sd`, 'descriptives', vars, d.sd, places, d.n) }] : []),
      { label: 'medijan', ledgerId: put(`V${at}.med`, 'descriptives', vars, d.median, places, d.n) },
      { label: 'najmanja vrijednost', ledgerId: put(`V${at}.min`, 'descriptives', vars, d.min, places, d.n) },
      { label: 'najveća vrijednost', ledgerId: put(`V${at}.max`, 'descriptives', vars, d.max, places, d.n) },
    ]
    const scale = scaleNotes.get(item.label)
    if (scale) items.push({ label: 'Cronbachova alfa', ledgerId: scale.alpha })
    // Oblik raspodjele glavnih mjera: osnova za izbor parametrijskog postupka. Uz pojedinu ocjenu (redoslijed) ne znači ništa.
    if (item.kind !== 'redoslijed' && d.n >= 8 && d.skewness !== null && d.kurtosis !== null) items.push(
      { label: 'asimetrija', ledgerId: put(`V${at}.asim`, 'descriptives', vars, d.skewness, NUM(2), d.n) },
      { label: 'spljoštenost', ledgerId: put(`V${at}.splj`, 'descriptives', vars, d.kurtosis, NUM(2), d.n) },
    )
    analyses.push({ id: `V${at}`, title: `Opis: ${item.label}`, reason: item.note ?? '', items })
    describeRows.push([`${item.label}${item.unit ? ` (${item.unit})` : ''}`.slice(0, 160), ...['n', 'm', 'sd', 'med', 'min', 'max'].map((key) => shown(`V${at}.${key}`) || '-')])
  }
  if (describeRows.length > 1 && describeRows.length <= 60) displays.push({ id: 'T-opis', kind: 'tablica', caption: 'Deskriptivni pokazatelji', source, rows: describeRows })

  // Grafikon pokazuje ono čega u tablicama nema: raspodjelu glavnih mjera, a ne iste udjele i prosjeke drugi put.
  const asked = [...new Set((input.requests ?? []).flatMap((request) => (request.type === 'predvidanje' ? [request.outcome] : request.type === 'promjena' ? [request.before, request.after] : [request.a, request.b])))]
  const charted = [...asked.map((label) => numeric.find((item) => item.label === label)), ...numeric.filter((item) => item.kind === 'ljestvica')]
    .filter((item, i, all): item is Numeric => item !== undefined && item.kind !== 'redoslijed' && all.indexOf(item) === i).slice(0, 4)
  let histograms = 0
  for (const item of charted) {
    const values = item.values.filter((value): value is number => value !== null)
    const bins = histogramBins(values)
    if (!bins || histograms >= 2) continue
    histograms += 1
    const at = variables.indexOf(item) + 1
    displays.push({ id: `G-R${at}`, kind: 'grafikon', chart: 'stupci', caption: `Raspodjela rezultata: ${item.label}`, source: sourceOf(values.length), rows: [
      [`${item.label}${item.unit ? ` (${item.unit})` : ''}`.slice(0, 160), 'Broj (n)'],
      ...bins.map((bin, k) => [bin.label, shown(put(`V${at}.h${k + 1}`, 'frequencies', [item.label], bin.count, NUM(0), values.length))]),
    ] })
  }
  // Rad samo s kategorijama: jedno obilježje ide u grafikon, a iz tablice uzorka izlazi, da isti podatak ne stoji dvaput.
  if (!histograms && categories.length > 1) {
    const item = categories.map((entry) => ({ entry, levels: new Set(entry.values.filter((value) => value !== null)).size })).filter(({ levels }) => levels >= 3).sort((a, b) => b.levels - a.levels)[0]?.entry
    const sample = displays.find((display) => display.id === 'T-uzorak')
    if (item && sample) {
      const at = variables.indexOf(item) + 1
      const own = sample.rows.filter((row) => row[0].startsWith(`${item.label}: `.slice(0, 160)))
      sample.rows = sample.rows.filter((row) => !own.includes(row))
      displays.push({ id: `G-V${at}`, kind: 'grafikon', chart: 'stupci', caption: `Raspodjela prema obilježju: ${item.label}`, source, rows: [[item.label, 'Udio (%)'], ...own.map((row) => [`${row[0].slice(item.label.length + 2)} (n = ${row[1]})`.slice(0, 160), row[2]])] })
    }
  }

  // ---------- pitanja ----------
  const find = (label: string): Variable => {
    const found = variables.find((item) => item.label === label)
    if (!found) throw new AnalysisError(`Varijabla "${label}" ne postoji.`)
    return found
  }
  const needNumeric = (label: string): Numeric => {
    const found = find(label)
    if (found.type !== 'num') throw new AnalysisError(`"${label}" je skupina, a ovdje treba broj.`)
    return found
  }
  for (const [position, request] of (input.requests ?? []).entries()) {
    const id = `A${position + 1}`
    try {
      if (request.type === 'odnos') relation(id, find(request.a), find(request.b))
      else if (request.type === 'promjena') change(id, needNumeric(request.before), needNumeric(request.after))
      else prediction(id, needNumeric(request.outcome), request.predictors.map(find))
    } catch (error) {
      if (error instanceof AnalysisError) throw error
      const names = request.type === 'odnos' ? [request.a, request.b] : request.type === 'promjena' ? [request.before, request.after] : [request.outcome, ...request.predictors]
      throw new AnalysisError(`Za "${joined(names)}" nema dovoljno valjanih ili različitih vrijednosti. Ukloni to pitanje ili dopuni podatke.`)
    }
  }

  correlationMatrix()

  /** Tri i više brojčanih mjera iz pitanja: korelacijska matrica je zajednički prikaz koji regresija i zasebne korelacije traže. */
  function correlationMatrix() {
    const names = [...new Set((input.requests ?? []).flatMap((request) => (request.type === 'odnos' ? [request.a, request.b] : request.type === 'predvidanje' ? [request.outcome, ...request.predictors] : [])))]
    const vars = names.map((label) => variables.find((item) => item.label === label)).filter((item): item is Numeric => item?.type === 'num')
    const inPairs = (input.requests ?? []).some((request) => request.type === 'predvidanje' || (request.type === 'odnos' && vars.some((item) => item.label === request.a) && vars.some((item) => item.label === request.b)))
    if (!inPairs || vars.length < 3 || vars.length > 10) return
    const rank = vars.some((item) => item.kind === 'redoslijed')
    const method: StatMethodId = rank ? 'spearman' : 'pearson'
    const items: StudentAnalysis['items'] = []
    const sizes: number[] = []
    const rows: string[][] = [['Varijabla', ...vars.map((_, i) => `${i + 1}.`)]]
    try {
      vars.forEach((a, i) => {
        const row = [`${i + 1}. ${a.label}`.slice(0, 160)]
        vars.forEach((b, j) => {
          if (j > i) { row.push(''); return }
          if (j === i) { row.push('-'); return }
          const result = rank ? spearman(a.values, b.values) : pearson(a.values, b.values)
          const key = `A0.r${i + 1}_${j + 1}`
          const pair = [a.label, b.label]
          const r = put(key, method, pair, result.r, NUM(2), result.n, { decisions: result.decisions })
          const p = put(`${key}.p`, method, pair, result.p, P, result.n)
          sizes.push(result.n)
          items.push({ label: `${a.label} i ${b.label}: ${rank ? 'rho' : 'r'}`.slice(0, 400), ledgerId: r }, { label: `${a.label} i ${b.label}: p`.slice(0, 400), ledgerId: p })
          row.push(`${shown(r)}${result.p < 0.001 ? '***' : result.p < 0.01 ? '**' : result.p < 0.05 ? '*' : ''}`)
        })
        rows.push(row)
      })
    } catch { return ledger.splice(0, ledger.length, ...ledger.filter((entry) => !entry.id.startsWith('A0.'))) }
    const low = Math.min(...sizes), high = Math.max(...sizes)
    analyses.push({ id: 'A0', title: `Korelacijska matrica glavnih varijabli (${rank ? 'Spearmanovi' : 'Pearsonovi'} koeficijenti)`, reason: 'Pokazuje povezanost svih parova varijabli iz pitanja; svaki par računa se na ispitanicima s obje vrijednosti.', items: items.slice(0, 60) })
    displays.push({ id: 'T-korelacije', kind: 'tablica', caption: `${rank ? 'Spearmanovi' : 'Pearsonovi'} koeficijenti korelacije među glavnim varijablama`, source: `vlastito istraživanje (n = ${low === high ? low : `${low} do ${high}`}; * p < 0,05, ** p < 0,01, *** p < 0,001)`, rows })
  }

  function relation(id: string, a: Variable, b: Variable) {
    if (a === b) throw new AnalysisError('Odaberi dvije različite varijable.')
    if (a.type === 'cat' && b.type === 'cat') return crosstab(id, a, b)
    if (a.type === 'num' && b.type === 'num') return correlation(id, a, b)
    return a.type === 'cat' ? groups(id, b as Numeric, a) : groups(id, a as Numeric, b as Category)
  }

  function correlation(id: string, a: Numeric, b: Numeric) {
    const rank = a.kind === 'redoslijed' || b.kind === 'redoslijed'
    const result = rank ? spearman(a.values, b.values) : pearson(a.values, b.values)
    const method: StatMethodId = rank ? 'spearman' : 'pearson'
    const vars = [a.label, b.label]
    analyses.push({
      id, title: `Povezanost: ${a.label} i ${b.label} (${rank ? 'Spearmanova' : 'Pearsonova'} korelacija)`,
      reason: `${rank ? 'Spearmanova korelacija jer je barem jedna varijabla ocjena na ljestvici.' : 'Pearsonova korelacija jer su obje varijable brojčane; mjeri linearnu povezanost. Oblik raspodjele provjeren je asimetrijom i spljoštenošću, koje stoje uz opis varijabli.'} Povezanost nije dokaz uzroka.`,
      items: [
        { label: rank ? 'rho' : 'r', ledgerId: put(`${id}.r`, method, vars, result.r, NUM(2), result.n, { ci: rank ? null : result.ci, decisions: result.decisions }) },
        { label: 'p', ledgerId: put(`${id}.p`, method, vars, result.p, P, result.n) },
        { label: 'n (parova)', ledgerId: put(`${id}.n`, method, vars, result.n, NUM(0), result.n) },
      ],
    })
  }

  function crosstab(id: string, a: Category, b: Category) {
    const counts = a.levels.map((x) => b.levels.map((y) => a.values.filter((value, i) => value === x && b.values[i] === y).length))
    const result = chiSquareIndependence(counts)
    const vars = [a.label, b.label]
    const rows: string[][] = [[a.label, ...b.levels.flatMap((level) => [`${level}: n`, `${level}: %`])]]
    const cells = a.levels.flatMap((x, i) => {
      const total = counts[i].reduce((left, right) => left + right, 0)
      const row = [x]
      const items = b.levels.flatMap((y, j) => {
        const key = `${id}.c${i + 1}_${j + 1}`
        const count = put(`${key}.n`, 'contingency_table', vars, counts[i][j], NUM(0), result.n)
        const share = put(`${key}.udio`, 'contingency_table', vars, total ? (counts[i][j] / total) * 100 : 0, NUM(1), Math.max(total, 0), { unit: '%' })
        row.push(shown(count), shown(share))
        return [{ label: `${x}, ${y}: n`, ledgerId: count }, { label: `${x}, ${y}: udio unutar skupine ${x}`, ledgerId: share }]
      })
      rows.push(row)
      return items
    })
    analyses.push({
      id, title: `Povezanost: ${a.label} i ${b.label} (hi-kvadrat test)`,
      reason: `Hi-kvadrat test jer su obje varijable skupine.${result.expectedCountsOk ? '' : ' Očekivane frekvencije su u nekim ćelijama premale, pa rezultat tumači oprezno i to navedi kao ograničenje.'}`,
      items: [
        { label: 'hi-kvadrat', ledgerId: put(`${id}.hi2`, 'chi2_independence', vars, result.chi2, NUM(2), result.n, { decisions: ['bez Yatesove korekcije'] }) },
        { label: 'stupnjevi slobode', ledgerId: put(`${id}.df`, 'chi2_independence', vars, result.df, NUM(0), result.n) },
        { label: 'p', ledgerId: put(`${id}.p`, 'chi2_independence', vars, result.p, P, result.n) },
        { label: 'Cramérov V', ledgerId: put(`${id}.v`, 'cramers_v', vars, result.cramersV, NUM(2), result.n) },
        { label: 'n', ledgerId: put(`${id}.n`, 'chi2_independence', vars, result.n, NUM(0), result.n) },
        ...cells.slice(0, 50),
      ],
    })
    if (rows[0].length <= 12) displays.push({ id: `T-${id}`, kind: 'tablica', caption: `${a.label} i ${b.label}`, source: sourceOf(result.n), rows })
  }

  function groups(id: string, outcome: Numeric, by: Category) {
    const samples = by.levels.map((level) => ({ level, values: outcome.values.filter((value, i): value is number => value !== null && by.values[i] === level) })).filter((group) => group.values.length)
    if (samples.length < 2) throw new AnalysisError(`"${by.label}" ima samo jednu skupinu s vrijednostima za "${outcome.label}".`)
    const small = samples.find((group) => group.values.length < 2)
    if (small) throw new AnalysisError(`Skupina "${small.level}" ima samo jednu vrijednost za "${outcome.label}". Spoji je s drugom ili je izostavi.`)
    const vars = [outcome.label, by.label]
    const spreads = samples.map((group) => sd(group.values))
    const places = NUM(decimalsFor(describeValues(outcome.values).sd))
    const total = samples.reduce((count, group) => count + group.values.length, 0)
    const uneven = Math.max(...spreads) > 2 * Math.min(...spreads)
    const items: StudentAnalysis['items'] = []
    let test: string
    let reason: string
    if (samples.length === 2 && outcome.kind !== 'redoslijed') {
      const r = tTest(samples[0].values, samples[1].values)
      test = 'Welchov t-test'
      reason = 'Welchov t-test jer se uspoređuju dvije neovisne skupine; ne pretpostavlja jednake varijance. Oblik raspodjele provjeren je asimetrijom i spljoštenošću, a jednakost varijanci Leveneovim testom.'
      items.push(
        { label: 't', ledgerId: put(`${id}.t`, 'welch_t', vars, r.t, NUM(2), total, { decisions: r.decisions }) },
        { label: 'stupnjevi slobode', ledgerId: put(`${id}.df`, 'welch_t', vars, r.df, NUM(2), total) },
        { label: 'p', ledgerId: put(`${id}.p`, 'welch_t', vars, r.p, P, total) },
        { label: `razlika prosjeka (${samples[0].level} minus ${samples[1].level})`, ledgerId: put(`${id}.razlika`, 'welch_t', vars, r.meanDifference, places, total, { ci: r.ci }) },
        ...(r.cohensD !== null ? [{ label: 'Cohenov d', ledgerId: put(`${id}.d`, 'welch_t', vars, r.cohensD, NUM(2), total) }] : []),
      )
    } else if (samples.length === 2) {
      const r = mannWhitney(samples[0].values, samples[1].values)
      test = 'Mann-Whitneyjev test'
      reason = 'Mann-Whitneyjev test jer je ishod ocjena na ljestvici, a skupine su dvije.'
      items.push(
        { label: 'U', ledgerId: put(`${id}.u`, 'mann_whitney', vars, r.u1, NUM(1), total, { decisions: r.decisions }) },
        { label: 'p', ledgerId: put(`${id}.p`, 'mann_whitney', vars, r.p, P, total) },
        { label: 'rang-biserijalna korelacija', ledgerId: put(`${id}.rrb`, 'mann_whitney', vars, r.rankBiserial, NUM(2), total) },
      )
    } else if (outcome.kind === 'redoslijed' || uneven) {
      const r = kruskalWallis(samples.map((group) => group.values))
      test = 'Kruskal-Wallisov test'
      reason = `Kruskal-Wallisov test jer ${outcome.kind === 'redoslijed' ? 'je ishod ocjena na ljestvici' : 'se raspršenja skupina jako razlikuju'}, a skupina je više od dvije. Ne kaže koje se skupine međusobno razlikuju.`
      items.push(
        { label: 'H', ledgerId: put(`${id}.h`, 'kruskal_wallis', vars, r.h, NUM(2), total) },
        { label: 'stupnjevi slobode', ledgerId: put(`${id}.df`, 'kruskal_wallis', vars, r.df, NUM(0), total) },
        { label: 'p', ledgerId: put(`${id}.p`, 'kruskal_wallis', vars, r.p, P, total) },
        { label: 'epsilon-kvadrat', ledgerId: put(`${id}.eps2`, 'kruskal_wallis', vars, r.epsilonSquared, NUM(2), total) },
      )
    } else {
      const r = oneWayAnova(samples.map((group) => group.values))
      test = 'jednosmjerna ANOVA'
      reason = 'Jednosmjerna analiza varijance jer se uspoređuju prosjeci više od dvije neovisne skupine. Jednakost varijanci provjerena je Leveneovim testom. Ne kaže koje se skupine međusobno razlikuju.'
      items.push(
        { label: 'F', ledgerId: put(`${id}.f`, 'one_way_anova', vars, r.f, NUM(2), total) },
        { label: 'stupnjevi slobode između skupina', ledgerId: put(`${id}.df1`, 'one_way_anova', vars, r.dfBetween, NUM(0), total) },
        { label: 'stupnjevi slobode unutar skupina', ledgerId: put(`${id}.df2`, 'one_way_anova', vars, r.dfWithin, NUM(0), total) },
        { label: 'p', ledgerId: put(`${id}.p`, 'one_way_anova', vars, r.p, P, total) },
        { label: 'eta-kvadrat', ledgerId: put(`${id}.eta2`, 'one_way_anova', vars, r.etaSquared, NUM(2), total) },
      )
    }
    if (outcome.kind !== 'redoslijed') {
      const l = safeLevene(samples.map((group) => group.values))
      if (l) items.push({ label: `Leveneov test: F(${l.dfBetween}, ${l.dfWithin})`, ledgerId: put(`${id}.levene`, 'levene', vars, l.f, NUM(2), total, { decisions: ['odstupanja od medijana skupine (Brown-Forsythe)'] }) }, { label: 'Leveneov test: p', ledgerId: put(`${id}.levenep`, 'levene', vars, l.p, P, total) })
    }
    const rows: string[][] = [[by.label, 'n', 'M', 'SD', 'Medijan']]
    samples.forEach((group, k) => {
      const d = describeValues(group.values)
      const own = { n: put(`${id}.s${k + 1}.n`, 'descriptives', vars, d.n, NUM(0), d.n), m: put(`${id}.s${k + 1}.m`, 'descriptives', vars, d.mean as number, places, d.n), sd: put(`${id}.s${k + 1}.sd`, 'descriptives', vars, d.sd as number, places, d.n), med: put(`${id}.s${k + 1}.med`, 'descriptives', vars, d.median as number, places, d.n) }
      items.push({ label: `${group.level}: n`, ledgerId: own.n }, { label: `${group.level}: M`, ledgerId: own.m }, { label: `${group.level}: SD`, ledgerId: own.sd }, { label: `${group.level}: medijan`, ledgerId: own.med })
      rows.push([group.level, shown(own.n), shown(own.m), shown(own.sd), shown(own.med)])
    })
    analyses.push({ id, title: `Razlika: ${outcome.label} prema obilježju ${by.label} (${test})`, reason, items })
    const caption = `${outcome.label} prema obilježju: ${by.label}`
    displays.push({ id: `T-${id}`, kind: 'tablica', caption, source: sourceOf(total), rows })
  }

  function change(id: string, before: Numeric, after: Numeric) {
    if (before === after) throw new AnalysisError('Odaberi dvije različite varijable.')
    const r = pairedT(before.values, after.values)
    const vars = [before.label, after.label]
    const complete = before.values.flatMap((value, i) => (value !== null && after.values[i] !== null ? [[value, after.values[i] as number]] : []))
    const places = NUM(decimalsFor(r.sdDifference))
    const rows: string[][] = [['Mjerenje', 'n', 'M', 'SD']]
    const own = [before, after].flatMap((item, k) => {
      const values = complete.map((pair) => pair[k])
      const m = put(`${id}.s${k + 1}.m`, 'descriptives', [item.label], mean(values), places, r.n)
      const s = put(`${id}.s${k + 1}.sd`, 'descriptives', [item.label], sd(values), places, r.n)
      rows.push([item.label, String(shown(`${id}.n`) || shown(put(`${id}.n`, 'paired_t', vars, r.n, NUM(0), r.n))), shown(m), shown(s)])
      return [{ label: `${item.label}: M`, ledgerId: m }, { label: `${item.label}: SD`, ledgerId: s }]
    })
    analyses.push({
      id, title: `Promjena: od "${before.label}" do "${after.label}" (t-test za zavisne uzorke)`,
      reason: 't-test za zavisne uzorke jer su iste jedinice mjerene dvaput. Bez kontrolne skupine promjena nije dokaz učinka.',
      items: [
        { label: 't', ledgerId: put(`${id}.t`, 'paired_t', vars, r.t, NUM(2), r.n) },
        { label: 'stupnjevi slobode', ledgerId: put(`${id}.df`, 'paired_t', vars, r.df, NUM(0), r.n) },
        { label: 'p', ledgerId: put(`${id}.p`, 'paired_t', vars, r.p, P, r.n) },
        { label: 'prosječna promjena (druga mjera minus prva)', ledgerId: put(`${id}.razlika`, 'paired_t', vars, r.meanDifference, places, r.n, { ci: r.ci }) },
        { label: 'Cohenov dz', ledgerId: put(`${id}.dz`, 'paired_t', vars, r.dz, NUM(2), r.n) },
        { label: 'n (potpunih parova)', ledgerId: `${id}.n` },
        ...own,
      ],
    })
    displays.push({ id: `T-${id}`, kind: 'tablica', caption: `${before.label} i ${after.label}`, source: sourceOf(r.n), rows })
  }

  function prediction(id: string, outcome: Numeric, items: Variable[]) {
    if (!items.length || items.includes(outcome) || new Set(items).size !== items.length) throw new AnalysisError('Odaberi ishod i barem jednu drugu varijablu.')
    const predictors = items.map((item) => {
      if (item.type === 'num') return { name: item.label, values: item.values }
      if (item.levels.length !== 2) throw new AnalysisError(`"${item.label}" u predviđanje može ući samo ako ima točno dvije skupine.`)
      return { name: `${item.label}: ${item.levels[1]} (naspram ${item.levels[0]})`, values: item.values.map((value) => (value === null ? null : value === item.levels[1] ? 1 : 0)) }
    })
    const r = ols({ y: outcome.values, predictors })
    if (r.n < 10 * predictors.length) throw new AnalysisError(`Za predviđanje s ${predictors.length} varijabli treba barem ${10 * predictors.length} potpunih redaka, a ima ih ${r.n}.`)
    const vars = [outcome.label, ...items.map((item) => item.label)]
    const rows: string[][] = [['Varijabla', 'b', 'SE', 'β', 't', 'p']]
    // Standardizirani koeficijent: b puta omjer standardnih devijacija prediktora i ishoda na istim potpunim redcima.
    const complete = outcome.values.flatMap((value, i) => (value !== null && predictors.every((item) => item.values[i] !== null) ? [i] : []))
    const spreadOf = (values: readonly (number | null)[]) => sd(complete.map((i) => values[i] as number))
    const outcomeSpread = spreadOf(outcome.values)
    const own = r.coefficients.flatMap((row, k) => {
      const name = k === 0 ? 'Konstanta' : predictors[k - 1].name
      const places = NUM(Math.max(3, decimalsFor(row.se)))
      const key = `${id}.k${k}`
      const b = put(`${key}.b`, 'ols_hc1', vars, row.estimate, places, r.n, { ci: row.ci })
      const se = put(`${key}.se`, 'ols_hc1', vars, row.se, places, r.n)
      const t = put(`${key}.t`, 'ols_hc1', vars, row.statistic, NUM(2), r.n)
      const p = put(`${key}.p`, 'ols_hc1', vars, row.p, P, r.n)
      const beta = k === 0 ? null : put(`${key}.beta`, 'ols_hc1', vars, (row.estimate * spreadOf(predictors[k - 1].values)) / outcomeSpread, NUM(2), r.n)
      rows.push([name, shown(b), shown(se), beta ? shown(beta) : '-', shown(t), shown(p)])
      return [{ label: `${name}: b`, ledgerId: b }, { label: `${name}: SE`, ledgerId: se }, ...(beta ? [{ label: `${name}: β (standardizirani koeficijent)`, ledgerId: beta }] : []), { label: `${name}: t`, ledgerId: t }, { label: `${name}: p`, ledgerId: p }]
    })
    analyses.push({
      id, title: `Predviđanje: ${outcome.label} pomoću ${joined(predictors.map((item) => item.name))} (linearna regresija)`,
      reason: 'Linearna regresija (OLS) s robusnim standardnim pogreškama HC1. Standardizirani koeficijenti β omogućuju usporedbu prediktora s različitim jedinicama. Provjerene su kolinearnost (VIF), ujednačena raspršenost reziduala (Breusch-Paganov test), njihova normalnost (Jarque-Berin test) i utjecajna opažanja (Cookova udaljenost). Koeficijent opisuje povezanost uz ostale varijable u modelu, ne uzrok.',
      items: [
        { label: 'R-kvadrat', ledgerId: put(`${id}.r2`, 'ols_hc1', vars, r.r2, NUM(3), r.n) },
        { label: 'prilagođeni R-kvadrat', ledgerId: put(`${id}.r2adj`, 'ols_hc1', vars, r.r2Adj, NUM(3), r.n) },
        { label: `F(${r.fTest.df1}, ${r.fTest.df2})`, ledgerId: put(`${id}.f`, 'ols_hc1', vars, r.fTest.value, NUM(2), r.n) },
        { label: 'F: stupnjevi slobode modela', ledgerId: put(`${id}.df1`, 'ols_hc1', vars, r.fTest.df1, NUM(0), r.n) },
        { label: 'F: stupnjevi slobode reziduala', ledgerId: put(`${id}.df2`, 'ols_hc1', vars, r.fTest.df2, NUM(0), r.n) },
        { label: 'F: p', ledgerId: put(`${id}.fp`, 'ols_hc1', vars, r.fTest.p, P, r.n) },
        { label: 'n (potpunih redaka)', ledgerId: put(`${id}.n`, 'ols_hc1', vars, r.n, NUM(0), r.n) },
        ...own,
        ...(predictors.length > 1 ? [{ label: 'najveći VIF', ledgerId: put(`${id}.vif`, 'ols_hc1', vars, Math.max(...r.vif.map((item) => item.vif)), NUM(2), r.n) }] : []),
        ...(r.residuals.breuschPagan ? [{ label: 'Breusch-Paganov test: p', ledgerId: put(`${id}.bp`, 'ols_hc1', vars, r.residuals.breuschPagan.p, P, r.n) }] : []),
        { label: 'Jarque-Berin test reziduala: p', ledgerId: put(`${id}.jb`, 'ols_hc1', vars, r.residuals.jarqueBera.p, P, r.n) },
        ...(r.residuals.maxCooksD !== null ? [{ label: 'najveća Cookova udaljenost', ledgerId: put(`${id}.cook`, 'ols_hc1', vars, r.residuals.maxCooksD, NUM(2), r.n) }] : []),
      ].slice(0, 60),
    })
    displays.push({ id: `T-${id}`, kind: 'tablica', caption: `Linearna regresija: ${outcome.label}`, source: sourceOf(r.n), rows })
  }

  return {
    unit, n, ...(input.origin?.trim() ? { origin: input.origin.trim() } : {}),
    variables: variables.map((item): StudentVariable => {
      const valid = item.values.filter((value) => value !== null).length
      return { label: item.label, kind: item.kind, ...(item.type === 'num' && item.unit ? { unit: item.unit } : {}), valid, missing: n - valid, ...(item.type === 'num' && item.note ? { note: item.note } : {}), ...(item.type === 'num' && item.instrument ? { instrument: item.instrument } : {}) }
    }),
    analyses, ledger, displays: displays.slice(0, 16),
  }
}

/** Skupine s manje od tri jedinice: mogu otkriti osobu i ne nose zaključak. */
export function smallGroups(results: StudentResults): string[] {
  return results.analyses.filter((item) => item.title.startsWith('Raspodjela:')).flatMap((analysis) => analysis.items.flatMap((item) => {
    const entry = results.ledger.find((row) => row.id === item.ledgerId)
    return entry && item.label.endsWith(': n') && entry.value < 3 ? [`${analysis.title.replace('Raspodjela: ', '')}: ${item.label.replace(/: n$/, '')} (${roundHalfAway(entry.value, 0)})`] : []
  }))
}
