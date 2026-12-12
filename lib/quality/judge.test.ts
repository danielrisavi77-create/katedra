import { describe, expect, it } from 'vitest'

import { runJudge, validateJudgeOutput, type JudgeFn } from './judge'
import type { JudgeCriterion } from './judge-criteria'
import { RUBRIC_DIMENSIONS, type QualityManuscript, type RubricDimension } from './rubric'

const MANUSCRIPT: QualityManuscript = {
  sections: [{ title: 'Uvod', text: 'U radu se tvrdi da je povjerenje povezano\ns nacionalnim institucijama, a ne s ekonomijom.' }],
  sources: [],
}
const DIMS: RubricDimension[] = ['thesis', 'fillers']
const good = (dimension: JudgeCriterion) => ({ dimension, score: 0.8, rationale: 'Teza je izrečena.', evidence: [{ quote: 'u radu se tvrdi da je povjerenje povezano s nacionalnim institucijama' }] })

describe('validateJudgeOutput', () => {
  it('prihvaća ocjene s doslovnim citatom (razmaci i velika slova se normaliziraju)', () => {
    const result = validateJudgeOutput({ scores: DIMS.map(good) }, MANUSCRIPT, DIMS)
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.scores).toHaveLength(2)
  })
  it('prihvaća JSON tekst', () => expect(validateJudgeOutput(JSON.stringify({ scores: DIMS.map(good) }), MANUSCRIPT, DIMS).ok).toBe(true))
  it('odbija ocjenu bez citata', () => {
    const result = validateJudgeOutput({ scores: [{ ...good('thesis'), evidence: [] }, good('fillers')] }, MANUSCRIPT, DIMS)
    expect(result.ok).toBe(false)
    expect(result.errors.join(' ')).toContain('bez valjanog citata')
    expect(result.scores.map((s) => s.dimension)).toEqual(['fillers'])
  })
  it('odbija citat kojeg nema u rukopisu i prekratak citat', () => {
    const fabricated = { ...good('thesis'), evidence: [{ quote: 'ova rečenica ne postoji u rukopisu nigdje' }] }
    const short = { ...good('fillers'), evidence: [{ quote: 'u radu' }] }
    const result = validateJudgeOutput({ scores: [fabricated, short] }, MANUSCRIPT, DIMS)
    expect(result.ok).toBe(false)
    expect(result.errors.join(' ')).toContain('ne nalazi doslovno')
    expect(result.errors.join(' ')).toContain('prekratak')
  })
  it('odbija score izvan raspona, nepoznatu i dvostruku dimenziju te nedostajuću dimenziju', () => {
    const result = validateJudgeOutput({ scores: [{ ...good('thesis'), score: 1.4 }, { ...good('thesis') }, { ...good('thesis'), dimension: 'nepoznato' }] }, MANUSCRIPT, DIMS)
    expect(result.ok).toBe(false)
    const text = result.errors.join(' ')
    expect(text).toContain('0 do 1')
    expect(text).toContain('nepoznata dimenzija')
    expect(text).toContain('Nedostaje valjana ocjena za dimenziju fillers')
  })
  it('odbija neispravan oblik izlaza', () => {
    expect(validateJudgeOutput('nije json', MANUSCRIPT).ok).toBe(false)
    expect(validateJudgeOutput({ nesto: 1 }, MANUSCRIPT).ok).toBe(false)
  })
})

describe('runJudge', () => {
  it('prosljeđuje upute i dimenzije pluggable sucu', async () => {
    let seen: { dimensions: readonly string[]; instruction: string } | null = null
    const judge: JudgeFn = async (request) => {
      seen = { dimensions: request.dimensions, instruction: request.instruction }
      return { scores: request.dimensions.map((d) => good(d)) }
    }
    const result = await runJudge(judge, MANUSCRIPT, DIMS)
    expect(result.ok).toBe(true)
    expect(seen!.dimensions).toEqual(DIMS)
    expect(seen!.instruction).toContain('DOSLOVNI citat')
  })
  it('sve dimenzije rubrike su zadane po defaultu', async () => {
    let count = 0
    await runJudge(async (request) => { count = request.dimensions.length; return {} }, MANUSCRIPT)
    expect(count).toBe(RUBRIC_DIMENSIONS.length)
  })
})
