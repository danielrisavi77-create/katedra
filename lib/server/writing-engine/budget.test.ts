// Proračun konteksta: svaka vrsta zadatka nad realnim diplomskim radom (6 poglavlja po 12k znakova,
// 60k materijala, 12k odlomaka izvora) mora stati pod granicu ulaza /api/chat, inače ruta vraća
// 413 nakon što je student već poslao cijeli rukopis.
import { describe, expect, it } from 'vitest'

import { countChatInputChars } from '../../chat/validation.js'
import { AI_COST_LIMITS } from '../../ai/cost-policy'
import { WRITING_TASK_KINDS, type WritingTask, type WritingTaskKind } from '../../manuscript/ai-task-contract'
import { fitBody, fitLines, fitToCap, FULL_LIMITS, outlineAround, TASK_INPUT_CAP } from './budget'
import { buildTaskMessages, resolveEngineProfile, WritingTaskInputError, type EngineContext } from './index'
import { parseWritingTaskRequest } from './request'
import { buildChapterInstruction } from './autopilot-prompts'
import { buildSectionMessages } from './section-prompt'

/** Raznolik tekst zadane duljine (ne ponavlja isti niz, da skraćivanje ne prođe slučajno). */
function prose(tag: string, length: number): string {
  let out = ''
  for (let index = 0; out.length < length; index += 1) out += `${tag} rečenica ${index} govori o oporavku turizma i prihodu po noćenju. `
  return out.slice(0, length)
}

const CHAPTERS = ['1. Uvod', '2. Teorijski okvir', '3. Metodologija', '4. Analiza', '5. Rasprava', '6. Zaključak']
const ids = ['uvod', 'teorija', 'metoda', 'analiza', 'rasprava', 'zakljucak']

function largeRequest(task: WritingTask, overrides: { activeText?: string } = {}) {
  const sections = [
    ...CHAPTERS.map((title, index) => ({ id: ids[index], title, kind: index === 5 ? 'conclusion' : 'chapter', text: overrides.activeText && ids[index] === task.sectionId ? overrides.activeText : prose(`P${index + 1}`, 12_000) })),
    { id: 'literatura', title: 'Literatura', kind: 'references', text: '' },
    { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: prose('SAZ', 1_500) },
    { id: 'summary', title: 'Summary', kind: 'frontmatter', text: '' },
  ]
  return {
    projectId: 'p1',
    task,
    context: {
      manuscript: {
        title: 'Oporavak turizma nakon pandemije',
        workType: 'd',
        sections,
        sources: Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, title: `Naslov izvora broj ${index} o turizmu i gospodarstvu`, authors: `Autor${index}, Ime`, year: String(2000 + (index % 24)), verified: index % 2 === 0, abstract: prose(`SAZETAK${index}`, 3_000), venue: 'Turizam', type: 'article' })),
        meta: { institution: 'Fakultet političkih znanosti', profileId: 'fpzg-politologija-diplomski' },
      },
      plan: {
        thesis: 'Oporavak je vrijednosni, ne volumni.',
        question: 'Je li oporavak turizma nakon pandemije vrijednosni?',
        perspectives: [{ label: 'Ekonomska', position: 'Prihod raste brže od noćenja.' }],
        chapters: CHAPTERS.map((title, index) => ({ title, role: index === 0 ? 'uvod' : index === 5 ? 'zakljucak' : 'razrada', kind: 'chapter', pages: 8, content: 'Što ide u poglavlje, u dvije rečenice.', visuals: ['Tablica: prihod po noćenju'], sectionId: ids[index] })),
        visuals: [],
        origin: 'ai',
      },
      previousChapter: { title: '3. Metodologija', text: prose('PRETHODNO', 4_000) },
      proposed: Object.fromEntries(ids.map((id, index) => [id, prose(`NACRT${index + 1}`, 12_000)])),
      chapterText: prose('CITAT', 12_000),
      draftedChapters: 6,
      totalChapters: 6,
      materials: [{ name: 'upute-mentora.pdf', text: prose('MATERIJAL-A', 30_000) }, { name: 'clanak.pdf', text: prose('MATERIJAL-B', 30_000) }],
      evidence: Array.from({ length: 40 }, (_, index) => ({ sourceId: `s${index}`, pageLabel: String(10 + index), pageKind: 'printed', passage: index, text: `ODLOMAK-${index}-${'x'.repeat(280)}` })),
    },
  }
}

