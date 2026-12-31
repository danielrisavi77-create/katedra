import { describe, expect, it } from 'vitest'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { specFromProfile } from './index'

const spec = (workType: 's' | 'z' | 'd' | 'p', profile: Parameters<typeof specFromProfile>[0]['profile'] = null) =>
  specFromProfile({ profile, overlay: FPZG_OVERLAY, discipline: 'drustvene', workType, topic: 'Povjerenje u institucije' })

describe('FPZG sloj po vrsti rada', () => {
  it.each([
    ['s', 2500, 4000, 7],
    ['z', 5000, 6000, null],
    ['p', 8000, 12000, 15],
    ['d', 10000, 15000, 15],
  ] as const)('%s: opseg i izvori kad profil šuti', (workType, min, max, sources) => {
    const result = spec(workType)
    expect([result.totalWords.min, result.totalWords.max]).toEqual([min, max])
    if (sources !== null) expect(result.minSources.total).toBe(sources)
  })

  it('Lektin profil ima prednost pred slojem', () => {
    const result = spec('s', { status: 'verified', wordMin: 1500, wordMax: 2000, minReferences: 3 })
    expect([result.totalWords.min, result.totalWords.max]).toEqual([1500, 2000])
    expect(result.minSources.total).toBe(3)
  })
})
