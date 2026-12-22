// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeStudentTable, AnalysisError, decimalsFor, histogramBins, smallGroups } from './analyze'
import { studentDataFindings } from './check'
import { reviewColumns, type VariableKind } from './columns'
import { parseStudentData, type StudentResults } from './student-data'
import { parseTextTable, type RawTable } from './table'

type Json = Record<string, any>
const dir = path.join(__dirname, 'fixtures')
const ref = JSON.parse(fs.readFileSync(path.join(dir, 'reference.json'), 'utf8')) as Json
const load = (name: string) => parseTextTable(fs.readFileSync(path.join(dir, `${name}.csv`), 'utf8'))
const col = (table: RawTable, header: string, kind: VariableKind, extra: object = {}) => ({ index: table.header.indexOf(header), label: header, kind, ...extra })

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 + 1e-8 * Math.abs(b)
function same(results: StudentResults, expected: Record<string, number>) {
  for (const [id, value] of Object.entries(expected)) {
    const entry = results.ledger.find((row) => row.id === id)
    expect(entry, id).toBeDefined()
    expect(close(entry!.value, value), `${id}: ${entry!.value} naspram ${value}`).toBe(true)
  }
}
const ci = (results: StudentResults, id: string, expected: number[]) => results.ledger.find((row) => row.id === id)!.ci!.forEach((bound, i) => expect(close(bound, expected[i]), `${id} granica ${i}`).toBe(true))
const describes = (d: Json, at: string) => Object.fromEntries(['n', 'm', 'sd', 'med', 'min', 'max'].map((key) => [`${at}.${key}`, d[key]]))

