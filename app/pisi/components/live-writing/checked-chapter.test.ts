import { describe, expect, it, vi } from 'vitest'

import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { writeCheckedChapter, type ChapterStream } from './checked-chapter'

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
  const calls: Array<{ kind: string; part?: number; previous?: string; fixFindings?: string[] }> = []
  const fn: ChapterStream = vi.fn(async (task, context, onText) => {
    calls.push({ kind: task.kind, part: task.part, previous: context.previousChapter?.text, fixFindings: context.fixFindings })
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
