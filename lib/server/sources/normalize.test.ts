import { describe, expect, it } from 'vitest'

import { baseCandidate, isInitials, normalizeAuthor, splitName } from './normalize'

describe('author names from registries', () => {
  it('keeps surname particles in the family name', () => {
    expect(splitName('Claes H. de Vreese')).toEqual({ family: 'de Vreese', given: 'Claes H.' })
    expect(splitName('Ludwig van der Berg')).toEqual({ family: 'van der Berg', given: 'Ludwig' })
    expect(splitName('Klaus von Beyme')).toEqual({ family: 'von Beyme', given: 'Klaus' })
    expect(splitName('Vreese, Claes H. de')).toEqual({ family: 'de Vreese', given: 'Claes H.' })
    expect(normalizeAuthor({ family: 'Silva', given: 'Ana da' })).toEqual({ family: 'da Silva', given: 'Ana' })
  })

  it('first word is a given name even when it looks like a particle; plain names are unchanged', () => {
    expect(splitName('Van Morrison')).toEqual({ family: 'Morrison', given: 'Van' })
    expect(splitName('Ivan Horvat')).toEqual({ family: 'Horvat', given: 'Ivan' })
    expect(normalizeAuthor({ family: 'Hopster', given: 'Jeroen K. G.' })).toEqual({ family: 'Hopster', given: 'Jeroen K. G.' })
    // Negativna kontrola: veliko "De" u imenu nije čestica.
    expect(normalizeAuthor({ family: 'Rosa', given: 'Ana De' })).toEqual({ family: 'Rosa', given: 'Ana De' })
  })

  it('swaps a record whose family name is only initials', () => {
    expect(isInitials('G.')).toBe(true)
    expect(isInitials('J. K.')).toBe(true)
    expect(isInitials('Li')).toBe(false)
    expect(normalizeAuthor({ family: 'G.', given: 'Jeroen Hopster' })).toEqual({ family: 'Hopster', given: 'Jeroen G.' })
  })

  it('every candidate passes through the author normalization', () => {
    const c = baseCandidate('crossref', 'x', new Date(0), { title: 'T', authors: [{ family: 'Vreese', given: 'Claes H. de' }, { family: '', given: '' }] })
    expect(c.authors).toEqual([{ family: 'de Vreese', given: 'Claes H.' }])
  })
})