describe('izračun nad studentovom tablicom prema pandas, scipy i statsmodels', () => {
  it('psihologija: ljestvica s obrnutom česticom, oznaka 99, Welch, korelacije, rang testovi, hi-kvadrat', async () => {
    const table = load('psihologija')
    expect(table.decimal).toBe(',')
    expect(reviewColumns(table).find((item) => item.header === 's2')?.missingCode).toBe(99)
    const variables = [
      col(table, 'spol', 'kategorija', { labels: { 1: 'muško', 2: 'žensko' } }), col(table, 'godina', 'kategorija'),
      ...['s1', 's2', 's3', 's4'].map((name) => col(table, name, 'redoslijed', { missingCode: 99 })), col(table, 'san', 'broj', { unit: 'h' }),
    ]
    const at = (name: string) => table.header.indexOf(name)
    const results = await analyzeStudentTable({
      table, variables, scales: [{ label: 'Stres', items: ['s1', 's2', 's3', 's4'].map(at), reversed: [at('s3')], min: 1, max: 5 }],
      requests: [{ type: 'odnos', a: 'Stres', b: 'spol' }, { type: 'odnos', a: 'Stres', b: 'san' }, { type: 'odnos', a: 's1', b: 'san' }, { type: 'odnos', a: 's1', b: 'spol' }, { type: 'odnos', a: 's1', b: 'godina' }, { type: 'odnos', a: 'spol', b: 'godina' }],
    })
    const r = ref.psihologija
    same(results, { N: r.n, 'L1.alfa': r.alpha, 'V1.k1.n': r.spol[0], 'V1.k2.n': r.spol[1], ...describes(r.stres, 'V8'), ...describes(r.san, 'V7'),
      'A1.t': r.welch.t, 'A1.df': r.welch.df, 'A1.p': r.welch.p, 'A1.razlika': r.welch.diff, 'A1.d': r.welch.d,
      'A2.r': r.pearson.r, 'A2.p': r.pearson.p, 'A2.n': r.pearson.n, 'A3.r': r.spearman.r, 'A3.p': r.spearman.p, 'A4.u': r.mann.u, 'A4.p': r.mann.p,
      'A5.h': r.kruskal.h, 'A5.p': r.kruskal.p, 'A6.hi2': r.chi.chi2, 'A6.df': r.chi.df, 'A6.p': r.chi.p, 'A6.v': r.chi.v })
    ci(results, 'V8.m', r.stres.ci); ci(results, 'A1.razlika', r.welch.ci); ci(results, 'A2.r', r.pearson.ci)
    // Negativna kontrola: bez oznake 99 kao praznine izračun se više ne slaže s neovisnim alatom.
    const wrong = await analyzeStudentTable({ table, variables: [col(table, 's2', 'broj')] })
    expect(wrong.ledger.find((row) => row.id === 'V1.max')?.value).toBe(99)
  })

  it('sestrinstvo: mjerenje prije i poslije, ANOVA, hi-kvadrat', async () => {
    const table = load('sestrinstvo')
    const results = await analyzeStudentTable({
      table, variables: [col(table, 'Odjel', 'kategorija'), col(table, 'Znanje prije', 'broj'), col(table, 'Znanje poslije', 'broj'), col(table, 'Pušenje', 'kategorija')],
      requests: [{ type: 'promjena', before: 'Znanje prije', after: 'Znanje poslije' }, { type: 'odnos', a: 'Znanje prije', b: 'Odjel' }, { type: 'odnos', a: 'Odjel', b: 'Pušenje' }],
    })
    const r = ref.sestrinstvo
    same(results, { N: r.n, ...describes(r.prije, 'V2'), ...describes(r.poslije, 'V3'), 'A1.t': r.paired.t, 'A1.df': r.paired.df, 'A1.p': r.paired.p, 'A1.razlika': r.paired.diff, 'A1.dz': r.paired.dz, 'A1.n': r.paired.n,
      'A2.f': r.anova.f, 'A2.p': r.anova.p, 'A2.eta2': r.anova.eta2, 'A2.df2': r.anova.df2, 'A3.hi2': r.chi.chi2, 'A3.p': r.chi.p, 'A3.v': r.chi.v, 'A3.c2_1.n': r.counts[1][0] })
    ci(results, 'A1.razlika', r.paired.ci)
    expect(results.variables.find((item) => item.label === 'Znanje poslije')).toMatchObject({ valid: r.n - 2, missing: 2 })
  })

  it('ekonomija: javni skup, korelacija i regresija s robusnim pogreškama', async () => {
    const table = load('ekonomija')
    expect(reviewColumns(table)[0].suggested).toBe('izostavi')
    const results = await analyzeStudentTable({
      table, unit: 'savezna država', variables: ['murder', 'violent', 'poverty', 'hs_grad', 'single'].map((name) => col(table, name, 'broj')),
      requests: [{ type: 'odnos', a: 'poverty', b: 'murder' }, { type: 'predvidanje', outcome: 'murder', predictors: ['poverty', 'hs_grad', 'single'] }],
    })
    const r = ref.ekonomija
    same(results, { N: r.n, ...describes(r.murder, 'V1'), ...describes(r.violent, 'V2'), 'A1.r': r.pearson.r, 'A1.p': r.pearson.p, 'A2.r2': r.ols.r2, 'A2.r2adj': r.ols.r2adj, 'A2.f': r.ols.f, 'A2.fp': r.ols.fp,
      ...Object.fromEntries(r.ols.b.flatMap((b: number, k: number) => [[`A2.k${k}.b`, b], [`A2.k${k}.se`, r.ols.se[k]], [`A2.k${k}.t`, r.ols.t[k]], [`A2.k${k}.p`, r.ols.p[k]]])) })
    r.ols.ci.forEach((bounds: number[], k: number) => ci(results, `A2.k${k}.b`, bounds))
  })

  it('matrica, standardizirani koeficijenti, stupnjevi slobode i pretpostavke prema statsmodels i scipy', async () => {
    const table = load('ekonomija')
    const results = await analyzeStudentTable({ table, variables: ['murder', 'poverty', 'hs_grad', 'single'].map((name) => col(table, name, 'broj')), requests: [{ type: 'predvidanje', outcome: 'murder', predictors: ['poverty', 'hs_grad', 'single'] }] })
    const r = ref.pretpostavke
    same(results, { 'A1.df1': r.df[0], 'A1.df2': r.df[1], 'A1.vif': r.vif, 'A1.bp': r.bp, 'A1.jb': r.jb, 'A1.cook': r.cook, 'V1.asim': r.asim, 'V1.splj': r.splj,
      ...Object.fromEntries(r.beta.map((beta: number, k: number) => [`A1.k${k + 1}.beta`, beta])),
      ...Object.fromEntries(Object.entries(r.matrica as Record<string, number[]>).flatMap(([key, [value, p]]) => [[`A0.r${key}`, value], [`A0.r${key}.p`, p]])) })
    expect(results.analyses.find((item) => item.id === 'A1')!.items.map((item) => item.label)).toContain('F(3, 47)')
    const matrix = results.displays.find((item) => item.id === 'T-korelacije')!
    expect(matrix.rows.map((row) => row.length)).toEqual([5, 5, 5, 5, 5])
    expect(matrix.rows[2][1]).toMatch(/^0,54\*{3}$/)
    // Izmijenjen koeficijent u matrici ne prolazi zapis, iako nosi zvjezdice.
    const data = { schemaVersion: 1 as const, status: 'imam' as const, at: '', results }
    expect(parseStudentData(structuredClone(data))).not.toBeNull()
    const broken = structuredClone(data)
    broken.results.displays.find((item) => item.id === 'T-korelacije')!.rows[2][1] = '0,71***'
    expect(parseStudentData(broken)).toBeNull()
    const nurses = load('sestrinstvo')
    const groups = await analyzeStudentTable({ table: nurses, variables: [col(nurses, 'Odjel', 'kategorija'), col(nurses, 'Znanje prije', 'broj')], requests: [{ type: 'odnos', a: 'Znanje prije', b: 'Odjel' }] })
    same(groups, { 'A1.levene': r.levene.f, 'A1.levenep': r.levene.p })
  })

  it('prikaz navodi n na kojem je računat, a grafikon ne ponavlja tablicu', async () => {
    const table = load('psihologija')
    const at = (name: string) => table.header.indexOf(name)
    const results = await analyzeStudentTable({
      table, variables: [col(table, 'spol', 'kategorija'), col(table, 'godina', 'kategorija'), ...['s1', 's2', 's3', 's4'].map((name) => col(table, name, 'redoslijed', { missingCode: 99 })), col(table, 'san', 'broj')],
      scales: [{ label: 'Stres', items: ['s1', 's2', 's3', 's4'].map(at), reversed: [at('s3')], min: 1, max: 5, instrument: { name: 'Ljestvica stresa', author: 'Cohen', year: '1983', example: ' ' } }], requests: [{ type: 'predvidanje', outcome: 'san', predictors: ['Stres'] }],
    })
    const n = ref.psihologija.pearson.n
    expect(n).toBeLessThan(results.n)
    expect(results.displays.find((item) => item.id === 'T-A1')?.source).toBe(`vlastito istraživanje (n = ${n})`)
    const bars = results.displays.filter((item) => item.kind === 'grafikon')
    expect(bars.map((item) => item.id)).toEqual(['G-R7', 'G-R8'])
    for (const bar of bars) expect(bar.rows.slice(1).reduce((sum, row) => sum + Number(row[1]), 0)).toBe(results.variables.find((item) => bar.caption.endsWith(item.label))!.valid)
    expect(results.variables.find((item) => item.label === 'Stres')?.instrument).toEqual({ name: 'Ljestvica stresa', author: 'Cohen', year: '1983' })
    expect(parseStudentData(JSON.parse(JSON.stringify({ schemaVersion: 1, status: 'imam', at: '', results })))?.results).toEqual(results)
    // Podatak o ljestvici koji je student upisao ne smije ostati oznaka; onaj koji nije upisao smije.
    const ids = (text: string) => studentDataFindings({ text, role: 'metodologija', results }).filter((item) => item.id === 'podatak-postoji').length
    expect([ids('Ljestvica potječe od [PODATAK: autor, godina i naziv izvorne ljestvice].'), ids('Primjer glasi [PODATAK: doslovan tekst jedne čestice].')]).toEqual([1, 0])
    // Samo kategorije: jedno obilježje je u grafikonu, a ne i u tablici.
    const only = await analyzeStudentTable({ table, variables: [col(table, 'spol', 'kategorija'), col(table, 'godina', 'kategorija')] })
    expect(only.displays.map((item) => [item.id, item.rows.length])).toEqual([['T-uzorak', 3], ['G-V2', 6]])
    expect(only.displays[1].rows[1][0]).toMatch(/^1 \(n = \d+\)$/)
  })

  it('razredi grafikona: okrugle granice, svaka vrijednost jednom, premalo podataka bez slike', () => {
    const values = Array.from({ length: 41 }, (_, i) => 1 + i / 10)
    const bins = histogramBins(values)!
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(41)
    expect(bins[0].label).toMatch(/^1,0 do /)
    expect(histogramBins(values.slice(0, 19))).toBeNull()
    expect(histogramBins(Array.from({ length: 30 }, () => 3))).toBeNull()
  })

  it('svaki rezultat prolazi provjeru zapisa i nema sirovih redaka', async () => {
    const table = load('sestrinstvo')
    const results = await analyzeStudentTable({ table, variables: [col(table, 'Odjel', 'kategorija'), col(table, 'Znanje prije', 'broj')], requests: [{ type: 'odnos', a: 'Znanje prije', b: 'Odjel' }] })
    const data = { schemaVersion: 1 as const, status: 'imam' as const, at: '2026-12-22', results }
    expect(parseStudentData(JSON.parse(JSON.stringify(data)))).toEqual(data)
    expect(JSON.stringify(data)).not.toContain(JSON.stringify(table.rows[0]).slice(1, -1))
  })
})

