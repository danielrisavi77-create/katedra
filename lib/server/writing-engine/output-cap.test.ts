import { describe, expect, it } from 'vitest'

import { AI_COST_LIMITS, chargeUnitsForUsage, estimateChatCharge, maxAffordableOutputTokens } from '../../ai/cost-policy'
import type { WritingTask, WritingTaskContext } from '../../manuscript/ai-task-contract'
import { getModelSpec, listModels } from '../ai/model-registry'
import { resolveModelChain } from '../ai/model-router'
import { buildTaskMessages, TASK_INPUT_CAP, taskOutputTokens, type EngineContext } from './index'
import { BASE_OUTPUT_TOKENS, chainOutputCeiling, MAX_SIZED_OUTPUT_TOKENS, OUTPUT_HEADROOM, outputTokensForWords, sizedOutputTokens, TOKENS_PER_WORD } from './output-cap'
import { resolvePaperSpec } from './paper-spec'
import { parseWritingTaskRequest } from './request'

// FPZG završni iz benchmarka: teorijski okvir cilj 4250 riječi, raspon 3400 do 5100.
const SPEC = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })

function context(task: WritingTask, extra: Partial<Omit<WritingTaskContext, 'manuscript'>> = {}, withSpec = true): { task: WritingTask; ctx: EngineContext } {
  const manuscript = {
    title: 'Populizam na društvenim mrežama',
    workType: 'z',
    sections: [
      { id: 'uvod', title: 'Uvod', kind: 'chapter', text: '' },
      { id: 'teorija', title: 'Teorijski okvir', kind: 'chapter', text: '' },
      { id: 'analiza', title: 'Analiza', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: 'Zaključak', kind: 'conclusion', text: '' },
    ],
    sources: [],
    meta: {},
  }
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript, ...extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return { task: parsed.value.task, ctx: { ...parsed.value, profile: null, overlay: null, ...(withSpec ? { spec: SPEC } : {}) } }
}

