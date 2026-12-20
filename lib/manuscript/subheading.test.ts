import { describe, expect, it } from 'vitest'
import { documentText, plainTextDocument } from './model'

describe('numerirani podnaslov iz teksta modela postaje naslov (test engina 2026-12-20)', () => {
  it('X.Y je naslov razine 2, X.Y.Z razine 3, tekst ostaje isti', () => {
    const doc = plainTextDocument('4.1. Deskriptivni profil ispitanika\n\nAnaliza počinje opisom.\n\n4.1.2 Dob i spol\n\nTekst.')
    expect(doc.content?.map((n) => [n.type, n.attrs?.level ?? null])).toEqual([['heading', 2], ['paragraph', null], ['heading', 3], ['paragraph', null]])
    expect(documentText(doc)).toContain('4.1. Deskriptivni profil ispitanika')
  })
  it('negativna kontrola: recenica s brojem, broj bez podrazine i dugi odlomak ostaju odlomci', () => {
    const doc = plainTextDocument('2.5 Milijuna birača nije izašlo.\n\n4. Analiza\n\n3.2 hipoteza se odbacuje\n\n1.1 ' + 'Riječ '.repeat(40))
    expect(doc.content?.every((n) => n.type === 'paragraph')).toBe(true)
  })
})
