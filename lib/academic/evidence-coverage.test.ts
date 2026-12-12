// Dokazna pokrivenost poglavlja prije pisanja (RP1). Nalaz iz test-rada fpzg-populizam-2024: poglavlje 2 napisano
// je u 4.243 riječi bez ijednog odlomka punog teksta (25 [PROVJERI STR.], 16 [TREBA IZVOR]).
import { describe, expect, it } from 'vitest'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { chapterEvidence, coverageExempt, sourceEvidenceLevel } from './evidence-coverage'

const abstractOf = (words: number) => Array.from({ length: words }, (_, index) => `rijec${index}`).join(' ')
const src = (id: string, authors: string, year: string, abstract?: string, extra: Partial<ManuscriptSourceV1> = {}): ManuscriptSourceV1 => ({ id, title: `Naslov ${id}`, authors, year, abstract, origin: 'registry', verified: false, ...extra })

const MAZZOLENI = src('doi:10.1/maz', 'Mazzoleni, Gianpietro; Bracciale, Roberta', '2018', abstractOf(150))
const SENGUL = src('doi:10.1/sen', 'Sengul, Kurt', '2023', abstractOf(100))
const HERKMAN = src('doi:10.1/her', 'Herkman, Juha; Jungar, Ann-Cathrine', '2021')
const BOBBA_2018 = src('doi:10.1/b18', 'Bobba, Giuliano; Roncarolo, Franca', '2018', abstractOf(80))
const BOBBA_2019 = src('doi:10.1/b19', 'Bobba, Giuliano', '2019', abstractOf(80))
const CAGALJ = src('doi:10.1/cag', 'Čagalj, Mislav Stjepan', '2024', abstractOf(120))
const SOURCES = [MAZZOLENI, SENGUL, HERKMAN, BOBBA_2018, BOBBA_2019, CAGALJ]

const passage = (sourceId: string, n = 1): EvidenceSnapshot => ({ sourceId, pageLabel: String(10 + n), pageKind: 'printed', passage: n, text: `Odlomak ${n}.` })

describe('chapterEvidence verdicts', () => {
  it('treba_autora when every planned source is metadata only, with the sources to read', () => {
    const result = chapterEvidence({ title: 'Teorijski okvir', pages: 10, sources: ['doi:10.1/her'] }, [{ ...MAZZOLENI, abstract: undefined }, SENGUL, HERKMAN])
    expect(result.verdict).toBe('treba_autora')
    expect(result.counts).toEqual({ odlomci: 0, sazetak: 0, metapodaci: 1 })
    expect(result.toRead).toEqual([{ id: 'doi:10.1/her', key: 'I3', label: 'Herkman i Jungar (2021)', level: 'metapodaci' }])
    expect(result.recommendedWords).toBeNull()
  })

  it('smanjen_opseg when planned sources have only abstracts; the recommended length follows the material', () => {
    const result = chapterEvidence({ title: 'Teorijski okvir', pages: 10, sources: ['I1', 'I2', 'I3'] }, SOURCES)
    expect(result.verdict).toBe('smanjen_opseg')
    expect(result.counts).toEqual({ odlomci: 0, sazetak: 2, metapodaci: 1 })
    expect(result.plannedWords).toBe(3_000)
    // 3.000 riječi na tri izvora: sažeci nose najviše 150 i 100 riječi, izvor bez građe ništa.
    expect(result.recommendedWords).toBe(250)
    expect(result.toRead.map((item) => item.key)).toEqual(['I1', 'I2', 'I3'])
  })

  it('dovoljno when every planned source has full-text passages', () => {
    const result = chapterEvidence({ title: 'Teorijski okvir', pages: 4, sources: ['I1', 'I2'] }, SOURCES, [passage('doi:10.1/maz'), passage('doi:10.1/sen', 2)])
    expect(result.verdict).toBe('dovoljno')
    expect(result.toRead).toEqual([])
    expect(result.recommendedWords).toBeNull()
  })

  it('negative control: one passage lifts the verdict and the recommended length', () => {
    const plan = { title: 'Teorijski okvir', pages: 10, sources: ['I1', 'I3'] }
    expect(chapterEvidence({ ...plan, sources: ['I3'] }, SOURCES).verdict).toBe('treba_autora')
    expect(chapterEvidence({ ...plan, sources: ['I3'] }, SOURCES, [passage('doi:10.1/her')]).verdict).toBe('dovoljno')
    const without = chapterEvidence(plan, SOURCES)
    const withPassage = chapterEvidence(plan, SOURCES, [passage('doi:10.1/maz')])
    expect(without.verdict).toBe('smanjen_opseg')
    expect(withPassage.verdict).toBe('smanjen_opseg')
    expect(withPassage.recommendedWords).toBeGreaterThan(without.recommendedWords ?? 0)
    expect(withPassage.recommendedWords).toBe(1_500)
  })

  it('a chapter whose plan names no source needs the author (plan_gate)', () => {
    const result = chapterEvidence({ title: 'Uvod', pages: 2, content: 'Kontekst, pitanje i struktura rada.' }, SOURCES)
    expect(result).toMatchObject({ verdict: 'treba_autora', plannedFrom: 'nema', planned: [] })
    expect(result.reasons).toContain('plan ne navodi izvore za ovo poglavlje')
  })
})

