// Trajna matrica: svaka ustanova iz public/katedra-pack.json puta pet vrsta rada. Za svaku ćeliju provjerava što student dobiva (opseg,
// razina, dijelovi, broj izvora, doprinos) i da mu je jasno rečeno kad pravilo nema potvrđen izvor. Pregled ćelija je u
// docs/product/MATRICA_VRSTA_RADA.md; nakon promjene paketa osvježi ga s `npx vitest run lib/server/writing-engine/matrica-vrsta-rada.test.ts -u`.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'

import { detectDiscipline } from '../../academic/disciplines'
import { LEVEL_FOR_WORK_TYPE, levelEntry, straightQuotes, theoryShare } from '../../academic/level-registry'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { ruleCoverage, RULE_TOPIC_LABEL, type RuleCoverage, type RuleTopic } from '../../academic/rule-coverage'
import { WORK_TYPE_EXPECTATIONS } from '../../academic/work-type-expectations'
import { packProfileHintOf, unitCitation, type PackProfile } from '../../agents/pack-profile.server'
import type { LegacyWorkType } from '../../manuscript/types'
import { buildTaskMessages, resolveEngineProfile, specFromProfile } from './index'
import { levelLinesForData } from './no-data'
import type { PaperSpec } from './paper-spec'
import { DEFAULT_MIN_SOURCES, DEFAULT_WORDS } from './paper-spec/tables'
import { parseWritingTaskRequest } from './request'

type Profile = PackProfile & { workTypes?: string[] }
const PACK = JSON.parse(readFileSync('public/katedra-pack.json', 'utf8')) as { units: Array<{ id: string; name: string; inst: string }>; profiles: Profile[] }
const TYPES: ReadonlyArray<readonly [LegacyWorkType, string]> = [['s', 'seminar'], ['z', 'final'], ['d', 'graduate'], ['p', 'specialist'], ['r', 'doctoral']]
const TITLE = 'Utjecaj digitalnih alata na kvalitetu rada'

interface Cell { unit: { id: string; name: string }; type: LegacyWorkType; profiles: Profile[]; profile: Profile | null; hint: DoctrineProfileHint | null; coverage: RuleCoverage; spec: PaperSpec; plan: string }

/** Ćelija kao u aplikaciji: jedini profil se primjenjuje sam, više njih traži odabir studija, bez profila vrijede opća pravila. */
async function cells(): Promise<Cell[]> {
  const out: Cell[] = []
  for (const unit of PACK.units) {
    for (const [type, canonical] of TYPES) {
      const profiles = PACK.profiles.filter((profile) => profile.unitId === unit.id && profile.workTypes?.includes(canonical))
      for (const profile of profiles.length ? profiles : [null]) {
        const { profile: hint, overlay } = await resolveEngineProfile({ profileId: profile?.id, unitId: unit.id })
        const discipline = detectDiscipline({ profileLabel: profile?.label, unitId: unit.id, institution: unit.name })
        const spec = specFromProfile({ profile: hint, overlay, discipline, workType: type, topic: TITLE, studyText: unit.name })
        const manuscript = { title: TITLE, workType: type, sources: [], meta: { unitId: unit.id, institution: unit.name, ...(profile ? { profileId: profile.id } : {}) }, sections: [{ id: 'u', title: 'Uvod', kind: 'chapter', text: '' }] }
        const parsed = parseWritingTaskRequest({ projectId: 'p', task: { kind: 'plan' }, context: { manuscript } })
        if (!parsed.ok) throw new Error(JSON.stringify(parsed))
        out.push({
          unit, type, profiles, profile, hint, spec, plan: buildTaskMessages(parsed.value.task, { ...parsed.value, profile: hint, overlay })[0].content,
          coverage: ruleCoverage({ workType: type, profile: profile ? packProfileHintOf(profile) : null, unitName: unit.name, profilesForType: profiles.length }),
        })
      }
    }
  }
  return out
}

/** Podrijetla koja znače da fakultet pravilo nije dao. */
const GENERAL = new Set(['struka', 'zadano', 'fakultet:sloj'])

