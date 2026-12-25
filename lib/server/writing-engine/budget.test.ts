// Proračun konteksta: svaka vrsta zadatka nad realnim diplomskim radom (6 poglavlja po 12k znakova,
// 60k materijala, 12k odlomaka izvora) mora stati pod granicu ulaza /api/chat, inače ruta vraća
// 413 nakon što je student već poslao cijeli rukopis.
import { passageRef, SOURCE_REPAIR_LIMITS } from '../../manuscript/source-repair/contract'
import { describe, expect, it } from 'vitest'

import { countChatInputChars } from '../../chat/validation.js'
import { AI_COST_LIMITS } from '../../ai/cost-policy'
import { JPEG_WITH_GPS } from '../../manuscript/__fixtures__/jpeg'
import { WRITING_TASK_KINDS, type WritingTask, type WritingTaskKind } from '../../manuscript/ai-task-contract'
import { clipAtWord, EVIDENCE_TOP, fitBody, fitLines, fitToCap, FULL_LIMITS, outlineAround, PREVIOUS_FLOOR, TASK_INPUT_CAP, type ContextLimits, type CutStep } from './budget'
import { buildTaskMessages, engineOverlay, resolveEngineProfile, SECTION_ORDER, WritingTaskInputError, type EngineContext } from './index'
import { MAX_SYSTEM_PROMPT_CHARS } from './system-boundary'
import { parseWritingTaskRequest } from './request'
import { buildChapterInstruction } from './autopilot-prompts'
import { buildSectionMessages, DRAFT_INSTRUCTION, fitMetadataLines } from './section-prompt'

/** Raznolik tekst zadane duljine (ne ponavlja isti niz, da skraćivanje ne prođe slučajno). */
function prose(tag: string, length: number): string {
  let out = ''
  for (let index = 0; out.length < length; index += 1) out += `${tag} rečenica ${index} govori o oporavku turizma i prihodu po noćenju. `
  return out.slice(0, length)
}

const CHAPTERS = ['1. Uvod', '2. Teorijski okvir', '3. Metodologija', '4. Analiza', '5. Rasprava', '6. Zaključak']
const ids = ['uvod', 'teorija', 'metoda', 'analiza', 'rasprava', 'zakljucak']

const REPAIR_EVIDENCE = Array.from({ length: SOURCE_REPAIR_LIMITS.items * SOURCE_REPAIR_LIMITS.passages }, (_, index) => ({ sourceId: `s${index}`, pageLabel: String(10 + index), pageKind: 'printed' as const, passage: index, text: prose(`ODLOMAK-${index}-`, 700) }))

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
      // Najveci probir: sve granice ugovora (broj kandidata, id, naslov, sazetak, pojmovi) iskoristene do kraja.
      ...(task.kind === 'source_concepts' || task.kind === 'source_screen' || task.kind === 'source_web_search' ? { sourceScreen: {
        topic: prose('TEMA', 300), researchQuestion: prose('PITANJE', 500),
        ...(task.kind === 'source_web_search' ? { concepts: Array.from({ length: 16 }, (_, index) => prose(`POJAM${index}`, 120)), language: 'hr' } : {}),
        ...(task.kind === 'source_screen' ? {
          concepts: Array.from({ length: 16 }, (_, index) => prose(`POJAM${index}`, 120)),
          candidates: Array.from({ length: 40 }, (_, index) => ({ id: `doi:10.1000/${index}-${'i'.repeat(180)}`, title: prose(`NASLOV${index}`, 300), year: 2001, abstract: prose(`SAZETAK${index}`, 500), authors: prose(`AUTORI${index}`, 100), venue: prose(`IZDANJE${index}`, 80), type: 'article', doi: true, language: 'hr', foundational: index === 0 })),
        } : {}),
      } } : {}),
      // Najveci popravak izvora: sve granice ugovora iskoristene, svaka recenica sa svojim odlomcima.
      ...(task.kind === 'source_repair' ? {
        evidence: REPAIR_EVIDENCE,
        repairItems: Array.from({ length: SOURCE_REPAIR_LIMITS.items }, (_, index) => ({ sentence: prose(`RECENICA${index}`, SOURCE_REPAIR_LIMITS.sentenceChars), marks: Array.from({ length: SOURCE_REPAIR_LIMITS.marks }, () => prose('CITAT', SOURCE_REPAIR_LIMITS.markChars)), problem: 'izvor_ne_podupire', note: prose('BILJESKA', SOURCE_REPAIR_LIMITS.noteChars), passages: REPAIR_EVIDENCE.slice(index * SOURCE_REPAIR_LIMITS.passages, (index + 1) * SOURCE_REPAIR_LIMITS.passages).map(passageRef) })),
      } : {}),
      ...(task.kind === 'mentor_photo' ? { photo: { mediaType: 'image/jpeg', data: JPEG_WITH_GPS } } : {}),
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
  diagram: { kind: 'diagram', sectionId: 'analiza' },
  source_concepts: { kind: 'source_concepts' },
  source_screen: { kind: 'source_screen' },
  source_web_search: { kind: 'source_web_search' },
  mentor_photo: { kind: 'mentor_photo' },
  source_repair: { kind: 'source_repair', sectionId: 'analiza' },
}

