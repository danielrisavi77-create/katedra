// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeStudentTable, AnalysisError, decimalsFor, smallGroups } from './analyze'
import { reviewColumns, type VariableKind } from './columns'
import { parseStudentData, type StudentResults } from './student-data'
import { parseTextTable, type RawTable } from './table'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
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
