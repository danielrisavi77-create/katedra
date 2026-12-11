import { describe, expect, it } from 'vitest'

import { extractNumbers } from './text'

describe('extractNumbers', () => {
  it('mjesoviti separatori ne rekurziraju i normaliziraju hr/en zapis', () => {
    expect(extractNumbers('iznos 1.234,56 eura')).toEqual(['1234.56'])
    expect(extractNumbers('amount 1,234.56 euros')).toEqual(['1234.56'])
    expect(extractNumbers('1.2.3,4')).toEqual(['1', '2', '3', '4'])
  })
})
