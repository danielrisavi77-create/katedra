import { describe, expect, it } from 'vitest'

import type { WritingTask } from '../../../manuscript/ai-task-contract'
import { buildTaskMessages, type EngineContext } from '../index'
import { parseWritingTaskRequest } from '../request'
import { resolvePaperSpec } from './index'
import { TASK_INPUT_CAP, messagesChars } from '../budget'

function manuscript() {
  return {
    title: 'Euroskepticizam u Hrvatskoj',
    workType: 'd',
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' },
      { id: 'analiza', title: '2. Analiza', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
      { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: '' },
    ],
    sources: [],
    meta: {},
  }
}

function build(task: WritingTask, extra: Record<string, unknown> = {}, profile: EngineContext['profile'] = null): string {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: manuscript(), ...extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  const messages = buildTaskMessages(parsed.value.task, { ...parsed.value, profile, overlay: null })
  expect(messagesChars(messages)).toBeLessThanOrEqual(TASK_INPUT_CAP)
  return messages[0].content
}

const PROFILE = { label: 'FPZG diplomski', status: 'verified', citation: 'fpzg', wordMin: 10000, wordMax: 12000, minReferences: 15, sections: ['uvod', 'zaključak', 'literatura', 'sažetak / abstract'] }
const SPEC = resolvePaperSpec({ profile: PROFILE, discipline: 'drustvene', workType: 'd', topic: 'Euroskepticizam u Hrvatskoj', metaCitation: undefined, hasData: false })

describe('plan prima specifikaciju rada', () => {
  const text = build({ kind: 'plan' }, {}, PROFILE)

  it('nosi ukupni opseg, riječi po dijelu, citiranje, minimum izvora i redoslijed baza', () => {
    expect(text).toContain('SPECIFIKACIJA RADA')
    expect(text).toContain(`ukupno ${SPEC.totalWords.target} riječi`)
    const analysis = SPEC.sections.find((s) => s.role === 'analiza')
    expect(text).toContain(`Analiza | uloga analiza | ${analysis?.wordTarget} riječi`)
    expect(text).toContain('NAJMANJE IZVORA: 15')
    expect(text).toContain('FPZG autor-godina')
    expect(text).toContain('1. Hrčak')
  })

  it('stari slobodni opseg i kanonska struktura ne dolaze uz specifikaciju', () => {
    expect(text).not.toContain('CILJANI OPSEG')
    expect(text).not.toContain('KANONSKA STRUKTURA STRUKE')
  })

  it('plan_revision isto dobiva specifikaciju', () => {
    expect(build({ kind: 'plan_revision', instruction: 'skrati teoriju' }, {}, PROFILE)).toContain('SPECIFIKACIJA RADA')
  })
})

describe('poglavlje i sažetak dobivaju svoj dio specifikacije', () => {
  it('chapter_draft: cilj riječi za taj dio, ne za cijeli rad', () => {
    const text = build({ kind: 'chapter_draft', sectionId: 'analiza' }, {}, PROFILE)
    const analysis = SPEC.sections.find((s) => s.role === 'analiza')
    expect(text).toContain(`cilj oko ${analysis?.wordTarget} riječi, raspon ${analysis?.wordMin} do ${analysis?.wordMax}`)
    expect(text).toContain('najmanje 15 izvora')
  })

  it('chapter_draft: specifikacija nadjačava opseg iz plana', () => {
    const plan = { thesis: 'T', question: 'Q', perspectives: [], chapters: [{ title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 99, content: 'x', visuals: [], sectionId: 'analiza' }], visuals: [], origin: 'ai' }
    const text = build({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan }, PROFILE)
    expect(text).toContain('SPECIFIKACIJA ZA OVAJ DIO')
    expect(text).not.toContain('Opseg prema planu')
  })

  it('summary: veličina sažetka iz specifikacije', () => {
    const text = build({ kind: 'summary', sectionId: 'sazetak' }, { proposed: { uvod: 'Tekst uvoda.' } }, PROFILE)
    expect(text).toMatch(/Napiši sažetak rada \(oko 250 riječi, raspon 150 do 350/)
  })
})

describe('sloj fakulteta i specifikacija', () => {
  it('FPZG plan ima točno jedan popis strukture, onaj iz specifikacije', async () => {
    const { FPZG_OVERLAY } = await import('../faculties/fpzg')
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: manuscript() } })
    if (!parsed.ok) throw new Error('parse')
    const text = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: PROFILE, overlay: FPZG_OVERLAY })[0].content
    expect(text).not.toContain('REDOSLIJED DIJELOVA NA OVOJ USTANOVI')
    expect(text.match(/POGLAVLJA I OPSEG PO DIJELU/g)).toHaveLength(1)
    expect(text).toContain('[sloj fakulteta')
    expect(text.indexOf('Literatura | uloga')).toBeLessThan(text.indexOf('Sažetak | uloga'))
    expect(text).toContain('NAPOMENE USTANOVE')
  })
})

describe('chapter_draft uz dvije sekcije iste uloge', () => {
  it('zadržava opseg iz plana umjesto cijelog proračuna uloge', () => {
    const doc = manuscript()
    doc.sections = [
      { id: 'a1', title: 'Analiza intervjua', kind: 'chapter', text: '' },
      { id: 'a2', title: 'Analiza ankete', kind: 'chapter', text: '' },
    ]
    const plan = { thesis: 'T', question: 'Q', perspectives: [], chapters: [{ title: 'Analiza intervjua', role: 'analiza', kind: 'chapter', pages: 4, content: 'x', visuals: [], sectionId: 'a1' }], visuals: [], origin: 'ai' }
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'chapter_draft', sectionId: 'a1' }, context: { manuscript: doc, plan } })
    if (!parsed.ok) throw new Error('parse')
    const text = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: PROFILE, overlay: null })[0].content
    expect(text).not.toContain('SPECIFIKACIJA ZA OVAJ DIO')
    expect(text).toContain('Opseg prema planu: oko 4 stranica')
  })
})
