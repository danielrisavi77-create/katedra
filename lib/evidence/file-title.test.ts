import { describe, expect, it } from 'vitest'
import { isFileNameTitle } from './file-title'

const url = 'https://tijelo.example/Publikacije/SR-2024-03/SR-2024-03_EN.pdf'

describe('naslov iz imena datoteke', () => {
  it('prepoznaje se i uz ustanovu u zagradi, dijakritike i %20', () => {
    expect(isFileNameTitle('SR 2024 03 EN (Neko tijelo)', url)).toBe(true)
    expect(isFileNameTitle('Vodič za zaposlenike', 'https://tijelo.example/vodic_za_zaposlenike_hr.pdf')).toBe(true)
    expect(isFileNameTitle('WP48EN GNOMI%208 2001', 'https://tijelo.example/WP48EN_GNOMI%208_2001.PDF')).toBe(true)
  })
  it('stvarni naslov i web stranica nisu ime datoteke', () => {
    expect(isFileNameTitle('Vladavina prava u EU-u', url)).toBe(false)
    expect(isFileNameTitle('Vodič za zaposlenike', 'https://tijelo.example/vodic-za-zaposlenike')).toBe(false)
    expect(isFileNameTitle('Vodič', null)).toBe(false)
  })
})