async function engineContext(task: WritingTask, overrides: { activeText?: string } = {}): Promise<{ task: WritingTask; ctx: EngineContext }> {
  const parsed = parseWritingTaskRequest(largeRequest(task, overrides))
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  const { profile, overlay } = await resolveEngineProfile({ profileId: parsed.value.manuscript.meta.profileId })
  return { task: parsed.value.task, ctx: { ...parsed.value, profile, overlay } }
}

describe('task context budget (AI_COST_LIMITS.maxInputChars)', () => {
  it('derives the cap from the billing cost policy instead of a constant', () => {
    // Granica ulaza broji sve što model dobije: poruke zadatka dobivaju granicu umanjenu za najdulji system.
    expect(TASK_INPUT_CAP).toBe(AI_COST_LIMITS.maxInputChars - MAX_SYSTEM_PROMPT_CHARS)
    expect(MAX_SYSTEM_PROMPT_CHARS).toBeGreaterThan(1_000)
    expect(Object.keys(TASKS).sort()).toEqual([...WRITING_TASK_KINDS].sort())
  })

  it.each(WRITING_TASK_KINDS)('%s on a full diploma thesis fits under the cap', async (kind) => {
    const { task, ctx } = await engineContext(TASKS[kind])
    const messages = buildTaskMessages(task, ctx)
    expect(countChatInputChars(messages)).toBeLessThanOrEqual(TASK_INPUT_CAP)
    expect(countChatInputChars(messages) + MAX_SYSTEM_PROMPT_CHARS).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    const text = messages.map((message) => message.content).join('\n')
    // Ono što se nikad ne reže: studentova uputa i tekst nad kojim zadatak radi.
    if (task.instruction) expect(text).toContain(task.instruction.trim())
    if (task.selection) expect(text).toContain(task.selection.trim())
    if (kind === 'citation_check') expect(text).toContain(ctx.chapterText)
    if (['improve', 'review_section', 'coach', 'next', 'chapter_draft'].includes(kind)) expect(text).toContain(prose('P4', 12_000))
    if (kind === 'summary_en') expect(text).toContain(ctx.proposed.sazetak ?? '')
    // Prioritet: materijali se režu prije odlomaka, odlomci izvan najboljih prije najboljih.
    // Sažetak se piše iz poglavlja: odlomci izvora uz njega ne idu ni kad ima mjesta.
    if (kind === 'summary_en' || kind === 'summary') expect(text).not.toContain('ODLOMAK-')
    else if (text.includes('MATERIJAL-')) expect(text).toContain('ODLOMAK-39-')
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
  // RP2) je fiksni dio briefa i smanjila je sobu za poboljšanje na FPZG radu s 15.000 na oko 13.200
  // znakova; RP3 je vraća na oko 14.300: kad u uputi ne ostane nijedan izvor, pravila za izvore
  // zamjenjuje jedan redak. Uz granicu od 60.000 (odluka vlasnika 2026-12-12) i punu doktrinu kohezije
  // soba je bila oko 52.900; od pregleda #127 granica poruka je umanjena za najdulji system (MAX_SYSTEM_PROMPT_CHARS),
  // pa je soba oko 51.400 (izmjereno: 51.420); uvjet za rad bez priloženih podataka (NO_DATA_BRIEF_LINE) sada vrijedi i za dijelove s brojkama; središnji prekidač bez podataka (no-data.ts) i doktrina s dvotočkom i oznakom [PODATAK] smanjili su sobu na oko 50.700
  // (metodologija, rezultati, analiza), pa je soba oko 51.100. Duljina ne završava razmakom, jer se tekst sekcije u uputi obrezuje.
  it('an active section just under the room still goes through with the context trimmed away', async () => {
    const { task, ctx } = await engineContext(TASKS.improve, { activeText: prose('SKORO', ROOM_FIXTURE) })
    const messages = buildTaskMessages(task, ctx)
    expect(countChatInputChars(messages)).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    expect(messages[0].content).toContain(prose('SKORO', ROOM_FIXTURE))
    expect(messages[0].content).toContain('Nijedan od 40 izvora rada nije prikazan')
    expect(messages[0].content).not.toContain('PRAVILA ZA IZVORE:')
  })
})

const ROOM_FIXTURE = 49_600 // upute engina 4: doktrina s jednim pragom dvotočke, izuzećima i zamjenama za ponavljane tikove smanjila je sobu za oko 600 znakova; prolazi do 49.600

// RP3 (katedra-pkg pisanje.md §1.1 i §1.2, rad-orchestrator: svaki korak čita stanje prethodnog): slučaj
// fpzg-populizam-2024, poglavlje 2. Od 29 izvora 22 su "samo metapodaci"; prije RP3 proračun je izbacio
// outline, plan poglavlja i kraj prethodnog poglavlja, a zadržao 22 kratka retka bez građe.
describe('chapter context before metadata-only sources (RP3)', () => {
  const titles = ['Uvod', 'Teorijski okvir', 'Analiza', 'Zaključak', 'Literatura']
  const sectionIds = ['uvod', 'teorija', 'analiza', 'zakljucak', 'literatura']

  function populismRequest(activeChars: number) {
    const sources = Array.from({ length: 29 }, (_, index) => ({
      id: `s${index}`,
      title: `Populizam i društvene mreže, studija broj ${index} o komunikaciji političkih aktera u kampanji`,
      authors: `Prezime${index}, Ime; Drugi${index}, Ime`,
      year: String(2010 + (index % 15)),
      verified: true,
      urlOrDoi: `https://doi.org/10.1000/pop.${index}`,
      venue: 'Politička misao',
      type: 'article',
      // Prvih 7 ima sažetak, ostalih 22 samo metapodatke.
      ...(index < 7 ? { abstract: prose(`SAZETAK${index}`, 3_000) } : {}),
      origin: 'registry',
    }))
    return {
      projectId: 'p-rp3',
      task: { kind: 'chapter_draft', sectionId: 'teorija' },
      context: {
        manuscript: {
          title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine',
          workType: 'z',
          sections: titles.map((title, index) => ({ id: sectionIds[index], title, kind: index === 3 ? 'conclusion' : index === 4 ? 'references' : 'chapter', text: index === 1 ? prose('AKTIVNO', activeChars) : '' })),
          sources,
          meta: { unitId: 'fpzg' },
        },
        plan: {
          thesis: 'Populizam je komunikacijski stil kojim se služe i etablirani akteri.',
          question: 'U kojoj su mjeri objave sadržavale populističke elemente?',
          perspectives: [],
          chapters: titles.slice(0, 4).map((title, index) => ({ title, role: index === 0 ? 'uvod' : index === 3 ? 'zakljucak' : 'razrada', kind: 'chapter', pages: 6, content: `Plan dijela ${title}.`, visuals: [], sectionId: sectionIds[index] })),
          visuals: [],
          origin: 'ai',
        },
        previousChapter: { title: 'Uvod', text: `${prose('UVOD', 3_000)} KRAJ-PRETHODNOG-POGLAVLJA` },
        evidence: [0, 1, 2].map((index) => ({ sourceId: `s${index}`, pageLabel: String(5 + index), pageKind: 'printed', passage: index, text: `ODLOMAK-${index}-${prose('dokaz', 600)}` })),
      },
    }
  }

  function populismContext(activeChars: number): { task: WritingTask; ctx: EngineContext } {
    const parsed = parseWritingTaskRequest(populismRequest(activeChars))
    if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
    return { task: parsed.value.task, ctx: { ...parsed.value, profile: null, overlay: engineOverlay(parsed.value.manuscript.meta) } }
  }

  /** Ista uputa kao chapter_draft u index.ts, uz zadani redoslijed rezanja. */
  function draftWithOrder(ctx: EngineContext, order: readonly CutStep[]): string {
    const section = ctx.manuscript.sections[1]
    const previous = ctx.previousChapter ?? null
    return fitToCap((limits: Readonly<ContextLimits>) => buildSectionMessages({
      manuscript: ctx.manuscript, sectionId: section.id, action: 'draft', overlay: ctx.overlay, limits,
      evidence: ctx.evidence.slice(0, limits.evidenceTop),
      instruction: buildChapterInstruction({ base: DRAFT_INSTRUCTION, plan: ctx.plan, section, previous, sections: ctx.manuscript.sections, limits }),
    }), order)[0].content
  }

  const LEGACY_ORDER: readonly CutStep[] = ['materialsChars', 'evidenceExtra', 'previousChars', 'planChars', 'outlineChars', 'sourcesChars', 'evidenceTop']
  const OUTLINE = '1. Uvod\n2. Teorijski okvir\n3. Analiza\n4. Zaključak\nLiteratura'
  // Uz granicu od 60.000 znakova razlika redoslijeda vidi se kad aktivni tekst zauzme veći dio granice: od oko 40.000 do
  // 48.500 znakova novi redoslijed zadržava outline, plan i kraj prethodnog poglavlja, a stari ih gubi (izmjereno; uz granicu
  // poruka umanjenu za system, pregled #127, prozor je oko 1.500 znakova niže i 44.000 je i dalje unutra).
  // Prije (granica 20.000) isti prozor bio je oko 4.990.
  // Pravilo potpore tvrdnji u nacrtu (writing-brief.ts, oko 1.200 znakova) spušta prozor za toliko.
  const ACTIVE = 42_800

  it('keeps OUTLINE, PLAN POGLAVLJA, the previous chapter tail and the FPZG layer under the cap', () => {
    const { task, ctx } = populismContext(ACTIVE)
    const text = buildTaskMessages(task, ctx)[0].content
    expect(text.length).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    expect(text).toContain(`OUTLINE:\n${OUTLINE}`)
    expect(text).toContain('PLAN POGLAVLJA: 1. Uvod; 2. Teorijski okvir; 3. Analiza; 4. Zaključak')
    expect(text).toContain('KRAJ-PRETHODNOG-POGLAVLJA')
    expect(text).toContain('PISANJE NA USTANOVI:')
    expect(text).toContain('KUĆNI STIL (Fakultet političkih znanosti')
    expect(text).toContain('VRSTA: završni rad\n')
    // Kratki retci bez građe režu se prvi: najviše jedan zbirni redak umjesto 22.
    expect(text.match(/\| samo metapodaci: ne pripisuj tvrdnje$/gm)?.length ?? 0).toBeLessThan(22)
    expect(text).toMatch(/- \(još \d+ izvora nije prikazano zbog ograničenja konteksta/)
    expect(text).toContain('ODLOMAK-0-')
    expect(text).toContain(prose('AKTIVNO', ACTIVE))
  })

  it('negative control: the pre-RP3 order on the same fixture drops the outline and the chapter plan', () => {
    const { ctx } = populismContext(ACTIVE)
    const legacy = draftWithOrder(ctx, LEGACY_ORDER)
    expect(legacy.length).toBeLessThanOrEqual(AI_COST_LIMITS.maxInputChars)
    expect(legacy).toContain('(outline izostavljen zbog ograničenja konteksta)')
    expect(legacy).not.toContain('PLAN POGLAVLJA')
    expect(legacy).not.toContain('KRAJ-PRETHODNOG-POGLAVLJA')
    // Broj kratkih redaka ovdje više ne svjedoči o redoslijedu: od RP8 izvaci sažetaka dijele se prije kratkih
    // redaka (buildSourceParts), pa stari redoslijed rezanja čuva sažetke, ali i dalje gubi outline i plan.
    const current = draftWithOrder(ctx, SECTION_ORDER)
    expect(current).toContain(OUTLINE)
    expect(current).toContain('PLAN POGLAVLJA')
  })

  it('without the faculty layer (negative control) the brief has no FPZG house style', () => {
    const { task, ctx } = populismContext(ACTIVE)
    const text = buildTaskMessages(task, { ...ctx, overlay: null })[0].content
    expect(text).not.toContain('PISANJE NA USTANOVI:')
    expect(text).not.toContain('KUĆNI STIL')
  })
})

describe('fitMetadataLines', () => {
  const lines = Array.from({ length: 10 }, (_, index) => `[I${index + 1}] Autor (2020) | Naslov ${index} | samo metapodaci: ne pripisuj tvrdnje`)

  it('keeps the best-ranked lines in budget and counts every omitted source once', () => {
    const all = fitMetadataLines(lines.join('\n'), 10_000)
    expect(all).toEqual({ text: lines.join('\n'), shown: 10 })
    const some = fitMetadataLines(`${lines.join('\n')}\n- (još 4 izvora nije prikazano zbog ograničenja konteksta: ne citiraj ih i ne pripisuj im tvrdnje)`, 400)
    expect(some.text.length).toBeLessThanOrEqual(400)
    expect(some.text.startsWith(lines[0])).toBe(true)
    expect(some.text).toContain(`još ${14 - some.shown} izvora nije prikazano`)
    expect(fitMetadataLines(lines.join('\n'), 0)).toEqual({ text: '- (još 10 izvora nije prikazano zbog ograničenja konteksta: ne citiraj ih i ne pripisuj im tvrdnje)', shown: 0 })
    expect(fitMetadataLines('', 0)).toEqual({ text: '', shown: 0 })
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

  it('fitToCap cuts a reserved key only to its floor, and to zero only at its later step', () => {
    const build = (limits: Readonly<ContextLimits>) => [{ content: `${'p'.repeat(Math.min(limits.planChars, 1_000))}${'s'.repeat(Math.min(limits.sourcesChars, 1_000))}` }]
    const floored = fitToCap(build, [{ key: 'planChars', floor: 300 }, 'sourcesChars', 'planChars'], 900)[0].content
    expect(floored).toBe(`${'p'.repeat(300)}${'s'.repeat(600)}`)
    // Bez minimuma isti redoslijed plan reže do nule prije izvora.
    expect(fitToCap(build, ['planChars', 'sourcesChars'], 900)[0].content).toBe('s'.repeat(900))
    expect(fitToCap(build, [{ key: 'planChars', floor: 300 }, 'sourcesChars', 'planChars'], 200)[0].content).toBe('p'.repeat(200))
  })

  it('fitToCap throws when nothing more can be trimmed', () => {
    expect(() => fitToCap(() => [{ content: 'x'.repeat(11) }], [], 10)).toThrow()
    expect(() => fitToCap(() => [{ content: '' }], ['materialsChars'], undefined as unknown as number)).not.toThrow()
    expect(() => fitToCap(() => [{ content: '' }], ['materialsChars'], Number.NaN)).toThrow('neispravna granica')
    expect(fitToCap((limits) => [{ content: 'x'.repeat(Math.min(limits.materialsChars, 100)) }], ['materialsChars'], 10)[0].content).toHaveLength(10)
  })
})

// Odluka vlasnika 2026-12-12: granica ulaza 20.000 -> 60.000 znakova, da model dobije cijelu metodu i više građe.
// Isti diplomski rad, nacrt praznog poglavlja s 60 odlomaka (granice zahtjeva: 60 odlomaka, 36.000 znakova) i
// prethodnim poglavljem od 6.000 znakova. Izmjereno na masteru prije promjene (20.000, stare granice): 3 odlomka,
// 13 izvadaka sažetaka, 700 znakova prethodnog poglavlja.
describe('više građe pod granicom od 60.000 znakova', () => {
  async function draftContext(activeText: string) {
    const request = largeRequest(TASKS.chapter_draft, { activeText })
    request.context.evidence = Array.from({ length: 60 }, (_, index) => ({ sourceId: `s${index % 40}`, pageLabel: String(10 + index), pageKind: 'printed', passage: index, text: `ODLOMAK-${index}-${prose('dokaz', 580)}` }))
    request.context.previousChapter = { title: '3. Metodologija', text: prose('PRETHODNO', 6_000) }
    const parsed = parseWritingTaskRequest(request)
    if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
    const { profile, overlay } = await resolveEngineProfile({ profileId: parsed.value.manuscript.meta.profileId })
    return { task: parsed.value.task, ctx: { ...parsed.value, profile, overlay }, previous: parsed.value.previousChapter?.text ?? '' }
  }
  const measure = (text: string, previous: string) => ({
    passages: new Set(text.match(/ODLOMAK-\d+-/g) ?? []).size,
    abstracts: (text.match(/sažetak \(izvadak\)/g) ?? []).length,
    tail: [FULL_LIMITS.previousChars, PREVIOUS_FLOOR, 1_400, 700].find((size) => text.includes(previous.slice(-size))) ?? 0,
  })

  it('nacrt poglavlja nosi više odlomaka, sve sažetke, cijeli kraj prethodnog poglavlja i plan, pod granicom', async () => {
    const { task, ctx, previous } = await draftContext(' ')
    const text = buildTaskMessages(task, ctx)[0].content
    expect(text.length).toBeLessThanOrEqual(TASK_INPUT_CAP)
    expect(AI_COST_LIMITS.maxInputChars).toBe(60_000)
    const now = measure(text, previous)
    // Raniji rezultati rada (CARRIED_FLOOR) uzimaju mjesto trima do četirima najslabijim odlomcima; prije prijenosa ih je bilo barem 20.
    // Pravilo potpore tvrdnji uzima mjesto još dvama najslabijima: mjerenje u writing-brief.ts pokazuje da se to isplati.
    expect(now.passages).toBeGreaterThanOrEqual(14)
    expect(text).toContain('RANIJI REZULTATI RADA')
    expect(now.abstracts).toBe(40)
    expect(now.tail).toBe(FULL_LIMITS.previousChars)
    expect(text).toContain('PLAN POGLAVLJA')
    expect(text).toContain('DOKTRINA PISANJA:')
    expect(text).toContain('nijedno vezno sredstvo ne prevladava')
    // Najbolji odlomci (EVIDENCE_TOP) uvijek su u uputi.
    for (let index = 0; index < EVIDENCE_TOP; index += 1) expect(text).toContain(`ODLOMAK-${index}-`)
    // Negativna kontrola: isti rad i iste granice pod starom granicom ulaza nose bitno manje građe.
    const old = measure(buildTaskMessages(task, ctx, 20_000)[0].content, previous)
    expect(old.passages).toBeLessThanOrEqual(EVIDENCE_TOP)
    expect(old.abstracts).toBeLessThan(10)
    expect(old.tail).toBeLessThan(FULL_LIMITS.previousChars)
    expect(now.passages).toBeGreaterThan(2 * old.passages)
  })

  it('granica mjerenja nikad ne prelazi granicu rute', async () => {
    const { task, ctx } = await draftContext(' ')
    expect(buildTaskMessages(task, ctx, 10 * TASK_INPUT_CAP)[0].content).toBe(buildTaskMessages(task, ctx)[0].content)
  })

  it('nijedna vrsta zadatka ni duljina aktivnog teksta ne prelazi granicu: ili stane, ili jasna 400', async () => {
    const sizes = [0, 10_000, 30_000, 45_000, 52_000, 56_000, TASK_INPUT_CAP]
    let fitted = 0
    let refused = 0
    for (const kind of ['chapter_draft', 'improve', 'review_section', 'expand', 'next'] as const) {
      for (const size of sizes) {
        const { task, ctx } = await engineContext(TASKS[kind], { activeText: size ? prose('AKTIVNO', size) : ' ' })
        try {
          expect(countChatInputChars(buildTaskMessages(task, ctx)), `${kind} ${size}`).toBeLessThanOrEqual(TASK_INPUT_CAP)
          fitted += 1
        } catch (error) {
          expect(error, `${kind} ${size}`).toBeInstanceOf(WritingTaskInputError)
          refused += 1
        }
      }
    }
    // Obje grane su stvarno izvedene: velik dio stane, a tekst veći od granice odbija se kao 400.
    expect(fitted).toBeGreaterThan(20)
    expect(refused).toBeGreaterThan(0)
    // 35 sastavljanja s binarnom pretragom proračuna: pod opterećenjem gatea treba više od zadanih 5 s.
  }, 60_000)
})

describe('clipAtWord', () => {
  it('kraj rečenice ima prednost, inače granica riječi, a tek bez razmaka tvrdi rez', () => {
    expect(clipAtWord('Prva rečenica je nešto dulja ovdje. Druga rečenica je dulja od granice.', 45)).toBe('Prva rečenica je nešto dulja ovdje.…')
    expect(clipAtWord('Kratka prva. Druga rečenica je dulja od granice.', 30)).toBe('Kratka prva. Druga rečenica…')
    expect(clipAtWord('riječ riječ riječ riječ riječ riječ', 20)).toBe('riječ riječ riječ…')
    expect(clipAtWord('x'.repeat(50), 20)).toBe(`${'x'.repeat(19)}…`)
    // negativna kontrola: kratki tekst i nulta granica
    expect(clipAtWord('kratko', 20)).toBe('kratko')
    expect(clipAtWord('dugi tekst ovdje', 1)).toBe('')
  })
})
