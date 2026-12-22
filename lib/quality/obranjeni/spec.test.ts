import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { PackProfile } from '../../agents/pack-profile.server'
import { DEFAULT_WORDS } from '../../server/writing-engine/paper-spec/tables'
import { caseDataExtras, caseSpec } from './spec'

const PACK = (JSON.parse(readFileSync(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')) as { profiles: PackProfile[] }).profiles
const profile = (id: string) => PACK.find((item) => item.id === id) ?? null
const CASE = { discipline: 'drustvene', workType: 'z' as const, topic: 'Socijalna Europa', citationStyle: 'fpzg' }

describe('caseSpec: profil ulazi u specifikaciju usporedbe kao u produkciji', () => {
  it('FPZG završni: opseg 5000 do 6000 riječi iz verificiranog profila, ne 8000 do 12000 po struci', () => {
    const spec = caseSpec(CASE, profile('fpzg-politologija-zavrsni'))
    expect(spec.totalWords).toMatchObject({ min: 5000, max: 6000, target: 5500 })
    expect(spec.provenance.totalWords).toBe('profil:verified')
  })

  it('opseg samo u tekstu profila također ulazi (fakultet:profil)', () => {
    const spec = caseSpec({ ...CASE, workType: 'd', discipline: 'humanistika' }, profile('ffzg-povijest-umjetnosti-diplomski'))
    expect(spec.provenance.totalWords).toBe('fakultet:profil')
    expect(spec.totalWords).toMatchObject({ min: 13500, max: 16500 })
  })

  it('negativna kontrola: bez profila u paketu ostaje zadano po struci', () => {
    const spec = caseSpec(CASE, null)
    const [a, b] = DEFAULT_WORDS.z.drustvene
    expect(spec.totalWords).toMatchObject({ min: a, max: b })
    expect(spec.provenance.totalWords).toBe('struka')
  })
})

describe('caseSpec: ulazi kao u produkciji (hasData, outline, studyText, pojmovi)', () => {
  const FR = { ...CASE, topic: 'Anglicizmi u francuskom tisku', profileId: 'ffzg-francuski-zavrsni', programme: 'Francuski jezik i književnost' }

  it('hasData se prosljeđuje: bez priloga rad je nacrt, s prilogom empirijski', () => {
    const bez = caseSpec(CASE, null)
    const sa = caseSpec(CASE, null, { hasData: true })
    expect(bez.method.kind).toBe('teorijski')
    expect(sa.method.kind).toBe('empirijski')
  })

  it('outline studenta i pojmovi stižu u specifikaciju', () => {
    const outline = [{ title: 'Uvod', words: 300 }, { title: 'Metodologija', words: 900 }]
    const spec = caseSpec(CASE, null, { outline, concepts: ['populizam', 'populizam', 'legitimitet'] })
    expect(spec.researchPlan.queries.hr.join(' ')).toContain('legitimitet')
    expect(caseSpec(CASE, null).researchPlan.queries.hr.join(' ')).not.toContain('legitimitet')
    expect(caseSpec(CASE, null).method.kind).toBe('teorijski')
    expect(caseSpec(CASE, null, { outline }).method.kind).toBe('empirijski')
  })

  it('tekst studija (profil i program) daje strani jezik u kriteriju uključivanja', () => {
    const s = caseSpec(FR, null)
    expect(JSON.stringify(s.researchPlan.inclusion)).toMatch(/francusk/i)
    // negativna kontrola: ista tema bez profila i programa nema francuski
    const { profileId: _p, programme: _g, ...bare } = FR
    expect(JSON.stringify(caseSpec(bare, null).researchPlan.inclusion)).not.toMatch(/francusk/i)
  })
})

describe('odgovor studenta o podacima u slučaju', () => {
  const base = { discipline: 'medicina', workType: 'z' as const, topic: 'Prevencija dekubitusa', title: 'Uloga sestre u prevenciji dekubitusa' }
  it('pregled literature daje teorijski rad, a bez odgovora vrsta ostaje na procjeni', () => {
    const review = caseSpec(base, null, caseDataExtras({ schemaVersion: 1, status: 'nemam', alternative: 'pregled', at: '' }))
    expect(review.method?.kind).toBe('teorijski')
    const collecting = caseSpec(base, null, caseDataExtras({ schemaVersion: 1, status: 'prikupit_cu', at: '' }))
    expect(collecting.method?.kind).toBe('empirijski')
  })
})
