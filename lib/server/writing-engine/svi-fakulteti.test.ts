// Deterministički prolaz (bez modela) preko svakog profila i svake vrste rada iz public/katedra-pack.json:
// specifikacija, uputa plana i uputa svakog dijela. Hvata klase kvarova koje test na četiri profila nije vidio.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'

import { detectDiscipline, type DisciplineId } from '../../academic/disciplines'
import { packProfileHintOf, type PackProfile } from '../../agents/pack-profile.server'
import type { WritingTask } from '../../manuscript/ai-task-contract'
import type { LegacyWorkType } from '../../manuscript/types'
import { resolveCitationChoice, statedCitation } from './citation-choice'
import { buildTaskMessages, engineOverlay, specFromProfile } from './index'
import { resolvePaperSpec, type PaperSpec } from './paper-spec'
import { parseWritingTaskRequest } from './request'

type Profile = PackProfile & { workTypes?: string[] }
const PACK = JSON.parse(readFileSync('public/katedra-pack.json', 'utf8')) as { units: Array<{ id: string; name: string }>; profiles: Profile[] }
const UNIT = new Map(PACK.units.map((unit) => [unit.id, unit.name]))
const WORK: Record<string, LegacyWorkType> = { seminar: 's', final: 'z', graduate: 'd', specialist: 'p', doctoral: 'r' }
const TITLE = 'Utjecaj digitalnih alata na kvalitetu rada'

interface Row { key: string; id: string; profile: Profile; discipline: DisciplineId; spec: PaperSpec; prompts: Record<string, string> }

const disciplineOf = (profile: Profile) => detectDiscipline({ profileLabel: profile.label, unitId: profile.unitId, institution: UNIT.get(profile.unitId) })
/** Profil bez vrste rada (pmf-geologija-zavrsni) prolazi kao seminarski, kako mu piše u nazivu. */
const typesOf = (profile: Profile) => [...new Set((profile.workTypes ?? ['seminar']).map((type) => WORK[type]).filter(Boolean))]

function rowFor(profile: Profile, workType: LegacyWorkType): Row {
  const hint = packProfileHintOf(profile)
  const discipline = disciplineOf(profile)
  const overlay = engineOverlay({ profileId: profile.id, unitId: profile.unitId }, profile.unitId)
  const spec = specFromProfile({ profile: hint, overlay, discipline, workType, topic: TITLE, studyText: UNIT.get(profile.unitId) })
  const written = spec.sections.filter((section) => section.wordTarget > 0)
  const manuscript = {
    title: TITLE, workType, sources: [], meta: { unitId: profile.unitId, profileId: profile.id, institution: UNIT.get(profile.unitId) },
    sections: written.map((section, index) => ({ id: `s${index}`, title: section.title, kind: 'chapter', text: section.role === 'uvod' ? 'Uvodni tekst.' : section.role === 'sazetak' ? 'Hrvatski sažetak.' : '' })),
  }
  const prompt = (task: WritingTask): string => {
    const parsed = parseWritingTaskRequest({ projectId: 'p', task, context: { manuscript } })
    if (!parsed.ok) throw new Error(JSON.stringify(parsed))
    return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: hint, overlay })[0].content
  }
  const prompts: Record<string, string> = { plan: prompt({ kind: 'plan' }) }
  written.forEach((section, index) => {
    const kind = section.role === 'summary' ? 'summary_en' : section.role === 'sazetak' || section.role === 'sazetak_strani' ? 'summary' : 'chapter_draft'
    prompts[`${index} ${section.title}`] = prompt({ kind, sectionId: `s${index}` })
  })
  return { key: `${profile.id}:${workType}`, id: profile.id, profile, discipline, spec, prompts }
}

const NO_WORDS = new Set(['izjava', 'sadrzaj', 'kljucne_rijeci', 'pomocni', 'literatura', 'prilozi'])
const ONCE = ['uvod', 'zakljucak', 'literatura', 'sazetak', 'summary', 'sadrzaj', 'kljucne_rijeci', 'izjava', 'prilozi']
/** List dokumenta, obrazac ili popis: ne smije dobiti riječi ni postati poglavlje. */
const NOT_CHAPTER = /naslov|koric|životopis|biografij|stranica|kartica|obrazac|prijav|mentor|popis|kratic|oznak|predgovor|zadatak$|ocjena|listovi|documentation/i

