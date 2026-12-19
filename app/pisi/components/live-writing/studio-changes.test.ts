import { describe, expect, it } from 'vitest'

import { applyLabel, chapterFootnotes, countOpenMarkers, planChangeRequest, planChangeSteps } from './studio-changes'

describe('studio changes', () => {
  it('puts "Napiši ponovno" first, keeps the listed order and ends with the student\'s own words', () => {
    const steps = planChangeSteps(['formal', 'rewrite', 'shorter'], '  više Ferrere  ')
    expect(steps.map((step) => step.label)).toEqual(['Napiši ponovno', 'Kraće', 'Formalnije', 'Tvoja želja'])
    expect(steps.map((step) => step.kind)).toEqual(['chapter_draft', 'shorten', 'improve', 'improve'])
    expect(steps[3].instruction).toBe('više Ferrere')
  })

  it('never composes a prompt: instructions are only option labels or the student\'s words', () => {
    const steps = planChangeSteps(['simpler', 'formal', 'sources', 'table', 'shorter', 'longer'], '')
    expect(steps.filter((step) => step.instruction).map((step) => step.instruction)).toEqual(['Jednostavnije', 'Formalnije', 'Više izvora', 'Tablica ili grafikon'])
    expect(steps.find((step) => step.kind === 'shorten')?.instruction).toBeUndefined()
  })

  it('returns no steps when nothing is chosen', () => {
    expect(planChangeSteps([], '   ')).toEqual([])
  })

  it('declines the apply label like Croatian does', () => {
    expect(applyLabel(0)).toBe('Odaberi izmjenu')
    expect(applyLabel(1)).toBe('Primijeni 1 izmjenu')
    expect(applyLabel(2)).toBe('Primijeni 2 izmjene')
    expect(applyLabel(4)).toBe('Primijeni 4 izmjene')
    expect(applyLabel(5)).toBe('Primijeni 5 izmjena')
    expect(applyLabel(12)).toBe('Primijeni 12 izmjena')
  })

  it('builds a plan change request from labels and free text', () => {
    expect(planChangeRequest(['shorter', 'formal'], 'manje teorije')).toBe('kraće, formalnije. manje teorije')
    expect(planChangeRequest([], 'samo tekst')).toBe('samo tekst')
  })

  it('turns markers into numbered footnotes without losing the sentence', () => {
    const { paragraphs, notes } = chapterFootnotes('Prva tvrdnja bez izvora [TREBA IZVOR]. Druga.\n\nTreća [PROVJERI STR.] i kraj.')
    expect(paragraphs[0]).toEqual([{ text: 'Prva tvrdnja bez izvora' }, { note: 1 }, { text: '. Druga.' }])
    expect(paragraphs[1]).toEqual([{ text: 'Treća' }, { note: 2 }, { text: ' i kraj.' }])
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatch(/nema izvora/)
    expect(notes[1]).toMatch(/stranice/)
    expect(JSON.stringify(paragraphs)).not.toContain('TREBA IZVOR')
  })

  it('shows real footnotes ^[...] as numbered notes alongside markers, in one sequence', () => {
    const { paragraphs, notes } = chapterFootnotes('Propis to traži.^[Zakon o radu, NN 93/14, čl. 7.] Tvrdnja [TREBA IZVOR].')
    expect(paragraphs[0]).toEqual([{ text: 'Propis to traži.' }, { note: 1 }, { text: ' Tvrdnja' }, { note: 2 }, { text: '.' }])
    expect(notes[0]).toBe('Zakon o radu, NN 93/14, čl. 7.')
    expect(notes[1]).toMatch(/nema izvora/)
    expect(JSON.stringify(paragraphs)).not.toContain('^[')
  })

  it('counts open markers', () => {
    expect(countOpenMarkers('a [TREBA IZVOR] b [PROVJERI NN BR.] c')).toBe(2)
    expect(countOpenMarkers('bez oznaka')).toBe(0)
  })
})
