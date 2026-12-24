// Imena autora iz registara: titule van, "Ime Prezime" u "Prezime, Ime", zapisi sa zarezom i ustanove se ne diraju.
import { describe, expect, it } from 'vitest'

import { authorNames, initialsOf, normalizeAuthorList, stripTitles } from './author-names'

describe('normalizeAuthorList', () => {
  it('maknuti titule i okrenuti "Ime Prezime" (test engina: Javed Iqbal; Dr. Fouzia Naz; Dr. Shahid Hussain)', () => {
    expect(normalizeAuthorList('Javed Iqbal; Dr. Fouzia Naz; Dr. Shahid Hussain')).toBe('Iqbal, Javed; Naz, Fouzia; Hussain, Shahid')
  })

  it('hrvatske titule i čestice u prezimenu', () => {
    expect(normalizeAuthorList('prof. dr. sc. Ivan Horvat; mr. sc. Ana Marić')).toBe('Horvat, Ivan; Marić, Ana')
    expect(normalizeAuthorList('Claes de Vreese')).toBe('de Vreese, Claes')
  })

  it('zapis sa zarezom se ne dira (samo titule)', () => {
    expect(normalizeAuthorList('Matthes, Jörg')).toBe('Matthes, Jörg')
    expect(normalizeAuthorList('Horvat, Ivan, dr. sc.')).toBe('Horvat, Ivan')
    expect(normalizeAuthorList('Marija, Domagoj Bebić Volarević')).toBe('Marija, Domagoj Bebić Volarević')
  })

  it('parovi odvojeni samo zarezom', () => {
    expect(normalizeAuthorList('Vančura, Alma, Martinović, Nera')).toBe('Vančura, Alma; Martinović, Nera')
    expect(normalizeAuthorList('Smith, J., Jones, A.')).toBe('Smith, J., Jones, A.')
  })

  it('veznik razdvaja samo osobe, ustanova ostaje cijela', () => {
    expect(normalizeAuthorList('Ivan Horvat i Ana Marić')).toBe('Horvat, Ivan; Marić, Ana')
    expect(normalizeAuthorList('Hrvatska akademija znanosti i umjetnosti')).toBe('Hrvatska akademija znanosti i umjetnosti')
    expect(normalizeAuthorList('European Commission')).toBe('European Commission')
  })

  it('jedno ime i prazno ostaju', () => {
    expect(normalizeAuthorList('Marija')).toBe('Marija')
    expect(normalizeAuthorList(undefined)).toBeUndefined()
  })

  it('negativna kontrola: bez normalizacije "Dr. Fouzia Naz" ostaje s titulom i imenom ispred prezimena', () => {
    expect('Javed Iqbal; Dr. Fouzia Naz').toContain('Dr.')
    expect(normalizeAuthorList('Javed Iqbal; Dr. Fouzia Naz')).not.toContain('Dr.')
  })

  it('dvaput isto (idempotentno)', () => {
    const once = normalizeAuthorList('Javed Iqbal; Dr. Fouzia Naz') as string
    expect(normalizeAuthorList(once)).toBe(once)
  })
})

describe('pomoćne funkcije', () => {
  it('stripTitles', () => { expect(stripTitles('Dr. Shahid Hussain, PhD')).toBe('Shahid Hussain') })
  it('authorNames i prezime je isto kao u citatnici', () => {
    expect(authorNames('Ivan Horvat; Ana Marić').map((a) => a.family)).toEqual(['Horvat', 'Marić'])
  })
  it('initialsOf', () => {
    expect(initialsOf('Nicole B.')).toBe('N. B.')
    expect(initialsOf('Jean-Paul')).toBe('J.-P.')
    expect(initialsOf('Cliff A.C.')).toBe('C. A. C.')
    // Registri biomedicine: inicijali bez točke. Negativna kontrola: ime velikim slovima ostaje jedno ime.
    expect(['AP', 'Sally EM', 'KJH'].map(initialsOf)).toEqual(['A. P.', 'S. E. M.', 'K. J. H.'])
    expect(['IVA', 'Li', 'A'].map(initialsOf)).toEqual(['I.', 'L.', 'A.'])
  })
})