/** Kvarovi jedne specifikacije; prazno kad je ispravna. */
function defects(spec: PaperSpec, profile: Pick<Profile, 'citation' | 'draft'> & { writing?: unknown } = {}): string[] {
  const out: string[] = []
  const { min, max, target } = spec.totalWords
  if (!(min <= target && target <= max)) out.push('opseg: cilj izvan raspona')
  const body = spec.sections.filter((section) => section.wordTarget > 0 && !section.outsideTotal)
  if (body.reduce((sum, section) => sum + section.wordTarget, 0) !== target) out.push('zbroj poglavlja nije cilj rada')
  for (const section of spec.sections) {
    if (section.wordMin > section.wordTarget || section.wordTarget > section.wordMax) out.push(`raspon dijela: ${section.title}`)
    if (!section.wordTarget && !NO_WORDS.has(section.role)) out.push(`dio bez riječi: ${section.title}`)
    if (section.wordTarget && NOT_CHAPTER.test(section.title) && !section.outsideTotal) out.push(`list dokumenta kao poglavlje: ${section.title}`)
  }
  for (const role of ONCE) {
    const count = spec.sections.filter((section) => section.role === role).length
    if (count > 1) out.push(`dvostruko: ${role}`)
    if (!count && ['uvod', 'zakljucak', 'literatura'].includes(role)) out.push(`nedostaje: ${role}`)
  }
  if (!body.some((section) => !['uvod', 'cilj', 'zakljucak'].includes(section.role))) out.push('nema tijela rada')
  const has = (role: string) => spec.sections.some((section) => section.role === role)
  const writing = (profile.writing ?? {}) as { bilingualAbstract?: boolean; abstractMaxWords?: { hr?: number; en?: number } }
  if ((writing.bilingualAbstract || writing.abstractMaxWords?.en) && !has('summary')) out.push('profil traži Summary')
  if ((writing.bilingualAbstract || writing.abstractMaxWords?.hr || has('summary')) && !has('sazetak')) out.push('nedostaje Sažetak')
  if (!spec.citation.known) out.push(`nepoznat citatni stil: ${spec.citation.key}`)
  const wanted = profile.citation ?? (profile.draft as { citation?: string } | undefined)?.citation
  if (wanted && wanted !== 'custom' && spec.citation.key !== wanted) out.push(`citatni stil ${spec.citation.key} umjesto ${String(wanted)}`)
  return out
}

let rows: Row[] = []
beforeAll(() => { rows = PACK.profiles.flatMap((profile) => typesOf(profile).map((type) => rowFor(profile, type))) }, 60_000)

const byId = (id: string) => {
  const row = rows.find((item) => item.id === id)
  if (!row) throw new Error(`nema profila ${id}`)
  return row
}

