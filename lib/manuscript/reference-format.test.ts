// Zapis literature po citatnom stilu: redoslijed elemenata, inicijali, kurziv, DOI poveznica i datum pristupa.
import { describe, expect, it } from 'vitest'

import { lintCroatian } from '../language/croatian'
import { createManuscript, documentText } from './model'
import { citedReferenceList, referenceEntryText, withCitedReferences } from './reference-list'
import { croatianAccessDate, referenceSegments, referenceStyleFamily, referenceText } from './reference-format'
import type { ManuscriptSourceV1 } from './types'

const article: ManuscriptSourceV1 = {
  id: 'a', title: 'Social Network Sites: Definition, History, and Scholarship', authors: 'Boyd, Danah; Ellison, Nicole B.', year: '2007',
  venue: 'Journal of Computer-Mediated Communication', type: 'article', urlOrDoi: 'doi:10.1111/j.1083-6101.2007.00393.x', verified: true,
}
const web: ManuscriptSourceV1 = {
  id: 'w', title: 'Kampanja na mrežama', authors: 'Horvat, Ivan', year: '2021', type: 'web', urlOrDoi: 'https://example.hr/kampanja',
  retrievedAt: '2026-12-11T10:00:00.000Z', verified: false,
}
const book: ManuscriptSourceV1 = { id: 'b', title: 'Politička komunikacija', authors: 'Marić, Ana', year: '2019', venue: 'Naklada', type: 'book', verified: true }

