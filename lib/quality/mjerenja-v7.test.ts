// Sedmi val, mjerenja (test engina out9): opseg proze, citirani izvori, jedan broj pokrivenosti, čitanje citata,
// decimalna točka, navedeni oblici pojma i popis "RUČNO PROVJERI" bez oznaka. Svaki popravak ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'
import { splitAnswerNotes } from '../academic/answer-notes'
import { measureCoverage } from '../agents/autopilot-checks'
import { lintCroatian } from '../language/croatian'
import type { AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { parseArgumentPaper } from './argument/check-argument'
import { parseAuthorYear } from './argument/citations'
import { termVariants } from './field/check'
import type { ObranjeniCase } from './obranjeni/case'
import { runHardChecks, type ObranjeniManuscript } from './obranjeni/checks'
import { proseOnly } from './rubric'

const words = (n: number) => Array.from({ length: n }, () => 'riječ').join(' ')
const CASE = { wordCount: { min: 100, max: 200 } } as unknown as ObranjeniCase
const EXCL = { titles: [], authors: [], identifiers: [] } as never
const run = (m: ObranjeniManuscript, min = 0, extras = {}) => runHardChecks(m, CASE, { sections: [], minSources: { total: min } }, EXCL, extras)
const check = (r: ReturnType<typeof run>, name: string) => r.checks.find((c) => c.name === name)

describe('opseg: samo proza tijela', () => {
  const table = `Tablica 1. Pregled\n\n| a | b |\n|---|---|\n| ${words(40)} | x |\n\nIzvor: izradio autor.`
  const padding = [
    { title: 'Sažetak', text: words(60) }, { title: 'Summary', text: words(60) }, { title: 'Literatura', text: words(60) },
  ]

  it('sažetak, Summary, literatura, tablica i fusnota ne popunjavaju opseg', () => {
    const r = run({ sections: [{ title: '1. Uvod', text: `${words(80)}^[${words(30)}]\n\n${table}` }, ...padding], sources: [] })
    expect(r.counts.words).toBe(80)
    expect(check(r, 'opseg unutar raspona slucaja')?.ok).toBe(false)
  })

  it('negativna kontrola: dovoljno proze tijela prolazi, a rečenica koja spominje tablicu ostaje', () => {
    const r = run({ sections: [{ title: '1. Uvod', text: words(120) }, ...padding], sources: [] })
    expect(check(r, 'opseg unutar raspona slucaja')?.ok).toBe(true)
    expect(proseOnly('Tablica 1 sažima tri pristupa.\n\n| a |')).toContain('sažima tri pristupa')
  })
})

describe('najmanji broj izvora broji citirane, ne popis', () => {
  const sources = [
    { id: 'a', title: 'Prvi rad', authors: 'Horvat, Ana', year: '2020' },
    { id: 'b', title: 'Drugi rad', authors: 'Kovač, Ivo', year: '2021' },
  ]
  const manuscript = (text: string): ObranjeniManuscript => ({ sections: [{ title: '1. Uvod', text }, { title: 'Literatura', text: 'Horvat, Ana (2020). Prvi rad.\nKovač, Ivo (2021). Drugi rad.' }], sources })

  it('izvor koji je samo na popisu ne broji se; navode se oba broja i necitirani', () => {
    const r = run(manuscript('Tvrdnja (Horvat, 2020).'), 2)
    expect(check(r, 'izvori: najmanji broj')?.detail).toBe('1 < 2 (izvora citirano 1 od 2 na popisu; necitirani: Drugi rad)')
    expect(r.counts).toMatchObject({ sources: 2, citedSources: 1 })
    expect(r.signals.find((s) => s.id === 'izvori-necitirani')?.message).toContain('Drugi rad')
  })

  it('negativna kontrola: citat autor-godina i fusnota oba broje', () => {
    const r = run(manuscript('Tvrdnja (Horvat, 2020). Druga.^[Kovač, Drugi rad, 2021.]'), 2)
    expect(check(r, 'izvori: najmanji broj')?.ok).toBe(true)
    expect(r.signals.some((s) => s.id === 'izvori-necitirani')).toBe(false)
  })
})

describe('pokrivenost: tablica i signal nose isti broj', () => {
  const abstract = words(33)
  const sources = [
    { id: 's1', title: 'Sažetak rada', authors: 'Horvat, Ana', year: '2020', verified: true, abstract },
    { id: 's2', title: 'Puni rad', authors: 'Kovač, Ivo', year: '2021', verified: true, abstract },
  ]
  const passages = [{ sourceId: 's2', pageLabel: '1', pageKind: 'printed' as const, passage: 1, text: 'o' }]
  const plan = { chapters: [{ sectionId: 'r', title: 'Rezultati', role: 'rezultati', pages: 2, sources: [], subchapters: [{ heading: 'A', words: 800, sources: ['s1', 's2'] }] }] } as unknown as AutopilotPlan
  const section = { id: 'r', title: 'Rezultati', kind: 'chapter' as const }
  const manuscript: ObranjeniManuscript = { sections: [{ id: 'r', title: 'Rezultati', text: words(150) }], sources }
  const written = measureCoverage(plan, section, sources as ManuscriptSourceV1[], passages) as { recommendedWords: number }

  it('tvrde provjere čitaju izvore i riječi potpoglavlja kao pisanje', () => {
    const r = run(manuscript, 0, { plan, chapterPassages: { Rezultati: passages } })
    expect(written.recommendedWords).toBe(433)
    expect(r.coverage.map((c) => c.recommendedWords)).toEqual([433])
  })

  it('negativna kontrola: bez tog odlomka broj je drugi, i opet isti kao pri pisanju', () => {
    const r = run(manuscript, 0, { plan, chapterPassages: { Rezultati: [] } })
    const without = measureCoverage(plan, section, sources as ManuscriptSourceV1[], []) as { recommendedWords: number }
    expect(r.coverage[0].recommendedWords).toBe(without.recommendedWords)
    expect(without.recommendedWords).not.toBe(433)
  })
})

describe('čitanje citata', () => {
  it('oznaka stranice iza godine i zapis bez zareza jesu citati', () => {
    expect(parseAuthorYear('Tvrdnja (Kostiuk, 2018, [PROVJERI STR.]).').map((r) => r.key)).toEqual(['kostiuk:2018'])
    expect(parseAuthorYear('Tvrdnja (Plantić Tadić, Ivanković i Džajić 2024, str. [PROVJERI STR.]).').map((r) => r.year)).toEqual(['2024'])
  })

  it('negativna kontrola: godina iza obične riječi ili bez autora nije citat', () => {
    expect(parseAuthorYear('Izbori (u listopadu 2020) i pregled (Stanje na dan 2021) nisu citati.')).toEqual([])
  })

  it('fusnotni citat ulazi u citatnu gustoću, objašnjenje u fusnoti ne', () => {
    const citations = (body: string) => parseArgumentPaper(`# Razrada\n\nOvo je dovoljno duga rečenica proze za mjerenje citata u odlomku.${body}`).poglavlja.at(-1)?.citati
    expect(citations('^[Leduc, Employee monitoring, 2020.]')).toBe(1)
    expect(citations('^[Detaljnije o tome u idućem poglavlju.]')).toBe(0)
  })
})

describe('lažni nalazi', () => {
  const decimal = (text: string) => lintCroatian(text).some((f) => f.ruleId === 'decimalna-tocka')

  it('točka za tisućice nije decimalna točka', () => {
    expect(decimal('Na 1.000 riječi i 12.500 znakova.')).toBe(false)
  })

  it('negativna kontrola: decimalna točka i dalje se javlja', () => {
    expect(decimal('Prosjek je 3.14 bodova.')).toBe(true)
    expect(decimal('Koeficijent je 0.125 bodova.')).toBe(true)
  })

  it('oblici navedeni u navodnicima nisu nedosljednost', () => {
    expect(termVariants('Parovi "crash test" i "crash-test" pokazuju nestabilnost.')).toEqual([])
  })

  it('negativna kontrola: isti oblici u autorovoj prozi jesu', () => {
    expect(termVariants('Proveden je crash test, a zatim drugi crash-test.')).toHaveLength(1)
  })
})

describe('popis RUČNO PROVJERI bez grafičkih oznaka', () => {
  it('redci s fiksnom oznakom i nastavak uz njih izlaze iz teksta', () => {
    const split = splitAnswerNotes('Tekst rada.\n\nRUČNO PROVJERI\n[PROVJERI STR.]: Leduc i Komanovics.\nAutorstvo izvješća i puno prezime suautorice.')
    expect(split.body).toBe('Tekst rada.')
    expect(split.notes).toEqual(['[PROVJERI STR.]: Leduc i Komanovics.', 'Autorstvo izvješća i puno prezime suautorice.'])
  })

  it('negativna kontrola: odlomak proze iza praznog retka ili bez oznake ne reže se', () => {
    const afterBlank = 'Tekst.\n\nRUČNO PROVJERI\n[PROVJERI STR.]: Leduc.\n\nOvo je novi odlomak rada.'
    expect(splitAnswerNotes(afterBlank).body).toBe(afterBlank)
    const prose = 'Tekst.\n\nNakon teksta zakona\nslijedi tumačenje prakse.'
    expect(splitAnswerNotes(prose).body).toBe(prose)
  })
})
