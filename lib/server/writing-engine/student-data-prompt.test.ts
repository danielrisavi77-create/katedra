// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { dataQuestionNeeded, noDataOptions, withStudentData } from '../../academic/data-need'
import { hasStudentData } from '../../academic/level-registry'
import { analyzeStudentTable } from '../../empirical/data/analyze'
import type { StudentDataV1 } from '../../empirical/data/student-data'
import { parseTextTable } from '../../empirical/data/table'
import type { WritingTask } from '../../manuscript/ai-task-contract'
import { aiTaskRequest } from '../../manuscript/ai-task-client'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { validateManuscriptBackup } from '../../manuscript/backup-validation'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import { buildTaskMessages } from './index'
import { parseWritingTaskRequest } from './request'

const RAW = 'šifra;skupina;stres\nQX7-tajna;A;3,1\nQX8-tajna;A;3,9\nQX9-tajna;B;2,2\nQY1-tajna;B;2,6\nQY2-tajna;B;2,9'
let data: StudentDataV1
beforeAll(async () => {
  data = { schemaVersion: 1, status: 'imam', at: '2026-12-22T10:00:00Z', results: await analyzeStudentTable({ table: parseTextTable(RAW), origin: 'Anketa u svibnju 2026.', variables: [{ index: 1, label: 'skupina', kind: 'kategorija' }, { index: 2, label: 'stres', kind: 'broj' }], requests: [{ type: 'odnos', a: 'stres', b: 'skupina' }] }) }
})

const base = (meta: ManuscriptV1['meta'] = {}): ManuscriptV1 => {
  const m = createManuscript({ projectId: 'p', workType: 'd', title: 'Stres i skupina' })
  return { ...m, meta: { ...m.meta, institution: 'Filozofski fakultet', program: 'Psihologija', ...meta } }
}
const planOf = (m: ManuscriptV1): AutopilotPlan => ({ thesis: 'T', question: 'P?', perspectives: [], visuals: [], origin: 'ai', chapters: m.sections.map((s) => ({ title: s.title, role: /Metod/.test(s.title) ? 'metodologija' : /Anal|Rezul/.test(s.title) ? 'rezultati' : /Teor/.test(s.title) ? 'teorija' : /Zaklj/.test(s.title) ? 'zakljucak' : 'uvod', kind: s.kind, pages: 2, content: '', visuals: [], sectionId: s.id })) })
/** Isti put kao preglednik i ruta: snimka, provjera zahtjeva, uputa. */
function prompt(m: ManuscriptV1, task: WritingTask): string {
  const parsed = parseWritingTaskRequest(aiTaskRequest(m, task, task.kind === 'plan' ? {} : { plan: planOf(m) }))
  if (parsed.ok === false) throw new Error(parsed.error)
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null } as unknown as Parameters<typeof buildTaskMessages>[1]).map((item) => item.content).join('\n')
}
const section = (m: ManuscriptV1, pattern: RegExp) => m.sections.find((item) => pattern.test(item.title))!.id