describe('zapis po stilu', () => {
  it('stil se prepoznaje po ključu profila', () => {
    expect(['harvard', 'apa7', 'chicago-author', 'ieee', 'vancouver', 'fpzg', null].map(referenceStyleFamily)).toEqual(['harvard', 'apa', 'chicago', 'ieee', 'vancouver', 'fpzg', 'fpzg'])
  })

  it('fpzg: puna imena, godina u zagradi, časopis kurzivom, DOI kao poveznica', () => {
    const segments = referenceSegments(article, { style: 'fpzg' })
    // Pravila navođenja FPZG-a, "knjige s 2 autora/ica": "Anić, Vladimir i Silić, Josip (2001)" (izvor u reference-format.ts, isFpzgStyle).
    expect(referenceText(article, { style: 'fpzg' })).toBe('Boyd, Danah i Ellison, Nicole B. (2007) Social Network Sites: Definition, History, and Scholarship. Journal of Computer-Mediated Communication. https://doi.org/10.1111/j.1083-6101.2007.00393.x')
    expect(segments.filter((s) => s.italic).map((s) => s.text)).toEqual(['Journal of Computer-Mediated Communication'])
  })

  it('harvard i apa: inicijali', () => {
    expect(referenceText(article, { style: 'harvard' })).toContain('Boyd, D. i Ellison, N. B. (2007)')
    expect(referenceText(article, { style: 'apa7' })).toContain('Boyd, D., & Ellison, N. B. (2007). ')
  })

  it('vancouver i ieee: brojčani oblik', () => {
    expect(referenceText(article, { style: 'vancouver' })).toMatch(/^Boyd D, Ellison NB\. Social/)
    expect(referenceText(article, { style: 'ieee' })).toMatch(/^D\. Boyd i N\. B\. Ellison, „Social/)
  })

  it('knjiga: kurziv je naslov, ne nakladnik', () => {
    expect(referenceSegments(book).filter((s) => s.italic).map((s) => s.text)).toEqual(['Politička komunikacija.'])
  })

  it('mrežni izvor ima datum pristupa (retrievedAt), DOI ga nema', () => {
    expect(referenceText(web)).toContain('https://example.hr/kampanja (pristupljeno 11. 12. 2026.)')
    expect(referenceText(web, { style: 'vancouver' })).toContain('[citirano 11. 12. 2026.]')
    expect(referenceText(article)).not.toContain('pristupljeno')
  })

  it('negativne kontrole: bez datuma izvora ili s isključenim datumom nema izmišljenog datuma', () => {
    expect(referenceText({ ...web, retrievedAt: undefined })).not.toContain('pristupljeno')
    expect(referenceText(web, { accessDate: false })).not.toContain('pristupljeno')
    expect(croatianAccessDate('nije datum')).toBe('')
  })

  it('datum pristupa ima razmak iza svake točke (pravopis), bez vodeće nule, i ne pada na lintCroatian datum-razmaci', () => {
    expect(croatianAccessDate('2026-12-20T13:42:30.481Z')).toBe('20. 12. 2026.')
    expect(croatianAccessDate('2026-01-05T00:00:00.000Z')).toBe('5. 1. 2026.')
    // negativna kontrola: sirovi zapis bez razmaka linter i dalje javlja
    expect(lintCroatian('Zapis (pristupljeno 20.12.2026.)').some((hit) => hit.ruleId === 'datum-razmaci')).toBe(true)
    expect(lintCroatian(`Zapis ${referenceText(web)}`).some((hit) => hit.ruleId === 'datum-razmaci')).toBe(false)
  })

  it('razmak ispred dvotočke u naslovu izvora (francuska tipografija) ne ulazi u popis literature', () => {
    const french: ManuscriptSourceV1 = { id: 'f', title: "Les anglicismes dans la presse : analyse d'un corpus", authors: 'Dersi, Yasmina', year: '2020', venue: 'Archive : UNIGE', type: 'article', verified: true }
    expect(referenceText(french)).toContain("presse: analyse d'un corpus")
    expect(referenceText(french)).toContain('Archive: UNIGE')
    expect(lintCroatian(referenceText(french)).some((hit) => hit.ruleId === 'razmak-ispred-interpunkcije')).toBe(false)
    // negativna kontrola: linter razmak ispred dvotočke i dalje javlja
    expect(lintCroatian("Naslov : podnaslov").some((hit) => hit.ruleId === 'razmak-ispred-interpunkcije')).toBe(true)
  })

  it('pravni izvor ostaje po pravilu pravnih izvora', () => {
    const ueu: ManuscriptSourceV1 = { id: 'u', title: 'Ugovor o Europskoj uniji (pročišćena verzija)', year: '2016', type: 'legal', venue: 'Službeni list Europske unije C 202', verified: true }
    expect(referenceText(ueu)).toBe(referenceEntryText(ueu))
    expect(referenceText(ueu)).toContain('Službeni list')
  })
})

describe('popis u izvozu', () => {
  it('literatura se puni zapisima po stilu rukopisa, s kurzivom', () => {
    const base = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z' })
    const manuscript = {
      ...base, meta: { ...base.meta, citationStyle: 'APA 7' }, sources: [article],
      sections: base.sections.map((s) => (s.kind === 'references' ? s : { ...s, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tvrdnja (Boyd i Ellison, 2007).' }] }] } })),
    }
    const out = withCitedReferences(manuscript)
    const refs = out.sections.find((s) => s.kind === 'references')!
    expect(documentText(refs.content)).toContain('Boyd, D., & Ellison, N. B. (2007).')
    expect(JSON.stringify(refs.content)).toContain('"italic"')
    expect(citedReferenceList('Tvrdnja (Boyd i Ellison, 2007).', [article]).entries).toHaveLength(1)
  })
})

describe('datum pristupa iz pravila profila kroz izvoz (test engina 2026-12-20)', () => {
  it('knjiga bez poveznice nema datum pristupa ni kad ima retrievedAt', () => {
    const book = { id: 'k', title: 'Politička komunikacija', authors: 'Horvat, Ivan', year: '2019', type: 'book', verified: true, retrievedAt: '2026-12-11T10:00:00.000Z' } as never
    expect(referenceText(book)).not.toContain('pristupljeno')
  })
})
