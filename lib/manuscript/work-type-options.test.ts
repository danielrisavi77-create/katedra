import { describe, expect, it } from 'vitest'
import { selectableWorkTypes } from './work-type-options'

describe('selectableWorkTypes', () => {
  it('nudi specijalistički i doktorski samo uz zastavicu', () => {
    expect(selectableWorkTypes('true').map(([v]) => v)).toEqual(['s', 'z', 'd', 'p', 'r'])
    // Negativna kontrola: bez zastavice (ili s bilo čim drugim) samo tri osnovne vrste.
    expect(selectableWorkTypes(undefined).map(([v]) => v)).toEqual(['s', 'z', 'd'])
    expect(selectableWorkTypes('1').map(([v]) => v)).toEqual(['s', 'z', 'd'])
  })
})
