// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runChapterChecks } from '../../agents/autopilot-checks'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { analyzeStudentTable } from './analyze'
import { displaysFor } from './assign'
import { studentDataFindings } from './check'
import type { StudentResults } from './student-data'
import { parseTextTable } from './table'

let results: StudentResults
const at = (id: string) => results.ledger.find((row) => row.id === id)!.display
beforeAll(async () => {
  const table = parseTextTable(fs.readFileSync(path.join(__dirname, 'fixtures', 'sestrinstvo.csv'), 'utf8'))
  results = await analyzeStudentTable({
    table, variables: [{ index: 0, label: 'Odjel', kind: 'kategorija' }, { index: 1, label: 'Znanje prije', kind: 'broj' }, { index: 2, label: 'Znanje poslije', kind: 'broj' }, { index: 3, label: 'Pušenje', kind: 'kategorija' }],
    requests: [{ type: 'promjena', before: 'Znanje prije', after: 'Znanje poslije' }, { type: 'odnos', a: 'Znanje prije', b: 'Odjel' }],
  })
})
const hard = (text: string, role: Parameters<typeof studentDataFindings>[0]['role'] = 'rezultati') => studentDataFindings({ text, role, results }).filter((item) => item.level === 'HARD').map((item) => item.id)

describe('brojke poglavlja prema izračunu', () => {
  it('točne brojke, zaokruženja i konstante metode prolaze', () => {
    expect(hard(`U istraživanju su sudjelovala 63 ispitanika (N = 63). Znanje je poraslo za ${at('A1.razlika')} bodova, t(${at('A1.df')}) = ${at('A1.t')}, p < 0,001, 95 % IP [${results.ledger.find((row) => row.id === 'A1.razlika')!.ci!.map((v) => v.toFixed(2).replace('.', ',')).join('; ')}]. Prosjek prije je ${at('V2.m').slice(0, -1)}.`)).toEqual([])
    expect(hard('Razina značajnosti je 5 %, a razlika je značajna kad je p < 0,05.')).toEqual([])
    expect(hard('Prema Horvatu (2020) prosjek je bio 71,30 bodova.')).toEqual([])
  })
  it.each([
    ['pogrešan prosjek', 'Prosjek znanja prije edukacije bio je 71,30 bodova.'], ['pogrešan N', 'Sudjelovalo je 120 ispitanika.'], ['pogrešan p', 'Razlika je značajna, p = 0,042.'],
    ['postotak koji je samo slučajno jednak broju ispitanika', 'Na svim odjelima 63 % ispitanika puši.'], ['izmišljen omjer', 'Više od polovice, točnije 57,9 % ispitanika, ne puši.'],
  ])('%s je nalaz koji traži novo pisanje', (_, text) => expect(hard(text)).toEqual(['brojka-izvan-podataka']))
  it('teorija se ne provjerava prema podacima studenta', () => expect(hard('Prosjek je 71,30.', 'teorija')).toEqual([]))
  it('tablica: točna prolazi, izmijenjena ćelija ne', () => {
    const rows = results.displays.find((item) => item.id === 'T-A2')!.rows
    const text = (cells: string[][]) => `Tablica: Znanje\n${cells.map((row) => `| ${row.join(' | ')} |`).join('\n')}\nIzvor: vlastito istraživanje`
    expect(hard(text(rows))).toEqual([])
    expect(hard(text(rows.map((row, i) => (i === 1 ? [row[0], row[1], '99,99', ...row.slice(3)] : row))))).toEqual(['brojka-izvan-podataka'])
  })
  it('[PODATAK] pada samo gdje podatak postoji', () => {
    expect(hard('Sudjelovalo je [PODATAK: broj ispitanika].')).toEqual(['podatak-postoji'])
    expect(hard('Vraćeno je [PODATAK: broj vraćenih upitnika], a odobrenje je izdano [PODATAK: datum odobrenja etičkog povjerenstva].')).toEqual([])
  })
})

describe('provjera poglavlja', () => {
  const section = { id: 'r', title: 'Rezultati', kind: 'chapter' as const }
  const run = (studentData?: Parameters<typeof runChapterChecks>[0]['studentData']) => runChapterChecks({ text: 'Prosjek znanja bio je 71,30 bodova.', section, plan: null, parts: null, coverage: null, studentData }).findings.filter((item) => item.id === 'brojka-izvan-podataka')
  it('blokira samo rad s podacima (negativna kontrola: bez njih šuti)', () => {
    expect(run({ schemaVersion: 1, status: 'imam', at: '', results })).toMatchObject([{ level: 'HARD', category: 'strukturno', source: 'brojke' }])
    expect(run()).toEqual([])
    expect(run({ schemaVersion: 1, status: 'prikupit_cu', at: '' })).toEqual([])
  })
})

describe('raspodjela prikaza', () => {
  const plan = { chapters: [
    { title: 'Rezultati', role: 'rezultati', kind: 'chapter', pages: 5, content: '', visuals: [], sectionId: 'r', subchapters: [{ title: 'Obilježja uzorka', words: 200, content: 'opis ispitanika', sources: [] }, { title: 'Znanje prije i poslije edukacije', words: 300, content: 'promjena', sources: [] }, { title: 'Znanje i odjel', words: 300, content: 'razlika među odjelima', sources: [] }] },
    { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: '', visuals: [], sectionId: 'a' },
  ] } as unknown as AutopilotPlan
  it('svaki prikaz ide u točno jedno potpoglavlje, a drugo poglavlje ih ne ponavlja', () => {
    const section = { id: 'r', title: 'Rezultati', kind: 'chapter' as const }
    const parts = [1, 2, 3].map((part) => displaysFor(results, plan, section, part).map((item) => item.id))
    expect(parts.flat().sort()).toEqual(results.displays.map((item) => item.id).sort())
    expect(parts[0]).toContain('T-uzorak')
    expect(parts[2]).toContain('T-A2')
    expect(displaysFor(results, plan, { id: 'a', title: 'Analiza', kind: 'chapter' })).toEqual([])
  })
})
