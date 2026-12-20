// Vrste rada specijalisticki ('p') i doktorski ('r'): mapiranje, validacije i zadane vrijednosti struke.
// Svaka grana ima negativnu kontrolu (nepoznata vrijednost se i dalje odbija).
import { describe, expect, it } from 'vitest'

import { DISCIPLINES, DISCIPLINE_IDS } from '../academic/disciplines'
import { LEVEL_FOR_WORK_TYPE } from '../academic/level-registry'
import { PRODUCT_CAPABILITIES, hasProductCapability } from '../product/capabilities'
import { productTierForWorkType } from '../product/lifecycle'
import { parseDiscoverRequest } from '../server/sources/request'
import { parseWritingTaskRequest } from '../server/writing-engine/request'
import { resolvePaperSpec } from '../server/writing-engine/paper-spec/resolve'
import { ABSTRACT_WORDS, DEFAULT_MIN_SOURCES, DEFAULT_WORDS, FRAME_SHARE } from '../server/writing-engine/paper-spec/tables'
import { createAcademicCatalog, listProfilesForUnit } from '../manuscript/academic-catalog'
import { validateManuscriptBackup } from '../manuscript/backup-validation'
import { migrateLegacyProject } from '../manuscript/migration'
import { createManuscript } from '../manuscript/model'
import { serverStateToManifest } from '../manuscript/server-project'
import {
  KATEDRA_LEGACY_WORK_TYPE_TO_CANONICAL,
  fromLegacyKatedraWorkType,
  toLegacyKatedraWorkType,
} from './contracts'

const NEW_TYPES = ['p', 'r'] as const

describe('mapiranje stare oznake vrste rada i kanonske vrste', () => {
  it('p je specialist, r je doctoral, u oba smjera', () => {
    expect(fromLegacyKatedraWorkType('p')).toBe('specialist')
    expect(fromLegacyKatedraWorkType('r')).toBe('doctoral')
    expect(toLegacyKatedraWorkType('specialist')).toBe('p')
    expect(toLegacyKatedraWorkType('doctoral')).toBe('r')
    for (const [legacy, canonical] of Object.entries(KATEDRA_LEGACY_WORK_TYPE_TO_CANONICAL)) {
      expect(toLegacyKatedraWorkType(canonical), legacy).toBe(legacy)
    }
  })

  it('negativna kontrola: clanak i projekt i dalje nemaju staru oznaku, stare oznake se nisu pomaknule', () => {
    expect(toLegacyKatedraWorkType('article')).toBeNull()
    expect(toLegacyKatedraWorkType('project')).toBeNull()
    expect(fromLegacyKatedraWorkType('s')).toBe('seminar')
    expect(fromLegacyKatedraWorkType('z')).toBe('final')
    expect(fromLegacyKatedraWorkType('d')).toBe('graduate')
  })

  it('vrsta rada određuje razinu Passa i isti skup mogućnosti kao diplomski', () => {
    for (const value of ['p', 'specialist', 'specijalisticki']) expect(productTierForWorkType(value)).toBe('specijalisticki')
    for (const value of ['r', 'doctoral', 'doktorski']) expect(productTierForWorkType(value)).toBe('doktorski')
    expect(productTierForWorkType('doktorat')).toBeNull()
    expect(PRODUCT_CAPABILITIES.specijalisticki).toEqual(PRODUCT_CAPABILITIES.diplomski)
    expect(PRODUCT_CAPABILITIES.doktorski).toEqual(PRODUCT_CAPABILITIES.diplomski)
    expect(hasProductCapability('doktorski', 'section_writing')).toBe(true)
    expect(hasProductCapability('free', 'section_writing')).toBe(false)
  })
})

describe('validacije koje primaju oznaku vrste rada', () => {
  it('izvori: p i r prolaze, nepoznata vrsta se odbija', () => {
    const base = { projectId: 'p1', topic: 'Pravo na zaborav', discipline: 'pravo' }
    for (const workType of NEW_TYPES) expect(parseDiscoverRequest({ ...base, workType }), workType).toMatchObject({ ok: true })
    expect(parseDiscoverRequest({ ...base, workType: 'x' })).toMatchObject({ ok: false, error: 'Nepoznata vrsta rada.' })
  })

  it('pisanje: p i r prolaze, nepoznata vrsta se odbija s 400', () => {
    const body = (workType: string) => ({
      projectId: 'p1',
      task: { kind: 'plan' },
      context: { manuscript: { title: 'Rad', workType, sections: [{ id: 's1', title: 'Uvod', kind: 'chapter', text: 'Tekst.' }], sources: [], meta: {} } },
    })
    for (const workType of NEW_TYPES) expect(parseWritingTaskRequest(body(workType)), workType).toMatchObject({ ok: true })
    expect(parseWritingTaskRequest(body('x'))).toMatchObject({ ok: false, status: 400 })
  })

  it('sigurnosna kopija rukopisa: p i r prolaze, nepoznata vrsta se odbija', () => {
    const backup = (workType: string) => ({
      schemaVersion: 1, projectId: 'project-1', title: 'Rad', workType, activeSectionId: 'section-1',
      sections: [{ id: 'section-1', title: 'Uvod', kind: 'frontmatter', order: 0, status: 'draft', content: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: '2026-08-13T12:00:00.000Z' }],
      sources: [], meta: {}, createdAt: '2026-08-13T12:00:00.000Z', updatedAt: '2026-08-13T12:00:00.000Z',
    })
    for (const workType of NEW_TYPES) expect(validateManuscriptBackup(backup(workType), 'project-1').ok, workType).toBe(true)
    expect(validateManuscriptBackup(backup('x'), 'project-1').ok).toBe(false)
  })

  it('migracija i stanje sa servera cuvaju p i r, a nepoznato i dalje pada na zavrsni odnosno null', () => {
    for (const workType of NEW_TYPES) expect(migrateLegacyProject({ manifest: { workType } }).workType).toBe(workType)
    expect(migrateLegacyProject({ manifest: { workType: 'x' } }).workType).toBe('z')
    expect(serverStateToManifest('project-1', { topic: 'Tema', workTypeCanonical: 'specialist' })?.workType).toBe('p')
    expect(serverStateToManifest('project-1', { topic: 'Tema', workTypeCanonical: 'doctoral' })?.workType).toBe('r')
    expect(serverStateToManifest('project-1', { topic: 'Tema', workType: 'r' })?.workType).toBe('r')
    expect(serverStateToManifest('project-1', { topic: 'Tema', workTypeCanonical: 'article' })).toBeNull()
  })
})

