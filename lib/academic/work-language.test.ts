import { describe, expect, it } from 'vitest'

import { sectionRole } from './section-roles'
import { englishTitle, workLanguage } from './work-language'

describe('jezik rada', () => {
  it('engleski samo za writing.language "en"', () => {
    expect(workLanguage({ language: 'en' })).toBe('en')
    expect(workLanguage({})).toBe('hr')
    expect(workLanguage(null)).toBe('hr')
  })

  it('zadani naslovi prevedeni zadržavaju ulogu dijela; "Literature Review" nije popis literature', () => {
    for (const title of ['Uvod', 'Zaključak', 'Literatura', 'Teorijski okvir', 'Pregled literature', 'Pregled dosadašnjih istraživanja', 'Metodologija', 'Analiza', 'Rezultati', 'Rasprava']) {
      expect([englishTitle(title), sectionRole(englishTitle(title))]).toEqual([englishTitle(title), sectionRole(title)])
    }
    expect(englishTitle('2.1. Uvod')).toBe('2.1. Introduction')
    expect(englishTitle('Sažetak')).toBe('Sažetak')
    expect(englishTitle('Moj naslov')).toBe('Moj naslov')
  })
})
