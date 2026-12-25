// Prije produkcije: rad svake vrste i svakog citatnog stila iz paketa napiše se od plana do Worda (cijeli-rad.ts).
// Svi profili paketa: npm run check:radovi (dijeli posao na procese preko RADOVI_DIO).
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { loadDocumentFacts } from '../academic/profile-hint-client'
import { writeWholeWork } from './cijeli-rad'
import { PACK_TEXT, packWorks, representativeWorks } from './cijeli-rad-paket'

const [part, of] = (process.env.RADOVI_DIO ?? '').split('/').map(Number)
const works = of ? packWorks().filter((_, index) => index % of === part) : representativeWorks()

beforeAll(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(PACK_TEXT))) })

describe('cijeli rad od plana do Worda', () => {
  it('uzorak pokriva svih pet vrsta rada i sva tri načina citiranja', () => {
    const covered = of ? packWorks() : works
    expect(new Set(covered.map((work) => work.workType)).size).toBe(5)
    for (const style of ['vancouver', 'pravo-fusnote', 'harvard']) expect(covered.some((work) => work.citation === style)).toBe(true)
  })

  it.each(works)('$workType $unitId $profileId ($citation)', async ({ workType, unitId, profileId }) => {
    const result = await writeWholeWork({ workType, title: 'Utjecaj digitalnih alata na kvalitetu rada', meta: { unitId, ...(profileId ? { profileId } : {}) }, facts: await loadDocumentFacts(profileId, unitId) })
    expect(result.problems).toEqual([])
  }, 180_000)
})
