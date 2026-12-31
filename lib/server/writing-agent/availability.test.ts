import { describe, expect, it } from 'vitest'

import { wholePaperAvailable, wholePaperModel } from './availability'

const key = { ANTHROPIC_API_KEY: 'sk-ant-test-0123456789abcdef' }

describe('prekidač pisanja cijelog rada', () => {
  it('zadano je isključen i uključuje ga samo izričito true uz ključ', () => {
    expect(wholePaperAvailable(key)).toBe(false)
    expect(wholePaperAvailable({ ...key, KATEDRA_WHOLE_PAPER: '1' })).toBe(false)
    expect(wholePaperAvailable({ KATEDRA_WHOLE_PAPER: 'true' })).toBe(false)
    expect(wholePaperAvailable({ ...key, KATEDRA_WHOLE_PAPER: 'true' })).toBe(true)
  })

  it('model postoji i kad je isključeno, da se plaćeni odsječci mogu predati', () => {
    expect(wholePaperModel(key)?.model.provider).toBe('anthropic')
  })

  it('ne radi u simulaciji', () => {
    expect(wholePaperModel({ ...key, KATEDRA_AI_SIMULATION: 'true' })).toBeNull()
  })
})
