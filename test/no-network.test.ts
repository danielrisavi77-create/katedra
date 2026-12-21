import { describe, expect, it } from 'vitest'
import { isExternalUrl } from './no-network.setup'

describe('testovi bez vanjske mreže', () => {
  it('poziv prema vanjskom servisu odmah pada', async () => {
    await expect(fetch('https://api.openalex.org/works')).rejects.toThrow('Vanjska mreža nije dopuštena')
  })
  it('negativna kontrola: relativne i lokalne adrese nisu vanjske', () => {
    expect(isExternalUrl('/katedra-pack.json')).toBe(false)
    expect(isExternalUrl('http://localhost:3000/x')).toBe(false)
    expect(isExternalUrl(new URL('http://127.0.0.1:9/x'))).toBe(false)
    expect(isExternalUrl(new URL('https://azop.hr/x'))).toBe(true)
  })
})
