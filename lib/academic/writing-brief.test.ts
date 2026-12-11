import { describe, expect, it } from 'vitest'

import { createManuscript } from '../manuscript/model'
import type { ManuscriptV1 } from '../manuscript/types'
import { buildWritingBrief, findThesisStatement } from './writing-brief'

function doc(text: string) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

function brief(manuscript: ManuscriptV1, title: string, extra: Partial<Parameters<typeof buildWritingBrief>[0]> = {}) {
  const section = manuscript.sections.find((s) => s.title === title)!
  return buildWritingBrief({ manuscript, sectionId: section.id, ...extra })
}

describe('buildWritingBrief', () => {
  it('stays compact and carries the fixed parts', () => {
    const m = createManuscript({ projectId: 'p', workType: 'd' })
    const text = brief(m, 'Metodologija')
    expect(text.length).toBeLessThan(3500)
    expect(text).toContain('Osam odjeljaka')
    expect(text).toContain('RAZINA diplomski')
    expect(text).toContain('tematska rečenica')
    expect(text).toContain('[TREBA IZVOR]')
    expect(text).toContain('[PROVJERI STR.]')
    expect(text).toContain('NAKON TEKSTA: navedi popis oznaka')
  })

  it('does not invent a thesis and quotes it only when the intro states one', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    expect(brief(m, 'Teorijski okvir')).toContain('nisu zapisani. Ne izmišljaj')
    m.sections[0].content = doc('Kontekst je širok. Teza rada je da je oporavak vrijednosni, a ne volumni. Rad ima tri poglavlja.')
    const text = brief(m, 'Teorijski okvir')
    expect(text).toContain('Teza rada je da je oporavak vrijednosni')
    expect(text).not.toContain('Rad ima tri poglavlja')
    expect(findThesisStatement(m)).toContain('Teza rada')
  })

  it('states the role with neighbours and the target length', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const s = m.sections.find((x) => x.title === 'Analiza i rasprava')!
    s.targetWords = 900
    const text = buildWritingBrief({ manuscript: m, sectionId: s.id })
    expect(text).toContain('dio 3/5 "Analiza i rasprava" (analiza)')
    expect(text).toContain('prije njega "Teorijski okvir"')
    expect(text).toContain('poslije "Zaključak"')
    expect(text).toContain('oko 900 riječi')
  })

  it.each([
    ['Uvod', 'Šest elemenata'],
    ['Zaključak', 'istim riječima'],
    ['Analiza i rasprava', 'vezani uz teorijske pojmove'],
  ])('uses the %s protocol', (title, needle) => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    expect(brief(m, title)).toContain(needle)
  })

  it('uses the discussion protocol with four moves', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[2].title = 'Rasprava'
    expect(brief(m, 'Rasprava')).toContain('Četiri poteza')
  })

  it('resolves citation: profile, then manuscript, then discipline default', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    expect(brief(m, 'Uvod', { profile: { citation: 'vancouver' } })).toContain('Vancouver numerički')
    m.meta.citationStyle = 'ieee'
    expect(brief(m, 'Uvod', { profile: { citation: 'vancouver' } })).toContain('Vancouver numerički')
    expect(brief(m, 'Uvod', { profile: { label: 'bez stila' } })).toContain('IEEE numerički')
    m.meta.citationStyle = undefined
    const fallback = brief(m, 'Uvod', { discipline: 'tehnika' })
    expect(fallback).toContain('nije zadan profilom ni rukopisom')
    expect(fallback).toContain('IEEE numerički')
    expect(brief(m, 'Uvod', { profile: { citation: 'custom' } })).toContain('ne pogađaj')
  })

  it('applies medicine IMRaD overrides', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.meta.institution = 'Medicinski fakultet'
    m.sections[1].title = 'Ispitanici i metode'
    m.sections[2].title = 'Rezultati'
    expect(brief(m, 'Ispitanici i metode')).toContain('etičko povjerenstvo')
    const results = brief(m, 'Rezultati')
    expect(results).toContain('bez tumačenja')
    expect(results).toContain('Vancouver')
  })

  it('applies law footnote rules', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const text = brief(m, 'Analiza i rasprava', { discipline: 'pravo' })
    expect(text).toContain('struka: Pravo')
    expect(text).toContain('NN broj')
    expect(text).toContain('pravni fusnotni stil')
  })

  it('review mode drops the writing rules', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const text = brief(m, 'Uvod', { mode: 'review' })
    expect(text).toContain('BRIEF RECENZIJE')
    expect(text).not.toContain('NAKON TEKSTA')
    expect(text).toContain('RECENZIJA:')
  })

  it('omits citation dialect for the abstract and rejects unknown sections', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[0].title = 'Sažetak'
    expect(brief(m, 'Sažetak')).not.toContain('Citatni dijalekt')
    expect(() => buildWritingBrief({ manuscript: m, sectionId: 'nema' })).toThrow()
  })
})