describe('granice izračuna', () => {
  const table = parseTextTable('skupina;x;y\na;1;0,0012\na;2;0,0013\nb;3;0,0011\nb;4;0,0015\nc;5;0,0014')
  it('mala mjera zadržava značajne decimale', async () => {
    expect(decimalsFor(0.00015)).toBe(5)
    const results = await analyzeStudentTable({ table, variables: [col(table, 'y', 'broj', { unit: 'mm' })] })
    expect(results.ledger.find((row) => row.id === 'V1.m')?.display).toBe('0,00130')
  })
  it('skupina s jednom vrijednošću i konstantna varijabla daju jasnu poruku, ne broj', async () => {
    const variables = [col(table, 'skupina', 'kategorija'), col(table, 'x', 'broj')]
    await expect(analyzeStudentTable({ table, variables, requests: [{ type: 'odnos', a: 'x', b: 'skupina' }] })).rejects.toThrow(/samo jednu vrijednost/)
    const flat = parseTextTable('a;b\n1;1\n1;2\n1;3\n1;4')
    await expect(analyzeStudentTable({ table: flat, variables: [col(flat, 'a', 'broj'), col(flat, 'b', 'broj')], requests: [{ type: 'odnos', a: 'a', b: 'b' }] })).rejects.toThrow(AnalysisError)
    await expect(analyzeStudentTable({ table, variables, requests: [{ type: 'predvidanje', outcome: 'x', predictors: ['skupina'] }] })).rejects.toThrow(/točno dvije skupine/)
  })
  it('male skupine su prepoznate', async () => {
    expect(smallGroups(await analyzeStudentTable({ table, variables: [col(table, 'skupina', 'kategorija')] }))).toEqual(['skupina: a (2)', 'skupina: b (2)', 'skupina: c (1)'])
  })
  it('stupac s osobnim podacima ne ulazi u izračun', async () => {
    const mail = parseTextTable('kontakt;x\nana@primjer.hr;1\niva@primjer.hr;2')
    await expect(analyzeStudentTable({ table: mail, variables: [col(mail, 'kontakt', 'kategorija')] })).rejects.toThrow(/osobne podatke/)
  })
})
