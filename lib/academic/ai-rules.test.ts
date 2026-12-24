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
  vub: { s: ['vub-seminar', undefined, undefined], z: ['vub-zavrsni-diplomski', undefined, undefined], d: ['vub-zavrsni-diplomski', undefined, undefined] },
  mev: { s: ['mev-svi', undefined, undefined], z: ['mev-svi', undefined, undefined], d: ['mev-svi', undefined, undefined] },
  pvzg: { s: ['pvzg-svi', undefined, undefined], z: ['pvzg-svi', undefined, undefined], d: ['pvzg-svi', undefined, undefined] },
  veleknin: { s: ['veleknin-svi', undefined, undefined], z: ['veleknin-svi', undefined, undefined], d: ['veleknin-svi', undefined, undefined] },
  vevu: { s: ['vevu-svi', undefined, undefined], z: ['vevu-svi', undefined, undefined], d: ['vevu-svi', undefined, undefined] },
  vuka: { s: ['vuka-seminar', 'conditional', 'Prilog 3., str. 12.'], z: ['vuka-zavrsni-diplomski', undefined, undefined], d: ['vuka-zavrsni-diplomski', undefined, undefined] },
  unin: { s: ['unin-seminar-diplomski', 'conditional', 'točka III., str. 2.'], d: ['unin-seminar-diplomski', 'conditional', 'točka III., str. 2.'], z: ['unin-zavrsni', 'not-allowed', 'točka III., str. 2.'] },
  vsig: { z: ['vsig-zavrsni-diplomski', undefined, undefined], d: ['vsig-zavrsni-diplomski', undefined, undefined] },
  par: { s: ['par-svi', undefined, undefined], z: ['par-svi', undefined, undefined], d: ['par-svi', undefined, undefined] },
  adu: { s: ['adu-svi', undefined, undefined], z: ['adu-svi', undefined, undefined], d: ['adu-svi', undefined, undefined] },
  agr: { s: ['agr-svi', 'not-allowed', 'točka VII., str. 2.'], z: ['agr-svi', 'not-allowed', 'točka VII., str. 2.'], d: ['agr-svi', 'not-allowed', 'točka VII., str. 2.'] },
  fer: { s: ['fer-seminar', undefined, undefined], z: ['fer-zavrsni-diplomski', undefined, undefined], d: ['fer-zavrsni-diplomski', undefined, undefined] },
  ffzg: { s: ['ffzg-svi', undefined, undefined], z: ['ffzg-svi', undefined, undefined], d: ['ffzg-svi', undefined, undefined] },
  fkit: { z: ['fkit-zavrsni-diplomski', 'conditional', 'čl. 6., str. 2.'], d: ['fkit-zavrsni-diplomski', 'conditional', 'čl. 6., str. 2.'] },
  fsb: { s: ['fsb-svi', undefined, undefined], z: ['fsb-svi', undefined, undefined], d: ['fsb-svi', undefined, undefined] },
  kif: { s: ['kif-svi', 'not-allowed', 'Smjernice za studente'], z: ['kif-svi', 'not-allowed', 'Smjernice za studente'], d: ['kif-svi', 'not-allowed', 'Smjernice za studente'] },
  pbf: { s: ['pbf-svi', 'not-allowed', 'Studentski radovi, str. 2.'], z: ['pbf-svi', 'not-allowed', 'Studentski radovi, str. 2.'], d: ['pbf-svi', 'not-allowed', 'Studentski radovi, str. 2.'] },
  ufzg: { s: ['ufzg-svi', undefined, undefined], z: ['ufzg-svi', undefined, undefined], d: ['ufzg-svi', undefined, undefined] },
  alu: { z: ['alu-zavrsni-diplomski', 'not-allowed', 'obrazac izjave'], d: ['alu-zavrsni-diplomski', 'not-allowed', 'obrazac izjave'] },
  ttf: { z: ['ttf-zavrsni-diplomski', 'not-allowed', 'obrazac izjave'], d: ['ttf-zavrsni-diplomski', 'not-allowed', 'obrazac izjave'] },
  fbf: { s: ['fbf-svi', 'not-allowed', 'Akademski integritet, str. 3.'], z: ['fbf-svi', 'not-allowed', 'Akademski integritet, str. 3.'], d: ['fbf-svi', 'not-allowed', 'Akademski integritet, str. 3.'] },
  pmf: { s: ['pmf-svi', 'not-allowed', 'Nedopuštena uporaba'], z: ['pmf-svi', 'not-allowed', 'Nedopuštena uporaba'], d: ['pmf-svi', 'not-allowed', 'Nedopuštena uporaba'] },
  vuv: { s: ['vuv-svi', undefined, undefined], z: ['vuv-svi', undefined, undefined], d: ['vuv-svi', undefined, undefined] },
  ffst: { s: ['ffst-svi', undefined, undefined], z: ['ffst-svi', undefined, undefined], d: ['ffst-svi', undefined, undefined] },
  mefst: { s: ['mefst-svi', 'not-allowed', 'čl. 9., str. 5.'], z: ['mefst-svi', 'not-allowed', 'čl. 9., str. 5.'], d: ['mefst-svi', 'not-allowed', 'čl. 9., str. 5.'] },
  efst: { s: ['efst-svi', undefined, undefined], z: ['efst-svi', undefined, undefined], d: ['efst-svi', undefined, undefined] },
  kbfst: { s: ['kbfst-svi', undefined, undefined], z: ['kbfst-svi', undefined, undefined], d: ['kbfst-svi', undefined, undefined] },
  pfst: { s: ['pfst-svi', undefined, undefined], z: ['pfst-svi', undefined, undefined], d: ['pfst-svi', undefined, undefined] },
  kifst: { s: ['kifst-svi', undefined, undefined], z: ['kifst-svi', undefined, undefined], d: ['kifst-svi', undefined, undefined] },
  oss: { s: ['oss-svi', undefined, undefined], z: ['oss-svi', undefined, undefined], d: ['oss-svi', undefined, undefined] },
  efos: { s: ['efos-svi', 'not-allowed', 'točka 6.'], z: ['efos-svi', 'not-allowed', 'točka 6.'], d: ['efos-svi', 'not-allowed', 'točka 6.'] },
  ferit: { s: ['ferit-seminar', 'not-allowed', 'točka 2.1., str. 4.'], z: ['ferit-zavrsni-diplomski', 'not-allowed', 'točka 2.4., str. 6.'], d: ['ferit-zavrsni-diplomski', 'not-allowed', 'točka 2.4., str. 6.'] },
  fdmz: { d: ['fdmz-diplomski', 'not-allowed', 'poglavlje 5., str. 16.'] },
  foozos: { s: ['foozos-svi', 'conditional', 'razina 3, str. 3.'], z: ['foozos-svi', 'conditional', 'razina 3, str. 3.'], d: ['foozos-svi', 'conditional', 'razina 3, str. 3.'] },
  grafos: { z: ['grafos-zavrsni-diplomski', undefined, undefined], d: ['grafos-zavrsni-diplomski', undefined, undefined] },
  fizos: { z: ['fizos-zavrsni-diplomski', 'not-allowed', 'Pravilnik o diplomskom radu, čl. 16. i Pravilnik o završnom radu, čl. 11.'], d: ['fizos-zavrsni-diplomski', 'not-allowed', 'Pravilnik o diplomskom radu, čl. 16. i Pravilnik o završnom radu, čl. 11.'] },
  ffos: { z: ['ffos-zavrsni-diplomski', 'not-allowed', 'Prilog 6., str. 15.'], d: ['ffos-zavrsni-diplomski', 'not-allowed', 'Prilog 6., str. 15.'] },
  ftrr: { s: ['ftrr-svi', undefined, undefined], z: ['ftrr-svi', undefined, undefined], d: ['ftrr-svi', undefined, undefined] },
  biotech: { s: ['biotech-uniri', undefined, undefined], z: ['biotech-uniri', undefined, undefined], d: ['biotech-uniri', undefined, undefined] },
  efri: { s: ['efri-uniri', undefined, undefined], z: ['efri-uniri', undefined, undefined], d: ['efri-uniri', undefined, undefined] },
  ffri: { s: ['ffri-uniri', undefined, undefined], z: ['ffri-uniri', undefined, undefined], d: ['ffri-uniri', undefined, undefined] },
  fizri: { s: ['fizri-uniri', undefined, undefined], z: ['fizri-uniri', undefined, undefined], d: ['fizri-uniri', undefined, undefined] },
  fmtu: { s: ['fmtu-uniri', undefined, undefined], z: ['fmtu-uniri', undefined, undefined], d: ['fmtu-uniri', undefined, undefined] },
  fzsri: { s: ['fzsri-uniri', undefined, undefined], z: ['fzsri-uniri', undefined, undefined], d: ['fzsri-uniri', undefined, undefined] },
  gradri: { s: ['gradri-uniri', undefined, undefined], z: ['gradri-uniri', undefined, undefined], d: ['gradri-uniri', undefined, undefined] },
  inf: { s: ['inf-uniri', undefined, undefined], z: ['inf-uniri', undefined, undefined], d: ['inf-uniri', undefined, undefined] },
  logri: { s: ['logri-uniri', undefined, undefined], z: ['logri-uniri', undefined, undefined], d: ['logri-uniri', undefined, undefined] },
  medri: { s: ['medri-uniri', undefined, undefined], z: ['medri-uniri', undefined, undefined], d: ['medri-uniri', undefined, undefined] },
  pravri: { s: ['pravri-uniri', undefined, undefined], z: ['pravri-uniri', undefined, undefined], d: ['pravri-uniri', undefined, undefined] },
  riteh: { s: ['riteh-uniri', undefined, undefined], z: ['riteh-uniri', undefined, undefined], d: ['riteh-uniri', undefined, undefined] },
  ufri: { s: ['ufri-uniri', undefined, undefined], z: ['ufri-uniri', undefined, undefined], d: ['ufri-uniri', undefined, undefined] },
  fdmri: { s: ['fdmri-uniri', undefined, undefined], z: ['fdmri-zavrsni-diplomski', undefined, undefined], d: ['fdmri-zavrsni-diplomski', undefined, undefined] },
  pfri: { s: ['pfri-uniri', undefined, undefined], z: ['pfri-zavrsni-diplomski', undefined, undefined], d: ['pfri-zavrsni-diplomski', undefined, undefined] },
  kifos: { z: ['kifos-zavrsni-diplomski', 'not-allowed', 'čl. 13. st. 1., str. 4.'], d: ['kifos-zavrsni-diplomski', 'not-allowed', 'čl. 13. st. 1., str. 4.'] },
  mefos: { s: ['mefos-svi', 'not-allowed', 'odjeljak „Akademski integritet”, str. 2.'], z: ['mefos-svi', 'not-allowed', 'odjeljak „Akademski integritet”, str. 2.'], d: ['mefos-svi', 'not-allowed', 'odjeljak „Akademski integritet”, str. 2.'] },
  pravos: { s: ['pravos-seminar', 'conditional', 'čl. 5. st. 2., str. 2. i 3. i čl. 6. st. 4.'], z: ['pravos-zavrsni-diplomski', 'not-allowed', 'Pravilnik o završnim i diplomskim radovima, čl. 12. st. 1.'], d: ['pravos-zavrsni-diplomski', 'not-allowed', 'Pravilnik o završnim i diplomskim radovima, čl. 12. st. 1.'] },
  veleri: { s: ['veleri-svi', 'not-allowed', 'str. 3., točka 5.'], z: ['veleri-svi', 'not-allowed', 'str. 3., točka 5.'], d: ['veleri-svi', 'not-allowed', 'str. 3., točka 5.'] },
  unizd: { s: ['unizd-svi', undefined, undefined], z: ['unizd-svi', undefined, undefined], d: ['unizd-svi', undefined, undefined] },
}

