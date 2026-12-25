import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { validateObranjeniCase } from './case'

const DIR = join(__dirname, '../../../evals/proba')
const cases = readdirSync(DIR).filter((file) => file.endsWith('.json')).map((file) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>)

describe('probni radovi pravim modelima (evals/proba)', () => {
  it('seminarski, završni i diplomski su valjani slučajevi; nepoznata vrsta rada nije', () => {
    expect(cases.map((item) => item.workType).sort()).toEqual(['d', 's', 'z'])
    for (const item of cases) expect(validateObranjeniCase(item), String(item.id)).toMatchObject({ ok: true })
    expect(validateObranjeniCase({ ...cases[0], workType: 'x' })).toMatchObject({ ok: false })
  })
})
