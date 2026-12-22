// Osmi val (test engina 2026-12-22, out10): uvod, zaključak, sažetak i raspored izvora u uputama.
import { describe, expect, it } from 'vitest'
import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { buildChapterInstruction, buildPlanMessages, introElementsByPart } from './autopilot-prompts'
import { sourceRules } from './source-context'
import { buildTaskMessages, specForManuscript, type EngineContext } from './index'

const source = (n: number, abstract = true): ManuscriptSourceV1 => ({ id: `s${n}`, title: `Izvor ${n}`, authors: `Autor${n}, Ana`, year: '2020', type: 'article', verified: true, ...(abstract ? { abstract: 'Sažetak o temi rada.' } : {}) })
const manuscript = (sources: ManuscriptSourceV1[] = []): ManuscriptV1 => ({ ...createManuscript({ projectId: 'p', title: 'Izlaznost mladih na izbore', workType: 'd', now: '2026-01-01T00:00:00.000Z' }), sources })

describe('uvod: element uvoda nosi samo jedno potpoglavlje', () => {
  it('istraživačko pitanje iz opisa 1.1 pripada potpoglavlju koje ga ima u naslovu', () => {
    const parts = introElementsByPart([
      { title: 'Nadzor na radu', content: 'Kontekst, istraživačko pitanje i cilj.' },
      { title: 'Istraživačko pitanje i teza', content: 'Pitanje i teza.' },
      { title: 'Pristup i struktura rada', content: 'Građa i pregled strukture.' },
    ])
    expect(parts[0]).toEqual(['kontekst i relevantnost', 'cilj'])
    expect(parts[1]).toEqual(['istraživačko pitanje', 'teza'])
    expect(parts.flat()).toHaveLength(new Set(parts.flat()).size)
  })
  it('negativna kontrola: bez naslova s pitanjem nosi ga prvo potpoglavlje koje ga opisuje', () => {
    const parts = introElementsByPart([{ title: 'Problem', content: 'Istraživačko pitanje.' }, { title: 'Okvir', content: 'Istraživačko pitanje i metoda.' }])
    expect(parts).toEqual([['istraživačko pitanje'], ['metoda (pristup i građa)']])
  })
})

describe('zaključak bez podataka ne dobiva uputu rasprave', () => {
  const chapter = (title: string, role: PlanChapter['role'], subs: string[]): PlanChapter => ({ title, role, kind: 'chapter', pages: 3, content: 'Opis.', visuals: [], subchapters: subs.map((sub) => ({ title: sub, words: 400, content: 'Opis.', sources: [] })) }) as PlanChapter
  const line = (chapters: PlanChapter[], part = 1) => buildChapterInstruction({ base: 'Piši.', part, theoretical: false, section: { id: 'z', title: 'Zaključak', kind: 'conclusion' }, plan: { thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai', chapters } as AutopilotPlan })
  it('implikacije u drugom poglavlju ili drugom potpoglavlju: zaključak odgovara na pitanje', () => {
    for (const text of [
      line([chapter('Razrada', 'razrada', ['Očekivane implikacije za tezu']), chapter('Zaključak', 'zakljucak', ['Sinteza odgovora'])]),
      line([chapter('Zaključak', 'zakljucak', ['Sinteza odgovora', 'Uvjetne preporuke'])]),
    ]) {
      expect(text).toContain('Zaključak odgovara na istraživačko pitanje')
      expect(text).not.toContain('govori što bi koji ishod značio')
    }
  })
  it('negativna kontrola: potpoglavlje s preporukama i zaključak koji jedini nosi implikacije zadržavaju ih', () => {
    expect(line([chapter('Zaključak', 'zakljucak', ['Sinteza odgovora', 'Uvjetne preporuke'])], 2)).toContain('govori što bi koji ishod značio')
    expect(line([chapter('Zaključak', 'zakljucak', ['Sinteza odgovora'])])).toContain('govori što bi koji ishod značio')
  })
})

describe('sažetak: uputa ne traži oznake koje zabranjuje', () => {
  const base = manuscript([source(1), source(2)])
  const text = (title: string, kind: 'summary' | 'chapter_draft') => {
    const sections = [{ ...base.sections[0], id: 'a', title, kind: 'chapter' as const }, { ...base.sections[1], id: 'b', title: 'Uvod', kind: 'introduction' as const }]
    const ctx = { manuscript: { ...base, sections }, profile: null, overlay: null, plan: null, previousChapter: null, proposed: { b: 'Tekst uvoda o izlaznosti.' }, materials: [], evidence: [], chapterText: '', draftedChapters: 1, totalChapters: 1 } as unknown as EngineContext
    return buildTaskMessages({ kind, sectionId: 'a' }, ctx)[0].content
  }
  it('nema pravila za izvore ni popisa oznaka', () => {
    const summary = text('Sažetak', 'summary')
    expect(summary).not.toContain('[TREBA IZVOR]')
    expect(summary).not.toContain('PRAVILA ZA IZVORE')
    expect(summary).toContain('sažetak ne nosi citate ni oznake')
  })
  it('negativna kontrola: poglavlje zadržava pravila i oznake', () => {
    const chapter = text('Teorijski okvir', 'chapter_draft')
    expect(chapter).toContain('[TREBA IZVOR]')
    expect(chapter).toContain('PRAVILA ZA IZVORE')
  })
})

describe('plan raspoređuje izvore s građom do najmanjeg broja', () => {
  const plan = (sources: ManuscriptSourceV1[]) => { const work = manuscript(sources); return buildPlanMessages({ manuscript: work, spec: specForManuscript({ manuscript: work }) })[0].content }
  const allocation = (sources: ManuscriptSourceV1[]) => plan(sources).split('\n').find((line) => line.startsWith('RASPORED IZVORA')) ?? ''
  it('navodi ključeve s građom, a manjak ne nadoknađuje izvorima bez građe', () => {
    const line = allocation([source(1), source(2, false), source(3)])
    expect(line).toContain('(I1, I3)')
    expect(line).toContain('najmanje 2 različitih')
    expect(line).toContain('ne nadoknađuj izvorima bez građe')
  })
  it('negativna kontrola: bez izvora s građom nema retka', () => {
    expect(allocation([source(1, false)])).toBe('')
  })
})

describe('članak zakona s oznakom MIJENJAN nije važeći tekst', () => {
  // Oblik oznake iz lib/server/legal-texts (nnLabel).
  const AMENDED = '[I1.1, čl. 29] "[NN 93/14; MIJENJAN: NN 151/22, 64/23; ovo nije važeći tekst, provjeri pročišćeni tekst] Poslodavac smije ..."'
  it('pravilo traži oznaku za članak i provjeru pročišćenog teksta', () => {
    const rules = sourceRules({ block: AMENDED, footnotes: true })
    expect(rules).toContain('oznakom "MIJENJAN"')
    expect(rules).toMatch(/sadržaju članka nosi \[PROVJERI ČL\.\].*pročišćeni tekst/)
  })
  it('negativna kontrola: nemijenjan članak nema tog pravila', () => {
    expect(sourceRules({ block: '[I1.1, čl. 29] "[NN 93/14] Poslodavac smije ..."' })).not.toContain('MIJENJAN')
  })
})
