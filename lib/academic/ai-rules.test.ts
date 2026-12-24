import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { AI_CAPABILITY_LABELS, resolveCapability, type ProcessFactPack } from '../academic-suite/process-facts'
import type { LegacyWorkType } from '../manuscript/types'
import { aiRuleFor, ruleDate, type AiRulePack } from './ai-rules'

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const pack = read('public/katedra-ai-rules.json') as AiRulePack
const TYPES: LegacyWorkType[] = ['s', 'z', 'd', 'p', 'r']

// Očekivanje po fakultetu i vrsti rada, iz službenog dokumenta: [zapis, generiranje poglavlja, mjesto].
const EXPECTED: Record<string, Partial<Record<LegacyWorkType, [string, string | undefined, string | undefined]>>> = {
  fpzg: { s: ['fpzg-seminar', 'not-allowed', 'čl. 8. st. 4.'], z: ['fpzg-zavrsni-diplomski', 'not-allowed', 'čl. 8. st. 4.'], d: ['fpzg-zavrsni-diplomski', 'not-allowed', 'čl. 8. st. 4.'] },
  foi: { s: ['foi-seminar', undefined, undefined], z: ['foi-zavrsni-diplomski', 'conditional', 'str. 10. i tablica 1.'], d: ['foi-zavrsni-diplomski', 'conditional', 'str. 10. i tablica 1.'] },
  erf: { s: ['erf-seminar', 'conditional', 'točka 4.'], z: ['erf-ocjenski', 'conditional', 'točka 4.'], d: ['erf-ocjenski', 'conditional', 'točka 4.'], p: ['erf-ocjenski', 'conditional', 'točka 4.'], r: ['erf-ocjenski', 'conditional', 'točka 4.'] },
  mathos: { s: ['mathos-svi', undefined, undefined], z: ['mathos-svi', undefined, undefined], d: ['mathos-svi', undefined, undefined] },
  apuri: { s: ['apuri-uniri', undefined, undefined], z: ['apuri-uniri', undefined, undefined], d: ['apuri-uniri', undefined, undefined] },
  matematika: { s: ['matematika-uniri', undefined, undefined], z: ['matematika-uniri', undefined, undefined], d: ['matematika-uniri', undefined, undefined] },
  algebra: { s: ['algebra-seminar', undefined, undefined], z: ['algebra-zavrsni-diplomski', 'not-allowed', 'Pravilnik, poglavlje 6., str. 6.'], d: ['algebra-zavrsni-diplomski', 'not-allowed', 'Pravilnik, poglavlje 6., str. 6.'] },
  fesb: { s: ['fesb-seminar', 'not-allowed', 'točka 4.'], z: ['fesb-zavrsni-diplomski', 'not-allowed', 'točka 4.'], d: ['fesb-zavrsni-diplomski', 'not-allowed', 'točka 4.'] },
}

describe('AI pravila fakulteta', () => {
  for (const [unit, byType] of Object.entries(EXPECTED)) for (const type of TYPES) it(`${unit}, vrsta ${type}`, () => {
    const result = aiRuleFor(pack, unit, type)
    const expected = byType[type]
    if (!expected) { expect(result).toEqual({ state: 'other-work' }); return }
    if (result.state !== 'known') throw new Error('pravilo nedostaje')
    const line = result.rule.actions.generate_large_sections
    expect([result.rule.id, line?.answer, line?.where]).toEqual(expected)
  })

  it('bez izvora nema pravila', () => {
    expect(aiRuleFor(pack, 'pmf', 'd')).toEqual({ state: 'unknown' })
    expect(aiRuleFor(pack, undefined, 'd')).toEqual({ state: 'unknown' })
  })

  it('svaki zapis ima službeni izvor, mjesto i datume, a vrste rada se ne preklapaju', () => {
    const units = new Set((read('public/katedra-pack.json').units as Array<{ id: string }>).map((unit) => unit.id))
    const seen = new Set<string>()
    for (const rule of pack.entries) {
      expect(units.has(rule.unitId), rule.id).toBe(true)
      for (const source of [rule.source, ...(rule.alsoSource ? [rule.alsoSource] : [])]) expect(source.url).toMatch(/^https:\/\/(?:[\w.-]+\.)?(unizg|foi|unist|unipu|uniri|unios|algebra)\.hr\/|^https:\/\/dokumenti\.foi\.hr\//)
      for (const source of [rule.source, ...(rule.alsoSource ? [rule.alsoSource] : [])]) expect(source.adoptedOn).toMatch(/^\d{4}(-\d\d-\d\d)?$/)
      expect(rule.checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/)
      for (const line of [rule.statement, rule.permission, ...Object.values(rule.actions)]) { expect(line.where, rule.id).not.toBe(''); expect(line.text, rule.id).not.toBe('') }
      for (const action of Object.keys(rule.actions)) expect(AI_CAPABILITY_LABELS).toHaveProperty(action)
      for (const type of rule.workTypes) { const key = `${rule.unitId}|${type}`; expect(seen.has(key), key).toBe(false); seen.add(key) }
    }
  })

  it('pravilo samo obavještava: provjera dopuštenja ga ne čita i pisanje ostaje otvoreno', () => {
    const facts = read('public/katedra-process-facts.json') as ProcessFactPack
    for (const unit of Object.keys(EXPECTED)) expect(resolveCapability(facts, unit, 'generate_large_sections').effective).not.toBe('blocked')
    const users = execFileSync('git', ['grep', '-lE', 'academic/ai-rules|katedra-ai-rules|from .\\./ai-rules', '--', 'app', 'lib'], { encoding: 'utf8' }).trim().split('\n').filter((file) => !/\.test\.tsx?$/.test(file))
    expect(users.filter((file) => file.startsWith('app/api/') || /policy|process-facts|server/.test(file))).toEqual([])
  })

  it('datum bez dana ostaje godina', () => { expect([ruleDate('2026-05-21'), ruleDate('2026')]).toEqual(['21. 5. 2026.', '2026.']) })
})
