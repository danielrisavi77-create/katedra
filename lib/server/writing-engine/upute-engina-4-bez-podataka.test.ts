// Upute engina 4, točke 1, 4, 6 i 7: rad bez podataka, sažetak bez oznaka, plan za lingvistiku, spajanje metodologije.
import { describe, expect, it } from 'vitest'
import { levelPromptLines } from '../../academic/level-registry'
import { formatSpecForPlan, ratioLine } from './paper-spec/format'
import { resolvePaperSpec, type PaperSpecInput } from './paper-spec'
import { levelLinesForData, NO_DATA_PROTOCOL, noDataPlanLine, summaryContentLine } from './no-data'
import { disciplineRulesFor } from './discipline-rules'

const FPZG = { label: 'FPZG diplomska Politologija', status: 'verified', citation: 'fpzg', wordMin: 10000, wordMax: 15000, minReferences: 15, sections: ['uvod', 'zaključak', 'literatura', 'sažetak / abstract'] }
const base: PaperSpecInput = { profile: FPZG, discipline: 'drustvene', workType: 'd', topic: 'Društvene mreže i izborna participacija mladih', research: 'empirijski' }
const words = (spec: ReturnType<typeof resolvePaperSpec>, role: string) => spec.sections.filter((s) => s.role === role).reduce((a, s) => a + s.wordTarget, 0)

describe('1. rad bez podataka pomiče riječi prema teoriji i nacrtu istraživanja', () => {
  const withData = resolvePaperSpec({ ...base, hasData: true })
  const noData = resolvePaperSpec({ ...base, hasData: false })

  it('analiza se smanjuje, teorija raste, metodologija ostaje umjerena, ukupni cilj i minimum profila ostaju', () => {
    expect(words(noData, 'analiza')).toBeLessThan(words(withData, 'analiza'))
    expect(words(noData, 'teorija')).toBeGreaterThan(words(withData, 'teorija'))
    // Prije je metodologija primala pola oslobođenih riječi (3.550 od 12.500); metoda ne raste zato što podataka nema.
    expect(words(noData, 'metodologija')).toBe(words(withData, 'metodologija'))
    expect(words(noData, 'metodologija')).toBeLessThanOrEqual(noData.totalWords.target * 0.15 + 50)
    expect(noData.totalWords).toEqual(withData.totalWords)
    const sum = (spec: typeof noData) => spec.sections.filter((s) => !s.outsideTotal).reduce((a, s) => a + s.wordTarget, 0)
    expect(sum(noData)).toBe(sum(withData))
    expect(noData.totalWords.min).toBe(10000)
  })

  it('negativna kontrola: s podacima i bez znanja o podacima raspodjela je stara', () => {
    const unknown = resolvePaperSpec(base)
    expect(words(unknown, 'analiza')).toBe(words(withData, 'analiza'))
  })

  it('plan navodi izmjerenu raspodjelu, a omjer razine vrijedi samo uz podatke', () => {
    const text = formatSpecForPlan(noData, { hasData: false })
    expect(text).toContain('OMJER RIJEČI BEZ PODATAKA')
    expect(ratioLine(withData, { hasData: true })).toContain('razina traži 35:65')
    const lines = levelLinesForData(levelPromptLines('diplomski', { hasData: false }), false).join('\n')
    expect(lines).toContain('vrijedi uz priložene podatke')
    expect(levelLinesForData(levelPromptLines('diplomski', { hasData: true }), true).join('\n')).not.toContain('vrijedi uz priložene podatke')
  })

  it('rezultati i rasprava imaju odvojene zadatke bez preklapanja', () => {
    expect(NO_DATA_PROTOCOL.rezultati).toContain('pripada raspravi')
    expect(NO_DATA_PROTOCOL.rezultati).not.toMatch(/uvjetn/)
    expect(NO_DATA_PROTOCOL.rasprava).toContain('bez ponavljanja nacrta analize')
    expect(noDataPlanLine()).toContain('Zadaci se ne preklapaju')
  })
})

describe('4. sažetak bez oznaka', () => {
  it('bez podataka nema oznake podataka, nego rečenica o nacrtu', () => {
    const line = summaryContentLine(false)
    expect(line).toContain('ne nosi oznake')
    expect(line).toContain('je istraživanje nacrt')
    expect(line).not.toContain('[PODATAK')
  })
})

describe('6. i 7. lingvistika i metodologija', () => {
  const unizd = resolvePaperSpec({ profile: { label: 'Zadar - Francuski i frankofonski studiji, diplomski rad', status: 'partial' }, discipline: 'humanistika', workType: 'd', topic: 'Anglicizmi u francuskom tisku', research: 'empirijski', hasData: false, studyText: 'Francuski i frankofonski studiji' })
  const history = resolvePaperSpec({ profile: { label: 'FF Povijest, diplomski rad', status: 'partial' }, discipline: 'humanistika', workType: 'd', topic: 'Povijest', research: 'empirijski', hasData: false })

  it('korpus je primarna građa, a ne službeni dokumenti; omjer vrsta se razlikuje od povijesti', () => {
    expect(unizd.sourceMix.primary).toBeLessThan(history.sourceMix.primary)
    expect(unizd.sourceMixNote).toContain('korpus')
    expect(formatSpecForPlan(unizd, { hasData: false })).toContain('rječnici, priručnici, korpusi')
    expect(unizd.researchPlan.databases.some((d) => /korpus/.test(d.name))).toBe(true)
    expect(history.sourceMixNote).toBeUndefined()
    expect(history.researchPlan.databases.some((d) => d.name === 'primarna građa')).toBe(true)
  })

  it('pisani korpus ne dobiva izgovor: plan i pravila struke', () => {
    expect(formatSpecForPlan(unizd, { hasData: false })).toContain('ne bilježi izgovor')
    expect(formatSpecForPlan(history, { hasData: false })).not.toContain('ne bilježi izgovor')
    expect(disciplineRulesFor('humanistika', { languageStudy: true }).join(' ')).toContain('ne bilježi izgovor')
  })

  it('"spajanje je navedeno ispod" samo kad se doista spaja', () => {
    expect(formatSpecForPlan(unizd, { hasData: false })).not.toContain('spajanje je navedeno ispod')
    const small = resolvePaperSpec({ ...base, hasData: true, profile: { ...FPZG, wordMin: 3000, wordMax: 4000 } })
    expect(formatSpecForPlan(small, { hasData: true })).toContain('spajanje je navedeno ispod')
  })

  it('omjer riječi u UNIZD planu je izmjeren i poštuje razinu uz podatke', () => {
    const withData = resolvePaperSpec({ profile: { label: 'Zadar Francuski', status: 'partial' }, discipline: 'humanistika', workType: 'd', topic: 'Anglicizmi u francuskom tisku', research: 'empirijski', hasData: true, studyText: 'Francuski' })
    expect(ratioLine(withData, { hasData: true })).toMatch(/\(35 %\)/)
  })
})
