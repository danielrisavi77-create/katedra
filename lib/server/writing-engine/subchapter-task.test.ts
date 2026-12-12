// RP7: zadatak pisanja jednog potpoglavlja (task.part) i jedan ciljani mehanički popravak (context.fixFindings).
import { describe, expect, it } from 'vitest'

import { manuscriptSnapshot } from '../../manuscript/ai-task-client'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { createManuscript, createSection } from '../../manuscript/model'
import { buildTaskMessages, parseWritingTaskRequest, taskOutputTokens } from './index'

const NOW = '2026-12-12T10:00:00.000Z'
const m = (() => {
  const base = createManuscript({ projectId: 'p1', workType: 's', now: NOW })
  const sections = [{ ...createSection({ title: '2. Analiza', kind: 'chapter', order: 0, now: NOW }), id: 'sec-a' }]
  return { ...base, title: 'Rad', sections, activeSectionId: 'sec-a' }
})()
const plan: AutopilotPlan = {
  thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai',
  chapters: [{
    title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 4, content: 'Analiza.', visuals: [], sectionId: 'sec-a', sources: ['I1'],
    subchapters: [
      { title: 'Stavovi', words: 300, content: 'Što građani misle.', sources: ['I1'] },
      { title: 'Potpora', words: 900, content: 'O čemu ovisi.', sources: ['I1'] },
    ],
  }],
}
const request = (task: Record<string, unknown>, context: Record<string, unknown> = {}) => parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: manuscriptSnapshot(m), plan, ...context } })

describe('zadatak potpoglavlja i popravka', () => {
  it('prihvaća potpoglavlje iz plana i odbija nepostojeće ili uz drugu vrstu zadatka (negativne kontrole)', () => {
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 2 })).toMatchObject({ ok: true, value: { task: { part: 2 } } })
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 3 })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 0 })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'improve', sectionId: 'sec-a', part: 1, selection: 'x' })).toMatchObject({ ok: false, status: 400 })
  })

  it('uputa piše samo zadano potpoglavlje, a granica izlaza prati opseg potpoglavlja', () => {
    const parsed = request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 2 }, { previousChapter: { title: 'Analiza, 2.1. Stavovi', text: 'Kraj prvog dijela.' } })
    if (parsed.ok === false) throw new Error(parsed.error)
    const engine = { ...parsed.value, profile: null, overlay: null }
    const content = buildTaskMessages(parsed.value.task, engine).map((message) => message.content).join('\n')
    expect(content).toContain('PISANJE PO POTPOGLAVLJU (2. od 2)')
    expect(content).toContain('"Potpora" (oko 900 riječi)')
    expect(content).toContain('Prethodni dio ovog poglavlja')
    const short = request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 })
    if (short.ok === false) throw new Error(short.error)
    const limits = { ceiling: 64_000, base: 1_024 }
    expect(taskOutputTokens(parsed.value.task, engine, limits)).toBeGreaterThan(taskOutputTokens(short.value.task, { ...short.value, profile: null, overlay: null }, limits))
  })

  it('popravak: uputu gradi server iz nalaza, a nalazi idu samo uz improve s tekstom', () => {
    const parsed = request({ kind: 'improve', sectionId: 'sec-a', selection: 'Tekst (Horvat, 2020).' }, { fixFindings: ['napomena autoru stoji usred proze rada'] })
    if (parsed.ok === false) throw new Error(parsed.error)
    const content = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((message) => message.content).join('\n')
    expect(content).toContain('MEHANIČKI POPRAVAK')
    expect(content).toContain('napomena autoru stoji usred proze rada')
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a' }, { fixFindings: ['x'] })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'improve', sectionId: 'sec-a' }, { fixFindings: ['x'] })).toMatchObject({ ok: false, status: 400 })
  })
})

describe('ciljana revizija potpoglavlja (dio B)', () => {
  it('nalazi i prethodni tekst idu modelu kao ograđeni podaci uz pisanje jednog potpoglavlja', () => {
    const parsed = request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 2 }, { revision: { findings: ['napomena autoru stoji usred proze'], previous: 'Prethodni tekst (Horvat, 2020). Napomena za studenta.' } })
    if (parsed.ok === false) throw new Error(parsed.error)
    const content = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((message) => message.content).join('\n')
    expect(content).toContain('CILJANA REVIZIJA')
    expect(content).toContain('napomena autoru stoji usred proze')
    expect(content).toContain('Prethodni tekst (Horvat, 2020).')
    expect(content).toMatch(/nalazi prethodnog pokušaja/)
    // Nenapisano potpoglavlje: samo nalazi, piše se ispočetka.
    const empty = request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 }, { revision: { findings: ['potpoglavlje iz plana nije napisano'], previous: '' } })
    if (empty.ok === false) throw new Error(empty.error)
    const fresh = buildTaskMessages(empty.value.task, { ...empty.value, profile: null, overlay: null }).map((message) => message.content).join('\n')
    expect(fresh).toContain('nije napisano: napiši ga sada')
    expect(fresh).not.toContain('prethodni tekst potpoglavlja')
  })

  it('revizija ide samo uz potpoglavlje i traži bar jedan nalaz (negativne kontrole)', () => {
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a' }, { revision: { findings: ['x'], previous: '' } })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'improve', sectionId: 'sec-a', selection: 'x' }, { revision: { findings: ['x'], previous: '' } })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 }, { revision: { findings: [], previous: 'x' } })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 }, { revision: 'x' })).toMatchObject({ ok: false, status: 400 })
    expect(request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 }, { revision: { findings: ['x'], previous: 'y'.repeat(40_001) } })).toMatchObject({ ok: false, status: 413 })
    const plain = request({ kind: 'chapter_draft', sectionId: 'sec-a', part: 1 })
    expect(plain.ok && 'revision' in plain.value).toBe(false)
  })
})