// Dokumenti koji vrijede samo za dio ustanove, studij ili godinu.
const ONLY_FOR: Record<string, Partial<Record<LegacyWorkType, string[]>>> = {
  hks: { s: ['hks-tehnicki-seminar'], z: ['hks-tehnicki-zavrsni-diplomski'], d: ['hks-tehnicki-zavrsni-diplomski'] },
  unidu: { d: ['unidu-mediji-diplomski'] },
  efzg: { d: ['efzg-ekonomija-diplomski'] },
  effectus: { z: ['effectus-zavrsni-diplomski-2023-24'], d: ['effectus-zavrsni-diplomski-2023-24'] },
  ffzg: { z: ['ffzg-informacijske-zavrsni-diplomski'], d: ['ffzg-informacijske-zavrsni-diplomski'] },
  pmf: { s: ['pmf-biologija'], z: ['pmf-biologija'], d: ['pmf-biologija'] },
  ffos: { s: ['ffos-informacijske'], z: ['ffos-informacijske'], d: ['ffos-informacijske'] },
}

// Domene ustanova i dviju službenih stranica koje fakulteti drže na Googleu (ADU, studij Ekonomija).
const OFFICIAL = /^https:\/\/(?:[\w-]+\.)*(unizg|foi|unist|unipu|uniri|unios|algebra|ttf|pharma|par|pvzg|vsig|vub|vuv|mev|unidu|unin|unicath|veleknin|vevu|vuka|mefst|fdmz|foozos|ftrr|kifos|veleri|unizd)\.hr\/|^https:\/\/effectus\.com\.hr\/|^https:\/\/drive\.google\.com\/file\/d\/1J0Vy3nu8Skq923g6bRfO21sESTDte2h3\/|^https:\/\/sites\.google\.com\/net\.efzg\.hr\//

