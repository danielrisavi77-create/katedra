import { describe, expect, it } from 'vitest'

import { WRITING_TASK_KINDS, type WritingTask, type WritingTaskContext } from '../../manuscript/ai-task-contract'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { FACULTY_OVERLAYS, resolveFacultyOverlay } from './faculties'
import { buildTaskMessages, capabilityForTask, resolveEngineProfile, WritingTaskInputError, type EngineContext } from './index'
import { parseWritingTaskRequest } from './request'

const PLAN = {
  thesis: 'Oporavak je vrijednosni, ne volumni.',
  question: 'Je li oporavak vrijednosni?',
  perspectives: [{ label: 'Ekonomska', position: 'Prihod raste.' }],
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst i pitanje.', visuals: [], sectionId: 'uvod' },
    { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 6, content: 'Nalazi o prihodu.', visuals: ['Tablica 1: prihod'], sectionId: 'analiza' },
  ],
  visuals: [],
  origin: 'ai',
}

function snapshot(meta: Record<string, string> = {}) {
  return {
    title: 'Turizam nakon pandemije',
    workType: 'd',
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: 'Istraživačko pitanje ovog rada je je li oporavak vrijednosni.' },
      { id: 'analiza', title: '2. Analiza', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
      { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: '' },
      { id: 'summary', title: 'Summary', kind: 'frontmatter', text: '' },
    ],
    sources: [{ id: 's1', title: 'Politika Europske unije', authors: 'Horvat, Ana', year: '2020', verified: true }],
    meta,
  }
}

function contextFor(task: WritingTask, extra: Partial<Omit<WritingTaskContext, 'manuscript'>> = {}, meta: Record<string, string> = {}, resolved: Partial<Pick<EngineContext, 'profile' | 'overlay'>> = {}): { task: WritingTask; ctx: EngineContext } {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: snapshot(meta), ...extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return { task: parsed.value.task, ctx: { ...parsed.value, profile: resolved.profile ?? null, overlay: resolved.overlay ?? null } }
}

function prompt(task: WritingTask, extra: Partial<Omit<WritingTaskContext, 'manuscript'>> = {}, meta: Record<string, string> = {}, resolved: Partial<Pick<EngineContext, 'profile' | 'overlay'>> = {}): string {
  const { task: parsedTask, ctx } = contextFor(task, extra, meta, resolved)
  const messages = buildTaskMessages(parsedTask, ctx)
  expect(messages).toHaveLength(1)
  expect(messages[0].role).toBe('user')
  return messages[0].content
}

describe('capabilityForTask', () => {
  it('derives generation only for tasks that return submission text', () => {
    const generation = WRITING_TASK_KINDS.filter((kind) => capabilityForTask(kind) === 'generate_large_sections')
    expect(generation.sort()).toEqual(['chapter_draft', 'diagram', 'expand', 'improve', 'source_repair', 'summary', 'summary_en'])
    for (const kind of ['review_section', 'citation_check', 'question', 'plan', 'plan_revision', 'final_review', 'coach', 'shorten', 'ai_statement'] as const) {
      expect(capabilityForTask(kind)).toBe('contextual_ai')
    }
  })
})

describe('discipline rules (server-only doctrine)', () => {
  it('every discipline has writing rules and they reach the brief', async () => {
    const { DISCIPLINE_IDS } = await import('../../academic/disciplines')
    const { DISCIPLINE_RULES } = await import('./discipline-rules')
    for (const id of DISCIPLINE_IDS) expect(DISCIPLINE_RULES[id].length, id).toBeGreaterThan(0)
    expect(prompt({ kind: 'chapter_draft', sectionId: 'analiza' })).toContain(`STRUKA: ${DISCIPLINE_RULES.drustvene.join(' ')}`)
  })
})

