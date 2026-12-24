// RP7: zadatak pisanja jednog potpoglavlja (task.part) i jedan ciljani mehanički popravak (context.fixFindings).
import { describe, expect, it } from 'vitest'

import { manuscriptSnapshot } from '../../manuscript/ai-task-client'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { createManuscript, createSection } from '../../manuscript/model'
import { buildTaskMessages, parseWritingTaskRequest, plannedFirst, taskOutputTokens } from './index'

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
    expect(content).toContain('"Potpora" (najviše 900 riječi proze)')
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


// Izvori prije plana: izvori koje plan dodjeljuje potpoglavlju stoje u bloku izvora koraka prvi, a njihov najbolji
// odlomak je medu prvima koje proracun cuva (zivi test: planirani I2, I29, I30, I9 nisu bili u kontekstu koraka).
describe('planirani izvori potpoglavlja u kontekstu koraka', () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    id: `src-${index + 1}`, title: `Analiza stavova građana ${index + 1}`, authors: `Autor${index + 1}, Ana`, year: '2021', origin: 'registry' as const, verified: false,
    abstract: `Stavovi građana o socijalnoj Europi i potpori ${index + 1}. `.repeat(10),
  }))
  const withSources = { ...m, sources: many }
  const planWith = (subSources: string[]): AutopilotPlan => ({
    ...plan,
    chapters: [{ ...plan.chapters[0], sources: ['I3'], subchapters: [{ ...plan.chapters[0].subchapters![0], sources: subSources }, { ...plan.chapters[0].subchapters![1], sources: ['I4'] }] }],
  })
  const promptFor = (planned: AutopilotPlan, evidence: unknown[] = []) => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'chapter_draft', sectionId: 'sec-a', part: 1 }, context: { manuscript: manuscriptSnapshot(withSources), plan: planned, evidence } })
    if (parsed.ok === false) throw new Error(parsed.error)
    return { parsed: parsed.value, content: buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((message) => message.content).join('\n') }
  }
  const keyLines = (content: string) => content.split('\n').filter((line) => /^\[I\d+\]/.test(line)).map((line) => /^\[(I\d+)\]/.exec(line)?.[1])

  it('izvori potpoglavlja pa izvori poglavlja stoje prvi u bloku izvora', () => {
    expect(keyLines(promptFor(planWith(['I29', 'I30', 'I9'])).content).slice(0, 4)).toEqual(['I29', 'I30', 'I9', 'I3'])
  })

  it('najbolji odlomak planiranog izvora ide naprijed, ostali redom klijenta', () => {
    const passage = (sourceId: string, n: number) => ({ sourceId, pageLabel: '1', pageKind: 'printed', passage: n, text: `Odlomak ${sourceId} ${n}.` })
    const evidence = [passage('src-1', 1), passage('src-2', 1), passage('src-30', 1), passage('src-30', 2)]
    const { parsed } = promptFor(planWith(['I30']), evidence)
    const engineModule = plannedFirst(parsed.evidence, ['I30', 'I3'], withSources.sources)
    expect(engineModule.map((item) => `${item.sourceId}:${item.passage}`)).toEqual(['src-30:1', 'src-1:1', 'src-2:1', 'src-30:2'])
  })

  it('negativna kontrola: bez izvora u planu redoslijed ide po relevantnosti, ne po planu', () => {
    const noPlan: AutopilotPlan = { ...plan, chapters: [{ ...plan.chapters[0], sources: undefined, subchapters: plan.chapters[0].subchapters!.map((sub) => ({ ...sub, sources: [] })) }] }
    expect(keyLines(promptFor(noPlan).content).slice(0, 3)).not.toEqual(['I29', 'I30', 'I9'])
    expect(plannedFirst([], ['I1'], many)).toEqual([])
  })

  // Test engina 2026-12-21 (pravo): uputa je tražila 1.200 riječi "(ne ispod 1080)" o presudi koje nema u građi.
  const casePlan = (title: string): AutopilotPlan => ({ ...plan, chapters: [{ ...plan.chapters[0], sources: ['I3'], subchapters: [{ ...plan.chapters[0].subchapters![0], title, words: 1200, content: 'Mjerila za nadzor.', sources: ['I3'] }, plan.chapters[0].subchapters![1]] }] })
  const chunk = (sourceId: string, n: number, text: string) => ({ sourceId, pageLabel: String(n), pageKind: 'printed', passage: 1, text })
  const passages = [...Array.from({ length: 12 }, (_, i) => chunk('src-3', i + 1, `Opća napomena o stavovima građana broj ${i}.`)), chunk('src-3', 40, 'U predmetu Barbulescu Veliko vijeće navodi mjerila za nadzor poruka.')]

  // Građa koja nosi planirani opseg: dvadesetak odlomaka o predmetu, svaki oko 90 riječi.
  const rich = Array.from({ length: 24 }, (_, i) => chunk('src-3', 50 + i, `U predmetu Barbulescu sud ocjenjuje nadzor poruka i mjerila, točka ${i}. ${'Poslodavac mora radnika unaprijed obavijestiti o nadzoru, navesti svrhu i odabrati blažu mjeru kad ona postoji. '.repeat(5)}`))

  it('odlomak o predmetu potpoglavlja ide prvi, a donja granica opsega ostaje kad je građa nosi', () => {
    expect(promptFor(casePlan('Predmet Bărbulescu protiv Rumunjske'), passages).content).toMatch(/\[I3\.1, str\. 40\] "U predmetu Barbulescu/)
    const { content } = promptFor(casePlan('Predmet Bărbulescu protiv Rumunjske'), rich)
    expect(content).toContain('(ne ispod 1080)')
    expect(content).not.toContain('Donje granice nema')
  })

  it('kad građa ne spominje predmet potpoglavlja, uputa ne traži punu duljinu', () => {
    const { content } = promptFor(casePlan('Predmet Bărbulescu protiv Rumunjske'), passages.slice(0, 12))
    expect(content).toContain('Donje granice nema: građa ne spominje predmet potpoglavlja (Bărbulescu, Rumunjske)')
    expect(content).toContain('najviše 1200 riječi proze')
    expect(content).not.toContain('ne ispod')
    // Naslov bez vlastitog imena: granicu mijenja količina građe, ne naslov.
    const thin = promptFor(casePlan('Mjerila za nadzor'), passages.slice(0, 12)).content
    expect(thin).toMatch(/Građa ovog potpoglavlja nosi oko \d+ riječi/)
    expect(thin).not.toContain('ne ispod')
    expect(promptFor(casePlan('Mjerila za nadzor'), rich).content).toContain('(ne ispod 1080)')
  })
})
