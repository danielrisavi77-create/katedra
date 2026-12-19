import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { PackProfile } from '../../agents/pack-profile.server'
import { DEFAULT_WORDS } from '../../server/writing-engine/paper-spec/tables'
import { caseSpec } from './spec'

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