function defects(cell: Pick<Cell, 'type' | 'profile' | 'coverage' | 'spec' | 'plan'>): string[] {
  const { type, profile, coverage, spec, plan } = cell
  const out: string[] = []
  if (coverage.situation !== (profile ? 'profil' : 'bez_profila')) out.push(`stanje: ${coverage.situation}`)
  if (spec.workType !== type || spec.level !== LEVEL_FOR_WORK_TYPE[type]) out.push('razina nije razina vrste rada')
  // Što specifikacija uzima kao opće pravilo, sučelje mora nazvati općim, i obratno.
  const pairs: Array<[RuleTopic, string]> = [['opseg', spec.provenance.totalWords], ['izvori', spec.provenance.minSources], ['dijelovi', spec.provenance.requiredParts], ['citiranje', spec.provenance.citation]]
  for (const [topic, provenance] of pairs) {
    const general = GENERAL.has(provenance) || (topic === 'citiranje' && provenance === 'fakultet:profil')
    if (general !== (coverage.rules[topic] === 'opce')) out.push(`${topic}: specifikacija ${provenance}, sučelje ${coverage.rules[topic]}`)
    if (coverage.rules[topic] === 'potvrdeno' && provenance !== 'profil:verified') out.push(`${topic}: potvrđeno bez potvrđenog profila`)
  }
  const unsure = (Object.keys(RULE_TOPIC_LABEL) as RuleTopic[]).filter((topic) => coverage.rules[topic] !== 'potvrdeno')
  const text = coverage.messages.join(' ')
  for (const topic of unsure) if (!text.includes(topic === 'dijelovi' && !profile ? 'dijelove rada' : RULE_TOPIC_LABEL[topic])) out.push(`student ne vidi da pravilo nije potvrđeno: ${topic}`)
  for (const role of ['uvod', 'zakljucak', 'literatura']) if (!spec.sections.some((section) => section.role === role)) out.push(`nedostaje: ${role}`)
  if (!(spec.minSources.total > 0) || !(spec.totalWords.target > 0)) out.push('nema opsega ili broja izvora')
  // Bez podataka uputa sama izostavlja vlastite brojke (no-data.ts), pa se očekivani redak gradi istim putem.
  const [expected] = levelLinesForData([straightQuotes(`OČEKIVANI DOPRINOS: ${WORK_TYPE_EXPECTATIONS[type].contribution}`)], false)
  // Tehnički rad i bez mjerenja ima vlastiti proračun, pa mu redak doprinosa ostaje onaj iz registra.
  const [technical] = levelLinesForData([straightQuotes(`OČEKIVANI DOPRINOS: ${WORK_TYPE_EXPECTATIONS[type].contribution}`)], false, null, 'tehnicki')
  if (!plan.includes(expected) && !plan.includes(technical)) out.push('plan ne nosi doprinos vrste rada')
  return out
}

let all: Cell[] = []
beforeAll(async () => { all = await cells() }, 120_000)

