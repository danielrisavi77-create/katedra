import { describe, expect, it } from 'vitest'

import { buildJudgeInstruction, validateJudgeOutput } from './judge'
import { CONTENT_CRITERIA, CRITERION_DEFINITIONS, criteriaDefinitionLines, JUDGE_CRITERIA, judgeCorpus } from './judge-criteria'
import { buildPairwiseInstruction, validatePairwiseOutput } from './obranjeni/pairwise'
import { buildPairwisePrompt } from './obranjeni/datoteke'
import { RUBRIC_DIMENSIONS, type QualityManuscript } from './rubric'

const A: QualityManuscript = { sections: [{ title: '2. Teorijski okvir', text: 'Populizam se u literaturi određuje kao tanka ideologija koja suprotstavlja narod i elitu.' }], sources: [] }
const B: QualityManuscript = { sections: [{ title: 'Pristupi populizmu', text: 'Pet osnovnih pristupa populizmu razlikuje se po tome što smatraju jezgrom pojma.' }], sources: [] }

describe('definicije kriterija suca (prvi živi test: sudac je pogađao značenje imena)', () => {
  it('svaki kriterij ima naziv, što se gleda, što je bolje i izvor iz paketa', () => {
    expect(Object.keys(CRITERION_DEFINITIONS).sort()).toEqual([...JUDGE_CRITERIA].sort())
    for (const criterion of JUDGE_CRITERIA) {
      const d = CRITERION_DEFINITIONS[criterion]
      for (const field of [d.naziv, d.gleda, d.bolje, d.izvor]) expect(field.trim().length, criterion).toBeGreaterThan(3)
      // Granica Lekte i odluke vlasnika: ravni navodnici, bez em i en crtica.
      expect(`${d.gleda} ${d.bolje}`, criterion).not.toMatch(/[„“”‚‘’\u2013\u2014]/)
    }
  })

  it('pokriva sve brojive dimenzije rubrike i sadržajne kriterije paketa (doprinos, izvori, metodologija)', () => {
    for (const dimension of RUBRIC_DIMENSIONS) expect(JUDGE_CRITERIA).toContain(dimension)
    expect(CONTENT_CRITERIA).toEqual(['argument', 'sourceUse', 'methodologyFit'])
    expect(CRITERION_DEFINITIONS.conclusionAnswers.gleda).toContain('istraživačko pitanje')
  })

  it('sourceUse se ocjenjuje iz rukopisa: sudac ne vidi građu izvora pa potporu izvora ne procjenjuje', () => {
    expect(CRITERION_DEFINITIONS.sourceUse.gleda).toContain('Sadržaj izvora ne vidiš: ne procjenjuj podupire li izvor doista tvrdnju')
    // Negativna kontrola: definicija ne traži od suca presudu o potpori koju bez građe ne može dati.
    expect(CRITERION_DEFINITIONS.sourceUse.gleda).not.toMatch(/^podupire li citirani izvor/)
  })

  it('markers su četiri oznake paketa, a pravi veznici nisu popunjalice', () => {
    for (const marker of ['[TREBA IZVOR]', '[PROVJERI STR.]', '[PROVJERI ČL.]', '[PROVJERI NN BR.]']) expect(CRITERION_DEFINITIONS.markers.gleda).toContain(marker)
    expect(CRITERION_DEFINITIONS.fillers.gleda).toContain('"Nadalje"')
    expect(CRITERION_DEFINITIONS.fillers.gleda).toMatch(/Pravi logički veznici \([^)]*pritom[^)]*\) nisu popunjalice/)
  })

  it('parna i pojedinačna uputa nose definiciju svakog traženog kriterija, i samo njega', () => {
    const subset = ['markers', 'methodologyFit'] as const
    for (const instruction of [buildPairwiseInstruction(subset), buildJudgeInstruction(subset)]) {
      for (const line of criteriaDefinitionLines(subset)) expect(instruction).toContain(line)
      expect(instruction).toContain('ne pogađaj značenje imena')
      // Negativna kontrola: definicija netraženog kriterija ne ulazi u uputu.
      expect(instruction).not.toContain(CRITERION_DEFINITIONS.thesis.gleda)
    }
    const full = buildPairwiseInstruction(JUDGE_CRITERIA)
    for (const criterion of JUDGE_CRITERIA) expect(full).toContain(`- ${criterion} (${CRITERION_DEFINITIONS[criterion].naziv}): gleda se `)
  })
})

describe('doslovni citat suca smije biti naslov dijela koji sudac vidi', () => {
  it('sud-1 iz prvog živog testa: citat "## 2. Teorijski okvir" je u rukopisu kakav sudac čita', () => {
    const prompt = buildPairwisePrompt({ instruction: 'x', a: A, b: B })[0].content
    expect(prompt).toContain('## 2. Teorijski okvir')
    expect(judgeCorpus(A)).toContain('## 2. teorijski okvir')
    const verdict = { verdicts: [{ criterion: 'sectionWords', winner: 'tie', rationale: 'Nema jasne razlike.', evidence: [{ side: 'A', quote: '## 2. Teorijski okvir' }, { side: 'B', quote: 'Pet osnovnih pristupa populizmu' }] }] }
    const ok = validatePairwiseOutput(verdict, A, B, ['sectionWords'])
    expect(ok.errors).toEqual([])
    expect(ok.ok).toBe(true)
  })

  it('negativna kontrola: naslov kojeg nema u rukopisu i dalje se odbija (i u pojedinačnom sucu)', () => {
    const bad = { verdicts: [{ criterion: 'sectionWords', winner: 'A', rationale: 'A je bolji.', evidence: [{ side: 'A', quote: '## 3. Metodologija rada' }] }] }
    const result = validatePairwiseOutput(bad, A, B, ['sectionWords'])
    expect(result.ok).toBe(false)
    expect(result.errors.join(' ')).toContain('ne nalazi doslovno u rukopisu A')
    const single = validateJudgeOutput({ scores: [{ dimension: 'sectionWords', score: 0.5, rationale: 'r', evidence: [{ quote: '## 3. Metodologija rada' }] }] }, A, ['sectionWords'])
    expect(single.ok).toBe(false)
    expect(validateJudgeOutput({ scores: [{ dimension: 'sectionWords', score: 0.5, rationale: 'r', evidence: [{ quote: '## 2. Teorijski okvir' }] }] }, A, ['sectionWords']).ok).toBe(true)
  })

  it('sadržajni kriterij prolazi validaciju, nepoznato ime ne', () => {
    const quote = 'tanka ideologija koja suprotstavlja narod'
    expect(validateJudgeOutput({ scores: [{ dimension: 'argument', score: 0.4, rationale: 'r', evidence: [{ quote }] }] }, A, ['argument']).ok).toBe(true)
    expect(validateJudgeOutput({ scores: [{ dimension: 'originalnost', score: 0.4, rationale: 'r', evidence: [{ quote }] }] }, A, ['argument']).errors.join(' ')).toContain('nepoznata dimenzija')
  })
})
