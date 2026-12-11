import { describe, expect, it } from 'vitest'

import type { EvidencePassage } from './types'
import { stripCitations, verifyNumberInSource, verifyQuoteAgainstEvidence } from './verify'

function passage(id: string, text: string, over: Partial<EvidencePassage> = {}): EvidencePassage {
  return { id, sourceId: 'src_a', pageLabel: '12', pageKind: 'printed', passage: 2, text, charStart: 0, charEnd: text.length, ...over }
}

const passages = [
  passage('e1', 'Stopa nezaposlenosti mladih u Hrvatskoj iznosila je 23,6 posto u 2019. godini, a u EU 15.1 posto.'),
  passage('e2', 'Socijalna dimenzija Europe temelji se na europskom stupu socijalnih prava.', { pageLabel: '40', pageKind: 'physical' }),
  passage('x1', 'Stopa nezaposlenosti mladih iznosila je 99 posto.', { sourceId: 'src_other' }),
]

describe('verifyQuoteAgainstEvidence', () => {
  it('supports uz lokator kad odlomak pokriva recenicu', () => {
    const r = verifyQuoteAgainstEvidence('Stopa nezaposlenosti mladih u Hrvatskoj iznosila je 23,6 posto (Autor, 2020, str. 12).', 'src_a', passages)
    expect(r.verdict).toBe('supports')
    expect(r.locator).toBe('src:src_a str. 12')
    expect(r.needsPageCheck).toBe(false)
  })

  it('doslovni navodnicki citat je supports i uz fizicku stranicu trazi provjeru', () => {
    const r = verifyQuoteAgainstEvidence('Autor kaze: "temelji se na europskom stupu socijalnih prava".', 'src_a', passages)
    expect(r.verdict).toBe('supports')
    expect(r.passage?.id).toBe('e2')
    expect(r.needsPageCheck).toBe(true)
  })

  it('not_found za nepovezanu tvrdnju i za odlomke tudeg izvora', () => {
    expect(verifyQuoteAgainstEvidence('Kuhanje tjestenine zahtijeva vrelu vodu.', 'src_a', passages)).toMatchObject({ verdict: 'not_found', passage: null, locator: null })
    expect(verifyQuoteAgainstEvidence('Stopa nezaposlenosti mladih iznosila je 99 posto.', 'src_a', passages).passage?.sourceId).not.toBe('src_other')
    expect(verifyQuoteAgainstEvidence('bilo sto sto god', 'src_missing', passages).verdict).toBe('not_found')
  })

  it('weak za djelomicno preklapanje', () => {
    const r = verifyQuoteAgainstEvidence('Nezaposlenost mladih u Hrvatskoj bila je visoka zbog slabog trzista rada.', 'src_a', passages)
    expect(r.verdict).toBe('weak')
    expect(r.locator).not.toBeNull()
  })
})

describe('verifyNumberInSource', () => {
  it('nalazi brojke uz razlicite zapise decimala i lokator', () => {
    const r = verifyNumberInSource('Nezaposlenost je bila 23.6 posto (Autor, 2019, str. 12).', passages, { sourceId: 'src_a' })
    expect(r.verdict).toBe('all_found')
    expect(r.numbers).toEqual([{ value: '23.6', found: true, locators: ['src:src_a str. 12'] }])
  })

  it('prijavljuje brojku koje nema u izvoru', () => {
    const r = verifyNumberInSource('Stopa je bila 23,6 posto, a u Njemackoj 7,1 posto.', passages, { sourceId: 'src_a' })
    expect(r.verdict).toBe('some_missing')
    expect(r.numbers.find((n) => n.value === '7.1')?.found).toBe(false)
    expect(verifyNumberInSource('Bilo je 99 posto.', passages, { sourceId: 'src_a' }).verdict).toBe('none_found')
  })

  it('bez brojki vraca no_numbers; godina u citatu i stranica se ne broje', () => {
    expect(verifyNumberInSource('Nema brojki ovdje (Autor, 2019, str. 12).', passages).verdict).toBe('no_numbers')
  })
})

describe('stripCitations', () => {
  it('uklanja citatne oblike, a cinjenicne zagrade s godinom ostavlja', () => {
    expect(stripCitations('Tvrdnja (Ivic, 2020: 12) ide.')).not.toMatch(/2020/)
    expect(stripCitations('Tvrdnja (Ivic i Maric 2020) ide.')).not.toMatch(/2020/)
    expect(stripCitations('Tvrdnja (Ivic, 2020; Maric, 2019, str. 4) ide.')).not.toMatch(/20/)
    expect(stripCitations('Uzorak (n = 2020) je velik.')).toContain('2020')
    expect(stripCitations('Do ranih godina (oko 1990) bilo je.')).toContain('1990')
  })
})