describe('planned sources', () => {
  it('reads first-author family names from the plan text, without diacritics, and a year picks between namesakes', () => {
    const result = chapterEvidence({
      title: 'Teorijski okvir', pages: 14,
      content: 'Društveno posredovani populizam (Mazzoleni i Bracciale, Sengul, Herkman i Jungar), hrvatski kontekst (Cagalj i Stjepan) i Bobba (2019).',
    }, SOURCES)
    expect(result.plannedFrom).toBe('opis')
    expect(result.planned.map((item) => item.key)).toEqual(['I1', 'I2', 'I3', 'I5', 'I6'])
  })

  it('a namesake without a year in the plan keeps both; a family inside another word does not match', () => {
    const both = chapterEvidence({ title: 'T', content: 'Bobba o stilu.' }, SOURCES)
    expect(both.planned.map((item) => item.key)).toEqual(['I4', 'I5'])
    expect(chapterEvidence({ title: 'T', content: 'Bobbany i Sengulova teza.' }, SOURCES).planned).toEqual([])
  })

  it('a planned id that is not on the list, and a class X source, carry no claim', () => {
    const wiki = src('web:1', 'Wikipedia', '2024', abstractOf(50), { urlOrDoi: 'https://hr.wikipedia.org/wiki/Populizam' })
    const result = chapterEvidence({ title: 'T', pages: 2, sources: ['doi:10.9/nema', 'web:1'] }, [wiki])
    expect(result.verdict).toBe('treba_autora')
    expect(result.planned.map((item) => [item.id, item.blocked, item.qualityClass])).toEqual([['doi:10.9/nema', true, null], ['web:1', true, 'X']])
    expect(result.reasons).toEqual(expect.arrayContaining(['planirani izvor "doi:10.9/nema" nije na popisu izvora rada', 'Wikipedia (2024) ne smije nositi tvrdnju (klasa X)']))
  })

  it('level comes from the data, not from the prompt budget', () => {
    expect(sourceEvidenceLevel({ abstract: '<p> </p>' }, 0)).toBe('metapodaci')
    expect(sourceEvidenceLevel({ abstract: 'Sažetak.' }, 0)).toBe('sazetak')
    expect(sourceEvidenceLevel({ abstract: undefined }, 2)).toBe('odlomci')
  })
})

describe('odlomci izabrani za poglavlje kad ih plan ne imenuje (plan prije koraka izvora)', () => {
  const unnamed = { title: 'Analiza', pages: 4, content: 'Nalazi o prihodu.' }

  it('izvori odlomaka postaju planirani skup, ali presuda je najviše smanjen opseg s razlogom za studenta', () => {
    const result = chapterEvidence(unnamed, SOURCES, [passage('doi:10.1/maz'), passage('doi:10.1/sen', 2), passage('doi:10.9/nije-na-popisu', 3)], { chapterPassages: true })
    expect(result).toMatchObject({ verdict: 'smanjen_opseg', plannedFrom: 'odlomci', toRead: [] })
    expect(result.planned.map((item) => item.key)).toEqual(['I1', 'I2'])
    expect(result.reasons[0]).toContain('plan ne imenuje izvore')
  })

  it('negativne kontrole: bez opcije (odlomci cijelog rada) i bez odlomaka poglavlje i dalje čeka autora', () => {
    expect(chapterEvidence(unnamed, SOURCES, [passage('doi:10.1/maz')]).verdict).toBe('treba_autora')
    expect(chapterEvidence(unnamed, SOURCES, [], { chapterPassages: true }).verdict).toBe('treba_autora')
    // Plan koji imenuje izvore ne mijenja se: opcija ne dodaje odlomke izvan plana.
    const named = chapterEvidence({ ...unnamed, sources: ['I1'] }, SOURCES, [passage('doi:10.1/maz'), passage('doi:10.1/sen', 2)], { chapterPassages: true })
    expect(named).toMatchObject({ verdict: 'dovoljno', plannedFrom: 'plan' })
    expect(named.planned.map((item) => item.key)).toEqual(['I1'])
  })
})

describe('coverageExempt: dijelovi bez vlastitih izvora (sažetak se provjerava protiv rada)', () => {
  it('sažetak, summary, literatura i prilozi su izuzeti, iz naslova ili iz uloge plana', () => {
    for (const title of ['Sažetak', 'Summary', 'Abstract', 'Literatura', 'Popis literature', 'Prilozi']) expect(coverageExempt({ title }), title).toBe(true)
    expect(coverageExempt({ title: 'Kratki pregled', role: 'sazetak' })).toBe(true)
  })

  it('negativna kontrola: uvod, razrada i zaključak nisu izuzeti; uloga plana ima prednost pred naslovom', () => {
    for (const title of ['1. Uvod', '2. Teorijski okvir', '4. Analiza', '5. Zaključak']) expect(coverageExempt({ title }), title).toBe(false)
    expect(coverageExempt({ title: 'Sažetak nalaza', role: 'analiza' })).toBe(false)
  })
})
