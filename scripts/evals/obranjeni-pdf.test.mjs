import { expect, it } from 'vitest'
import { repeatedShare } from '../../lib/quality/style/repeated-share'
import { compareBody, prepareOriginalPdf } from './obranjeni-pdf.mjs'

const c = { id: 'dabar-test', repository: { urn: 'urn:nbn:hr:1:22' } }
const pages = ['Trajna poveznica urn:nbn:hr:1:22', 'Autor', '1.UVOD .... 1', '1.UVOD\n' + 'nalaz '.repeat(510), 'Zaključak', 'Literatura', 'ŽIVOTOPIS STUDENTICE\nosobno', '']
it('izdvaja uvod do literature i skriva naslovnicu i završni životopis', () => {
  const result = prepareOriginalPdf(pages.join('\f'), c)
  expect(result.pdfRange).toEqual({ first: 4, last: 6, total: 7 })
  expect(result.text).toContain('Literatura')
  expect(result.text).not.toMatch(/osobno|Autor|urn:|\.\.\./)
})
it('odbija drugi URN, nedostatak tijela i nepotpun tekst', () => {
  expect(prepareOriginalPdf(pages.join('\f').replace(':22', ':221'), c).error).toMatch(/URN/)
  expect(prepareOriginalPdf(pages.slice(0,3).join('\f'), c).error).toMatch(/uvoda/)
  expect(prepareOriginalPdf(pages.join('\f').replaceAll('nalaz', ''), c).error).toMatch(/Premalo/)
})

it('izdvaja tijelo na obje strane i ne broji zajedničku bibliografiju', () => {
  const lib = { repeatedShare, words: s => s.trim().split(/\s+/), compareToOriginal: (a, b) => ({ coverage: a === b.trim() ? 1 : 0, longestRun: 2 }) }
  const draft = { sections: [{ title: 'Sažetak', text: 'kratko' }, { title: 'Uvod', text: 'moj tekst' }, { title: 'Literatura', text: 'isti izvor' }] }
  const pdf = { pdfRange: {}, sections: [{ text: 'moj tekst\n5. Literatura:\nisti izvor' }] }
  expect(compareBody(lib, draft, pdf)).toEqual({ draftWords: 2, originalWords: 2, coverage: 1, longestRun: 2, draftRepeated: 0, originalRepeated: 0 })
  expect(compareBody(lib, draft, { ...pdf, sections: [{ text: 'nepotpun tekst' }] })).toBeUndefined()
})

it('uklanja par FSB zaglavlja i podnožja bez uklanjanja sadržaja', () => {
  const page = 'Ime Prezime    Diplomski rad\n1. UVOD\n' + 'nalaz '.repeat(510) + '\nFakultet strojarstva i brodogradnje    1'
  const { text } = prepareOriginalPdf([pages[0], page, 'Zaključak'].join('\f'), c)
  expect(text).toContain('1. UVOD')
  expect(text).not.toMatch(/Prezime|brodogradnje/)
})

it('prepoznaje uvod nakon dva numerirana sažetka na MEF-u', () => {
  const source = [pages[0], '1. SAŽETAK', '2. SUMMARY', '3. UVOD\n' + 'nalaz '.repeat(510), '13. Literatura', '14. ŽIVOTOPIS'].join('\f')
  expect(prepareOriginalPdf(source, c).pdfRange).toEqual({ first: 4, last: 5, total: 6 })
})

it('broji kasnije preslike predloška s drugim iznosom, a zanemaruje čiste nizove brojeva', () => {
  const row = 'ukupni je udio u zemlji iznosio 42 posto od svih zabilježenih prijava'.split(' ')
  expect(repeatedShare([...row, ...row.map(t => t === '42' ? '51' : t)])).toBe(0.5)
  expect(repeatedShare(Array(50).fill('1'))).toBe(0)
  expect(repeatedShare([])).toBe(0)
})

it('ne broji završne sažetke ispred literature u duljinu glavnog teksta', () => {
  const lib = { repeatedShare, words: s => s.trim().split(/\s+/), compareToOriginal: () => ({ coverage: 0, longestRun: 0 }) }
  const draft = { sections: [{ title: 'Uvod', text: 'moj tekst' }, { title: 'Literatura' }] }
  const pdf = { pdfRange: {}, sections: [{ text: 'moj tekst\n SAŽETAK \nkratko\nABSTRACT\nsummary\nLITERATURA\nizvori' }] }
  expect(compareBody(lib, draft, pdf)?.originalWords).toBe(2)
})

it('ispravlja ponovljiv kvar hrvatskog fonta samo za hrvatske radove', () => {
  const text = [pages[0], '1. Uvod\n' + 'moţe izmeĎu '.repeat(300), 'Zaključak'].join('\f')
  expect(prepareOriginalPdf(text, { ...c, language: 'hr' }).text).toContain('može između')
  expect(prepareOriginalPdf(text, { ...c, language: 'ro' }).text).toContain('moţe izmeĎu')
})

it('usporedba ritma ne izvozi rečenice ni samostalne brojeve stranica', () => {
  const lib = {
    repeatedShare, words: s => s.trim().split(/\s+/), compareToOriginal: () => ({ coverage: 0, longestRun: 0 }),
    measureAiStyle: ([text]) => ({ median: text.trim().split(/\s+/).length, sd: 1, cohesionPer1000: 2, longestSentences: [text] }),
  }
  const draft = { sections: [{ title: 'Uvod', text: 'moj tekst' }, { title: 'Literatura' }] }
  const pdf = { pdfRange: {}, sections: [{ text: 'prva riječ\n 16\nzadnja\nLiteratura\npopis' }] }
  const { rhythm } = compareBody(lib, draft, pdf)
  expect(rhythm.draft.median).toBe(2)
  expect(rhythm.original).toEqual({ median: 3, sd: 1, cohesionPer1000: 2 })
})
