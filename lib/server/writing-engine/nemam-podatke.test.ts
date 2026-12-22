// @vitest-environment node
// Put "Nemam podatke" i "Prikupit ću" kroz stvarne upute: rad ne smije tražiti opis provedenog istraživanja, uzorka ni rezultata.
import { describe, expect, it } from 'vitest'
import { withStudentData } from '../../academic/data-need'
import type { NoDataAlternative } from '../../empirical/data/student-data'
import { aiTaskRequest } from '../../manuscript/ai-task-client'
import { createManuscript } from '../../manuscript/model'
import { buildTaskMessages, specForManuscript } from './index'
import { NO_OWN_RESEARCH_LINE, NOT_CONDUCTED_LINE } from './no-data'
import { parseWritingTaskRequest } from './request'

const FIELDS = {
  psihologija: ['Filozofski fakultet', 'Psihologija', 'Anksioznost i akademski uspjeh studenata', 'd'],
  sestrinstvo: ['Veleučilište u Bjelovaru', 'Sestrinstvo', 'Zadovoljstvo bolesnika sestrinskom skrbi', 'z'],
  strojarstvo: ['Fakultet strojarstva i brodogradnje', 'Strojarstvo', 'Dijagnostika vibracija ventilatora', 'd'],
} as const

function prompts(field: keyof typeof FIELDS, alternative: NoDataAlternative | null) {
  const [institution, program, title, workType] = FIELDS[field]
  const base = createManuscript({ projectId: 'p', workType, title })
  let m = withStudentData({ ...base, meta: { ...base.meta, institution, program } }, alternative ? { schemaVersion: 1, status: 'nemam', alternative, at: '' } : { schemaVersion: 1, status: 'prikupit_cu', at: '' })
  const spec = specForManuscript({ manuscript: m })
  m = { ...m, sections: spec.sections.map((s, i) => ({ ...m.sections[0], id: `s${i}`, title: s.title, order: i, kind: s.role === 'zakljucak' ? 'conclusion' as const : 'chapter' as const })) }
  const plan = { thesis: 'T', question: 'P?', perspectives: [], visuals: [], origin: 'ai' as const, chapters: spec.sections.map((s) => ({ title: s.title, role: s.role, kind: 'chapter' as const, pages: 3, content: '', visuals: [] })) }
  const text = Object.fromEntries(spec.sections.map((s, i) => {
    const parsed = parseWritingTaskRequest(aiTaskRequest(m, { kind: 'chapter_draft', sectionId: `s${i}` }, { plan: plan as never }))
    if (parsed.ok === false) throw new Error(parsed.error)
    return [s.title, buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null } as never)[0].content]
  }))
  return { spec, titles: spec.sections.map((s) => s.title), text }
}

describe('Nemam podatke', () => {
  it.each(['psihologija', 'sestrinstvo', 'strojarstvo'] as const)('%s, pregledni rad: nema metode ni rezultata, a svako poglavlje kaže da vlastitog istraživanja nema', (field) => {
    const { spec, titles, text } = prompts(field, 'pregled')
    expect(spec.method?.kind).toBe('teorijski')
    expect(titles.join(' ')).not.toMatch(/Metodologija|Ispitanici|Rezultati|Implementacija|Evaluacija|Rješenje/)
    for (const s of spec.sections.filter((item) => ['uvod', 'cilj', 'razrada', 'analiza', 'rasprava', 'zakljucak'].includes(item.role))) expect(text[s.title], s.title).toContain(NO_OWN_RESEARCH_LINE)
    expect(Object.values(text).join('\n')).not.toMatch(/\[PODATAK:|Opis rješenja ili implementacije|Očekivane implikacije|rad nosi proračun/)
  })
  it('strojarstvo, proračun: rješenje ostaje, ali kao računski primjer bez mjerenja', () => {
    const { spec, titles, text } = prompts('strojarstvo', 'proracun')
    expect(spec.method).toMatchObject({ kind: 'empirijski', design: 'tehnicki' })
    expect(titles).toContain('Rješenje')
    expect(text['Rješenje']).toMatch(/pretpostavljeno za primjer[\s\S]*ne opisuju se kao provedeni/)
  })
  it.each(['psihologija', 'sestrinstvo'] as const)('%s, prikupit ću: metoda je plan, ne izvještaj', (field) => {
    const { spec, text } = prompts(field, null)
    const method = spec.sections.find((s) => s.role === 'metodologija')!
    expect(text[method.title]).toContain(NOT_CONDUCTED_LINE)
    expect(text[method.title]).not.toContain(NO_OWN_RESEARCH_LINE)
  })
})
