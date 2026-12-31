import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../../../../lib/manuscript/types'
import { summarizeChecks } from '../../../../lib/agents/autopilot-checks'
import { writeCheckedChapter, writeCheckedRounds, type ChapterStream } from './checked-chapter'

const SECTION = { id: 'sec-a', title: '2. Analiza', kind: 'chapter' as const }
const PLAN: AutopilotPlan = {
  thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai',
  chapters: [{ title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: 'A.', visuals: [], sectionId: 'sec-a', sources: ['I1'],
    subchapters: [{ title: 'Stavovi', words: 30, content: 'S.', sources: ['I1'] }, { title: 'Potpora', words: 30, content: 'P.', sources: ['I1'] }] }],
}
const ONE = 'Građani podržavaju socijalnu Europu (Horvat, 2020).'
const TWO = 'Potpora ovisi o povjerenju (Horvat, 2020).'
const NOTE = 'Napomena za studenta: dopuni primjerom.'

function stream(outputs: { one?: string; two?: Error | string; fix?: string }) {
  const calls: Array<{ kind: string; part?: number; previous?: string; fixFindings?: string[]; revision?: { findings: string[]; previous: string } }> = []
  const fn: ChapterStream = vi.fn(async (task, context, onText) => {
    calls.push({ kind: task.kind, part: task.part, previous: context.previousChapter?.text, fixFindings: context.fixFindings, revision: context.revision })
    const out = task.kind === 'improve' ? outputs.fix ?? '' : task.part === 1 ? outputs.one ?? ONE : outputs.two ?? TWO
    if (out instanceof Error) throw out
    onText(out)
    return out
  })
  return { fn, calls }
}

const base = { section: SECTION, plan: PLAN, previousChapter: { title: '1. Uvod', text: 'Kraj uvoda.' }, show: () => {}, isFatal: () => false }

describe('poglavlje u pregledniku (RP7)', () => {
  it('piše po potpoglavlju s krajem prethodnog dijela i nikad ne tvrdi provjereno bez izmjerene pokrivenosti', async () => {
    const { fn, calls } = stream({})
    const result = await writeCheckedChapter({ ...base, stream: fn })
    expect(calls.map((call) => [call.kind, call.part])).toEqual([['chapter_draft', 1], ['chapter_draft', 2]])
    expect(calls[0].previous).toBe('Kraj uvoda.')
    expect(calls[1].previous).toContain(ONE)
    expect(result).toMatchObject({ kind: 'done', text: `2.1. Stavovi\n\n${ONE}\n\n2.2. Potpora\n\n${TWO}`, checks: { delivered: true, verified: false, coverage: { verdict: 'nije_izmjereno' } } })
  })

  it('jedan popravak samo potpoglavlja s nalazom; odbijen popravak ostavlja izvorni tekst i nalaz', async () => {
    const good = stream({ one: `${ONE} ${NOTE}`, fix: ONE })
    const fixed = await writeCheckedChapter({ ...base, stream: good.fn })
    expect(good.calls.map((call) => call.kind)).toEqual(['chapter_draft', 'chapter_draft', 'improve'])
    expect(fixed).toMatchObject({ kind: 'done', checks: { hard: [], fix: { applied: true } } })
    const bad = stream({ one: `${ONE} ${NOTE}`, fix: 'Građani podržavaju socijalnu Europu.' })
    const rejected = await writeCheckedChapter({ ...base, stream: bad.fn })
    expect(rejected).toMatchObject({ kind: 'done', checks: { status: 'mehanicko', fix: { applied: false } } })
    if (rejected.kind === 'done') expect(rejected.text).toContain(NOTE)
  })

  it('nastavak nakon prekida piše samo potpoglavlja kojih nema', async () => {
    const first = stream({ two: new Error('prekid') })
    const parts: Array<{ index: number; heading: string; text: string }> = []
    await writeCheckedChapter({ ...base, stream: first.fn, onPart: (part) => parts.push(part) })
    expect(parts).toEqual([{ index: 1, heading: '2.1. Stavovi', text: ONE }])
    const next = stream({})
    const result = await writeCheckedChapter({ ...base, stream: next.fn, done: parts })
    expect(next.calls.map((call) => call.part)).toEqual([2])
    expect(result).toMatchObject({ kind: 'done', text: `2.1. Stavovi\n\n${ONE}\n\n2.2. Potpora\n\n${TWO}` })
    // Ponovni prekid prije prvog novog dijela ne gubi ono što je već plaćeno.
    const again = stream({ two: new Error('prekid') })
    expect(await writeCheckedChapter({ ...base, stream: again.fn, done: parts })).toMatchObject({ kind: 'partial', text: `2.1. Stavovi\n\n${ONE}` })
    // Negativna kontrola: potpoglavlje iz drugog plana (drugi naslov) piše se iznova.
    const other = stream({})
    await writeCheckedChapter({ ...base, stream: other.fn, done: [{ index: 1, heading: '2.1. Nešto drugo', text: ONE }] })
    expect(other.calls.map((call) => call.part)).toEqual([1, 2])
  })

  it('greška nakon plaćenog dijela vraća taj dio kao prekinuto poglavlje, ne baca ga', async () => {
    const { fn } = stream({ two: new Error('mreža') })
    const result = await writeCheckedChapter({ ...base, stream: fn })
    expect(result).toMatchObject({ kind: 'partial', text: `2.1. Stavovi\n\n${ONE}` })
    // Negativna kontrola: greška prije prvog dijela ide pozivatelju.
    const first = stream({ one: undefined })
    ;(first.fn as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('odmah'))
    await expect(writeCheckedChapter({ ...base, stream: first.fn })).rejects.toThrow('odmah')
  })
})

