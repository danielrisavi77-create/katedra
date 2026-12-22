// Dosljednost plana (test engina 2026-12-20): nosači s tekstom, isti sadržaj u dva poglavlja, izvori Zaključka.
import { describe, expect, it } from 'vitest'
import type { AutopilotPlan, PlanChapter, PlanSubchapter } from '../manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { newConclusionSources, planConsistency } from './plan-consistency'
import { evaluatePlanGate } from './plan-gate'

const source = (id: string, abstract?: string, type?: ManuscriptSourceV1['type']): ManuscriptSourceV1 => ({ id, title: id, verified: true, ...(abstract ? { abstract } : {}), ...(type ? { type } : {}) })
// I1 puni tekst, I2 sažetak, I3 samo metapodaci, I4 propis
const sources = [source('a'), source('b', 'Sažetak o temi.'), source('c'), source('z', undefined, 'legal')]
const context = { sources, fullTextIds: new Set(['a']) }
const sub = (title: string, keys: string[], content = 'Opis.'): PlanSubchapter => ({ title, words: 400, content, sources: keys })
const chapter = (title: string, role: PlanChapter['role'], subchapters: PlanSubchapter[]): PlanChapter => ({ title, role, kind: 'chapter', pages: 3, content: 'Opis.', visuals: [], sources: [], subchapters })
const plan = (...chapters: PlanChapter[]): AutopilotPlan => ({ thesis: 'Teza.', question: 'Pitanje?', perspectives: [], chapters, visuals: [], origin: 'ai' })

describe('nosač s tekstom', () => {
  it('izvori samo s metapodacima ne nose potpoglavlje; oznaka [TREBA IZVOR] u opisu je priznato rješenje', () => {
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Nadzor na radu', ['I3'])])), context).join(' ')).toContain('1.1 Nadzor na radu')
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Nadzor na radu', ['I3'], 'Opis. [TREBA IZVOR]')])), context)).toEqual([])
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Nadzor na radu', ['[I99]'])])), context)).toHaveLength(1)
  })

  it('definicije traže puni tekst, ostala potpoglavlja sažetak; propis ima službeni tekst', () => {
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Društvene mreže kao pojam', ['I2'])])), context).join(' ')).toContain('samo na sažetku')
    // negativne kontrole (prva: bez ijednog punog teksta promjena plana ne pomaže)
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Društvene mreže kao pojam', ['I2'])])), { sources })).toEqual([])
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Mobilizacija ili distrakcija', ['I2'])])), context)).toEqual([])
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Društvene mreže kao pojam', ['I2', 'I1'])])), context)).toEqual([])
    expect(planConsistency(plan(chapter('Teorija', 'teorija', [sub('Pojam nadzora', ['I4'])])), context)).toEqual([])
  })

  it('rezultati bez planiranih izvora opisuju vlastiti rad (EFOS 4.1), a analiza ih traži', () => {
    const own = (role: PlanChapter['role'], title = 'Povezanost stresa i spavanja') => planConsistency(plan(chapter('Dio', role, [sub(title, [])])), context)
    expect(own('rezultati')).toEqual([])
    expect(own('analiza')).toHaveLength(1)
    // Opis vlastitog uzorka ne traži izvor ni kad stoji u analizi.
    expect(own('analiza', 'Opis uzorka')).toEqual([])
  })

  it('metodologija i pregled strukture ne traže izvor', () => {
    expect(planConsistency(plan(chapter('Metodologija', 'metodologija', [sub('Instrument', [])]), chapter('Uvod', 'uvod', [sub('Struktura rada', [])])), context)).toEqual([])
  })
})

describe('isti sadržaj u dva poglavlja', () => {
  const fpzg = plan(
    chapter('Analiza', 'analiza', [sub('Očekivane implikacije za tezu', ['I1'])]),
    chapter('Zaključak', 'zakljucak', [sub('Uvjetne preporuke', ['I1'])]),
  )
  it('uvjetne implikacije u Analizi i preporuke u Zaključku (FPZG 4.4 i 5.2)', () => {
    expect(planConsistency(fpzg, context).join(' ')).toMatch(/1\.1 Očekivane implikacije za tezu; 2\.1 Uvjetne preporuke/)
    // negativne kontrole: uz podatke preporuke nisu uvjetne, a unutar jednog poglavlja nema preklapanja
    expect(planConsistency(fpzg, { ...context, sources: [...sources, source('d', undefined, 'dataset')] })).toEqual([])
    expect(planConsistency(plan(chapter('Rasprava', 'rasprava', [sub('Implikacije za praksu', ['I1']), sub('Preporuke', ['I1'])])), context)).toEqual([])
  })
  it('gotovo jednaki naslovi u različitim poglavljima', () => {
    const twice = (second: string) => plan(chapter('Teorija', 'teorija', [sub('Videonadzor radnih prostorija', ['I1'])]), chapter('Analiza', 'analiza', [sub(second, ['I1'])]))
    expect(planConsistency(twice('Videonadzor radnih prostora'), context).join(' ')).toContain('isti sadržaj u dva poglavlja')
    expect(planConsistency(twice('Videonadzor javnih površina'), context)).toEqual([])
  })
})

describe('Zaključak bez novih izvora', () => {
  it('javlja samo izvore kojih nema ranije', () => {
    const value = plan(chapter('Teorija', 'teorija', [sub('Okvir', ['I1'])]), chapter('Zaključak', 'zakljucak', [sub('Odgovor', ['I1', '[I2]'])]))
    expect(newConclusionSources(value)).toEqual(['I2'])
    expect(planConsistency(value, context).join(' ')).toContain('ranijim poglavljima: I2')
  })
})

it('nalazi su savjetodavni: PLAN GATE i otisak odobrenja ih ne čitaju', () => {
  const value = plan(chapter('Teorija', 'teorija', [sub('Nadzor na radu', ['I3'])]))
  expect(planConsistency(value, context)).not.toEqual([])
  expect(evaluatePlanGate(value, 's').passed).toBe(true)
})
