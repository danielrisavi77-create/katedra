// Test engina 2026-12-22 (out12): proturječne upute, oznaka stranice uz presudu, pravila struke i oslonac na jedan izvor.
import { describe, expect, it } from 'vitest'

import type { AutopilotPlan } from '../../manuscript/autopilot'
import { buildSummaryInstruction, dominantSources, reviewMaterialLine } from './autopilot-prompts'
import { disciplineRulesFor } from './discipline-rules'
import { materialWords } from './index'
import { summaryContentLine } from './no-data'
import { REVIEW_SECTIONS } from './paper-spec/tables'
import { formatSourceSection } from './source-context'

const passage = (text: string, extra: Record<string, unknown> = {}) => ({ sourceId: 's', pageLabel: null, pageKind: 'none' as const, passage: 1, text, ...extra })

describe('sažetak ne proturječi vrsti rada', () => {
  it('pregled i proračun nisu nacrt, a psihologija nema tezu', () => {
    for (const line of [summaryContentLine(false, false, { review: true }), summaryContentLine(false, true)]) expect(line).not.toMatch(/je istraživanje nacrt/)
    const psychology = { sections: [], branch: 'psihologija', method: { kind: 'empirijski' } } as never
    const text = buildSummaryInstruction({ body: [{ title: 'Uvod', text: 'x' }] as never, spec: psychology, hasData: true, plan: { thesis: 'Veza je negativna.', question: '' } as never })
    expect(text).not.toMatch(/glavnu tezu|TEZA IZ PLANA/)
    expect(text).toContain('hipoteze potvrđene')
    // Negativna kontrola: empirijski rad bez podataka i dalje je nacrt.
    expect(summaryContentLine(false)).toContain('je istraživanje nacrt')
  })
})

describe('sudska odluka nema stranicu', () => {
  const source = { id: 's', title: 'Bărbulescu v. Romania, Application no. 61496/08', year: '2017', type: 'legal', verified: false }
  it('ni nepoznata točka ne traži provjeru stranice', () => {
    const line = formatSourceSection({ sources: [source], passages: [passage('Labour relations must be based on mutual trust.')], budget: 10_000 }).split('\n').find((item) => item.startsWith('  [I1.1')) as string
    expect(line).toContain('broj točke nepoznat')
    expect(line).not.toContain('[PROVJERI STR.]')
    // Negativna kontrola: članak bez paginacije zadržava oznaku.
    expect(formatSourceSection({ sources: [{ ...source, title: 'Nadzor radnika', type: 'article' }], passages: [passage('Odnos počiva na povjerenju.')], budget: 10_000 })).toContain('bez paginacije, [PROVJERI STR.]')
  })
  it('pravilo o jednadžbi stoji samo uz građu s jednadžbom', () => {
    const block = (text: string) => formatSourceSection({ sources: [{ ...source, title: 'Bearings', type: 'article' }], passages: [passage(text)], budget: 10_000 })
    expect(block('BPFO = n fs 2 { 1 + d D cosα } (1) where n is the number of elements.')).toContain('Jednadžba u odlomku')
    expect(block('The bearing is an important part of the machine.')).not.toContain('Jednadžba u odlomku')
  })
})

describe('struka', () => {
  it('zdravstveni pregled traži razinu dokaza i tablicu ljestvice, a prirodoslovni ne', () => {
    const rules = disciplineRulesFor('medicina', { theoretical: true }).join(' ')
    expect(rules).toContain('razina dokaza')
    expect(rules).toContain('Ljestvica procjene')
    expect(disciplineRulesFor('prirodne', { theoretical: true }).join(' ')).not.toContain('Ljestvica procjene')
  })
  it('shema se spominje u tekstu prije pojavljivanja; stara praksa iz druge ruke nosi upozorenje', () => {
    expect(disciplineRulesFor('tehnika').join(' ')).toContain('prije nego što se pojavi')
    expect(disciplineRulesFor('pravo').join(' ')).toContain('noviju praksu')
  })
})

describe('građa i opseg', () => {
  const plan = (keys: string[][]) => ({ chapters: [{ subchapters: keys.map((sources) => ({ title: 't', words: 300, content: '', sources })) }] }) as unknown as AutopilotPlan
  it('izvor koji nosi većinu potpoglavlja je prijavljen, ravnomjeran plan nije', () => {
    expect(dominantSources(plan([['I3'], ['I3', 'I5'], ['I3'], ['I3'], ['I7']]))).toEqual([{ key: 'I3', parts: 4, total: 5 }])
    expect(dominantSources(plan([['I1'], ['I2'], ['I3'], ['I1'], ['I2']]))).toEqual([])
  })
  it('riječi koje građa nosi: odlomci i sažetak planiranog izvora; propis se ne mjeri', () => {
    const sources = [{ id: 'a', abstract: 'riječ '.repeat(50) }, { id: 'z', type: 'legal' }]
    expect(materialWords(['a'], [{ sourceId: 'a', text: 'riječ '.repeat(150) }], sources)).toBe(160)
    expect(materialWords(['z'], [], sources)).toBeNull()
    expect(materialWords([], [], sources)).toBeNull()
  })
  it('pregled ne dobiva broj izvora cijelog popisa ni izmišljen zapis pretrage', () => {
    // Popis projekta nije popis literature: rad citira samo dio, pa je broj u uputi postajao netočna rečenica rada.
    const line = reviewMaterialLine(30, 7)
    expect(line).not.toMatch(/\b(?:30|7)\b/)
    expect(line).toContain('Ukupan broj izvora, broj po vrstama i razdoblje objave ne navodi')
    expect(line).toContain('dio čitan samo kao sažetak')
    // Negativna kontrola: kad su svi pročitani, granica o sažecima bila bi neistina.
    expect(reviewMaterialLine(7, 7)).not.toContain('sažetak')
    expect(line).toContain('ne navodi baze')
    expect(REVIEW_SECTIONS[0].answers).toContain('samo ako su u građi')
    expect(reviewMaterialLine(0, 0)).toBe('')
  })
})