const writingChain = resolveModelChain('writing', { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' }).models

describe('granica izlaza po opsegu poglavlja', () => {
  it('registar ima provjeren najveći izlaz za svaki model lanca pisanja (nijedan null)', () => {
    for (const model of listModels()) expect(model.maxOutputTokens, model.id).toBeGreaterThanOrEqual(BASE_OUTPUT_TOKENS)
    expect(writingChain.map((model) => model.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-6.2-sol'])
    expect(chainOutputCeiling(writingChain)).toBe(128_000)
  })

  it('stara granica 8192 ne može nositi poglavlje od 4250 riječi (negativna kontrola razloga promjene)', () => {
    expect(4250 * TOKENS_PER_WORD).toBeGreaterThan(BASE_OUTPUT_TOKENS)
    expect(outputTokensForWords(5100)).toBeGreaterThan(BASE_OUTPUT_TOKENS)
  })

  it('granice: zaokruženo na 1024 naviše, s rezervom; neispravan unos daje 0', () => {
    expect(outputTokensForWords(0)).toBe(0)
    expect(outputTokensForWords(-5)).toBe(0)
    expect(outputTokensForWords(Number.NaN)).toBe(0)
    expect(outputTokensForWords(1)).toBe(1_024)
    const words = 5100
    const exact = words * TOKENS_PER_WORD * OUTPUT_HEADROOM
    expect(outputTokensForWords(words)).toBeGreaterThanOrEqual(exact)
    expect(outputTokensForWords(words) - exact).toBeLessThan(1_024)
    expect(outputTokensForWords(words) % 1_024).toBe(0)
    // Nikad ispod zadane granice, nikad iznad stropa modela.
    expect(sizedOutputTokens({ targetWords: 100, ceiling: 128_000 })).toBe(BASE_OUTPUT_TOKENS)
    expect(sizedOutputTokens({ targetWords: null, ceiling: 128_000 })).toBe(BASE_OUTPUT_TOKENS)
    expect(sizedOutputTokens({ targetWords: 100_000, ceiling: 12_288 })).toBe(12_288)
    // Mjerenje nikad iznad stropa rezervacije, ni kad model smije više.
    expect(sizedOutputTokens({ targetWords: 100_000, ceiling: 65_536 })).toBe(MAX_SIZED_OUTPUT_TOKENS)
  })

  it('model bez provjerene granice svodi lanac na zadanu granicu; najmanji model lanca odlučuje', () => {
    expect(chainOutputCeiling([])).toBe(BASE_OUTPUT_TOKENS)
    expect(chainOutputCeiling([{ maxOutputTokens: null }, { maxOutputTokens: 128_000 }])).toBe(BASE_OUTPUT_TOKENS)
    expect(chainOutputCeiling([{ maxOutputTokens: 128_000 }, { maxOutputTokens: 65_536 }])).toBe(65_536)
    expect(chainOutputCeiling([{ maxOutputTokens: 0 }])).toBe(BASE_OUTPUT_TOKENS)
  })

  it('teorijski okvir (raspon do 5100 riječi) dobiva granicu po gornjem rubu raspona, a uvod zadržava 8192', () => {
    const ceiling = chainOutputCeiling(writingChain)
    const theory = context({ kind: 'chapter_draft', sectionId: 'teorija' })
    expect(taskOutputTokens(theory.task, theory.ctx, { ceiling })).toBe(outputTokensForWords(5100))
    expect(taskOutputTokens(theory.task, theory.ctx, { ceiling })).toBe(14_336)
    const intro = context({ kind: 'chapter_draft', sectionId: 'uvod' })
    expect(taskOutputTokens(intro.task, intro.ctx, { ceiling })).toBe(BASE_OUTPUT_TOKENS)
    // Strop modela reže: lanac s modelom bez provjerene granice ostaje na 8192.
    expect(taskOutputTokens(theory.task, theory.ctx, { ceiling: BASE_OUTPUT_TOKENS })).toBe(BASE_OUTPUT_TOKENS)
    // Opseg koji uputa traži i granica izlaza dolaze iz istog dijela specifikacije.
    expect(buildTaskMessages(theory.task, theory.ctx)[0].content).toContain('raspon 3400 do 5100')
  })

  it('bez dijela specifikacije opseg dolazi iz plana (stranice uz rezervu); ostali zadaci zadržavaju zadanu granicu', () => {
    const plan = {
      thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai',
      chapters: [{ title: 'Poseban dio', role: 'analiza', kind: 'chapter', pages: 12, content: 'Dugo poglavlje.', visuals: [], sectionId: 'analiza' }],
    }
    const noSpec = { ...context({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan } as never) }
    const ctx: EngineContext = { ...noSpec.ctx, spec: { ...SPEC, sections: [] } }
    // 12 stranica = 3600 riječi, gornji rub 4320.
    expect(taskOutputTokens(noSpec.task, ctx, { ceiling: 128_000 })).toBe(outputTokensForWords(4320))
    // 20 stranica (gornji rub 7200) bi bez stropa trazilo 20480 tokena; strop rezervacije ga reze.
    const longPlan = { ...plan, chapters: [{ ...plan.chapters[0], pages: 20 }] }
    const longCtx = context({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan: longPlan } as never)
    expect(taskOutputTokens(longCtx.task, { ...longCtx.ctx, spec: { ...SPEC, sections: [] } }, { ceiling: 128_000 })).toBe(MAX_SIZED_OUTPUT_TOKENS)
    for (const task of [{ kind: 'summary', sectionId: 'uvod' }, { kind: 'citation_check', sectionId: 'teorija' }, { kind: 'final_review' }] as WritingTask[]) {
      const built = context(task, task.kind === 'citation_check' ? { chapterText: 'Tekst.' } : { proposed: { teorija: 'Tekst poglavlja.' } })
      expect(taskOutputTokens(built.task, built.ctx, { ceiling: 128_000 })).toBe(BASE_OUTPUT_TOKENS)
    }
  })

  it('rezervacija po granici pokriva naplatu svakog izlaza do granice za svaki model lanca', () => {
    const at = new Date('2026-12-11T12:00:00Z')
    const theory = context({ kind: 'chapter_draft', sectionId: 'teorija' })
    const cap = taskOutputTokens(theory.task, theory.ctx, { ceiling: chainOutputCeiling(writingChain) })
    const ids = writingChain.map((model) => model.id)
    const inputChars = buildTaskMessages(theory.task, theory.ctx)[0].content.length
    const inputTokens = Math.ceil(inputChars / 4)
    const reserved = estimateChatCharge({ inputChars, model: ids, maxOutputTokens: cap, outputWeight: 5, at })
    const affordable = maxAffordableOutputTokens({ balance: Number.MAX_SAFE_INTEGER, minimumBalance: 0, inputChars, model: ids, outputWeight: 5, maxOutputTokens: cap, at })
    expect(affordable).toBe(cap)
    for (const id of ids) {
      for (const outputTokens of [1, BASE_OUTPUT_TOKENS, cap]) {
        expect(chargeUnitsForUsage(id, { inputTokens, outputTokens }, at, 5), `${id} ${outputTokens}`).toBeLessThanOrEqual(reserved)
      }
    }
    // Negativna kontrola: rezervacija po staroj granici ne pokriva poglavlje koje iskoristi novu.
    const oldReserved = estimateChatCharge({ inputChars, model: ids, maxOutputTokens: BASE_OUTPUT_TOKENS, outputWeight: 5, at })
    expect(chargeUnitsForUsage('claude-opus-5-5', { inputTokens, outputTokens: cap }, at, 5)).toBeGreaterThan(oldReserved)
    expect(getModelSpec('claude-opus-5-5')?.maxOutputTokens).toBeGreaterThanOrEqual(cap)
  })

  it('rezervacija najdužeg poglavlja uvijek stane pod dnevni strop (diplomski s poglavljem od 8700 riječi)', () => {
    const at = new Date('2026-12-11T12:00:00Z')
    const ids = writingChain.map((model) => model.id)
    // Lekta 0079: katedra_reserve_request odbija daily_charge + procjena > 100000, i u praznom danu.
    expect(AI_COST_LIMITS.maxDailyCharge).toBe(100_000)
    const diplomski = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Populizam' })
    const longest = Math.max(...diplomski.sections.map((section) => Math.max(section.wordMax, section.wordTarget)))
    expect(longest).toBeGreaterThan(7_000)
    // Ulaz autopilota je cijela omotnica (sustav, poruke, JSON), pa se uzima dvostruki TASK_INPUT_CAP.
    const inputChars = 2 * TASK_INPUT_CAP
    const reserve = (maxOutputTokens: number) => estimateChatCharge({ inputChars, model: ids, maxOutputTokens, outputWeight: 5, at })
    // Negativna kontrola: granica bez stropa traži rezervaciju koju RPC nikad ne prihvati.
    expect(reserve(outputTokensForWords(longest))).toBeGreaterThan(AI_COST_LIMITS.maxDailyCharge)
    const cap = sizedOutputTokens({ targetWords: longest, ceiling: chainOutputCeiling(writingChain) })
    expect(cap).toBe(MAX_SIZED_OUTPUT_TOKENS)
    expect(reserve(cap)).toBeLessThanOrEqual(AI_COST_LIMITS.maxDailyCharge)
    // Strop ne dira poglavlje iz benchmarka ni zadanu granicu.
    expect(MAX_SIZED_OUTPUT_TOKENS).toBeGreaterThanOrEqual(outputTokensForWords(5100))
    expect(sizedOutputTokens({ targetWords: 100, base: BASE_OUTPUT_TOKENS, ceiling: 128_000 })).toBe(BASE_OUTPUT_TOKENS)
  })
})
