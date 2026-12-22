import { describe, expect, it } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import { createOriginRecorder, type OriginState } from './origin-log'
import { buildOriginReport, plural, share, type OriginReportInput } from './origin-report'
import type { ManuscriptV1 } from './types'

const at = '2026-12-01T10:00:00.000Z'
const words = (count: number, prefix: string) => Array.from({ length: count }, (_value, index) => `${prefix}${index}`).join(' ')

/** Rukopis u jednom poglavlju: Katedrin odlomak, zatim upisani, zatim zalijepljeni. */
function scenario(katedra: number, typed: number, pasted: number): { manuscript: ManuscriptV1; origin: OriginState } {
  let manuscript = createManuscript({ projectId: 'p1', workType: 's', now: at })
  const recorder = createOriginRecorder(() => null, 'p1', () => new Date(at))
  recorder.observe(manuscript)
  const parts: string[] = []
  const show = (last: string) => {
    manuscript = { ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument([...parts, last].join('\n\n')) }) }
    recorder.observe(manuscript)
  }
  if (katedra) { recorder.accept(manuscript.sections[0], words(katedra, 'k'), 'draft'); show(words(katedra, 'k')); parts.push(words(katedra, 'k')) }
  if (typed) { for (let count = 1; count <= typed; count += 1) show(words(count, 's')); parts.push(words(typed, 's')) }
  if (pasted) show(words(pasted, 'u'))
  return { manuscript, origin: recorder.state()! }
}

const build = (input: Partial<OriginReportInput> & Pick<OriginReportInput, 'manuscript' | 'origin'>) => buildOriginReport({ versions: [], versionStatus: 'available', aiEntries: [], aiStatus: 'available', log: [], tasks: [], ...input })

describe('izvještaj o nastanku rada', () => {
  it('Katedrina većina stoji u prvoj rečenici', () => {
    const report = build(scenario(60, 40, 0))
    expect(report.verdict).toBe('katedra_vecina')
    expect(report.headline).toBe('Većinu ovog teksta napisala je Katedra: 60\u00a0% riječi.')
    expect(report.totals).toEqual({ katedra: 60, student: 40, unknown: 0, total: 100 })
    expect(report.paragraphs).toEqual({ katedra: 1, revised: 0, student: 1, unknown: 0, total: 2 })
    expect(report.accepted).toEqual({ count: 1, words: 60 })
  })

  it('uz nezabilježen dio Katedrin udio je donja granica', () => {
    expect(build(scenario(60, 20, 20)).headline).toContain('najmanje 60\u00a0%')
  })

  it('kad nezabilježeno može prevagnuti, ne tvrdi da većina nije Katedrina', () => {
    const report = build(scenario(20, 40, 40))
    expect(report.verdict).toBe('mozda_vecina')
    expect(report.headline).toContain('Za 40\u00a0% riječi nije zabilježeno')
  })

  it('kontrola: zabilježen studentov rad nema upozorenje o većini', () => {
    const report = build(scenario(20, 80, 0))
    expect(report.verdict).toBe('nije_vecina')
    expect(report.headline).toBe('Zabilježeno je da je Katedra napisala 20\u00a0% riječi.')
    expect(build(scenario(20, 70, 10)).headline).toBe('Zabilježeno je da je Katedra napisala 20\u00a0% riječi. Za 10\u00a0% riječi nije zabilježeno kako su nastale.')
    expect(build(scenario(0, 50, 50)).verdict).toBe('mozda_vecina')
  })

  it('bez bilješke sve je nezabilježeno, ništa studentovo', () => {
    const { manuscript } = scenario(10, 90, 0)
    const report = build({ manuscript, origin: null })
    expect(report.totals).toEqual({ katedra: 0, student: 0, unknown: 100, total: 100 })
    expect(report.verdict).toBe('mozda_vecina')
    expect(report.gaps[0]).toContain('nije zabilježeno')
  })

  it('tekst koji bilješka još nije vidjela je nezabilježen', () => {
    const { manuscript, origin } = scenario(0, 10, 0)
    const changed = { ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument(`${words(10, 's')} dodano`) }) }
    expect(build({ manuscript: changed, origin }).totals).toMatchObject({ student: 10, unknown: 1 })
  })

  it('slaže dane i ne broji isti prihvat dvaput; stari prihvat nema broj riječi', () => {
    const { manuscript, origin } = scenario(60, 0, 0)
    const sectionId = manuscript.sections[0].id
    const report = build({
      manuscript, origin,
      log: [{ occurredAt: at, action: 'draft', sectionId }, { occurredAt: '2026-11-20T10:00:00.000Z', action: 'AI poglavlje (rad uživo)', sectionId }],
    })
    expect(report.days.map((day) => day.day)).toEqual(['2026-11-20', '2026-12-01'])
    expect(report.days[0].items).toEqual(['Prihvaćen Katedrin tekst (poglavlje iz pisanja uživo) u poglavlju "Uvod": broj riječi nije zabilježen'])
    expect(report.days[1].items.filter((item) => item.startsWith('Prihvaćen'))).toHaveLength(1)
    expect(report.gaps.join(' ')).toContain('još 1 put bez zabilježenog broja riječi')
  })

  it('izvor i primjedba bez zapisa nose "nije zabilježeno"', () => {
    const { manuscript, origin } = scenario(0, 5, 0)
    const report = build({
      manuscript: { ...manuscript, sources: [{ id: 'x', title: 'Stari izvor', verified: true }, { id: 'doi:10.1/a', title: 'Članak', verified: true, origin: 'registry' }] },
      origin, tasks: [{ id: 'm1', text: 'Popravi uvod', done: true }],
    })
    expect(report.sources[0]).toMatchObject({ origin: 'nije zabilježeno', added: 'nije zabilježeno' })
    expect(report.sources[1].origin).toContain('registra')
    expect(report.mentor[0].status).toBe('student označio riješenim, datum: nije zabilježeno')
  })

  it('postotak ne skriva mali udio, množina je hrvatska', () => {
    expect([share(0, 10), share(1, 1000), share(999, 1000), share(10, 10)]).toEqual(['0\u00a0%', 'manje od 1\u00a0%', 'više od 99\u00a0%', '100\u00a0%'])
    expect([1, 2, 5, 11, 21].map((count) => plural(count, 'put', 'puta', 'puta'))).toEqual(['1 put', '2 puta', '5 puta', '11 puta', '21 put'])
  })
})