describe('svi fakulteti: specifikacija i upute', () => {
  it('nijedan profil nema kvar u specifikaciji', () => {
    expect(rows.length).toBeGreaterThanOrEqual(PACK.profiles.length)
    expect(rows.flatMap((row) => defects(row.spec, row.profile).map((defect) => `${row.key}: ${defect}`))).toEqual([])
  })

  it('svaka uputa se sastavi, bez smeća, i navodi stil iz specifikacije', () => {
    const bad = rows.flatMap((row) => Object.entries(row.prompts).flatMap(([name, text]) => [
      ...(/\bundefined\b|\bNaN\b|\[object |"custom"/.test(text) ? [`${row.key} ${name}: smeće`] : []),
      ...(name === 'plan' && !text.includes(`CITIRANJE: ${row.spec.citation.key} (`) ? [`${row.key}: stil u planu`] : []),
    ]))
    expect(bad).toEqual([])
  })

  it('negativna kontrola: provjera hvata svaku klasu kvara', () => {
    const good = byId('unin-drustveni-zavrsni').spec
    expect(defects(good)).toEqual([])
    const first = good.sections.find((section) => section.role === 'uvod')!
    const rest = good.sections.filter((section) => section !== first)
    expect(defects({ ...good, totalWords: { ...good.totalWords, min: good.totalWords.max + 1 } })).toContain('opseg: cilj izvan raspona')
    expect(defects({ ...good, sections: rest })).toEqual(expect.arrayContaining(['zbroj poglavlja nije cilj rada', 'nedostaje: uvod']))
    expect(defects({ ...good, sections: [...rest, { ...first, title: 'Prazna stranica', role: 'razrada' }] })).toContain('list dokumenta kao poglavlje: Prazna stranica')
    expect(defects({ ...good, sections: [...good.sections, first] })).toContain('dvostruko: uvod')
    expect(defects({ ...good, citation: { ...good.citation, known: false } })[0]).toContain('nepoznat citatni stil')
    expect(defects({ ...good, sections: good.sections.filter((section) => section.role !== 'summary') }, { writing: { bilingualAbstract: true } })).toContain('profil traži Summary')
    expect(defects(good, { citation: 'vancouver' })[0]).toContain('umjesto vancouver')
  })
})

describe('struka po nazivu studija', () => {
  it.each<[DisciplineId, string[]]>([
    ['drustvene', ['pravo-socijalni-rad-diplomski', 'pravo-socijalna-politika-diplomski', 'pravo-socijalne-djelatnosti-doktorski', 'ffzg-psihologija-diplomski', 'ffzg-sociologija-diplomski', 'ffzg-pedagogija-graduate', 'ffos-informatologija-zavrsni', 'unizd-psihologija-zavrsni', 'unizd-informacijske-diplomski', 'unizd-ucitelji-diplomski', 'uaos-odnosi-s-javnoscu-specijalisticki', 'uaos-kmm-seminarski']],
    ['pravo', ['pravo-integrirani-diplomski', 'pravo-javna-uprava-diplomski', 'pravos-radno-pravo-seminarski']],
    ['humanistika', ['ffzg-filozofija-diplomski', 'ffzg-kroatistika-graduate', 'unizd-povijest-diplomski', 'fhs-povijest-seminarski', 'unizd-rusistika-diplomski']],
    ['tehnika', ['grf-diplomski', 'unidu-fepr-seminarski', 'vuka-sigurnost-zavrsni']],
    ['umjetnost', ['unidu-umjetnost-zavrsni', 'ttf-dizajn-diplomski', 'mapu-glazbena-pedagogija-diplomski']],
    ['prirodne', ['vuka-lovstvo-zavrsni', 'vguk-zavrsni', 'pmf-geografija-diplomski']],
  ])('%s', (discipline, ids) => {
    expect(ids.map((id) => [id, byId(id).discipline])).toEqual(ids.map((id) => [id, discipline]))
  })

  it('program studenta vrijedi i kad profil nema smjer; naziv ustanove sam ne mijenja struku', () => {
    expect(detectDiscipline({ unitId: 'ffzg', program: 'Psihologija' })).toBe('drustvene')
    expect(detectDiscipline({ unitId: 'pravo', program: 'Socijalni rad' })).toBe('drustvene')
    expect(detectDiscipline({ unitId: 'ffzg', institution: 'Filozofski fakultet' })).toBe('humanistika')
  })
})

describe('oznake profila i opseg', () => {
  const sections = (labels: string[], extra: object = {}) => resolvePaperSpec({ profile: { status: 'verified', sections: labels, ...extra }, discipline: 'drustvene', workType: 'z' })

  it('nepotpun popis profila ne guta strukturu struke, a naslov iz profila ostaje', () => {
    expect(sections(['Uvod', 'Teorijski dio rada', 'Zaključak']).sections.map((section) => section.title)).toEqual(['Uvod', 'Teorijski dio rada', 'Analiza', 'Zaključak', 'Literatura'])
    // Negativna kontrola: potpun popis profila je struktura rada.
    expect(sections(['Uvod', 'Teorijski dio', 'Praktični dio', 'Zaključak']).sections.map((section) => section.title)).toEqual(['Uvod', 'Teorijski dio', 'Praktični dio', 'Zaključak', 'Literatura'])
  })

  it('jedna oznaka za oba sažetka daje oba, a samo engleski ne', () => {
    const roles = (label: string) => sections([label]).sections.filter((section) => ['sazetak', 'summary'].includes(section.role)).map((section) => [section.role, section.required])
    for (const label of ['sažetak na hrvatskom i engleskom jeziku', 'sažetak i ključne riječi (HR i EN)', 'sažetak / abstract']) expect(roles(label), label).toEqual([['sazetak', true], ['summary', true]])
    // Summary je prijevod sažetka, pa sažetak ulazi kao podloga, ali ne kao obveza fakulteta.
    expect(roles('Abstract')).toEqual([['sazetak', false], ['summary', true]])
    expect(roles('Sažetak')).toEqual([['sazetak', true]])
  })

  it('uvjet uz dio ne ide u naslov i dio nije obvezan', () => {
    const find = (label: string) => sections([label]).sections.find((section) => section.role === 'prilozi')
    expect(find('prilozi (ako ih ima)')).toMatchObject({ title: 'Prilozi', required: false })
    expect(find('prilozi')).toMatchObject({ title: 'Prilozi', required: true })
  })

  it('opseg sažetka nije opseg rada', () => {
    expect(sections([], { wordMin: 200, wordMax: 400 }).totalWords).toMatchObject({ min: 8000, max: 12000 })
    expect(sections([], { wordMin: 2000, wordMax: 4000 }).totalWords).toMatchObject({ min: 2000, max: 4000 })
  })
})

describe('vlastiti stil fakulteta ("custom")', () => {
  it('ne nadjačava stil studenta, a bez njega vrijedi struka uz napomenu', () => {
    const profile = { status: 'verified', citation: 'custom' }
    expect(resolveCitationChoice({ profile, student: 'apa7', discipline: 'tehnika' })).toMatchObject({ key: 'apa7', origin: 'student' })
    expect(resolveCitationChoice({ profile, discipline: 'tehnika' })).toMatchObject({ key: 'ieee', origin: 'struka', confirmed: false, ownStyle: true })
    expect(resolveCitationChoice({ profile: { ...profile, citation: 'vancouver' }, student: 'apa7', discipline: 'tehnika' })).toMatchObject({ key: 'vancouver', origin: 'profil' })
  })

  it('numerički stil iz napomene vrijedi, a napomena s više mogućnosti ne', () => {
    expect(byId('pmf-fizika-graduate').spec.citation).toMatchObject({ key: 'ieee', confirmed: false })
    expect(statedCitation(['Izvori se navode fusnotama ili uglatim zagradama s brojem iz popisa literature.'])).toBeNull()
    expect(statedCitation(["Citatni stil bira student ('odabrani stil'), primjer je numerički [1]."])).toBeNull()
  })
})