describe('studentovi podaci u uputama', () => {
  it('rezultati nose provjerene brojke i gotovu tablicu, nikad sirove retke', () => {
    const m = withStudentData(base(), data)
    const text = prompt(m, { kind: 'chapter_draft', sectionId: section(m, /Anal|Rezul/) })
    expect(text).toContain('PROVJERENI REZULTATI IZ PODATAKA STUDENTA')
    expect(text).toMatch(/A: M = 3,50/)
    expect(text).toContain('Tablica: stres prema obilježju: skupina')
    expect(text).not.toMatch(/NACRT BEZ PODATAKA/)
    for (const task of [{ kind: 'plan' }, { kind: 'chapter_draft', sectionId: section(m, /Anal|Rezul/) }, { kind: 'chapter_draft', sectionId: section(m, /Metod/) }] as WritingTask[]) expect(prompt(m, task)).not.toMatch(/tajna|šifra/)
  })
  it('plan zna varijable i postupke, ali ne i ishod', () => {
    const text = prompt(withStudentData(base(), data), { kind: 'plan' })
    expect(text).toContain('PODACI STUDENTA: podaci su prikupljeni')
    expect(text).toContain('Welchov t-test')
    expect(text).not.toMatch(/3,50|p = 0,/)
  })
  it('metodologija dobiva uzorak i postupke bez rezultata, a teorija ništa', () => {
    const m = withStudentData(base(), data)
    const method = prompt(m, { kind: 'chapter_draft', sectionId: section(m, /Metod/) })
    expect(method).toContain('N = 5')
    expect(method).toContain('Anketa u svibnju 2026.')
    expect(method).not.toContain('3,50')
    expect(prompt(m, { kind: 'chapter_draft', sectionId: section(m, /Teor/) })).not.toContain('PROVJERENI REZULTATI')
  })
  it('negativna kontrola: "prikupit ću" ostaje nacrt s oznakama', () => {
    const m = withStudentData(base(), { schemaVersion: 1, status: 'prikupit_cu', at: '' })
    expect(prompt(m, { kind: 'chapter_draft', sectionId: section(m, /Anal|Rezul/) })).toMatch(/NACRT BEZ PODATAKA[\s\S]*\[PODATAK:/)
  })
  it('prikaz slučaja traži stvarni slučaj', () => {
    expect(prompt(withStudentData(base(), { schemaVersion: 1, status: 'nemam', alternative: 'prikaz_slucaja', at: '' }), { kind: 'plan' })).toContain('PRIKAZ SLUČAJA (odabrao student)')
  })
  it('zahtjev s izmijenjenom brojkom je odbijen, a oštećen zapis iz pohrane ispada', () => {
    const broken = structuredClone(data)
    broken.results!.ledger[1].value += 1
    const m = withStudentData(base(), broken)
    expect(parseWritingTaskRequest(aiTaskRequest(m, { kind: 'plan' }))).toMatchObject({ ok: false, status: 400 })
    const opened = validateManuscriptBackup(m, 'p')
    expect(opened.ok && opened.value.meta.studentData).toBeUndefined()
    const good = validateManuscriptBackup(withStudentData(base(), data), 'p')
    expect(good.ok && good.value.meta.studentData?.results?.n).toBe(5)
  })
})

describe('ima li rad podatke i treba li pitati', () => {
  it('skup iz registra nije podatak studenta', () => {
    const source = { id: 'x', title: 'World dataset', type: 'dataset', verified: true }
    expect(hasStudentData({ sources: [{ ...source, origin: 'registry' }] })).toBe(false)
    expect(hasStudentData({ sources: [source] })).toBe(true)
    expect(hasStudentData(withStudentData(base(), data))).toBe(true)
    expect(hasStudentData(withStudentData(base(), { schemaVersion: 1, status: 'prikupit_cu', at: '' }))).toBe(false)
  })
  it('pita za diplomski iz psihologije, ne za pravo, teorijski rad ni kad je odgovoreno', () => {
    expect(dataQuestionNeeded(base())).toBe(true)
    expect(dataQuestionNeeded(base({ institution: 'Pravni fakultet', program: 'Pravo', unitId: 'pravo' }))).toBe(false)
    expect(dataQuestionNeeded(base({ researchKind: 'teorijski' }))).toBe(false)
    expect(dataQuestionNeeded(withStudentData(base(), { schemaVersion: 1, status: 'prikupit_cu', at: '' }))).toBe(false)
    expect(dataQuestionNeeded({ ...base(), workType: 's', title: 'Pojam države' })).toBe(false)
    expect(dataQuestionNeeded({ ...base(), workType: 's', title: 'Anketa o navikama studenata' })).toBe(true)
  })
  it('izbor bez podataka prati upute fakulteta', () => {
    expect(noDataOptions('vub-zavrsni-sestrinstvo')).toMatchObject({ review: 'dopusten', caseStudy: true })
    expect(noDataOptions('ffzg-psihologija-diplomski')).toMatchObject({ review: 'zabranjen', caseStudy: false })
    expect(noDataOptions('nepoznat')).toMatchObject({ review: 'nepotvrdeno', caseStudy: false, source: null })
    expect(withStudentData(base(), { schemaVersion: 1, status: 'nemam', alternative: 'pregled', at: '' }).meta.researchKind).toBe('teorijski')
  })
})
