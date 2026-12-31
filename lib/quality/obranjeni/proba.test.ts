import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { PackProfile } from '../../agents/pack-profile.server'
import { validateObranjeniCase, type ObranjeniCase } from './case'
import { caseSpec } from './spec'

const DIR = join(__dirname, '../../../evals/proba')
const cases = readdirSync(DIR).filter((file) => file.endsWith('.json')).map((file) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>)

describe('probni radovi pravim modelima (evals/proba)', () => {
  it('seminarski, završni i diplomski su valjani slučajevi; nepoznata vrsta rada nije', () => {
    expect(new Set(cases.map((item) => item.workType))).toEqual(new Set(['d', 's', 'z']))
    for (const item of cases) expect(validateObranjeniCase(item), String(item.id)).toMatchObject({ ok: true })
    expect(validateObranjeniCase({ ...cases[0], workType: 'x' })).toMatchObject({ ok: false })
  })

  it('FPZG ima probu za svaku vrstu rada, s profilom iz paketa i brojkama svojeg sloja', () => {
    const pack = JSON.parse(readFileSync(join(__dirname, '../../../public/katedra-pack.json'), 'utf8')) as { profiles: PackProfile[] }
    const fpzg = cases.filter((item) => item.faculty === 'FPZG') as unknown as ObranjeniCase[]
    expect(fpzg.map((item) => item.workType).sort()).toEqual(['d', 's', 'z'])
    for (const item of fpzg) {
      const profile = pack.profiles.find((candidate) => candidate.id === item.profileId)
      expect(profile?.unitId, item.id).toBe('fpzg')
      const spec = caseSpec(item, profile)
      expect(spec.provenance.structure, item.id).toBe('fakultet:sloj')
      // FPZG za završni rad ne propisuje broj izvora, pa tamo vrijedi zadano po struci.
      if (item.workType !== 'z') expect(spec.provenance.minSources, item.id).not.toBe('struka')
    }
  })
})