describe('matrica ustanova x vrsta rada', () => {
  it('svaka ćelija daje opseg, razinu, dijelove, broj izvora i doprinos svoje vrste, i kaže što nije potvrđeno', () => {
    expect(new Set(all.map((cell) => `${cell.unit.id}|${cell.type}`)).size).toBe(PACK.units.length * TYPES.length)
    expect(all.flatMap((cell) => defects(cell).map((defect) => `${cell.unit.id}/${cell.profile?.id ?? cell.type}: ${defect}`))).toEqual([])
  })

  it('bez profila: opseg i broj izvora su upravo opće vrijednosti struke i rastu s vrstom rada', () => {
    const without = all.filter((cell) => !cell.profile && cell.unit.id !== 'fpzg')
    expect(without.length).toBeGreaterThan(300)
    for (const { spec, type } of without) {
      expect([spec.totalWords.min, spec.totalWords.max]).toEqual([...DEFAULT_WORDS[type][spec.discipline]])
      expect(spec.minSources.total).toBe(DEFAULT_MIN_SOURCES[type][spec.discipline])
    }
    for (const table of [DEFAULT_WORDS, DEFAULT_MIN_SOURCES]) {
      for (const discipline of Object.keys(DEFAULT_WORDS.s) as Array<keyof typeof DEFAULT_WORDS.s>) {
        const values = TYPES.map(([type]) => Number([table[type][discipline]].flat()[0]))
        expect(values).toEqual([...values].sort((a, b) => a - b))
        expect(new Set(values).size).toBe(TYPES.length)
      }
    }
  })

  it('doprinos: isti kao registar razina, osim specijalističkog koji nije doktorski', () => {
    for (const [type] of TYPES) {
      const expected = WORK_TYPE_EXPECTATIONS[type]
      expect(expected.theoryShare).toBe(theoryShare(LEVEL_FOR_WORK_TYPE[type]))
      if (type !== 'p') expect(expected.contribution).toBe(levelEntry(LEVEL_FOR_WORK_TYPE[type]).doprinos)
    }
    expect(WORK_TYPE_EXPECTATIONS.p.contribution).not.toBe(WORK_TYPE_EXPECTATIONS.r.contribution)
  })

  it('negativna kontrola: provjera hvata prešućeno pravilo, krivu razinu i krivi doprinos', () => {
    const cell = all.find((item) => !item.profile)!
    expect(defects(cell)).toEqual([])
    expect(defects({ ...cell, coverage: { ...cell.coverage, messages: [] } })).toHaveLength(4)
    expect(defects({ ...cell, coverage: { ...cell.coverage, rules: { ...cell.coverage.rules, opseg: 'potvrdeno' } } })).toContain('opseg: potvrđeno bez potvrđenog profila')
    expect(defects({ ...cell, plan: '' })).toContain('plan ne nosi doprinos vrste rada')
    expect(defects({ ...cell, spec: { ...cell.spec, level: 'preddiplomski-1-2', workType: 'r' } })).toContain('razina nije razina vrste rada')
  })

  it('stil ustanove: samo kad se slažu najmanje dva profila; student i profil imaju prednost', async () => {
    expect(await unitCitation('ne-postoji')).toBeNull()
    for (const unit of PACK.units) {
      const styles = PACK.profiles.filter((profile) => profile.unitId === unit.id && profile.citation).map((profile) => String(profile.citation).toLowerCase())
      const expected = styles.length >= 2 && new Set(styles).size === 1 && styles[0] !== 'custom' ? styles[0] : null
      expect((await unitCitation(unit.id))?.citation ?? null, unit.id).toBe(expected)
    }
    const { overlay } = await resolveEngineProfile({ unitId: 'fpzg' })
    expect(overlay?.id).toBe('fpzg')
    const shared = all.find((item) => !item.profile && item.unit.id !== 'fpzg' && item.spec.provenance.citation !== 'struka')!
    const inherited = await resolveEngineProfile({ unitId: shared.unit.id })
    const withStudent = specFromProfile({ ...inherited, discipline: shared.spec.discipline, workType: shared.type, topic: TITLE, citationStyle: 'vancouver' })
    expect(withStudent.citation).toMatchObject({ key: 'vancouver', confirmed: false })
    expect(shared.spec.citation).toMatchObject({ key: inherited.overlay?.citation, confirmed: false })
  })

  it('pregled ćelija u dokumentaciji odgovara paketu', async () => {
    const MARK = { potvrdeno: 'P', djelomicno: 'U', nacrt: 'N', opce: 'o' } as const
    const count = (type: LegacyWorkType, test: (items: Cell[]) => boolean) => PACK.units.filter((unit) => test(all.filter((cell) => cell.unit.id === unit.id && cell.type === type))).length
    const names = ['Seminarski', 'Završni', 'Diplomski', 'Specijalistički', 'Doktorski']
    const lines = [
      '# Ustanove i pet vrsta rada', '',
      'Datoteka nastaje iz `public/katedra-pack.json` (test `lib/server/writing-engine/matrica-vrsta-rada.test.ts`, zastavica `-u`). Ne uređuj je ručno.', '',
      'Četiri slova u ćeliji redom: opseg, dijelovi rada, broj izvora, način citiranja. P: potvrđeno, U: iz uputa, nije do kraja potvrđeno, N: nepotpisani nacrt, o: opće pravilo vrste rada i struke. Kad ustanova ima više studija, ćelija navodi njihov broj i najbolji status svakog pravila. Prazno polje znači da ustanova za tu vrstu nema profil: vrijede opća pravila i student to vidi pri odabiru.', '',
      `| | ${names.join(' | ')} |`, '|---|---|---|---|---|---|',
      `| Ustanove s profilom | ${TYPES.map(([type]) => count(type, (items) => items.some((cell) => cell.profile))).join(' | ')} |`,
      `| Ustanove bez profila | ${TYPES.map(([type]) => count(type, (items) => items.every((cell) => !cell.profile))).join(' | ')} |`,
      `| Od toga s jednim stilom ustanove | ${TYPES.map(([type]) => count(type, (items) => items.every((cell) => !cell.profile && cell.spec.provenance.citation !== 'struka'))).join(' | ')} |`,
      `| Profila | ${TYPES.map(([type]) => all.filter((cell) => cell.type === type && cell.profile).length).join(' | ')} |`,
      ...(Object.keys(RULE_TOPIC_LABEL) as RuleTopic[]).map((topic) => `| Profila s pravilom: ${RULE_TOPIC_LABEL[topic]} | ${TYPES.map(([type]) => all.filter((cell) => cell.type === type && cell.profile && cell.coverage.rules[topic] !== 'opce').length).join(' | ')} |`), '',
      `| Ustanova | ${names.join(' | ')} |`, '|---|---|---|---|---|---|',
      ...PACK.units.map((unit) => `| ${unit.name.replace(/\|/g, '/').replace(/[–—]/g, '-')} (${unit.id}) | ${TYPES.map(([type]) => {
        const items = all.filter((cell) => cell.unit.id === unit.id && cell.type === type && cell.profile)
        if (!items.length) return ''
        const best = (Object.keys(RULE_TOPIC_LABEL) as RuleTopic[]).map((topic) => MARK[(['potvrdeno', 'djelomicno', 'nacrt', 'opce'] as const).find((status) => items.some((cell) => cell.coverage.rules[topic] === status))!]).join('')
        return items.length > 1 ? `${best} (${items.length})` : best
      }).join(' | ')} |`), '',
    ]
    await expect(lines.join('\n')).toMatchFileSnapshot('../../../docs/product/MATRICA_VRSTA_RADA.md')
  })
})