const TASKS: Record<WritingTaskKind, WritingTask> = {
  plan: { kind: 'plan' },
  plan_revision: { kind: 'plan_revision', instruction: prose('PROMJENA', 3_000) },
  chapter_draft: { kind: 'chapter_draft', sectionId: 'analiza' },
  expand: { kind: 'expand', sectionId: 'analiza', selection: prose('OZNACENO', 6_000), instruction: prose('UPUTA', 4_000) },
  shorten: { kind: 'shorten', sectionId: 'analiza', selection: prose('OZNACENO', 6_000) },
  improve: { kind: 'improve', sectionId: 'analiza' },
  review_section: { kind: 'review_section', sectionId: 'analiza' },
  question: { kind: 'question', sectionId: 'analiza', instruction: prose('PITANJE', 4_000) },
  mentor: { kind: 'mentor', sectionId: 'analiza', instruction: prose('MENTOR', 2_000) },
  coach: { kind: 'coach', sectionId: 'analiza' },
  next: { kind: 'next', sectionId: 'analiza' },
  citation_check: { kind: 'citation_check', sectionId: 'analiza' },
  summary: { kind: 'summary', sectionId: 'sazetak' },
  summary_en: { kind: 'summary_en', sectionId: 'summary' },
  ai_statement: { kind: 'ai_statement' },
  final_review: { kind: 'final_review' },
}

async function engineContext(task: WritingTask, overrides: { activeText?: string } = {}): Promise<{ task: WritingTask; ctx: EngineContext }> {
  const parsed = parseWritingTaskRequest(largeRequest(task, overrides))
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  const { profile, overlay } = await resolveEngineProfile({ profileId: parsed.value.manuscript.meta.profileId })
  return { task: parsed.value.task, ctx: { ...parsed.value, profile, overlay } }
}

describe('task context budget (AI_COST_LIMITS.maxInputChars)', () => {
  it('derives the cap from the billing cost policy instead of a constant', () => {
    expect(TASK_INPUT_CAP).toBe(AI_COST_LIMITS.maxInputChars)
    expect(Object.keys(TASKS).sort()).toEqual([...WRITING_TASK_KINDS].sort())
  })

  it.each(WRITING_TASK_KINDS)('%s on a full diploma thesis fits under the cap', async (kind) => {
    const { task, ctx } = await engineContext(TASKS[kind])
    const messages = buildTaskMessages(task, ctx)
    expect(countChatInputChars(messages)).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    const text = messages.map((message) => message.content).join('\n')
    // Ono što se nikad ne reže: studentova uputa i tekst nad kojim zadatak radi.
    if (task.instruction) expect(text).toContain(task.instruction.trim())
    if (task.selection) expect(text).toContain(task.selection.trim())
    if (kind === 'citation_check') expect(text).toContain(ctx.chapterText)
    if (['improve', 'review_section', 'coach', 'next', 'chapter_draft'].includes(kind)) expect(text).toContain(prose('P4', 12_000))
    if (kind === 'summary_en') expect(text).toContain(ctx.proposed.sazetak ?? '')
    // Prioritet: materijali se režu prije odlomaka, odlomci izvan najboljih prije najboljih.
    if (text.includes('MATERIJAL-')) expect(text).toContain('ODLOMAK-39-')
    if (text.includes('ODLOMAK-3-')) expect(text).toContain('ODLOMAK-0-')
  })

  it('keeps the best evidence for a chapter draft and drops the materials first', async () => {
    const { task, ctx } = await engineContext(TASKS.chapter_draft)
    const text = buildTaskMessages(task, ctx)[0].content
    expect(text).not.toContain('MATERIJAL-A')
    expect(text).toContain('ODLOMAK-0-')
    expect(text).toContain('TEZA RADA (iz plana')
  })

  it('summary and final review read every chapter, shortened to the remaining room', async () => {
    for (const kind of ['summary', 'final_review'] as const) {
      const { task, ctx } = await engineContext(TASKS[kind])
      const text = buildTaskMessages(task, ctx)[0].content
      for (const index of [1, 2, 3, 4, 5, 6]) expect(text, `${kind} NACRT${index}`).toContain(`NACRT${index} rečenica 0`)
      expect(text).toContain('[...]')
      expect(countChatInputChars([{ role: 'user', content: text }])).toBeGreaterThan(AI_COST_LIMITS.maxInputChars * 0.8)
    }
  })

  it('negative control: the same fixture without the budget exceeds the cap (the route would answer 413)', async () => {
    const { task, ctx } = await engineContext(TASKS.chapter_draft)
    const unbudgeted = buildSectionMessages({ manuscript: ctx.manuscript, sectionId: task.sectionId ?? '', action: 'draft', materialContext: ctx.materials, limits: { ...FULL_LIMITS, materialsChars: 60_000 } })
    expect(countChatInputChars(unbudgeted)).toBeGreaterThan(AI_COST_LIMITS.maxInputChars)
    expect(fitBody(ids.map((id) => ({ title: id, text: ctx.proposed[id] })), 72_000).length).toBeGreaterThan(AI_COST_LIMITS.maxInputChars)
  })

  it('an active section that alone exceeds the cap is a clear 400, not a 413', async () => {
    for (const kind of ['improve', 'review_section', 'chapter_draft'] as const) {
      const { task, ctx } = await engineContext(TASKS[kind], { activeText: prose('DUGO', AI_COST_LIMITS.maxInputChars) })
      expect(() => buildTaskMessages(task, ctx)).toThrow(WritingTaskInputError)
      expect(() => buildTaskMessages(task, ctx)).toThrow('Označi kraći dio teksta')
    }
    const { task, ctx } = await engineContext(TASKS.citation_check)
    ctx.chapterText = prose('DUGO', AI_COST_LIMITS.maxInputChars)
    expect(() => buildTaskMessages(task, ctx)).toThrow('Poglavlje je predugo za jednu provjeru citata')
  })

  // Soba za aktivnu sekciju je granica minus fiksni dio upute. Doktrina pisanja (writing-doctrine.ts,
  // RP2) je fiksni dio briefa, pa je soba za poboljšanje na FPZG radu oko 13.200 znakova (prije 15.000).
  // Duljina 12.950 ne završava razmakom, jer se tekst sekcije u uputi obrezuje.
  it('an active section just under the room still goes through with the context trimmed away', async () => {
    const { task, ctx } = await engineContext(TASKS.improve, { activeText: prose('SKORO', 12_950) })
    const messages = buildTaskMessages(task, ctx)
    expect(countChatInputChars(messages)).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    expect(messages[0].content).toContain(prose('SKORO', 12_950))
  })
})