describe('buildTaskMessages per task kind', () => {
  it('plan carries the plan doctrine and schema; plan_revision carries the change and the previous plan', () => {
    const plan = prompt({ kind: 'plan' }, {}, {}, { profile: { label: 'FPZG', status: 'partial', sections: ['Sažetak'] } })
    expect(plan.startsWith('PLAN RADA')).toBe(true)
    expect(plan).toContain('obranjiva tvrdnja')
    expect(plan).toContain('<!-- PLAN:JSON -->')
    expect(plan).toContain('OBVEZNI DIJELOVI PO PROFILU: Sažetak')
    const revised = prompt({ kind: 'plan_revision', instruction: 'Dodaj metodologiju' }, { plan: PLAN as never })
    expect(revised).toContain('STUDENT TRAŽI PROMJENU PLANA: Dodaj metodologiju')
    expect(revised).toContain('PRETHODNI PLAN')
    expect(revised).toContain('Oporavak je vrijednosni')
  })

  it('chapter_draft carries the brief with the role protocol, level, dialect, plan and previous chapter', () => {
    const text = prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan: PLAN as never, previousChapter: { title: '1. Uvod', text: 'Kraj uvoda.' } }, { researchKind: 'empirijski' }, { profile: { citation: 'ieee' } })
    expect(text.startsWith('BRIEF PISANJA')).toBe(true)
    expect(text).toContain('PROTOKOL DIJELA: Analiza bez vlastitih podataka')
    expect(text).toContain('RAZINA: Diplomski studij.')
    expect(text).toContain('IEEE numerički')
    expect(text).toContain('TEZA RADA (iz plana')
    expect(text).toContain('Plan za ovo poglavlje: Nalazi o prihodu.')
    expect(text).toContain('Prethodno poglavlje ("1. Uvod")')
    expect(text).toContain('Ne izmišljaj izvore ni citate.')
  })

  it('detects the discipline from the manuscript meta', () => {
    expect(prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, {}, { institution: 'Medicinski fakultet' })).toContain('Medicina i zdravstvo')
  })

  it('editor actions keep the brief only for writing and review, and use the student words as the task', () => {
    expect(prompt({ kind: 'expand', sectionId: 'uvod', selection: 'Označeno.' })).toContain('OZNAČENI TEKST:\n<<<PODACI: označeni tekst>>>\nOznačeno.\n<<<KRAJ PODATAKA>>>')
    expect(prompt({ kind: 'improve', sectionId: 'uvod' }).startsWith('BRIEF PISANJA')).toBe(true)
    expect(prompt({ kind: 'review_section', sectionId: 'uvod' }).startsWith('BRIEF RECENZIJE')).toBe(true)
    for (const kind of ['question', 'shorten', 'mentor', 'coach', 'next'] as const) {
      expect(prompt({ kind, sectionId: 'uvod' })).not.toContain('BRIEF')
    }
    expect(prompt({ kind: 'question', sectionId: 'uvod', instruction: 'Je li teza jasna?' })).toContain('ZADATAK:\nJe li teza jasna?')
  })

  it('puts evidence passages under their source with passage ids, page labels and the source rules', () => {
    const text = prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: [{ sourceId: 's1', pageLabel: '45', pageKind: 'printed', passage: 2, text: 'Prihod je porastao.' }] })
    expect(text).toContain('PRAVILA ZA IZVORE')
    expect(text).toContain('[I1] Horvat (2020) | Politika Europske unije | student priložio; puni tekst pročitan\n  [I1.1, str. 45] "Prihod je porastao."')
  })

  it('citation_check carries the citation doctrine, the chapter and the JSON contract', () => {
    const text = prompt({ kind: 'citation_check', sectionId: 'analiza' }, { chapterText: 'Prihod je porastao 40 %.' }, {}, { profile: { citation: 'vancouver' } })
    expect(text).toContain('ZADATAK citation')
    // Vancouver je brojčan: redak izvora nosi i ključ za citat.
    expect(text).toMatch(/\[I1\] Horvat \(2020\) \| ključ za citat: \[@horvat2020-\w+\] \| Politika Europske unije \| student priložio/)
    expect(text).not.toContain('korisnik provjerio')
    expect(text).toContain('Prihod je porastao 40 %.')
    expect(text).toContain('<!-- CITATI:JSON -->')
    expect(text).toContain('Vancouver')
    expect(text).toContain('provjerava Lekta')
  })

  it('summary is written from the drafted chapters only and refuses an empty body', () => {
    const text = prompt({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN as never, proposed: { analiza: 'Tekst analize.' } })
    expect(text).toContain('Rad ima 2 poglavlja')
    expect(text).toContain('Tekst analize.')
    expect(text).toContain('TEZA IZ PLANA')
    const empty = contextFor({ kind: 'summary', sectionId: 'sazetak' })
    empty.ctx.manuscript.sections[0] = { ...empty.ctx.manuscript.sections[0], content: { type: 'doc', content: [] } }
    expect(() => buildTaskMessages(empty.task, empty.ctx)).toThrow(WritingTaskInputError)
  })

  it('summary_en translates the Croatian summary from the studio draft and refuses when there is none', () => {
    expect(prompt({ kind: 'summary_en', sectionId: 'summary' }, { proposed: { sazetak: 'Hrvatski sažetak rada.' } })).toContain('HRVATSKI SAŽETAK:\n<<<PODACI: hrvatski sažetak>>>\nHrvatski sažetak rada.\n<<<KRAJ PODATAKA>>>')
    const none = contextFor({ kind: 'summary_en', sectionId: 'summary' })
    expect(() => buildTaskMessages(none.task, none.ctx)).toThrow('Nema hrvatskog sažetka')
  })

  it('ai_statement asks to verify unless the server-resolved profile requires the statement', () => {
    const unknown = prompt({ kind: 'ai_statement' }, { draftedChapters: 2, totalChapters: 3 })
    expect(unknown).toContain('nacrta poglavlja uz asistenta ima 2 od 3')
    expect(unknown).toContain('[PROVJERI: traži li fakultet izjavu')
    expect(prompt({ kind: 'ai_statement' }, {}, {}, { profile: { submissionFacts: ['Uz rad se predaje izjava o korištenju AI alata.'] } })).toContain('vrijedi njegov')
  })

  it('final_review disclaims document form and reviews the drafted body', () => {
    const text = prompt({ kind: 'final_review' }, { proposed: { analiza: 'Tekst analize.' } })
    expect(text.startsWith('ZAVRŠNI PREGLED')).toBe(true)
    expect(text).toContain('isti nalaz, razlika ili slaganje izvora opisani na dva mjesta suprotno; zaključak koji tvrdi više nego poglavlje')
    expect(text).toContain('isključivo Lekta')
    expect(text).toContain('Tekst analize.')
    expect(text).toContain('<!-- PREGLED:JSON -->')
  })
})

