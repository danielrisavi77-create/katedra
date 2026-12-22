import { describe, expect, it } from 'vitest'

import { computeNextStep } from './next-step'
import { createManuscript, plainTextDocument } from './model'

function manuscript() {
  return createManuscript({ projectId: 'p1', title: 'Tema', workType: 'z' })
}

describe('computeNextStep', () => {
  it('asks for materials while the project has neither text nor materials', () => {
    expect(computeNextStep(manuscript())).toMatchObject({ kind: 'add_materials', destination: 'sources' })
  })

  it('points to the first empty section once materials exist', () => {
    const m = manuscript()
    m.meta = { materials: ['upute'] }
    const step = computeNextStep(m)
    expect(step).toMatchObject({ kind: 'draft_section', destination: 'writing', sectionId: m.sections[0].id })
    expect(step.title).toBe(`Napiši nacrt sekcije "${m.sections[0].title}".`)
  })

  it('counts a local source as material', () => {
    const m = manuscript()
    m.sources = [{ id: 's1', title: 'Izvor', verified: false }]
    expect(computeNextStep(m).kind).toBe('draft_section')
  })

  it('prefers sections waiting for review over drafts', () => {
    const m = manuscript()
    m.meta = { materials: ['upute'] }
    m.sections = m.sections.map((s, i) => ({ ...s, content: plainTextDocument('Tekst.'), status: i === 1 ? 'review' as const : 'draft' as const }))
    expect(computeNextStep(m)).toMatchObject({ kind: 'review_sections', destination: 'review', sectionId: m.sections[1].id })
  })

  it('continues the first draft section when nothing is empty or in review', () => {
    const m = manuscript()
    m.sections = m.sections.map((s) => ({ ...s, content: plainTextDocument('Tekst.'), status: 'draft' as const }))
    expect(computeNextStep(m)).toMatchObject({ kind: 'continue_section', destination: 'writing' })
  })

  it('sends a fully approved manuscript to submission', () => {
    const m = manuscript()
    m.sections = m.sections.map((s) => ({ ...s, content: plainTextDocument('Tekst.'), status: 'approved' as const }))
    expect(computeNextStep(m)).toMatchObject({ kind: 'submit', destination: 'lekta' })
  })

  it('ne šalje studenta pisati popis literature: prazna Literatura ne zaklanja pravi sljedeći korak', () => {
    const m = manuscript()
    const fill = (status: 'draft' | 'approved') => m.sections.map((s) => (s.kind === 'references' ? s : { ...s, content: plainTextDocument('Tekst.'), status }))
    expect(m.sections.some((s) => s.kind === 'references' && s.status === 'empty')).toBe(true)
    expect(computeNextStep({ ...m, sections: fill('draft') })).toMatchObject({ kind: 'continue_section', sectionId: m.sections[0].id })
    expect(computeNextStep({ ...m, sections: fill('approved') }).kind).toBe('submit')
  })

  it('never contradicts itself: title is identical for identical state', () => {
    const m = manuscript()
    m.meta = { materials: ['upute'] }
    expect(computeNextStep(m).title).toBe(computeNextStep({ ...m }).title)
  })
})