// Pokrivenost dokazima u pregledniku: ista čista funkcija kao na serveru, nad odlomcima koje poglavlje šalje modelu.
const HORVAT: ManuscriptSourceV1 = { id: 'src-1', title: 'Socijalna Europa', authors: 'Horvat, Ana', year: '2020', verified: true, abstract: 'Rad analizira stavove građana prema socijalnoj Europi.' }
const FULL: EvidenceSnapshot[] = [{ sourceId: 'src-1', pageLabel: '12', pageKind: 'printed', passage: 3, text: 'Potpora socijalnoj Europi uvjetna je i ovisi o povjerenju.' }]

describe('pokrivenost dokazima u pregledniku', () => {
  it('poglavlje s punim tekstom svih planiranih izvora je provjereno, kao na serveru', async () => {
    const { fn } = stream({})
    const result = await writeCheckedChapter({ ...base, sources: [HORVAT], evidence: FULL, stream: fn })
    expect(result).toMatchObject({ kind: 'done', checks: { status: 'provjereno', verified: true, coverage: { verdict: 'dovoljno' } } })
  })

  it('negativna kontrola: isti izvor sa samo sažetkom daje isporučeno i smanjen opseg, nikad provjereno', async () => {
    const { fn } = stream({})
    const result = await writeCheckedChapter({ ...base, sources: [HORVAT], stream: fn })
    expect(result).toMatchObject({ kind: 'done', checks: { status: 'isporuceno', verified: false, coverage: { verdict: 'smanjen_opseg' } } })
  })

  it('bez ikakve građe staje prije prvog poziva modela s pitanjem za autora (bez troška)', async () => {
    const { fn } = stream({})
    const result = await writeCheckedChapter({ ...base, sources: [{ ...HORVAT, abstract: undefined }], stream: fn })
    expect(fn).not.toHaveBeenCalled()
    expect(result).toMatchObject({ kind: 'needs_author', checks: { status: 'treba_autora', delivered: false, verified: false } })
    if (result.kind === 'needs_author') expect(result.checks.questions.join(' ')).toContain('[I1] Horvat (2020)')
    // Negativna kontrola: plan koji izvor ne imenuje, bez ikakvog izvora na popisu, također staje.
    const empty = stream({})
    expect(await writeCheckedChapter({ ...base, sources: [], stream: empty.fn })).toMatchObject({ kind: 'needs_author' })
    expect(empty.fn).not.toHaveBeenCalled()
  })

  it('plan prije koraka izvora (bez imenovanih izvora): odlomci izabrani za poglavlje nose pisanje, ali poglavlje nije provjereno', async () => {
    const unnamed: AutopilotPlan = { ...PLAN, chapters: [{ ...PLAN.chapters[0], sources: [], subchapters: PLAN.chapters[0].subchapters?.map((sub) => ({ ...sub, sources: [] })) }] }
    const { fn, calls } = stream({})
    const result = await writeCheckedChapter({ ...base, plan: unnamed, sources: [HORVAT], evidence: FULL, stream: fn })
    expect(calls).toHaveLength(2)
    expect(result).toMatchObject({ kind: 'done', checks: { status: 'isporuceno', verified: false, coverage: { verdict: 'smanjen_opseg' } } })
    // Negativna kontrola: bez odlomaka isti plan nema građe i staje prije pisanja.
    const none = stream({})
    expect(await writeCheckedChapter({ ...base, plan: unnamed, sources: [HORVAT], stream: none.fn })).toMatchObject({ kind: 'needs_author' })
  })
})