describe('faculty overlay', () => {
  it('resolves FPZG by unit id and nothing for an unknown unit', () => {
    expect(resolveFacultyOverlay({ unitId: 'fpzg' })?.id).toBe('fpzg')
    expect(resolveFacultyOverlay({ unitId: 'FPZG ' })?.id).toBe('fpzg')
    expect(resolveFacultyOverlay({ unitId: 'efzg' })).toBeNull()
    expect(resolveFacultyOverlay({})).toBeNull()
  })

  it('applies FPZG house style to writing, mentor expectations to review, structure to the plan and the review', () => {
    const resolved = { overlay: FPZG_OVERLAY }
    const draft = prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, {}, {}, resolved)
    expect(draft).toContain('KUĆNI STIL (Fakultet političkih znanosti (FPZG)')
    expect(draft).toContain('Fusnote nose samo objašnjenja')
    expect(draft).toContain('FPZG autor-godina')
    expect(draft).not.toContain('OČEKIVANJA MENTORA')
    expect(prompt({ kind: 'review_section', sectionId: 'analiza' }, {}, {}, resolved)).toContain('OČEKIVANJA MENTORA')
    const plan = prompt({ kind: 'plan' }, {}, {}, resolved)
    expect(plan).not.toContain('REDOSLIJED DIJELOVA NA OVOJ USTANOVI')
    expect(plan).toContain('[sloj fakulteta')
    // Mjesto sažetka određuje profil, a ne sloj (doktorski rad ga ima na početku).
    expect(plan).toContain('Mjesto sažetka i Summaryja određuje redoslijed dijelova')
    expect(plan).toContain('vrijedi Lekta.')
    expect(prompt({ kind: 'final_review' }, { proposed: { analiza: 'Tekst.' } }, {}, resolved)).toContain('KUĆNI STIL USTANOVE')
    expect(prompt({ kind: 'summary', sectionId: 'sazetak' }, { proposed: { analiza: 'Tekst.' } }, {}, resolved)).toContain('jedan odlomak bez citatnica, ključne riječi odmah uz njega')
  })

  it('negative control: without an overlay none of the FPZG layer appears', () => {
    for (const task of [{ kind: 'chapter_draft', sectionId: 'analiza' }, { kind: 'plan' }, { kind: 'review_section', sectionId: 'analiza' }] as WritingTask[]) {
      const text = prompt(task)
      expect(text).not.toContain('KUĆNI STIL')
      expect(text).not.toContain('REDOSLIJED DIJELOVA NA OVOJ USTANOVI')
    }
  })

  it('no registered overlay carries document-form rules (fonts, margins, styles belong to Lekta)', () => {
    expect(FACULTY_OVERLAYS.length).toBeGreaterThan(0)
    for (const overlay of FACULTY_OVERLAYS) {
      const all = JSON.stringify({ ...overlay, id: '', unitId: '', profileIds: [] }).replace(/"sectionProtocol"/g, '').toLowerCase()
      for (const word of [/margin/, /font/, /times new roman/, /\d\s?pt\b/, /prored/, /stil normal/, /\btoc\b/, /\bseq\b/]) expect(all, overlay.id).not.toMatch(word)
    }
  })

  it('resolves the profile and overlay on the server from the Lekta pack', async () => {
    const { profile, overlay } = await resolveEngineProfile({ profileId: 'fpzg-politologija-diplomski' })
    expect(profile?.label).toContain('FPZG')
    expect(overlay?.id).toBe('fpzg')
    expect(await resolveEngineProfile({ profileId: 'ne-postoji' })).toEqual({ profile: null, overlay: null })
  })
})