describe('AI pravila fakulteta', () => {
  for (const [unit, byType] of Object.entries(EXPECTED)) for (const type of TYPES) it(`${unit}, vrsta ${type}`, () => {
    const result = aiRuleFor(pack, unit, type)
    const expected = byType[type]
    if (!expected) { expect(result.state).toBe(ONLY_FOR[unit]?.[type] ? 'partial' : 'other-work'); return }
    if (result.state !== 'known') throw new Error('pravilo nedostaje')
    expect(result.rule.onlyFor).toBeUndefined()
    const line = result.rule.actions.generate_large_sections
    expect([result.rule.id, line?.answer, line?.where]).toEqual(expected)
  })

  for (const [unit, byType] of Object.entries(ONLY_FOR)) for (const type of TYPES) it(`${unit}, vrsta ${type}: pravilo za dio ne postaje pravilo ustanove`, () => {
    const result = aiRuleFor(pack, unit, type)
    const partial = 'partial' in result ? result.partial : []
    expect(partial.map((rule) => rule.id)).toEqual(byType[type] ?? [])
    for (const rule of partial) expect(rule.onlyFor).toBeTruthy()
    if (!EXPECTED[unit]?.[type]) expect(result.state).toBe(byType[type] ? 'partial' : 'other-work')
  })

  it('bez izvora nema pravila', () => {
    expect(aiRuleFor(pack, 'muza', 'd')).toEqual({ state: 'unknown' })
    expect(aiRuleFor(pack, undefined, 'd')).toEqual({ state: 'unknown' })
  })

  it('svaki zapis ima službeni izvor, mjesto i datume, a vrste rada se ne preklapaju', () => {
    const units = new Set((read('public/katedra-pack.json').units as Array<{ id: string }>).map((unit) => unit.id))
    const seen = new Set<string>()
    for (const rule of pack.entries) {
      expect(units.has(rule.unitId), rule.id).toBe(true)
      for (const source of [rule.source, ...(rule.alsoSource ? [rule.alsoSource] : [])]) expect(source.url).toMatch(OFFICIAL)
      for (const source of [rule.source, ...(rule.alsoSource ? [rule.alsoSource] : [])]) if (source.adoptedOn !== null) expect(source.adoptedOn).toMatch(/^\d{4}(-\d\d-\d\d)?$/)
      expect(rule.checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/)
      for (const line of [rule.statement, rule.permission, ...Object.values(rule.actions)]) { expect(line.where, rule.id).not.toBe(''); expect(line.text, rule.id).not.toBe('') }
      for (const action of Object.keys(rule.actions)) expect(AI_CAPABILITY_LABELS).toHaveProperty(action)
      for (const type of rule.workTypes) { const key = `${rule.unitId}|${type}|${rule.onlyFor ?? ''}`; expect(seen.has(key), key).toBe(false); seen.add(key) }
    }
  })

  it('pravilo samo obavještava: provjera dopuštenja ga ne čita i pisanje ostaje otvoreno', () => {
    const facts = read('public/katedra-process-facts.json') as ProcessFactPack
    for (const unit of Object.keys(EXPECTED)) expect(resolveCapability(facts, unit, 'generate_large_sections').effective).not.toBe('blocked')
    const users = execFileSync('git', ['grep', '-lE', 'academic/ai-rules|katedra-ai-rules|from .\\./ai-rules', '--', 'app', 'lib'], { encoding: 'utf8' }).trim().split('\n').filter((file) => !/\.test\.tsx?$/.test(file))
    expect(users.filter((file) => file.startsWith('app/api/') || /policy|process-facts|server/.test(file))).toEqual([])
  })

  it('datum bez dana ostaje godina, a dokument bez datuma to i kaže', () => { expect([ruleDate('2026-05-21'), ruleDate('2026'), ruleDate(null)]).toEqual(['21. 5. 2026.', '2026.', 'bez datuma.']) })
})