describe('budget helpers never exceed their budget', () => {
  const body = [{ title: 'A', text: 'a'.repeat(50) }, { title: 'B', text: 'b'.repeat(9_000) }, { title: 'C', text: 'c'.repeat(30_000) }]

  it('fitBody keeps short chapters whole and gives the rest to long ones', () => {
    for (const budget of [0, 30, 200, 1_000, 5_000, 12_345, 50_000]) {
      expect(fitBody(body, budget).length, String(budget)).toBeLessThanOrEqual(budget)
    }
    const text = fitBody(body, 5_000)
    expect(text).toContain('a'.repeat(50))
    expect(text).toContain('### C')
  })

  it('fitLines and outlineAround stay in budget and keep the active neighbourhood', () => {
    const lines = Array.from({ length: 50 }, (_, index) => `- izvor ${index}`)
    const fitted = fitLines(lines, 120, (count) => `- (još ${count})`)
    expect(fitted.length).toBeLessThanOrEqual(120)
    expect(fitted).toMatch(/još \d+\)$/)
    const outline = outlineAround(Array.from({ length: 80 }, (_, index) => `Poglavlje ${index}`), 40, 200)
    expect(outline.length).toBeLessThanOrEqual(200)
    expect(outline).toContain('41. Poglavlje 40')
    expect(outline.startsWith('…')).toBe(true)
  })

  it('a zero budget for the previous chapter drops it (slice(-0) would keep the whole text)', () => {
    const section = { id: 'analiza', title: '4. Analiza', kind: 'chapter' as const }
    const previous = { title: '3. Metodologija', text: 'KRAJ-PRETHODNOG' }
    expect(buildChapterInstruction({ base: 'B', section, previous, limits: { ...FULL_LIMITS, previousChars: 0 } })).not.toContain('KRAJ-PRETHODNOG')
    expect(buildChapterInstruction({ base: 'B', section, previous, limits: { ...FULL_LIMITS, previousChars: 7 } })).toContain('THODNOG')
  })

  it('fitToCap throws when nothing more can be trimmed', () => {
    expect(() => fitToCap(() => [{ content: 'x'.repeat(11) }], [], 10)).toThrow()
    expect(() => fitToCap(() => [{ content: '' }], ['materialsChars'], undefined as unknown as number)).not.toThrow()
    expect(() => fitToCap(() => [{ content: '' }], ['materialsChars'], Number.NaN)).toThrow('neispravna granica')
    expect(fitToCap((limits) => [{ content: 'x'.repeat(Math.min(limits.materialsChars, 100)) }], ['materialsChars'], 10)[0].content).toHaveLength(10)
  })
})