describe('zadatak diagram', () => {
  const body = (task: Record<string, unknown>, text = 'Anketa je provedena na 120 ispitanika.') => ({
    projectId: 'p', task: { kind: 'diagram', sectionId: 's', ...task },
    context: { manuscript: { title: 'Rad', workType: 'd', sections: [{ id: 's', title: 'Metodologija', kind: 'chapter', text }], sources: [], meta: {} } },
  })
  const build = async (task: Record<string, unknown>, text?: string) => {
    const parsed = parseWritingTaskRequest(body(task, text))
    if (parsed.ok === false) return { ok: false as const, status: parsed.status, text: '' }
    return { ok: true as const, text: buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null })[0].content }
  }

  it('šalje samo tekst sekcije u ogradi podataka i odabranu vrstu; označeni odlomak ima prednost', async () => {
    const whole = await build({ diagramKind: 'tijek' })
    expect(whole.ok && whole.text).toContain('Anketa je provedena na 120 ispitanika.')
    expect(whole.ok && whole.text).toContain('{"kind":"tijek"')
    const marked = await build({ selection: 'Samo ovaj odlomak.' })
    expect(marked.ok && marked.text).toContain('Samo ovaj odlomak.')
    expect(marked.ok && marked.text).not.toContain('120 ispitanika')
  })

  it('odbija nepoznatu vrstu, vrstu uz drugi zadatak i praznu sekciju', async () => {
    expect(await build({ diagramKind: 'pita' })).toMatchObject({ ok: false, status: 400 })
    expect(await build({ kind: 'question', diagramKind: 'tijek' })).toMatchObject({ ok: false, status: 400 })
    await expect(build({}, '')).rejects.toThrow('Sekcija još nema teksta')
  })
})
