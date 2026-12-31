import { describe, expect, it } from 'vitest'
import { cleanDoi } from '../server/sources/normalize'
import { doiFromUrl } from '../server/sources/web-resolve'
import { webDoi } from '../manuscript/source-web'
import { trimDoi } from './doi'

describe('trimDoi', () => {
  it('čuva zagradu koja je dio DOI-ja, a skida interpunkciju rečenice', () => {
    expect(trimDoi('10.4335/15.4.737-761(2017)')).toBe('10.4335/15.4.737-761(2017)')
    expect(trimDoi('10.4335/15.4.737-761(2017)).')).toBe('10.4335/15.4.737-761(2017)')
    expect(trimDoi('10.1016/s0304-3932(99)00023-9).')).toBe('10.1016/s0304-3932(99)00023-9')
    expect(trimDoi('10.1000/abc];')).toBe('10.1000/abc')
  })

  it('vrijedi na svim ulazima izvora', () => {
    const url = 'https://doi.org/10.4335/15.4.737-761(2017)'
    for (const read of [cleanDoi, doiFromUrl, webDoi]) expect(read(url)).toBe('10.4335/15.4.737-761(2017)')
    expect(cleanDoi('(https://doi.org/10.1000/abc).')).toBe('10.1000/abc')
  })
})