describe('ciljana revizija u pregledniku (dio B)', () => {
  const previousText = `2.1. Stavovi\n\n${ONE}\n\n2.2. Potpora\n\n${TWO} ${NOTE}`
  const finding = { id: 'napomena-autoru', source: 'stil' as const, level: 'HARD' as const, category: 'mehanicko' as const, message: 'napomena autoru u prozi', excerpt: NOTE, part: 2 }
  const previous = { attempt: 1, text: previousText, checks: summarizeChecks({ text: previousText, run: { findings: [finding], questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null }) }

  it('drugi krug prepisuje samo potpoglavlje s nalazom; prvo ostaje bez poziva modela', async () => {
    const { fn, calls } = stream({})
    const result = await writeCheckedChapter({ ...base, stream: fn, previous })
    expect(calls.map((call) => [call.kind, call.part])).toEqual([['chapter_draft', 2]])
    expect(calls[0].revision).toEqual({ findings: [expect.stringContaining('napomena autoru u prozi')], previous: `${TWO} ${NOTE}` })
    expect(calls[0].previous).toContain(ONE)
    expect(result).toMatchObject({ kind: 'done', text: `2.1. Stavovi\n\n${ONE}\n\n2.2. Potpora\n\n${TWO}`, checks: { hard: [], revision: { fromAttempt: 1, kept: [1], rewritten: [{ part: 2, applied: true }] } } })
  })

  it('revizija koja stane nakon plaćenog dijela ne gubi tekst ostalih potpoglavlja', async () => {
    const both = { ...previous, checks: summarizeChecks({ text: previousText, run: { findings: [{ ...finding, id: 'prvi', excerpt: ONE, part: 1 }, finding], questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null }) }
    const { fn } = stream({ two: new Error('mreža') })
    const result = await writeCheckedChapter({ ...base, stream: fn, previous: both })
    expect(result).toMatchObject({ kind: 'partial', text: previousText })
  })

  it('negativna kontrola: bez prethodnog kruga piše se cijelo poglavlje', async () => {
    const { fn, calls } = stream({})
    await writeCheckedChapter({ ...base, stream: fn, previous: null })
    expect(calls.map((call) => call.part)).toEqual([1, 2])
  })
})


describe('napomene nakon teksta u pregledniku', () => {
  const NOTES = '\n\nRUČNO PROVJERI:\n- [PROVJERI STR.] uz Horvat (2020).'
  it('tijelo ide u poglavlje, prikaz i sljedeći dio; napomene uz rezultat', async () => {
    const shown: string[] = []
    const { fn, calls } = stream({ one: ONE + NOTES })
    const result = await writeCheckedChapter({ ...base, stream: fn, show: (text) => shown.push(text) })
    expect(result).toMatchObject({ kind: 'done', text: `2.1. Stavovi\n\n${ONE}\n\n2.2. Potpora\n\n${TWO}`, notes: ['[PROVJERI STR.] uz Horvat (2020).'] })
    expect(calls[1].previous).not.toContain('RUČNO PROVJERI')
    expect(shown.every((text) => !text.includes('RUČNO PROVJERI'))).toBe(true)
  })
  it('negativna kontrola: bez popisa nema napomena', async () => {
    const { fn } = stream({})
    expect(await writeCheckedChapter({ ...base, stream: fn })).toMatchObject({ kind: 'done', notes: [] })
  })
})

describe('krugovi poglavlja (studio i proba radova)', () => {
  const hooks = () => ({ onRound: vi.fn(), onDone: vi.fn() })
  it('blokirajući nalaz staje tek nakon tri pokušaja; potpoglavlja bez nalaza ne plaćaju se ponovno', async () => {
    const { fn, calls } = stream({ one: `${ONE} ${NOTE}`, fix: 'Građani podržavaju socijalnu Europu.' })
    const seen = hooks()
    const result = await writeCheckedRounds({ ...base, stream: fn }, seen)
    expect(result).toMatchObject({ kind: 'done', blocked: expect.stringContaining('i nakon 3 pokušaja') })
    expect(seen.onRound.mock.calls).toEqual([[1], [2], [3]])
    expect(seen.onDone).toHaveBeenCalledTimes(3)
    expect(calls.filter((call) => call.part === 2)).toHaveLength(1)
  })
  it('negativna kontrola: čist nacrt prolazi iz prve; bez građe staje prije prvog poziva', async () => {
    const clean = hooks()
    expect(await writeCheckedRounds({ ...base, stream: stream({}).fn }, clean)).toMatchObject({ kind: 'done', blocked: null })
    expect(clean.onRound.mock.calls).toEqual([[1]])
    const empty = stream({})
    expect(await writeCheckedRounds({ ...base, sources: [], stream: empty.fn }, hooks())).toMatchObject({ kind: 'needs_author' })
    expect(empty.fn).not.toHaveBeenCalled()
  })
})