describe('izbor profila fakulteta po vrsti rada', () => {
  const catalog = createAcademicCatalog({
    units: [{ id: 'efzg', name: 'Ekonomski fakultet', inst: 'Sveučilište u Zagrebu', profiles: ['spec', 'dokt', 'dipl'] }],
    profiles: [
      { id: 'spec', unitId: 'efzg', label: 'Specijalistički', workTypes: ['specialist'] },
      { id: 'dokt', unitId: 'efzg', label: 'Doktorski', workTypes: ['doctoral'] },
      { id: 'dipl', unitId: 'efzg', label: 'Diplomski', workTypes: ['graduate'] },
    ],
  })

  it('p bira samo profile specialist, r samo profile doctoral', () => {
    expect(listProfilesForUnit(catalog, 'efzg', 'p').map((profile) => profile.id)).toEqual(['spec'])
    expect(listProfilesForUnit(catalog, 'efzg', 'r').map((profile) => profile.id)).toEqual(['dokt'])
    expect(listProfilesForUnit(catalog, 'efzg', 'd').map((profile) => profile.id)).toEqual(['dipl'])
  })
})

describe('zadane vrijednosti struke za nove vrste', () => {
  it('opseg, izvori i okvir rastu s vrstom rada za svaku struku', () => {
    for (const discipline of DISCIPLINE_IDS) {
      const [dMin, dMax] = DEFAULT_WORDS.d[discipline]
      const [pMin, pMax] = DEFAULT_WORDS.p[discipline]
      const [rMin, rMax] = DEFAULT_WORDS.r[discipline]
      expect(pMin, discipline).toBeGreaterThan(dMin)
      expect(pMax, discipline).toBeGreaterThan(dMax)
      expect(rMin, discipline).toBeGreaterThan(pMin)
      expect(rMax, discipline).toBeGreaterThan(pMax)
      expect(pMin).toBeLessThan(pMax)
      expect(rMin).toBeLessThan(rMax)
      expect(DEFAULT_MIN_SOURCES.p[discipline]).toBeGreaterThan(DEFAULT_MIN_SOURCES.d[discipline])
      expect(DEFAULT_MIN_SOURCES.r[discipline]).toBeGreaterThan(DEFAULT_MIN_SOURCES.p[discipline])
    }
    expect(DEFAULT_WORDS.r.drustvene).toEqual([60000, 100000])
    for (const workType of NEW_TYPES) {
      const frame = FRAME_SHARE[workType]
      expect(frame.uvod + frame.cilj + frame.zakljucak).toBeLessThan(0.2)
      const [target, min, max] = ABSTRACT_WORDS[workType]
      expect(min).toBeLessThanOrEqual(target)
      expect(target).toBeLessThanOrEqual(max)
      expect(LEVEL_FOR_WORK_TYPE[workType]).toBe('poslijediplomski')
    }
  })

  it('struktura rada za doktorski ima raspravu s doprinosom, za sve struke i uvod i literaturu', () => {
    for (const discipline of DISCIPLINE_IDS) {
      const structure = DISCIPLINES[discipline].structure
      expect(structure.r.some((section) => section.title === 'Rasprava i znanstveni doprinos' && section.role === 'rasprava'), discipline).toBe(true)
      expect(structure.p.map((s) => s.title), discipline).toEqual(structure.d.map((s) => s.title))
    }
  })

  it('specifikacija rada bez profila uzima tablicu struke za p i r i zbroj sekcija odgovara cilju', () => {
    for (const workType of NEW_TYPES) {
      for (const discipline of DISCIPLINE_IDS) {
        const [min, max] = DEFAULT_WORDS[workType][discipline]
        const spec = resolvePaperSpec({ discipline, workType })
        expect(spec.totalWords, `${workType} ${discipline}`).toMatchObject({ min, max })
        expect(spec.sections.some((section) => section.wordTarget < 0)).toBe(false)
        expect(spec.minSources.total, `${workType} ${discipline}`).toBe(DEFAULT_MIN_SOURCES[workType][discipline])
      }
    }
  })

  it('model rukopisa daje strukturu za p i r', () => {
    const specialist = createManuscript({ projectId: 'p-1', title: 'Rad', workType: 'p', now: '2026-08-13T12:00:00.000Z' })
    const doctoral = createManuscript({ projectId: 'p-2', title: 'Rad', workType: 'r', now: '2026-08-13T12:00:00.000Z' })
    expect(specialist.sections.at(-1)?.title).toBe('Literatura')
    expect(doctoral.sections.map((section) => section.title)).toContain('Rasprava i znanstveni doprinos')
    expect(doctoral.sections.length).toBeGreaterThan(specialist.sections.length)
  })
})
