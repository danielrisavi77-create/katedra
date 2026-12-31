import { describe, expect, it } from 'vitest'

import { WRITING_TASK_LIMITS } from '../../manuscript/ai-task-contract'
import { isWritingTaskBody, parseWritingTaskRequest } from './request'

const manuscript = () => ({
  title: 'Rad',
  workType: 'z',
  sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter', text: 'Tekst.' }],
  sources: [],
  meta: {},
})
const body = (task: Record<string, unknown>, context: Record<string, unknown> = {}) => ({ projectId: 'p1', task, context: { manuscript: manuscript(), ...context } })

describe('parseWritingTaskRequest', () => {
  it('accepts a valid task and rebuilds the manuscript from plain text only', () => {
    const parsed = parseWritingTaskRequest({
      ...body({ kind: 'chapter_draft', sectionId: 's1' }),
      capability: 'contextual_ai',
      context: { manuscript: { ...manuscript(), sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter', text: 'Tekst.', content: { type: 'doc', injected: true } }] } },
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.manuscript.sections[0].content).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tekst.' }] }] })
    expect(parsed.value.manuscript.projectId).toBe('p1')
    expect(parsed.value.task).toEqual({ kind: 'chapter_draft', sectionId: 's1' })
  })

  it.each([
    ['an unknown kind', body({ kind: 'write_everything' })],
    ['a section task without a section', body({ kind: 'expand' })],
    ['a section that is not in the manuscript', body({ kind: 'expand', sectionId: 'nope' })],
    ['messages mixed into a task', { ...body({ kind: 'plan' }), messages: [{ role: 'user', content: 'x' }] }],
    ['a plan revision without the change', body({ kind: 'plan_revision' })],
    ['a review sentence that is not in the text', body({ kind: 'citation_check', sectionId: 's1' }, { chapterText: 'Prva rečenica.', reviewSentences: ['Druga rečenica.'] })],
    ['review sentences on another task', body({ kind: 'expand', sectionId: 's1' }, { chapterText: 'Prva rečenica.', reviewSentences: ['Prva rečenica.'] })],
    ['an empty review', body({ kind: 'citation_check', sectionId: 's1' }, { chapterText: 'Prva rečenica.', reviewSentences: [] })],
    ['a citation check without chapter text', body({ kind: 'citation_check', sectionId: 's1' })],
    ['a missing manuscript', { projectId: 'p1', task: { kind: 'plan' }, context: {} }],
    ['a wrong work type', body({ kind: 'plan' }, { manuscript: { ...manuscript(), workType: 'x' } })],
    ['a non-string instruction', body({ kind: 'question', sectionId: 's1', instruction: { role: 'system' } })],
  ])('rejects %s with 400', (_label, input) => {
    expect(parseWritingTaskRequest(input)).toMatchObject({ ok: false, status: 400 })
  })

  it.each([
    ['an instruction over the cap', body({ kind: 'question', sectionId: 's1', instruction: 'x'.repeat(WRITING_TASK_LIMITS.instructionChars + 1) })],
    ['evidence over 12k characters', body({ kind: 'chapter_draft', sectionId: 's1' }, { evidence: [{ sourceId: 'a', pageLabel: null, pageKind: 'none', passage: 1, text: 'x'.repeat(WRITING_TASK_LIMITS.evidenceChars + 1) }] })],
    ['a manuscript over the snapshot cap', body({ kind: 'plan' }, { manuscript: { ...manuscript(), sections: [{ id: 'a', title: 'A', kind: 'chapter', text: 'x'.repeat(WRITING_TASK_LIMITS.manuscriptChars) }, { id: 'b', title: 'B', kind: 'chapter', text: 'y' }] } })],
    ['too many sections', body({ kind: 'plan' }, { manuscript: { ...manuscript(), sections: Array.from({ length: WRITING_TASK_LIMITS.sections + 1 }, (_, i) => ({ id: `s${i}`, title: 'T', kind: 'chapter', text: '' })) } })],
    ['a plan over the cap', body({ kind: 'plan' }, { plan: { thesis: 'x'.repeat(WRITING_TASK_LIMITS.planChars) } })],
  ])('rejects %s with 413', (_label, input) => {
    expect(parseWritingTaskRequest(input)).toMatchObject({ ok: false, status: 413 })
  })

  it('prima sve nacrte doktorata od oko 90.000 riječi', () => {
    const parsed = parseWritingTaskRequest(body({ kind: 'final_review' }, { proposed: { s1: 'riječi '.repeat(90_000) } }))
    expect(parsed.ok && parsed.value.proposed.s1.length).toBe(630_000)
  })

  it('keeps only drafts for sections of this manuscript', () => {
    const parsed = parseWritingTaskRequest(body({ kind: 'final_review' }, { proposed: { s1: 'Nacrt.', other: 'Tuđe.' } }))
    expect(parsed.ok && parsed.value.proposed).toEqual({ s1: 'Nacrt.' })
  })

  it('tells a task body from a legacy messages body', () => {
    expect(isWritingTaskBody(body({ kind: 'plan' }))).toBe(true)
    expect(isWritingTaskBody({ projectId: 'p1', messages: [] })).toBe(false)
    expect(isWritingTaskBody(null)).toBe(false)
  })
})

describe('meta.researchKind (vrsta istraživanja koju je student potvrdio)', () => {
  const metaOf = (researchKind: unknown) => {
    const parsed = parseWritingTaskRequest(body({ kind: 'plan' }, { manuscript: { ...manuscript(), meta: { researchKind } } }))
    if (!parsed.ok) throw new Error('očekivan valjan zahtjev')
    return parsed.value.manuscript.meta.researchKind
  }
  it('prima samo empirijski ili teorijski', () => {
    expect(metaOf('empirijski')).toBe('empirijski')
    expect(metaOf('teorijski')).toBe('teorijski')
  })
  it('kontrola: nepoznata vrijednost ne ulazi, pa odlučuje procjena', () => {
    expect(metaOf('mješoviti')).toBeUndefined()
    expect(metaOf(7)).toBeUndefined()
  })
})
